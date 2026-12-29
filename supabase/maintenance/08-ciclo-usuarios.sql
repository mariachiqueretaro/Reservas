-- Requiere 07 y 06. No modifica usuarios ni reservas al instalarse.
begin;

create table if not exists public.admin_user_audit (
  id uuid primary key,
  action text not null check (action in ('disable','enable','delete')),
  target_id uuid not null,
  target_email text not null,
  actor_id uuid not null,
  actor_email text not null,
  started_at timestamptz not null default clock_timestamp(),
  completed_at timestamptz,
  status text not null default 'pending' check (status in ('pending','success','failed'))
);
alter table public.admin_user_audit enable row level security;
revoke all on public.admin_user_audit from public, anon, authenticated;
grant select, insert, update on public.admin_user_audit to service_role;
create index if not exists admin_user_audit_target_idx
  on public.admin_user_audit (target_id, started_at desc);
-- Impedir dos operaciones simultáneas sobre el mismo usuario.
create unique index if not exists admin_user_audit_pending_idx
  on public.admin_user_audit(target_id) where status='pending';

-- Una cuenta suspendida, eliminada o inexistente no puede utilizar un JWT antiguo.
create or replace function public.must_change_password()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select auth.jwt())->'app_metadata'->>'must_change_password' = 'true', false)
    or ((select auth.uid()) is not null and not exists (
      select 1 from auth.users u where u.id=(select auth.uid())
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    ))
    or exists (
      select 1 from auth.users u
      where u.id=(select auth.uid()) and (
        u.raw_app_meta_data->>'must_change_password' = 'true'
        or case when jsonb_typeof(u.raw_app_meta_data->'reservas_password_reset_at')='number'
          then case when jsonb_typeof((select auth.jwt())->'iat')='number'
            then ((select auth.jwt())->>'iat')::numeric <= (u.raw_app_meta_data->>'reservas_password_reset_at')::numeric
            else true end else false end
      )
    );
$$;
revoke all on function public.must_change_password() from public, anon, authenticated;
grant execute on function public.must_change_password() to authenticated;

-- La eliminación irreversible de Auth conserva el UUID (soft deletion), y el correo
-- anterior queda únicamente en la auditoría privada para preservar la atribución.
create or replace function public.get_event_creation_metadata(p_event_ids uuid[])
returns table(event_id uuid, created_at timestamptz, updated_at timestamptz, creator_email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.must_change_password() or not public.is_event_admin() then
    raise exception 'Only event administrators can view event creation metadata.';
  end if;
  return query
    select e.id, e.created_at, e.updated_at,
      case when u.deleted_at is not null then coalesce(a.target_email, 'Usuario eliminado')
        else u.email::text end
    from public.events e
    left join auth.users u on u.id=e.created_by
    left join lateral (
      select au.target_email from public.admin_user_audit au
      where au.target_id=e.created_by and au.action='delete' and au.status in ('success','pending')
      order by au.started_at desc limit 1
    ) a on u.deleted_at is not null
    where e.id=any(p_event_ids);
end;
$$;
revoke all on function public.get_event_creation_metadata(uuid[]) from public, anon, authenticated;
grant execute on function public.get_event_creation_metadata(uuid[]) to authenticated;

-- La función de servidor solo habilita acciones nuevas si se instaló la migración.
create or replace function public.admin_user_lifecycle_ready()
returns boolean language sql stable set search_path = '' as $$ select true $$;
revoke all on function public.admin_user_lifecycle_ready() from public, anon, authenticated;
grant execute on function public.admin_user_lifecycle_ready() to service_role;

-- Incluir la auditoría en las siguientes copias lógicas. No sobrescribir copias previas.
create or replace function reservas_vault.daily()
returns void language plpgsql security invoker set search_path='' as $$
declare today date := (now() at time zone 'America/Bogota')::date;
begin
  perform pg_catalog.pg_advisory_xact_lock(7128,1);
  insert into reservas_vault.copies(day,taken_at,payload)
  select today,clock_timestamp(),jsonb_build_object(
    'version',2,
    'events',coalesce((select jsonb_agg(e order by e.id) from public.events e),'[]'::jsonb),
    'event_private_details',coalesce((select jsonb_agg(d order by d.event_id) from public.event_private_details d),'[]'::jsonb),
    'reservation_history',coalesce((select jsonb_agg(h order by h.event_id,h.revision) from public.reservation_history h),'[]'::jsonb),
    'event_admins',coalesce((select jsonb_agg(a order by a.user_id) from public.event_admins a),'[]'::jsonb),
    'admin_user_audit',coalesce((select jsonb_agg(a order by a.started_at,a.id) from public.admin_user_audit a),'[]'::jsonb)
  ) on conflict (day) do nothing;
  delete from reservas_vault.copies where day<=today-30;
end;
$$;
revoke all on function reservas_vault.daily() from public,anon,authenticated;

notify pgrst,'reload schema';
commit;
