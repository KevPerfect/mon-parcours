-- Mon parcours : base de données (à coller dans Supabase > SQL Editor > New query, puis Run ; peut être relancé sans risque)

-- Mon parcours : comptes, abonnements et données des utilisateurs
-- Conception : Kev Perfect

-- Profil de chaque compte (créé automatiquement à l'inscription)
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  created_at timestamptz not null default now(),
  role text not null default 'user' check (role in ('user', 'admin')),
  free_access boolean not null default false,       -- accès offert par l'administrateur
  pay_customer_id text unique,                      -- client Revolut
  sub_id text,                                      -- abonnement Revolut
  sub_status text not null default 'none',          -- none, pending, active, overdue, cancelled, finished…
  sub_end timestamptz                               -- fin de la période payée
);

-- Données de l'appli (cours, réglages, horaire) de chaque utilisateur
create table if not exists public.user_data (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Création du profil à l'inscription
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Rôle administrateur
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Accès à l'appli : abonnement en cours, accès offert ou administrateur
create or replace function public.has_access(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and (
      p.role = 'admin' or p.free_access
      -- abonnement payé, en retard de paiement (Revolut réessaie) ou résilié : accès jusqu'à la fin de la période payée
      or (p.sub_status in ('active', 'overdue', 'cancelled', 'canceled') and p.sub_end > now())
    )
  );
$$;

alter table public.profiles enable row level security;
alter table public.user_data enable row level security;

-- Profils : chacun lit le sien, l'administrateur lit et modifie tout.
-- Personne ne modifie lui-même son abonnement : seules les fonctions serveur (clé de service) le font.
drop policy if exists "profil lu par son titulaire" on public.profiles;
create policy "profil lu par son titulaire" on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists "profils modifiés par l'administrateur" on public.profiles;
create policy "profils modifiés par l'administrateur" on public.profiles for update using (public.is_admin()) with check (public.is_admin());

-- Données : uniquement les siennes, et seulement avec un accès valide
drop policy if exists "données lues" on public.user_data;
create policy "données lues" on public.user_data for select using (user_id = auth.uid() and public.has_access());
drop policy if exists "données créées" on public.user_data;
create policy "données créées" on public.user_data for insert with check (user_id = auth.uid() and public.has_access());
drop policy if exists "données modifiées" on public.user_data;
create policy "données modifiées" on public.user_data for update using (user_id = auth.uid() and public.has_access()) with check (user_id = auth.uid());

-- L'administrateur ne peut pas retirer son propre rôle par erreur
create or replace function public.protect_last_admin()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and new.role <> 'admin'
     and (select count(*) from public.profiles where role = 'admin') <= 1 then
    raise exception 'Il doit rester au moins un administrateur.';
  end if;
  return new;
end $$;
drop trigger if exists protect_last_admin on public.profiles;
create trigger protect_last_admin before update on public.profiles
  for each row execute function public.protect_last_admin();

-- Réglages internes (plan Revolut, secret du webhook) : lisibles seulement par les fonctions serveur
create table if not exists public.app_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_config enable row level security;

-- Mon parcours : accès à vie (paiement unique de 19,99 €) au lieu de l'abonnement mensuel
alter table public.profiles add column if not exists lifetime boolean not null default false;
alter table public.profiles add column if not exists order_id text;
alter table public.profiles add column if not exists paid_at timestamptz;

create or replace function public.has_access(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and (p.role = 'admin' or p.free_access or p.lifetime)
  );
$$;

-- Mon parcours : mot de passe administrateur
-- Le mot de passe n'est jamais stocké en clair : seulement son empreinte (bcrypt).
create extension if not exists pgcrypto with schema extensions;

-- À lancer une fois dans SQL Editor (pas depuis l'appli) : select public.set_admin_code('ton mot de passe');
create or replace function public.set_admin_code(code text)
returns text language plpgsql security definer set search_path = public, extensions as $$
begin
  if length(coalesce(code, '')) < 8 then raise exception 'Le mot de passe administrateur doit faire au moins 8 caractères.'; end if;
  insert into public.app_config (key, value, updated_at) values ('admin_code', crypt(code, gen_salt('bf', 10)), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return 'Mot de passe administrateur enregistré.';
end $$;
revoke all on function public.set_admin_code(text) from public, anon, authenticated;

-- Appelée par l'appli : si le mot de passe est bon, le compte connecté devient administrateur
create or replace function public.claim_admin(code text)
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare h text;
begin
  if auth.uid() is null then return false; end if;
  select value into h from public.app_config where key = 'admin_code';
  if h is null or code is null or crypt(code, h) <> h then
    perform pg_sleep(2);  -- ralentit les essais au hasard
    return false;
  end if;
  insert into public.profiles (id, email) select id, email from auth.users where id = auth.uid()
  on conflict (id) do nothing;
  update public.profiles set role = 'admin' where id = auth.uid();
  return true;
end $$;
revoke all on function public.claim_admin(text) from public, anon;
grant execute on function public.claim_admin(text) to authenticated;

-- Crée le profil du compte connecté s'il manque (compte créé avant la base)
create or replace function public.ensure_profile()
returns void language sql security definer set search_path = public as $$
  insert into public.profiles (id, email) select id, email from auth.users where id = auth.uid()
  on conflict (id) do nothing;
$$;
revoke all on function public.ensure_profile() from public, anon;
grant execute on function public.ensure_profile() to authenticated;

-- Mon parcours : paiement PayPal (en plus de Revolut)
alter table public.profiles add column if not exists paypal_order_id text;
alter table public.profiles add column if not exists pay_provider text;  -- revolut ou paypal (celui qui a servi au paiement)

-- Mon parcours : accès à 19,99 € par an (sans renouvellement automatique) au lieu de l'accès à vie.
-- paid_until = fin de l'année payée. Les anciens « accès à vie » (lifetime sans paid_until) restent valables.
alter table public.profiles add column if not exists paid_until timestamptz;

create or replace function public.has_access(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and (
      p.role = 'admin' or p.free_access
      or (p.lifetime and p.paid_until is null)
      or p.paid_until > now()
    )
  );
$$;

-- Mon parcours : outils de l'administrateur (tableau de bord d'analyse, aide aux comptes clients)

-- Journal des paiements (rempli par la fonction « abonnement » à chaque année payée)
create table if not exists public.payments (
  id bigserial primary key,
  user_id uuid references auth.users on delete set null,
  provider text,
  amount_cents integer not null,
  currency text not null default 'eur',
  ref text unique,
  paid_at timestamptz not null default now()
);
alter table public.payments enable row level security;
drop policy if exists "paiements lus par l'administrateur" on public.payments;
create policy "paiements lus par l'administrateur" on public.payments for select using (public.is_admin());

-- Copie de secours des données d'un compte avant une intervention de l'administrateur
alter table public.user_data add column if not exists data_backup jsonb;
alter table public.user_data add column if not exists backup_at timestamptz;

-- Utilisation de l'appli par compte : seulement des chiffres, jamais le contenu (cours, notes)
create or replace function public.admin_usage()
returns table (user_id uuid, updated_at timestamptz, courses integer, years integer, lang text, tpl text, has_backup boolean, size_kb integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé à l''administrateur.'; end if;
  return query
  select u.user_id, u.updated_at,
    case when jsonb_typeof(u.data->'courses') = 'object' then (select count(*)::int from jsonb_object_keys(u.data->'courses')) else 0 end,
    case when jsonb_typeof(u.data->'years') = 'object' then (select count(*)::int from jsonb_object_keys(u.data->'years')) else 0 end,
    u.data->'settings'->>'lang', u.data->'settings'->>'template',
    u.data_backup is not null, (octet_length(u.data::text) / 1024)::int
  from public.user_data u;
end $$;
revoke all on function public.admin_usage() from public, anon;
grant execute on function public.admin_usage() to authenticated;

-- Remettre à zéro les données d'un compte (abîmées, bloquées) : l'ancienne version est gardée en copie de secours
create or replace function public.admin_reset_data(uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé à l''administrateur.'; end if;
  update public.user_data set data_backup = data, backup_at = now(),
    data = jsonb_build_object('reset', now()), updated_at = now()
  where user_id = uid;
end $$;

-- Remettre la copie de secours (annule la remise à zéro)
create or replace function public.admin_restore_data(uid uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Réservé à l''administrateur.'; end if;
  update public.user_data set data = data_backup || jsonb_build_object('restored', now()), data_backup = data, backup_at = now(), updated_at = now()
  where user_id = uid and data_backup is not null;
end $$;
revoke all on function public.admin_reset_data(uuid) from public, anon;
revoke all on function public.admin_restore_data(uuid) from public, anon;
grant execute on function public.admin_reset_data(uuid) to authenticated;
grant execute on function public.admin_restore_data(uuid) to authenticated;
-- Mon parcours : 1 mois d'essai gratuit pour chaque compte, avant de payer 19,99 € par an.
-- trial_until = fin de l'essai. Nouveaux comptes : 1 mois après l'inscription.
alter table public.profiles add column if not exists trial_until timestamptz default (now() + interval '1 month');
-- Comptes existants : 1 mois offert à partir d'aujourd'hui
update public.profiles set trial_until = now() + interval '1 month' where trial_until is null;

create or replace function public.has_access(uid uuid default auth.uid())
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = uid and (
      p.role = 'admin' or p.free_access
      or (p.lifetime and p.paid_until is null)
      or p.paid_until > now()
      or p.trial_until > now()
    )
  );
$$;
