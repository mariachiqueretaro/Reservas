-- Ejecutar en SQL Editor ANTES de desplegar la versión sin el campo avisos.
-- Conserva el esquema anterior durante el despliegue de GitHub Pages.
begin;
set local lock_timeout = '5s';
lock table public.events in share row exclusive mode;

with migrated as (
  update public.events
  set notas = case
      when coalesce(notas, '') = '' then avisos
      when notas = avisos then notas
      else notas || E'\n\n' || avisos
    end,
    avisos = ''
  where coalesce(avisos, '') <> ''
  returning id
)
select count(*) as reservas_migradas from migrated;

select count(*) as avisos_pendientes
from public.events
where coalesce(avisos, '') <> '';

commit;
