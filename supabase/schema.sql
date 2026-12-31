create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  dia text not null,
  hora text not null,
  lugar text not null,
  encargado text not null,
  pago numeric(12, 2) not null default 0 check (pago >= 0),
  pago_musico numeric(12, 2) default 70000 check (pago_musico is null or pago_musico >= 0),
  num_musicos integer not null default 0 check (num_musicos >= 0),
  trans_pago numeric(12, 2) not null default 0 check (trans_pago >= 0),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.events
  add column if not exists created_by uuid default auth.uid() references auth.users(id),
  add column if not exists pago_musico numeric(12, 2)
    check (pago_musico is null or pago_musico >= 0);
alter table public.events
  alter column created_by set default auth.uid(),
  alter column pago set default 0,
  alter column pago_musico set default 70000;
alter table public.events
  alter column encargado drop default,
  alter column encargado set not null;

alter table public.events
  drop constraint if exists events_required_details_check;
alter table public.events
  add constraint events_required_details_check
  check (btrim(hora) <> '' and btrim(lugar) <> '' and btrim(encargado) <> '')
  not valid;

create table if not exists public.event_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

alter table public.event_admins enable row level security;
revoke all on public.event_admins from anon, public, authenticated;
grant select on public.event_admins to authenticated;

drop policy if exists "Users can read their own admin status" on public.event_admins;
create policy "Users can read their own admin status"
  on public.event_admins for select
  to authenticated
  using (user_id = (select auth.uid()));

create or replace function public.is_event_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.event_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_event_admin() from public, anon, authenticated;
grant execute on function public.is_event_admin() to authenticated;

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

create or replace function public.get_event_creation_metadata(p_event_ids uuid[])
returns table (
  event_id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  creator_email text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.must_change_password() or not exists (
    select 1 from public.event_admins
    where user_id = (select auth.uid())
  ) then
    raise exception 'Only event administrators can view event creation metadata.';
  end if;

  return query
    select e.id, e.created_at, e.updated_at, u.email::text
    from public.events e
    left join auth.users u on u.id = e.created_by
    where e.id = any(p_event_ids);
end;
$$;

revoke all on function public.get_event_creation_metadata(uuid[]) from public, anon, authenticated;
grant execute on function public.get_event_creation_metadata(uuid[]) to authenticated;

-- No se versionan direcciones de correo de administradores.
-- En una instalación nueva, el responsable configura reservas.initial_admin_email
-- en la misma sesión SQL, antes de ejecutar este esquema.
do $$
declare
  admin_user_id uuid;
  initial_admin_email text := nullif(btrim(current_setting('reservas.initial_admin_email', true)), '');
begin
  if initial_admin_email is null then
    if exists (select 1 from public.event_admins) then
      return; -- Una instalación existente conserva exactamente sus administradores.
    end if;
    raise exception 'Configure reservas.initial_admin_email con la cuenta Auth inicial antes de instalar el esquema.';
  end if;

  select id into admin_user_id
  from auth.users
  where lower(email) = lower(initial_admin_email)
    and deleted_at is null
  limit 1;

  if admin_user_id is null then
    raise exception 'Crea primero la cuenta Auth indicada en reservas.initial_admin_email.';
  end if;

  insert into public.event_admins (user_id)
  values (admin_user_id)
  on conflict (user_id) do nothing;
end;
$$;

create table if not exists public.event_private_details (
  event_id uuid primary key references public.events(id) on delete cascade,
  owner_id uuid references auth.users(id),
  cliente_contacto text check (cliente_contacto is null or char_length(cliente_contacto) <= 180),
  valor_evento numeric(12, 2) check (valor_evento is null or valor_evento >= 0),
  abono_cliente numeric(12, 2) check (abono_cliente is null or abono_cliente >= 0),
  valor_cobrar_cliente numeric(12, 2) check (valor_cobrar_cliente is null or valor_cobrar_cliente >= 0),
  pago_sonido numeric(12, 2) check (pago_sonido is null or pago_sonido >= 0),
  gasto_extra numeric(12, 2) check (gasto_extra is null or gasto_extra >= 0)
);

alter table public.event_private_details
  add column if not exists pago_sonido numeric(12, 2)
    check (pago_sonido is null or pago_sonido >= 0),
  add column if not exists gasto_extra numeric(12, 2)
    check (gasto_extra is null or gasto_extra >= 0);

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'events'
      and column_name = 'cliente_contacto'
  ) then
    execute $migration$
      insert into public.event_private_details (
        event_id, owner_id, cliente_contacto, valor_evento, abono_cliente, valor_cobrar_cliente
      )
      select
        id, created_by, cliente_contacto, valor_evento, abono_cliente, valor_cobrar_cliente
      from public.events
      where cliente_contacto is not null
        or valor_evento is not null
        or abono_cliente is not null
        or valor_cobrar_cliente is not null
      on conflict (event_id) do nothing
    $migration$;
  end if;
end;
$$;

-- Consolidar avisos históricos y retirar la columna en una actualización.
-- En producción, seguir la secuencia de SUPABASE_SETUP.md antes de aplicarlo.
do $$
declare
  migrated_count bigint;
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'events' and column_name = 'avisos'
  ) then
    alter table public.events add column if not exists notas text not null default '';
    execute $migration$
      update public.events
      set notas = case
          when coalesce(notas, '') = '' then avisos
          when notas = avisos then notas
          else notas || E'\n\n' || avisos
        end,
        avisos = ''
      where coalesce(avisos, '') <> ''
    $migration$;
    get diagnostics migrated_count = row_count;
    raise notice 'Reservas adicionales migradas: %', migrated_count;

    -- RESTRICT (predeterminado): si hay dependencias, aborta sin perder datos.
    alter table public.events drop column avisos;
  end if;
end;
$$;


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

alter table public.events enable row level security;

revoke all on public.events from anon, public, authenticated;
alter table public.events
  drop column if exists cliente_contacto,
  drop column if exists valor_evento,
  drop column if exists abono_cliente,
  drop column if exists valor_cobrar_cliente;

grant select (id, fecha, dia, hora, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
  on public.events to anon;
grant select on public.events to authenticated;
grant insert (fecha, dia, hora, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
  on public.events to authenticated;
grant update (fecha, dia, hora, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
  on public.events to authenticated;
grant delete on public.events to authenticated;

drop policy if exists "Anyone can read events" on public.events;
drop policy if exists "Authenticated users can read events after password setup" on public.events;
create policy "Anyone can read events"
  on public.events for select
  to anon
  using (true);

create policy "Authenticated users can read events after password setup"
  on public.events for select
  to authenticated
  using (not public.must_change_password());

drop policy if exists "Authenticated users can create events" on public.events;
create policy "Authenticated users can create events"
  on public.events for insert
  to authenticated
  with check (
    not public.must_change_password()
    and (select auth.uid()) = created_by
  );

drop policy if exists "Authenticated users can update events" on public.events;
drop policy if exists "Event creators can update events" on public.events;
drop policy if exists "Event creators and admins can update events" on public.events;
create policy "Event creators and admins can update events"
  on public.events for update
  to authenticated
  using (
    not public.must_change_password()
    and ((select auth.uid()) = created_by or public.is_event_admin())
  )
  with check (
    not public.must_change_password()
    and ((select auth.uid()) = created_by or public.is_event_admin())
  );

drop policy if exists "Authenticated users can delete events" on public.events;
drop policy if exists "Event creators can delete events" on public.events;
drop policy if exists "Event creators and admins can delete events" on public.events;
create policy "Event creators and admins can delete events"
  on public.events for delete
  to authenticated
  using (
    not public.must_change_password()
    and ((select auth.uid()) = created_by or public.is_event_admin())
  );

alter table public.event_private_details enable row level security;
revoke all on public.event_private_details from anon, public, authenticated;
grant select, insert, update, delete on public.event_private_details to authenticated;

drop policy if exists "Event creators can read private details" on public.event_private_details;
drop policy if exists "Event creators and admins can read private details" on public.event_private_details;
create policy "Event creators and admins can read private details"
  on public.event_private_details for select
  to authenticated
  using (
    not public.must_change_password()
    and (
      public.is_event_admin()
      or (
        owner_id = (select auth.uid())
        and exists (
          select 1 from public.events e
          where e.id = event_id
            and e.created_by = (select auth.uid())
        )
      )
    )
  );

drop policy if exists "Event creators can insert private details" on public.event_private_details;
drop policy if exists "Event creators and admins can insert private details" on public.event_private_details;
create policy "Event creators and admins can insert private details"
  on public.event_private_details for insert
  to authenticated
  with check (
    not public.must_change_password()
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and (
          (
            public.is_event_admin()
            and owner_id = coalesce(e.created_by, (select auth.uid()))
          )
          or (
            owner_id = (select auth.uid())
            and e.created_by = (select auth.uid())
          )
        )
    )
  );

drop policy if exists "Event creators can update private details" on public.event_private_details;
drop policy if exists "Event creators and admins can update private details" on public.event_private_details;
create policy "Event creators and admins can update private details"
  on public.event_private_details for update
  to authenticated
  using (
    not public.must_change_password()
    and (
      public.is_event_admin()
      or (
        owner_id = (select auth.uid())
        and exists (
          select 1 from public.events e
          where e.id = event_id
            and e.created_by = (select auth.uid())
        )
      )
    )
  )
  with check (
    not public.must_change_password()
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and (
          (
            public.is_event_admin()
            and owner_id = coalesce(e.created_by, (select auth.uid()))
          )
          or (
            owner_id = (select auth.uid())
            and e.created_by = (select auth.uid())
          )
        )
    )
  );

drop policy if exists "Event creators can delete private details" on public.event_private_details;
drop policy if exists "Event creators and admins can delete private details" on public.event_private_details;
create policy "Event creators and admins can delete private details"
  on public.event_private_details for delete
  to authenticated
  using (
    not public.must_change_password()
    and (
      public.is_event_admin()
      or (
        owner_id = (select auth.uid())
        and exists (
          select 1 from public.events e
          where e.id = event_id
            and e.created_by = (select auth.uid())
        )
      )
    )
  );

create or replace function public.set_event_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_events_updated_at on public.events;
create trigger set_events_updated_at
  before update on public.events
  for each row
  execute function public.set_event_updated_at();

create index if not exists events_fecha_idx on public.events (fecha);
create index if not exists event_private_details_owner_id_idx
  on public.event_private_details (owner_id);

create index if not exists events_fecha_hora_idx
  on public.events (fecha, hora);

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

-- Guardado transaccional de reservas (también disponible como migración independiente).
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

-- Meses visibles para el usuario, en orden cronológico y sin duplicados.
create or replace function public.reservation_months()
returns date[]
language sql
stable
security invoker
set search_path = ''
as $$
  select array(
    select distinct date_trunc('month', e.fecha::timestamp)::date
    from public.events as e
    where e.fecha is not null
    order by 1
  );
$$;

revoke execute on function public.reservation_months() from public;
grant execute on function public.reservation_months() to anon, authenticated;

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


-- Papelera: completar la instalación de historial en la misma transacción.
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


revoke all on function public.prevent_event_schedule_conflict() from public, anon, authenticated;

drop trigger if exists prevent_event_schedule_conflict on public.events;
create trigger prevent_event_schedule_conflict
  before insert or update of fecha, hora
  on public.events
  for each row
  execute function public.prevent_event_schedule_conflict();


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
commit;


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

-- Agrupa los abonos pendientes por encargado, sin cambiar datos existentes.
-- Mantiene pending_deposits() para compatibilidad con versiones anteriores.
begin;
create or replace function public.pending_deposits_by_manager()
returns table (encargado text, total_pendiente numeric, total_aplazado numeric, cantidad_aplazados bigint)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if auth.uid() is null or public.must_change_password() then
    raise exception 'Cuenta no disponible' using errcode = '42501';
  end if;
  return query
  with clock as (select now() at time zone 'America/Bogota' as local_now),
  pending as (
    select btrim(regexp_replace(coalesce(e.encargado,''), '[[:space:]]+', ' ', 'g')) as display_name,
      e.aplazado, d.abono_cliente
    from public.events e
    join public.event_private_details d on d.event_id = e.id
    cross join clock c
    where e.trashed_at is null
      and d.abono_cliente > 0
      and (e.created_by = auth.uid() or public.is_event_admin())
      and (e.aplazado or e.fecha > c.local_now::date
        or (e.fecha = c.local_now::date and case
          when e.hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$'
            then e.hora::time > date_trunc('minute', c.local_now)::time
          -- Una hora de un registro antiguo no normalizada se conserva pendiente durante su fecha.
          else true end))
  ), grouped as (
    select normalize(regexp_replace(normalize(lower(p.display_name), NFD),
      U&'[\0300\0301\0308]', '', 'g'), NFC) as manager_key,
      p.display_name, p.aplazado, p.abono_cliente
    from pending p
  )
  select nullif(min(g.display_name),''),
    sum(g.abono_cliente),
    coalesce(sum(g.abono_cliente) filter (where g.aplazado),0),
    count(*) filter (where g.aplazado)
  from grouped g
  group by g.manager_key
  order by min(g.display_name);
end;
$$;
revoke all on function public.pending_deposits_by_manager() from public, anon, authenticated;
grant execute on function public.pending_deposits_by_manager() to authenticated;
commit;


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
