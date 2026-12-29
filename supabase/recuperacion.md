# Recuperación de Reservas

En Mi perfil → Papelera de reciclaje, el creador y el administrador pueden restaurar la reserva si su horario sigue disponible. El historial incluye los movimientos. La tarea de las xx:15 UTC purga lo que lleve al menos 720 horas en la papelera.

## Copias lógicas

A las 08:00 UTC (03:00 en Bogotá), pg_cron ejecuta reservas_vault.daily(). Guarda una copia por fecha colombiana y conserva 30 días. Incluye reservas, papelera, datos privados, historial y asignaciones de administrador. Se excluyen Auth, contraseñas, configuración y archivos. Una reserva purgada puede seguir en las copias anteriores hasta su vencimiento.

En el editor SQL del proyecto, con acceso administrativo, comprobar las copias y ejecuciones:

```sql
select day,taken_at,jsonb_array_length(payload->'events') as reservas,
       pg_column_size(payload) as bytes
from reservas_vault.copies order by day desc;

select j.jobname,j.active,j.schedule,r.start_time,r.status,r.return_message
from cron.job j left join lateral (
 select * from cron.job_run_details where jobid=j.jobid order by start_time desc limit 1
) r on true where j.jobname in ('reservas-copia-diaria','reservas-purga-papelera');
```

Para inspeccionar una copia sin sobrescribir producción, sustituir la fecha por la elegida. El ejemplo devuelve solo los identificadores de reservas que ya no existen.

```sql
begin;
create temporary table revisar_eventos on commit drop as
select e.* from reservas_vault.copies c
cross join lateral jsonb_populate_recordset(null::public.events,c.payload->'events') e
where c.day = date '2026-12-27';
select id from revisar_eventos except select id from public.events;
rollback;
```

Antes de recuperar datos desde una copia, preparar una base aislada con el esquema compatible. Reconstruir cada tabla con jsonb_populate_recordset usando su nombre como clave. Validar las referencias de usuarios y el horario, contrastar revisiones y recuperar solo las filas necesarias en una transacción. No restaurar permisos de administrador automáticamente. No publicar datos ni volcados en GitHub.

Las copias están en el mismo proyecto. No sustituyen una copia externa cifrada ni sobreviven a la pérdida del proyecto. Revisar el consumo de disco y el estado de las tareas. Si el proyecto está pausado, las tareas no se ejecutan.

Las copias de versión 2 incluyen `admin_user_audit`; al recuperar, conservar los identificadores técnicos de Auth y verificar la atribución de cuentas eliminadas. Las versiones anteriores no contienen esa tabla.
