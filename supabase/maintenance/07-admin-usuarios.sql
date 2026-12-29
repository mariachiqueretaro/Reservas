begin;

-- Consultar el estado actual de Auth evita que un JWT anterior al reset
-- conserve acceso privado mientras se exige la nueva contraseña.
create or replace function public.must_change_password()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()) -> 'app_metadata' ->> 'must_change_password' = 'true', false)
    or exists (
      select 1 from auth.users u
      where u.id = (select auth.uid()) and (
        u.raw_app_meta_data ->> 'must_change_password' = 'true'
        or case
          when jsonb_typeof(u.raw_app_meta_data -> 'reservas_password_reset_at') = 'number'
          then case when jsonb_typeof((select auth.jwt()) -> 'iat') = 'number'
            then ((select auth.jwt()) ->> 'iat')::numeric <= (u.raw_app_meta_data ->> 'reservas_password_reset_at')::numeric
            else true end
          else false end
      )
    );
$$;

revoke all on function public.must_change_password() from public, anon, authenticated;
grant execute on function public.must_change_password() to authenticated;

-- El restablecimiento no se habilita hasta instalar la protección de JWT anteriores.
create or replace function public.admin_password_reset_ready()
returns boolean
language sql
stable
set search_path = ''
as $$ select true $$;
revoke all on function public.admin_password_reset_ready() from public, anon, authenticated;
grant execute on function public.admin_password_reset_ready() to service_role;

commit;
