-- Solo para una base de datos desechable de pruebas (nunca producción).
\set ON_ERROR_STOP on
create table public.events (
  id integer primary key,
  notas text not null default '',
  avisos text not null default '',
  pago numeric not null
);
insert into public.events values
  (1, '', 'Llamar al llegar', 70000),
  (2, 'Nota previa', 'Entrada por otro acceso', 90000),
  (3, 'Texto idéntico', 'Texto idéntico', 80000),
  (4, 'Nota sin aviso', '', 60000),
  (5, E'Primera\nSegunda línea', E'Tercera\nCuarta línea', 100000);

\ir ../supabase/maintenance/01-consolidar-notas.sql
\ir ../supabase/maintenance/01-consolidar-notas.sql

do $$
begin
  if (select count(*) from public.events) <> 5
    or exists (select 1 from public.events where avisos <> '')
    or (select notas from public.events where id = 1) <> 'Llamar al llegar'
    or (select notas from public.events where id = 2) <> E'Nota previa\n\nEntrada por otro acceso'
    or (select notas from public.events where id = 3) <> 'Texto idéntico'
    or (select notas from public.events where id = 4) <> 'Nota sin aviso'
    or (select notas from public.events where id = 5) <> E'Primera\nSegunda línea\n\nTercera\nCuarta línea'
    or (select sum(pago) from public.events) <> 400000
  then
    raise exception 'La consolidación no conservó las reservas y los textos';
  end if;
end;
$$;

-- Simula una escritura del frontend anterior mientras se despliega el nuevo.
update public.events set avisos = 'Aviso tardío' where id = 4;
\ir ../supabase/maintenance/02-retirar-avisos.sql
\ir ../supabase/maintenance/02-retirar-avisos.sql

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'events' and column_name = 'avisos'
  ) or (select count(*) from public.events) <> 5
    or (select notas from public.events where id = 4) <> E'Nota sin aviso\n\nAviso tardío'
    or (select sum(pago) from public.events) <> 400000
  then
    raise exception 'La retirada perdió datos o no eliminó la columna';
  end if;
end;
$$;
