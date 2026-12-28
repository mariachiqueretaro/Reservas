-- Reservas 06. Requiere 05. La papelera conserva el ID y los datos relacionados.
begin;
create extension if not exists pg_cron;
alter table public.events add column if not exists trashed_at timestamptz;
alter table public.reservation_history add column if not exists action text not null default 'save';
create index if not exists events_trash_idx on public.events(trashed_at desc,id) where trashed_at is not null;
drop policy if exists only_live_events on public.events;
create policy only_live_events on public.events as restrictive for select to anon,authenticated
using (trashed_at is null);
drop policy if exists only_live_private on public.event_private_details;
create policy only_live_private on public.event_private_details as restrictive for select to authenticated
using (exists(select 1 from public.events e where e.id=event_id));

create or replace function public.prevent_event_schedule_conflict()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  conflict_row public.events%rowtype;
begin
  if new.fecha is null or new.hora is null then
    return new;
  end if;

  select e.*
  into conflict_row
  from public.events e
  where e.trashed_at is null and e.fecha = new.fecha
    and (tg_op = 'INSERT' or e.id <> new.id)
    and abs(extract(epoch from (e.hora::time - new.hora::time))) < 1800
  order by abs(extract(epoch from (e.hora::time - new.hora::time)))
  limit 1;

  if conflict_row.id is not null then
    raise exception 'Ya existe una reserva a las % el %. Debe haber al menos 30 minutos de diferencia.',
      conflict_row.hora, conflict_row.fecha
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;


create or replace function public.write_reservation(
  p_event_id uuid,p_revision bigint,p_event jsonb,p_private jsonb,p_delete boolean default false
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  uid_now uuid := auth.uid();
  rev bigint;
  eid uuid;
  prior jsonb := '{}'::jsonb;
  delta jsonb := '{}'::jsonb;
begin
  if uid_now is null or public.must_change_password() then
    raise exception 'Cuenta no disponible' using errcode='42501';
  end if;
  if p_event_id is not null then
    select e.revision into rev from public.events e where e.id=p_event_id and e.trashed_at is null
      and (e.created_by=uid_now or public.is_event_admin()) for update;
    if not found or rev is distinct from p_revision then
      raise exception 'La reserva cambió o ya no está disponible.' using errcode='PT409';
    end if;
    if p_delete then
      update public.events set trashed_at=clock_timestamp(),revision=revision+1
        where id=p_event_id returning revision into rev;
      insert into public.reservation_history(event_id,revision,actor_id,actor,changes,action)
      values(p_event_id,rev,uid_now,coalesce((select email::text from auth.users where id=uid_now),uid_now::text),'{}','trash');
      return p_event_id;
    end if;
    prior := public.reservation_snapshot(p_event_id);
  elsif p_delete or p_revision is not null then
    raise exception 'Falta la reserva' using errcode='22023';
  end if;
  -- Serializa también altas de la misma fecha antes del control de horarios.
  perform pg_catalog.pg_advisory_xact_lock(7129,pg_catalog.hashtext(p_event->>'fecha'));
  eid := public.save_reservation_atomic(p_event_id,p_event,p_private);
  if p_event_id is null then
    rev := 1;
  else
    select coalesce(jsonb_object_agg(k,jsonb_build_array(prior->k,v)),'{}'::jsonb)
      into delta from jsonb_each(public.reservation_snapshot(eid)) as kv(k,v)
      where prior->k is distinct from v;
    if delta='{}'::jsonb then return eid; end if;
    update public.events set revision=revision+1 where id=eid returning revision into rev;
  end if;
  insert into public.reservation_history(event_id,revision,actor_id,actor,changes)
  values(eid,rev,uid_now,coalesce((select email::text from auth.users where id=uid_now),uid_now::text),delta);
  return eid;
end;
$$;
revoke all on function public.write_reservation(uuid,bigint,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.write_reservation(uuid,bigint,jsonb,jsonb,boolean) to authenticated;

create or replace function public.reservation_trash()
returns table (event_id uuid,revision bigint,fecha date,hora text,lugar text,encargado text,removed timestamptz,actor text)
language sql stable security definer set search_path='' as $$
  select e.id,e.revision,e.fecha,e.hora,e.lugar,e.encargado,e.trashed_at,h.actor
  from public.events e join public.reservation_history h on h.event_id=e.id and h.revision=e.revision
  where e.trashed_at is not null and auth.uid() is not null and not public.must_change_password()
    and (e.created_by=auth.uid() or public.is_event_admin())
  order by e.trashed_at desc,e.id
$$;

create or replace function public.restore_reservation(p_id uuid,p_revision bigint)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  caller uuid := auth.uid();
  target public.events%rowtype;
begin
  if caller is null or public.must_change_password() then
    raise exception 'Cuenta no disponible' using errcode='42501';
  end if;
  select * into target from public.events e where e.id=p_id and e.trashed_at is not null
    and (e.created_by=caller or public.is_event_admin()) for update;
  if not found or target.revision is distinct from p_revision then
    raise exception 'La reserva ya no está disponible en la papelera.' using errcode='PT409';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(7129,pg_catalog.hashtext(to_char(target.fecha,'YYYY-MM-DD')));
  -- Revalidar el horario con el mismo disparador que las altas.
  update public.events set trashed_at=null,fecha=target.fecha,revision=target.revision+1 where id=p_id;
  insert into public.reservation_history(event_id,revision,actor_id,actor,changes,action)
    values(p_id,target.revision+1,caller,coalesce((select email::text from auth.users where id=caller),caller::text),'{}','restore');
  return p_id;
end;
$$;
revoke all on function public.reservation_trash(),public.restore_reservation(uuid,bigint) from public,anon,authenticated;
grant execute on function public.reservation_trash(),public.restore_reservation(uuid,bigint) to authenticated;

-- Copias lógicas privadas. No incluyen contraseñas, tokens ni credenciales SMTP.
create schema if not exists reservas_vault;
revoke all on schema reservas_vault from public,anon,authenticated;
create table if not exists reservas_vault.copies (
  day date primary key,
  taken_at timestamptz not null,
  payload jsonb not null,
  check (jsonb_typeof(payload->'events')='array')
);
alter table reservas_vault.copies enable row level security;
revoke all on reservas_vault.copies from public,anon,authenticated;
create or replace function reservas_vault.daily()
returns void language plpgsql security invoker set search_path='' as $$
declare
  today date := (now() at time zone 'America/Bogota')::date;
begin
  perform pg_catalog.pg_advisory_xact_lock(7128,1);
  insert into reservas_vault.copies(day,taken_at,payload)
  select today,clock_timestamp(),jsonb_build_object(
    'version',1,
    'events',coalesce((select jsonb_agg(e order by e.id) from public.events e),'[]'::jsonb),
    'event_private_details',coalesce((select jsonb_agg(d order by d.event_id) from public.event_private_details d),'[]'::jsonb),
    'reservation_history',coalesce((select jsonb_agg(h order by h.event_id,h.revision) from public.reservation_history h),'[]'::jsonb),
    'event_admins',coalesce((select jsonb_agg(a order by a.user_id) from public.event_admins a),'[]'::jsonb)
  ) on conflict (day) do nothing;
  delete from reservas_vault.copies where day<=today-30;
end;
$$;
revoke all on function reservas_vault.daily() from public,anon,authenticated;
create or replace function public.reservation_backup_status()
returns table(taken_at timestamptz, total integer, copies bigint)
language sql stable security definer set search_path='' as $$
  select c.taken_at,jsonb_array_length(c.payload->'events'),count(*) over()
  from reservas_vault.copies c
  where auth.uid() is not null and public.is_event_admin() and not public.must_change_password()
  order by c.day desc limit 1
$$;
revoke all on function public.reservation_backup_status() from public,anon,authenticated;
grant execute on function public.reservation_backup_status() to authenticated;
select reservas_vault.daily();
select cron.schedule('reservas-copia-diaria','0 8 * * *','select reservas_vault.daily()');
notify pgrst,'reload schema';

-- Purga horaria solo tras 30 días completos. Las FK eliminan detalles e historial.
create or replace function reservas_vault.purge()
returns void language sql security invoker set search_path='' as $$
  delete from public.events where trashed_at<=now()-interval '720 hours'
$$;
revoke all on function reservas_vault.purge() from public,anon,authenticated;
select cron.schedule('reservas-purga-papelera','15 * * * *','select reservas_vault.purge()');
-- Verificación en subtransacción. Se revierten todos los registros sintéticos.
do $checks$
declare
  u uuid := (select user_id from public.event_admins limit 1);
  a uuid;
  b uuid;
  e jsonb := '{"fecha":"2099-11-21","hora":"03:42","lugar":"Prueba","encargado":"QA","pago_musico":100,"trans_pago":0,"num_musicos":2}';
  d jsonb := '{"pago_sonido":0,"notas":"prueba privada"}';
begin
  if u is null or has_schema_privilege('authenticated','reservas_vault','USAGE')
    or has_function_privilege('anon','public.reservation_trash()','EXECUTE')
    or not exists(select 1 from reservas_vault.copies) then raise exception 'Validación de copia o permisos fallida'; end if;
  begin
    perform set_config('request.jwt.claim.sub',u::text,true);
    a:=public.write_reservation(null,null,e,d);
    perform public.write_reservation(a,1,null,null,true);
    if not exists(select 1 from public.reservation_trash() where event_id=a and revision=2) then raise exception 'No llegó a la papelera'; end if;
    set local role authenticated;
    if exists(select 1 from public.events where id=a) or exists(select 1 from public.event_private_details where event_id=a)
       or exists(select 1 from public.reservation_history where event_id=a) then raise exception 'Sigue visible'; end if;
    reset role;
    begin
      perform public.write_reservation(a,2,e,d);
      raise exception 'Edición desde papelera';
    exception when sqlstate 'PT409' then null;
    end;
    b:=public.write_reservation(null,null,e,d);
    begin
      perform public.restore_reservation(a,2);
      raise exception 'No detectó cruce' using errcode='ZX002';
    exception when sqlstate 'P0001' then
      if sqlerrm not like 'Ya existe una reserva%' then raise; end if;
    end;
    perform public.write_reservation(b,1,null,null,true);
    perform public.restore_reservation(a,2);
    if not exists(select 1 from public.events where id=a and revision=3 and trashed_at is null)
       or (select count(*) from public.reservation_history where event_id=a)<>3
       or (select notas from public.event_private_details where event_id=a) is distinct from 'prueba privada' then
       raise exception 'Restauración incompleta';
    end if;
    begin
      perform public.restore_reservation(a,2);
      raise exception 'Doble restauración';
    exception when sqlstate 'PT409' then null;
    end;
    update public.events set trashed_at=now()-interval '31 days' where id=b;
    perform reservas_vault.purge();
    if exists(select 1 from public.events where id=b) or not exists(select 1 from public.events where id=a) then
      raise exception 'Purga incorrecta';
    end if;
    raise exception 'Revertir pruebas' using errcode='ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
end;
$checks$;
commit;