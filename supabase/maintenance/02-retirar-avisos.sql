-- Ejecutar SOLO después de verificar el despliegue sin referencias a avisos.
-- Repite la consolidación por si un cliente antiguo guardó algún aviso
-- durante el despliegue. No elimina tablas, filas ni datos financieros.
begin;
set local lock_timeout = '5s';
lock table public.events in access exclusive mode;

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

select not exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'events' and column_name = 'avisos'
) as columna_retirada;

commit;
