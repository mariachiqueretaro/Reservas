create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  dia text not null,
  hora text not null,
  notas text not null default '',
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

create or replace function public.must_change_password()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select auth.jwt()) -> 'app_metadata' ->> 'must_change_password' = 'true',
    false
  );
$$;

revoke all on function public.must_change_password() from public, anon, authenticated;
grant execute on function public.must_change_password() to authenticated;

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

do $$
declare
  admin_user_id uuid;
begin
  select id into admin_user_id
  from auth.users
  where lower(email) = lower('mariachiqueretarooriente@gmail.com')
    and deleted_at is null
  limit 1;

  if admin_user_id is null then
    raise exception 'Create the Supabase Auth user mariachiqueretarooriente@gmail.com before applying this schema.';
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


alter table public.events enable row level security;

revoke all on public.events from anon, public, authenticated;
alter table public.events
  drop column if exists cliente_contacto,
  drop column if exists valor_evento,
  drop column if exists abono_cliente,
  drop column if exists valor_cobrar_cliente;

grant select (id, fecha, dia, hora, notas, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
  on public.events to anon;
grant select on public.events to authenticated;
grant insert (fecha, dia, hora, notas, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
  on public.events to authenticated;
grant update (fecha, dia, hora, notas, lugar, encargado, pago, pago_musico, num_musicos, trans_pago)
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
  where e.fecha = new.fecha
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

create index if not exists events_fecha_hora_idx
  on public.events (fecha, hora);
