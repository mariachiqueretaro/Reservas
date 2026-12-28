-- Reservas: historial y control optimista. Ejecutar después del guardado atómico.
begin;
alter table public.events add column if not exists revision bigint not null default 1;
create table if not exists public.reservation_history (
  event_id uuid not null references public.events(id) on delete cascade,
  revision bigint not null,
  changed_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null,
  actor text not null,
  changes jsonb not null,
  primary key(event_id, revision)
);
alter table public.reservation_history enable row level security;
revoke all on public.reservation_history from public, anon, authenticated;
grant select on public.reservation_history to authenticated;
drop policy if exists reservation_history_read on public.reservation_history;
create policy reservation_history_read on public.reservation_history for select to authenticated
using (not public.must_change_password() and exists (
  select 1 from public.events e where e.id=event_id and
  (e.created_by=auth.uid() or public.is_event_admin())
));

-- Lista explícita: no copiar metadatos, identificadores ni columnas futuras.
create or replace function public.reservation_snapshot(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select to_jsonb(s) from (
    select e.fecha,e.hora,e.lugar,e.encargado,e.pago_musico,e.num_musicos,e.trans_pago,
      d.cliente_contacto,d.valor_evento,d.abono_cliente,d.valor_cobrar_cliente,
      d.pago_sonido,d.gasto_extra,coalesce(d.notas,'') as notas
    from public.events e left join public.event_private_details d on d.event_id=e.id
    where e.id=p_id
  ) s
$$;
revoke all on function public.reservation_snapshot(uuid) from public,anon,authenticated;

-- El único camino de escritura desde la aplicación verifica identidad y versión.
revoke insert,update,delete on public.events,public.event_private_details from public,anon,authenticated;
revoke insert(fecha,dia,hora,lugar,encargado,pago,pago_musico,num_musicos,trans_pago),
  update(fecha,dia,hora,lugar,encargado,pago,pago_musico,num_musicos,trans_pago)
  on public.events from public,anon,authenticated;
revoke execute on function public.save_reservation_atomic(uuid,jsonb,jsonb) from public,anon,authenticated;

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
    select e.revision into rev from public.events e where e.id=p_event_id
      and (e.created_by=uid_now or public.is_event_admin()) for update;
    if not found or rev is distinct from p_revision then
      raise exception 'La reserva cambió o ya no está disponible.' using errcode='PT409';
    end if;
    if p_delete then
      delete from public.events where id=p_event_id;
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
notify pgrst,'reload schema';
-- Prueba transaccional con una reserva temporal. No conserva datos de prueba.
do $test$
declare
  u uuid := (select user_id from public.event_admins limit 1);
  eid uuid;
  e jsonb := '{"fecha":"2099-12-29","hora":"04:19","lugar":"Prueba","encargado":"QA","pago_musico":100,"trans_pago":0,"num_musicos":2}';
  d jsonb := '{"pago_sonido":0,"notas":"antes"}';
begin
  if u is null then raise exception 'Falta administrador para la prueba'; end if;
  if has_any_column_privilege('authenticated','public.events','UPDATE')
     or has_table_privilege('authenticated','public.reservation_history','INSERT')
     or has_table_privilege('anon','public.reservation_history','SELECT') then
    raise exception 'Permisos inesperados';
  end if;
  begin
    perform set_config('request.jwt.claim.sub',u::text,true);
    eid := public.write_reservation(null,null,e,d);
    perform public.write_reservation(eid,1,e,d || '{"notas":"después"}'::jsonb);
    if (select changes->'notas' from public.reservation_history where event_id=eid and revision=2)
       is distinct from '["antes","después"]'::jsonb then raise exception 'Historial incorrecto'; end if;
    begin
      perform public.write_reservation(eid,1,e,d);
      raise exception 'Se aceptó una edición obsoleta';
    exception when sqlstate 'PT409' then null;
    end;
    begin
      perform public.write_reservation(eid,1,null,null,true);
      raise exception 'Se aceptó un borrado obsoleto';
    exception when sqlstate 'PT409' then null;
    end;
    perform public.write_reservation(eid,2,e,d || '{"notas":"después"}'::jsonb);
    if (select count(*) from public.reservation_history where event_id=eid)<>2 then raise exception 'Historial duplicado'; end if;
    raise exception 'Revertir prueba' using errcode='ZX001';
  exception when sqlstate 'ZX001' then null;
  end;
end;
$test$;
commit;