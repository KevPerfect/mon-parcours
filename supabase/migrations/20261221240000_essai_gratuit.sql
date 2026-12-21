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
