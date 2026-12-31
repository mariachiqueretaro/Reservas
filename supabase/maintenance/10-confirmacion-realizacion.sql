-- Confirmación de realización, sin modificar importes ni eliminar reservas.
-- Ejecutar antes de publicar la nueva versión del frontend.
begin;

alter table public.events add column if not exists realizado boolean;

-- Solo las filas anteriores a la instalación sin estado son migradas.
-- Por defecto las nuevas y las futuras quedan pendientes de confirmación.
-- Evitar modificar la fecha de última edición al migrar el historial existente.
alter table public.events disable trigger set_events_updated_at;
update public.events
set realizado = case
  when aplazado or fecha is null then false
  when fecha < (now() at time zone 'America/Bogota')::date then true
  when fecha = (now() at time zone 'America/Bogota')::date then
    case when hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
      then fecha + hora::time <= (now() at time zone 'America/Bogota')
      else false end
  else false end
where realizado is null;
alter table public.events enable trigger set_events_updated_at;

alter table public.events alter column realizado set default false;
alter table public.events alter column realizado set not null;
grant select (realizado) on public.events to anon;
alter table public.events drop constraint if exists events_realizado_schedule_check;
alter table public.events add constraint events_realizado_schedule_check check (not realizado or not aplazado);

-- Una reprogramación real invalida una confirmación anterior.
create or replace function public.reset_reservation_completion_on_reschedule()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.fecha is distinct from old.fecha or
     (new.hora is distinct from old.hora and
       (case when old.hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then left(old.hora,5) else old.hora end)
       is distinct from
       (case when new.hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then left(new.hora,5) else new.hora end)) or
     new.aplazado is distinct from old.aplazado then
    new.realizado := false;
  end if;
  return new;
end;
$$;
revoke all on function public.reset_reservation_completion_on_reschedule() from public,anon,authenticated;
drop trigger if exists reset_reservation_completion_on_reschedule on public.events;
create trigger reset_reservation_completion_on_reschedule
before update of fecha,hora,aplazado on public.events
for each row execute function public.reset_reservation_completion_on_reschedule();

create or replace function public.reservation_snapshot(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select to_jsonb(s) from (
    select e.fecha,e.hora,e.aplazado,e.realizado,e.lugar,e.encargado,e.pago_musico,e.num_musicos,e.trans_pago,
      d.cliente_contacto,d.valor_evento,d.abono_cliente,d.valor_cobrar_cliente,
      d.pago_sonido,d.gasto_extra,coalesce(d.notas,'') as notas
    from public.events e left join public.event_private_details d on d.event_id=e.id
    where e.id=p_id
  ) s
$$;
revoke all on function public.reservation_snapshot(uuid) from public,anon,authenticated;

-- La única vía de confirmación manual conserva permisos, revisión y auditoría.
create or replace function public.set_reservation_completed(p_id uuid,p_revision bigint,p_completed boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  uid_now uuid := auth.uid();
  rec public.events%rowtype;
  rev bigint;
  local_now timestamp := now() at time zone 'America/Bogota';
begin
  if uid_now is null or public.must_change_password() then
    raise exception 'Cuenta no disponible' using errcode='42501';
  end if;
  if p_completed is null then
    raise exception 'Estado de realización inválido.' using errcode='22023';
  end if;
  select e.* into rec from public.events e where e.id=p_id and e.trashed_at is null
    and (e.created_by=uid_now or public.is_event_admin()) for update;
  if not found or rec.revision is distinct from p_revision then
    raise exception 'La reserva cambió o ya no está disponible.' using errcode='PT409';
  end if;
  if p_completed and (rec.aplazado or rec.fecha is null or rec.fecha > local_now::date or
      (rec.fecha = local_now::date and
        case when rec.hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
          then rec.fecha + rec.hora::time > local_now else true end)) then
    raise exception 'Solo puedes confirmar una reserva cuya fecha y hora ya pasaron.' using errcode='22023';
  end if;
  if rec.realizado is not distinct from p_completed then return p_id; end if;
  update public.events set realizado=p_completed,revision=revision+1
    where id=p_id returning revision into rev;
  insert into public.reservation_history(event_id,revision,actor_id,actor,changes,action)
  values(p_id,rev,uid_now,coalesce((select email::text from auth.users where id=uid_now),uid_now::text),
    jsonb_build_object('realizado',jsonb_build_array(rec.realizado,p_completed)),'save');
  return p_id;
end;
$$;
revoke all on function public.set_reservation_completed(uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.set_reservation_completed(uuid,bigint,boolean) to authenticated;

notify pgrst,'reload schema';
commit;
