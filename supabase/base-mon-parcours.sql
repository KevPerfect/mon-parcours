-- Mon parcours : base de données (à coller une seule fois dans Supabase > SQL Editor > New query, puis Run)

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
