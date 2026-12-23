create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  dia text not null,
  hora text not null,
  notas text not null default '',
  lugar text not null,
  encargado text not null default '',
  pago numeric(12, 2) not null default 0 check (pago >= 0),
  num_musicos integer not null default 0 check (num_musicos >= 0),
  trans_pago numeric(12, 2) not null default 0 check (trans_pago >= 0),
  avisos text not null default '',
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.events
  add column if not exists created_by uuid default auth.uid() references auth.users(id);
alter table public.events
  alter column created_by set default auth.uid();

create table if not exists public.event_private_details (
  event_id uuid primary key references public.events(id) on delete cascade,
  owner_id uuid references auth.users(id),
  cliente_contacto text check (cliente_contacto is null or char_length(cliente_contacto) <= 180),
  valor_evento numeric(12, 2) check (valor_evento is null or valor_evento >= 0),
  abono_cliente numeric(12, 2) check (abono_cliente is null or abono_cliente >= 0),
  valor_cobrar_cliente numeric(12, 2) check (valor_cobrar_cliente is null or valor_cobrar_cliente >= 0)
);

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

alter table public.events enable row level security;

revoke all on public.events from anon, public, authenticated;
alter table public.events
  drop column if exists cliente_contacto,
  drop column if exists valor_evento,
  drop column if exists abono_cliente,
  drop column if exists valor_cobrar_cliente;

grant select (id, fecha, dia, hora, notas, lugar, encargado, pago, num_musicos, trans_pago, avisos)
  on public.events to anon;
grant select on public.events to authenticated;
grant insert (fecha, dia, hora, notas, lugar, encargado, pago, num_musicos, trans_pago, avisos)
  on public.events to authenticated;
grant update (fecha, dia, hora, notas, lugar, encargado, pago, num_musicos, trans_pago, avisos)
  on public.events to authenticated;
grant delete on public.events to authenticated;

drop policy if exists "Anyone can read events" on public.events;
create policy "Anyone can read events"
  on public.events for select
  to anon, authenticated
  using (true);

drop policy if exists "Authenticated users can create events" on public.events;
create policy "Authenticated users can create events"
  on public.events for insert
  to authenticated
  with check (auth.uid() = created_by);

drop policy if exists "Authenticated users can update events" on public.events;
drop policy if exists "Event creators can update events" on public.events;
create policy "Event creators can update events"
  on public.events for update
  to authenticated
  using ((select auth.uid()) = created_by)
  with check ((select auth.uid()) = created_by);

drop policy if exists "Authenticated users can delete events" on public.events;
drop policy if exists "Event creators can delete events" on public.events;
create policy "Event creators can delete events"
  on public.events for delete
  to authenticated
  using ((select auth.uid()) = created_by);

alter table public.event_private_details enable row level security;
revoke all on public.event_private_details from anon, public, authenticated;
grant select, insert, update, delete on public.event_private_details to authenticated;

drop policy if exists "Event creators can read private details" on public.event_private_details;
create policy "Event creators can read private details"
  on public.event_private_details for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.created_by = (select auth.uid())
    )
  );

drop policy if exists "Event creators can insert private details" on public.event_private_details;
create policy "Event creators can insert private details"
  on public.event_private_details for insert
  to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.created_by = (select auth.uid())
    )
  );

drop policy if exists "Event creators can update private details" on public.event_private_details;
create policy "Event creators can update private details"
  on public.event_private_details for update
  to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.created_by = (select auth.uid())
    )
  )
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.created_by = (select auth.uid())
    )
  );

drop policy if exists "Event creators can delete private details" on public.event_private_details;
create policy "Event creators can delete private details"
  on public.event_private_details for delete
  to authenticated
  using (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.created_by = (select auth.uid())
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
