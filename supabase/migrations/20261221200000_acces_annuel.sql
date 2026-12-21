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
