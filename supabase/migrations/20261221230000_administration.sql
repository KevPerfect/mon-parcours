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
