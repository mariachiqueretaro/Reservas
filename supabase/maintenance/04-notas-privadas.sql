-- Ejecutar en SQL Editor antes de publicar la versión de notas privadas.
-- Una transacción conserva las notas y sustituye la RPC; no elimina reservas.
-- La versión anterior de la agenda requiere recargar tras el despliegue.
begin;

-- Las notas privadas utilizan las políticas RLS de event_private_details.
-- Acceso exclusivo al creador de la reserva y a los administradores activos.
do $$
begin
  -- Mantener el mismo orden de bloqueos que el guardado atómico.
  lock table public.events in access exclusive mode;
  lock table public.event_private_details in access exclusive mode;
  alter table public.event_private_details
    add column if not exists notas text not null default '';

  -- Nunca retirar notas antes de consolidar los avisos históricos.
  if exists (select 1 from information_schema.columns
      where table_schema='public' and table_name='events' and column_name='avisos') then
    raise exception 'Ejecuta primero 02-retirar-avisos.sql.';
  end if;

  if exists (select 1 from information_schema.columns
      where table_schema='public' and table_name='events' and column_name='notas') then
    -- Si una instalación parcial tiene textos distintos, abortar sin perder datos.
    if exists (select 1 from public.events e
        join public.event_private_details d on d.event_id=e.id
        where coalesce(e.notas,'') <> '' and d.notas <> '' and d.notas is distinct from e.notas) then
      raise exception 'Hay notas públicas y privadas distintas; revisar antes de migrar.';
    end if;

    insert into public.event_private_details as d (event_id, owner_id, notas)
    select e.id, e.created_by, e.notas
    from public.events e where coalesce(e.notas,'') <> ''
    on conflict (event_id) do update
      set notas = excluded.notas,
          owner_id = coalesce(excluded.owner_id, d.owner_id);

    -- Verificar texto exacto, incluida cualquier nota histórica sin creador.
    if exists (select 1 from public.events e
        left join public.event_private_details d on d.event_id=e.id
        where coalesce(e.notas,'') <> '' and d.notas is distinct from e.notas) then
      raise exception 'No se pudo conservar el texto exacto de todas las notas.';
    end if;

    -- RESTRICT: una dependencia no prevista cancela toda la migración.
    alter table public.events drop column notas;
  end if;
end;
$$;

-- Defensa adicional contra políticas permisivas de instalaciones antiguas.
alter table public.event_private_details enable row level security;
revoke all on public.event_private_details from anon, public;
drop policy if exists "Private details only for creators and admins" on public.event_private_details;
create policy "Private details only for creators and admins"
  on public.event_private_details as restrictive for all to authenticated
  using (
    not public.must_change_password()
    and (public.is_event_admin() or exists (
      select 1 from public.events e where e.id=event_id and e.created_by=(select auth.uid())
    ))
  )
  with check (
    not public.must_change_password()
    and (public.is_event_admin() or exists (
      select 1 from public.events e where e.id=event_id and e.created_by=(select auth.uid())
    ))
  );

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

  v_time := p_event->>'hora';
  v_place := btrim(coalesce(p_event->>'lugar', ''));
  v_manager := btrim(coalesce(p_event->>'encargado', ''));
  if (p_event->>'fecha') is null or (p_event->>'fecha') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or v_time is null or v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or char_length(v_place) not between 1 and 180
    or char_length(v_manager) not between 1 and 100 then
    raise exception 'Fecha, hora, lugar y encargado válidos son obligatorios.' using errcode = '22023';
  end if;
  v_date := (p_event->>'fecha')::date;
  v_day := (array['lunes','martes','miércoles','jueves','viernes','sábado','domingo'])[extract(isodow from v_date)::integer];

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
      (fecha, dia, hora, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
    values
      (v_date, v_day, v_time, v_place, v_manager,
       v_rate, v_rate, v_count::integer, v_transport)
    returning e.id, e.created_by into v_id, v_owner;
  else
    update public.events as e
    set fecha = v_date, dia = v_day, hora = v_time, lugar = v_place,
        encargado = v_manager,
        pago = v_rate, pago_musico = v_rate, num_musicos = v_count::integer,
        trans_pago = v_transport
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

  return v_id;
end;
$$;

revoke all on function public.save_reservation_atomic(uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_reservation_atomic(uuid, jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';

commit;

-- Resultado para comprobar sin exponer el contenido de las notas.
select
  (select count(*) from public.events) as total_reservas,
  (select count(*) from public.event_private_details where notas <> '') as notas_privadas,
  not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'events' and column_name = 'notas'
  ) as columna_publica_retirada,
  not has_table_privilege('anon', 'public.event_private_details', 'SELECT') as acceso_anonimo_bloqueado;
