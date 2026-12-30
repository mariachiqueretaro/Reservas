-- Eventos aplazados sin fecha y abonos pendientes. Idempotente; conserva las reservas existentes.
begin;

alter table public.events
  add column if not exists aplazado boolean not null default false,
  alter column fecha drop not null,
  alter column dia drop not null,
  alter column hora drop not null;
alter table public.events drop constraint if exists events_schedule_state_check;
alter table public.events add constraint events_schedule_state_check check (
  (aplazado and fecha is null and dia is null and hora is null)
  or (not aplazado and fecha is not null and dia is not null and hora is not null)
);

-- Los aplazados están disponibles únicamente para el creador y el administrador.
drop policy if exists postponed_hidden_from_anon on public.events;
create policy postponed_hidden_from_anon on public.events as restrictive for select to anon
  using (not aplazado);
drop policy if exists postponed_owner_access on public.events;
create policy postponed_owner_access on public.events as restrictive for select to authenticated
  using (not aplazado or created_by = (select auth.uid()) or public.is_event_admin());

create or replace function public.save_reservation_atomic(
  p_event_id uuid,
  p_event jsonb,
  p_private jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
  v_owner uuid;
  v_postponed boolean;
  v_date date;
  v_time text;
  v_place text;
  v_manager text;
  v_day text;
  v_count numeric;
  v_rate numeric;
  v_transport numeric;
  v_sound numeric;
  v_key text;
  v_amount numeric;
begin
  if v_user is null or public.must_change_password() then
    raise exception 'Inicia sesión con una cuenta activa.' using errcode = '42501';
  end if;

  if jsonb_typeof(p_event) is distinct from 'object'
    or jsonb_typeof(p_private) is distinct from 'object' then
    raise exception 'Se requieren los datos básicos y los gastos de la reserva.' using errcode = '22023';
  end if;

  -- Una versión antigua del formulario no puede sobrescribir notas privadas.
  if p_event ? 'notas' then
    raise exception 'Actualiza la agenda antes de guardar notas privadas.' using errcode = '22023';
  end if;
  if p_private ? 'notas' and jsonb_typeof(p_private->'notas') not in ('string','null') then
    raise exception 'La nota debe ser texto.' using errcode = '22023';
  end if;

  if p_event ? 'aplazado' and jsonb_typeof(p_event->'aplazado') is distinct from 'boolean' then
    raise exception 'Estado de aplazamiento inválido.' using errcode = '22023';
  end if;
  v_postponed := coalesce((p_event->>'aplazado')::boolean, false);
  v_time := p_event->>'hora';
  v_place := btrim(coalesce(p_event->>'lugar', ''));
  v_manager := btrim(coalesce(p_event->>'encargado', ''));
  if char_length(v_place) not between 1 and 180 or char_length(v_manager) not between 1 and 100 then
    raise exception 'Lugar y encargado válidos son obligatorios.' using errcode = '22023';
  end if;
  if v_postponed then
    if p_event->>'fecha' is not null or v_time is not null or p_event->>'dia' is not null then
      raise exception 'Un evento aplazado no puede tener fecha ni hora.' using errcode = '22023';
    end if;
  else
    if (p_event->>'fecha') is null or (p_event->>'fecha') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or v_time is null or v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Fecha y hora válidas son obligatorias.' using errcode = '22023';
    end if;
    v_date := (p_event->>'fecha')::date;
    v_day := (array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'])[extract(isodow from v_date)::integer];
  end if;

  if jsonb_typeof(p_event->'num_musicos') is distinct from 'number' then
    raise exception 'El número de músicos es obligatorio.' using errcode = '22023';
  end if;
  v_count := (p_event->>'num_musicos')::numeric;
  if v_count < 1 or v_count > 2147483647 or trunc(v_count) <> v_count then
    raise exception 'El número de músicos debe ser un entero mayor o igual a uno.' using errcode = '22023';
  end if;

  foreach v_key in array array['pago_musico','trans_pago'] loop
    if jsonb_typeof(p_event->v_key) is distinct from 'number' then
      raise exception 'El importe % es obligatorio (0 si no hay costo).', v_key using errcode = '22023';
    end if;
    v_amount := (p_event->>v_key)::numeric;
    if v_amount < 0 or v_amount > 9999999999.99 or round(v_amount, 2) <> v_amount then
      raise exception 'El importe % no es válido.', v_key using errcode = '22023';
    end if;
  end loop;
  v_rate := (p_event->>'pago_musico')::numeric;
  v_transport := (p_event->>'trans_pago')::numeric;

  if jsonb_typeof(p_private->'pago_sonido') is distinct from 'number' then
    raise exception 'El pago de sonido es obligatorio (0 si no hay costo).' using errcode = '22023';
  end if;
  v_sound := (p_private->>'pago_sonido')::numeric;

  -- Los importes comerciales pueden estar ausentes o ser null.
  foreach v_key in array array['pago_sonido','valor_evento','abono_cliente','valor_cobrar_cliente','gasto_extra'] loop
    if not (p_private ? v_key) or p_private->v_key = 'null'::jsonb then
      continue;
    end if;
    if jsonb_typeof(p_private->v_key) is distinct from 'number' then
      raise exception 'El importe % no es válido.', v_key using errcode = '22023';
    end if;
    v_amount := (p_private->>v_key)::numeric;
    if v_amount < 0 or v_amount > 9999999999.99 or round(v_amount, 2) <> v_amount then
      raise exception 'El importe % no es válido.', v_key using errcode = '22023';
    end if;
  end loop;

  if p_event_id is null then
    insert into public.events as e
      (fecha, dia, hora, lugar, encargado, pago, pago_musico, num_musicos, trans_pago, aplazado)
    values
      (v_date, v_day, v_time, v_place, v_manager,
       v_rate, v_rate, v_count::integer, v_transport, v_postponed)
    returning e.id, e.created_by into v_id, v_owner;
  else
    update public.events as e
    set fecha = v_date, dia = v_day, hora = v_time, lugar = v_place,
        encargado = v_manager,
        pago = v_rate, pago_musico = v_rate, num_musicos = v_count::integer,
        trans_pago = v_transport, aplazado = v_postponed
    where e.id = p_event_id and (e.created_by = v_user or public.is_event_admin())
    returning e.id, e.created_by into v_id, v_owner;
    if not found then
      raise exception 'Solo el creador o el administrador puede modificar la reserva.' using errcode = '42501';
    end if;
  end if;

  -- El propietario se deriva de la reserva, nunca del JSON del cliente.
  -- Los campos opcionales omitidos en una edición conservan su valor;
  -- null explícito permite vaciarlos. Sonido se registra incluso cuando es 0.
  insert into public.event_private_details as d
    (event_id, owner_id, cliente_contacto, valor_evento, abono_cliente,
     valor_cobrar_cliente, pago_sonido, gasto_extra, notas)
  values
    (v_id, coalesce(v_owner, v_user), nullif(btrim(p_private->>'cliente_contacto'), ''),
     (p_private->>'valor_evento')::numeric, (p_private->>'abono_cliente')::numeric,
     (p_private->>'valor_cobrar_cliente')::numeric, v_sound, (p_private->>'gasto_extra')::numeric, coalesce(p_private->>'notas', ''))
  on conflict (event_id) do update set
    owner_id = excluded.owner_id,
    cliente_contacto = case when p_private ? 'cliente_contacto' then excluded.cliente_contacto else d.cliente_contacto end,
    valor_evento = case when p_private ? 'valor_evento' then excluded.valor_evento else d.valor_evento end,
    abono_cliente = case when p_private ? 'abono_cliente' then excluded.abono_cliente else d.abono_cliente end,
    valor_cobrar_cliente = case when p_private ? 'valor_cobrar_cliente' then excluded.valor_cobrar_cliente else d.valor_cobrar_cliente end,
    pago_sonido = excluded.pago_sonido,
    notas = case when p_private ? 'notas' then excluded.notas else d.notas end,
    gasto_extra = case when p_private ? 'gasto_extra' then excluded.gasto_extra else d.gasto_extra end;

  -- La validación se hace después del upsert para permitir conservar un abono omitido.
  if v_postponed and not exists (
    select 1 from public.event_private_details d where d.event_id = v_id and d.abono_cliente > 0
  ) then
    raise exception 'Registra un abono positivo para aplazar el evento.' using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function public.save_reservation_atomic(uuid, jsonb, jsonb) from public, anon, authenticated;

create or replace function public.reservation_snapshot(p_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select to_jsonb(s) from (
    select e.fecha,e.hora,e.aplazado,e.lugar,e.encargado,e.pago_musico,e.num_musicos,e.trans_pago,
      d.cliente_contacto,d.valor_evento,d.abono_cliente,d.valor_cobrar_cliente,
      d.pago_sonido,d.gasto_extra,coalesce(d.notas,'') as notas
    from public.events e left join public.event_private_details d on d.event_id=e.id
    where e.id=p_id
  ) s
$$;
revoke all on function public.reservation_snapshot(uuid) from public,anon,authenticated;

-- El total pendiente incluye el subtotal de aplazados (no se suma dos veces).
-- RLS y el filtro explícito garantizan que cada usuario solo sume sus propias reservas.
create or replace function public.pending_deposits()
returns table (total_pendiente numeric, total_aplazado numeric, cantidad_aplazados bigint)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if auth.uid() is null or public.must_change_password() then
    raise exception 'Cuenta no disponible' using errcode = '42501';
  end if;
  return query
  with clock as (select now() at time zone 'America/Bogota' as local_now),
  pending as (
    select e.aplazado, d.abono_cliente
    from public.events e
    left join public.event_private_details d on d.event_id = e.id
    cross join clock c
    where e.trashed_at is null
      and (e.created_by = auth.uid() or public.is_event_admin())
      and (e.aplazado or e.fecha > c.local_now::date
        or (e.fecha = c.local_now::date and case
          when e.hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
            then e.hora::time > date_trunc('minute', c.local_now)::time
          -- Una hora de un registro antiguo no normalizada se conserva pendiente durante su fecha.
          else true end))
  )
  select coalesce(sum(p.abono_cliente),0),
    coalesce(sum(p.abono_cliente) filter (where p.aplazado),0),
    count(*) filter (where p.aplazado)
  from pending p;
end;
$$;
revoke all on function public.pending_deposits() from public, anon, authenticated;
grant execute on function public.pending_deposits() to authenticated;
commit;
