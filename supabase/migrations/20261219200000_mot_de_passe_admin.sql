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
