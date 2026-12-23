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
  cliente_contacto text,
  valor_evento numeric(12, 2),
  abono_cliente numeric(12, 2),
  valor_cobrar_cliente numeric(12, 2),
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.events
  add column if not exists cliente_contacto text,
  add column if not exists valor_evento numeric(12, 2),
  add column if not exists abono_cliente numeric(12, 2),
  add column if not exists valor_cobrar_cliente numeric(12, 2);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'events_cliente_contacto_length'
      and conrelid = 'public.events'::regclass
  ) then
    alter table public.events
      add constraint events_cliente_contacto_length
      check (cliente_contacto is null or char_length(cliente_contacto) <= 180);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'events_valor_evento_nonnegative'
      and conrelid = 'public.events'::regclass
  ) then
    alter table public.events
      add constraint events_valor_evento_nonnegative
      check (valor_evento is null or valor_evento >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'events_abono_cliente_nonnegative'
      and conrelid = 'public.events'::regclass
  ) then
    alter table public.events
      add constraint events_abono_cliente_nonnegative
      check (abono_cliente is null or abono_cliente >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'events_valor_cobrar_cliente_nonnegative'
      and conrelid = 'public.events'::regclass
  ) then
    alter table public.events
      add constraint events_valor_cobrar_cliente_nonnegative
      check (valor_cobrar_cliente is null or valor_cobrar_cliente >= 0);
  end if;
end;
$$;

alter table public.events enable row level security;

revoke select on public.events from anon, public;
revoke select (cliente_contacto, valor_evento, abono_cliente, valor_cobrar_cliente)
  on public.events from anon, public;
grant select (id, fecha, dia, hora, notas, lugar, encargado, pago, num_musicos, trans_pago, avisos)
  on public.events to anon;
grant select on public.events to authenticated;
grant insert, update, delete on public.events to authenticated;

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
create policy "Authenticated users can update events"
  on public.events for update
  to authenticated
  using (auth.uid() is not null)
  with check (auth.uid() is not null);

drop policy if exists "Authenticated users can delete events" on public.events;
create policy "Authenticated users can delete events"
  on public.events for delete
  to authenticated
  using (auth.uid() is not null);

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
