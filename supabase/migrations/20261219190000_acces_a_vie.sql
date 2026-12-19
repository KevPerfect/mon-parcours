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
