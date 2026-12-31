# Configuración de Supabase

La agenda ahora lee los eventos de `public.events` en Supabase. Google Sheets deja de ser la fuente activa; importa y verifica los eventos antes de usar la aplicación con datos reales.

## 1. Crear la tabla y políticas

Para una instalación nueva, crea en **Authentication → Users** la cuenta que administrará las reservas. En **SQL Editor**, añade la siguiente instrucción al comienzo de la consulta (reemplaza el marcador por el correo real únicamente en Supabase; no lo subas al repositorio):

```sql
SET reservas.initial_admin_email = 'CORREO_DEL_ADMINISTRADOR';
```

Pega a continuación el contenido de [supabase/schema.sql](./supabase/schema.sql) en esa misma consulta y ejecútala. El esquema asigna la cuenta indicada como administradora; si la cuenta no existe, se detiene. En instalaciones existentes con administradores, omitir la configuración conserva las cuentas autorizadas. Para cambios incrementales usa las migraciones individuales indicadas en este documento.

La agenda pública conserva acceso de lectura a los datos públicos. Cada creador puede gestionar sus reservas; la cuenta administradora puede gestionar todas las reservas y consultar sus datos privados. En el detalle de cada reserva, solo el administrador ve la cuenta creadora y las fechas de creación y actualización. Esa información se obtiene mediante una función SQL que solo permite consultas al administrador. Las demás cuentas solo pueden consultar los datos públicos. Los eventos antiguos sin creador registrado solo los puede gestionar la cuenta administradora. El rol está limitado a la agenda y no concede permisos de administración del proyecto Supabase.

## 2. Configurar el cliente

En **Project Settings → API** copia la Project URL y la clave pública (`publishable` o la clave heredada `anon`) en [`supabase-config.js`](./supabase-config.js).

Estas dos propiedades son públicas por diseño. Nunca pongas una `service_role` o una clave secreta en el navegador. La seguridad de escritura depende de las políticas RLS aplicadas por `schema.sql`.

## 3. Iniciar sesión y asignar administradores

Usa **Iniciar sesión** para entrar con correo y contraseña. El registro público no está habilitado. Para asignar otro administrador, agrega su UUID a `public.event_admins` desde SQL Editor; para revocarlo, elimina esa fila. Los usuarios autenticados no pueden cambiar esta tabla desde la aplicación.

Al iniciar sesión, **Mi perfil** muestra el total de reservas creadas por esa cuenta y el histórico personal; “agendado por” no se confunde con el campo de texto **Encargado**. La agenda global continúa mostrando las reservas de todo el grupo. La tarifa de músicos es editable y comienza en 70.000 COP por músico. Fecha, hora, lugar y encargado son obligatorios; los demás importes pueden quedar vacíos.

Solo la cuenta administradora ve la utilidad estimada por encargado en **Mi perfil**, por mes y año, con utilidad de eventos realizados y proyección futura separadas para cada encargado. No se muestran importes globales; los encargados sin utilidad calculable se omiten y se indican los datos faltantes o inválidos. Se calcula como valor del evento menos pago total de músicos, sonido, transporte y gasto extra. Si el valor del evento está vacío, se utiliza la suma de abono y saldo pendiente por cobrar, únicamente cuando ambos importes están registrados y son válidos (un cero explícito también cuenta). No se cambia el valor almacenado ni se confirma por sí mismo que el cliente ya haya pagado.

Vuelve a ejecutar el esquema actualizado para crear los campos privados de sonido y gasto extra, la tarifa por músico y las restricciones para los datos obligatorios. El campo `pago` guarda la tarifa individual. Al leer, se prioriza `pago_musico` si existe para admitir reservas que guardaban el costo del grupo en `pago`. El campo privado Gastos del evento se calcula al mostrarlo: tarifa individual × cantidad + transporte + sonido + gasto extra. No requiere otra columna ni migrar las reservas existentes.

Antes de crear usuarios desde la aplicación, ejecuta el `schema.sql` actualizado en Supabase. Además de aplicar políticas RLS, impide que una cuenta con contraseña temporal consulte o modifique la agenda hasta cambiarla. El esquema es idempotente.

## 4. Crear usuarios con contraseña temporal

El botón **Usuarios** solo aparece para el administrador; dentro del panel está **Crear usuario**. Ingresa el correo y asigna una contraseña temporal de al menos 12 caracteres. La cuenta queda confirmada, obtiene permisos normales y debe cambiar esa contraseña en su primer inicio de sesión. Comparte la contraseña temporal por un canal seguro; la aplicación no la envía por correo.

La creación y el cambio obligatorio usan Edge Functions protegidas: la primera confirma que quien crea la cuenta está en `public.event_admins`; la segunda verifica la contraseña temporal y solo permite cambiar la contraseña de la propia cuenta. Despliega ambas desde la raíz del proyecto con Supabase CLI:

```sh
supabase login
supabase functions deploy admin-create-user --project-ref onudkvulykvjhavogpnm
supabase functions deploy complete-password-change --project-ref onudkvulykvjhavogpnm
```

Si no tienes Supabase CLI instalado, sigue la [guía oficial de instalación](https://supabase.com/docs/guides/local-development/cli/getting-started).

Si `admin-invite-user` se había desplegado antes, elimínala con `supabase functions delete admin-invite-user --project-ref onudkvulykvjhavogpnm`. No se requiere configurar SMTP ni la URL de invitación de Auth, porque este flujo no envía correos. El despliegue de GitHub Pages tampoco despliega las Edge Functions: actualiza la web y las funciones por separado. Nunca copies una clave `secret` o `service_role` al navegador.

### Panel de usuarios y restablecimiento de contraseña

El panel **Usuarios** consulta cuentas de Auth por páginas, con correo, rol, fecha de creación, último acceso y estado del cambio obligatorio. Permite crear cuentas y restablecer la contraseña de usuarios normales mediante una contraseña temporal (12–128 caracteres). No muestra contraseñas existentes, no permite restablecer la propia cuenta ni otras cuentas administradoras; para estas se conserva el flujo de recuperación de contraseña. No se envían correos automáticamente.

Para habilitar el panel completo en una instalación existente:

1. Ejecuta exclusivamente [supabase/maintenance/07-admin-usuarios.sql](./supabase/maintenance/07-admin-usuarios.sql) en SQL Editor. Esta migración idempotente refuerza el cambio obligatorio frente a JWT antiguos, sin tocar las reservas ni las cuentas.
2. Despliega la nueva función desde la raíz del repositorio:

```sh
supabase functions deploy admin-manage-users --project-ref onudkvulykvjhavogpnm
```

Mantén activa la verificación JWT. La función comprueba el rol administrativo en el servidor, lista solo datos necesarios y usa Auth Admin para sustituir la contraseña y exigir su cambio. El código de frontend es compatible con la instalación anterior: **Crear usuario** sigue disponible incluso antes de desplegar la nueva función. No es necesario volver a desplegar las funciones de creación ni de cambio obligatorio existentes.

## 5. Organización del código de autenticación

`js/auth.js` concentra el cliente de Supabase, la sesión, el rol de administrador,
el inicio y cierre de sesión, la creación de cuentas y el cambio obligatorio de
contraseña. `app.js` conserva los datos, la interfaz y los callbacks que recargan
la agenda cuando cambia la sesión.

Se mantienen los scripts clásicos y sus interfaces compartidas. En
`index.html`, el orden es `js/date-utils.js`, `js/event-data.js`, `js/auth.js`,
`js/reservations.js`, `js/calendar.js`, `js/stats.js`,
`js/agenda-views.js`, `js/agenda-data.js`, `js/profile.js`,
`js/share-agenda.js` y `app.js`. El despliegue de GitHub Pages ya copia toda la carpeta `js/`.

Para ejecutar las pruebas locales (Node.js 22.13 o posterior):

```sh
node --test tests/*.test.js
```

Las pruebas de autenticación usan un cliente Supabase simulado; no necesitan
credenciales ni realizan operaciones contra el proyecto real.

## 6. Organización del código de reservas

`js/reservations.js` contiene el formulario de creación y edición, el guardado
de datos públicos y privados, la eliminación y el modal de detalle.
El frontend usa la RPC `write_reservation`, que verifica la identidad y la revisión,
registra el historial y gestiona la papelera. Internamente utiliza `save_reservation_atomic`,
sin permiso de ejecución directo para los clientes. Instala las migraciones correspondientes
antes de publicar el frontend (ver sección 14). `js/event-data.js` mantiene las
conversiones, validaciones y cálculos; `app.js` conserva la carga mensual,
la visualización y los eventos de interfaz compartidos.

Las pruebas de reservas usan un cliente Supabase simulado para verificar
permisos, conflictos de horario, guardado atómico, campos obligatorios y eliminación.
La prueba PostgreSQL verifica la reversión real de altas y ediciones.

Al mover funciones entre scripts, actualiza el parámetro de versión de los
scripts afectados en `index.html` para evitar combinar archivos de distintas
versiones en la caché del navegador.

## 7. Organización del calendario

`js/calendar.js` concentra la vista mensual, la leyenda de encargados, los
indicadores de eventos, el detalle por día, el panel diario y el
resumen semanal de pago por músico. `app.js` conserva la selección de mes,
los filtros, el estado y la navegación entre vistas. Se mantienen los
controladores existentes y sus cálculos, sin modificar el diseño ni la base
de datos.

Las pruebas del calendario utilizan eventos ficticios y un DOM simulado para
comprobar la distribución por día, el filtrado por mes, los totales y la
visualización del detalle diario.

## 8. Organización de las estadísticas

`js/stats.js` concentra los indicadores de reservas, el resumen mensual,
el resumen parcial de eventos realizados y la vista de estadísticas
operativas. Mantiene las fórmulas, el HTML y los filtros existentes: pago por
músico, transporte, proyecciones, encargados, días de semana y distribución
de músicos. El resumen semanal permanece en `js/calendar.js`.

Los indicadores públicos no consultan datos privados. La utilidad de la
reserva se mantiene en el perfil administrativo y en las funciones de
`js/event-data.js` con sus controles de acceso existentes.

Las pruebas de estadísticas usan eventos ficticios para verificar totales,
proyecciones, filtros, agrupaciones y ausencia de datos privados en los
resúmenes públicos.

## 9. Organización de las vistas de agenda

`js/agenda-views.js` contiene el rango de fechas, las tarjetas de próximas
reservas, la tabla, la lista agrupada por día y el histórico. Las vistas
conservan sus filtros y ordenación, las referencias al modal de detalle y
sus estados vacíos. La navegación por pestañas y el estado global siguen
en `app.js`; los resúmenes se calculan en `js/stats.js`.

Las pruebas usan fechas y reservas ficticias para verificar ordenación,
agrupación, estados vacíos, tarjetas de próximas fechas y que no se
rendericen datos privados de clientes.

## 10. Organización de las consultas de agenda

`js/agenda-data.js` contiene las consultas de meses disponibles, la carga
mensual, las reservas para compartir y las reservas del usuario. Mantiene
las columnas públicas y privadas, los filtros, la paginación existente y
la consulta de datos de creación mediante RPC para administradores.
Los permisos de Supabase y los flujos de escritura no cambian.

El estado, la navegación entre meses y los callbacks de autenticación se
mantienen en `app.js`. La carga mensual descarta resultados, errores y
renderizados obsoletos si cambia el mes o se invalida la solicitud.

Las pruebas simulan Supabase y el DOM para verificar columnas consultadas,
rangos, paginación, cambios de sesión y solapamiento de solicitudes.

## 11. Perfil y agenda compartida

`js/profile.js` contiene el perfil de reservas propias, el histórico personal
y la utilidad estimada visible solo para administradores. `js/share-agenda.js`
prepara la agenda futura, presenta la vista previa, copia el texto y permite
abrir WhatsApp o el menú nativo de compartir. Las consultas siguen en
`js/agenda-data.js` y el formato del mensaje en `js/event-data.js`.

Al cambiar de cuenta se invalida la versión de sesión y se limpia el texto
preparado. Las respuestas asíncronas del perfil y de compartir verifican la
cuenta, la versión de sesión y el cambio obligatorio de contraseña antes de
actualizar la interfaz. El formato de WhatsApp, las fórmulas y las políticas
de Supabase se conservan.

Las pruebas usan eventos ficticios y simulan el portapapeles y el menú nativo;
no se envían mensajes ni se accede a cuentas reales.

## 12. Consolidación de notas y retiro de avisos

La agenda utiliza únicamente el campo `notas`. Se eliminaron el campo de
avisos del formulario, las columnas de ambas tablas, los indicadores del
calendario y próximas fechas, el bloque de detalle, la búsqueda específica,
las animaciones y el indicador de estadísticas. Las notas se conservan y
siguen siendo buscables. Los cálculos, los controles de acceso y el formato
de WhatsApp no cambian.

**Instalación existente:** hacer un respaldo de la base de datos y ejecutar
las siguientes etapas en orden. No ejecutar el esquema completo hasta que
la nueva versión de la agenda esté desplegada.

1. En SQL Editor, ejecutar [01-consolidar-notas.sql](./supabase/maintenance/01-consolidar-notas.sql).
   Une las notas y los avisos sin sobrescribir texto existente: si ambos
   contienen información distinta, la separa por dos saltos de línea.
   Limpia los avisos migrados en la misma transacción; el esquema se mantiene.
   Confirmar el número de reservas migradas y que no queden avisos pendientes.
2. Publicar la nueva versión y verificar sus vistas, permisos y notas.
   Actualizar las pestañas abiertas de la agenda.
3. Ejecutar [02-retirar-avisos.sql](./supabase/maintenance/02-retirar-avisos.sql).
   Consolida cualquier aviso residual y elimina la columna en una sola
   transacción. No usa CASCADE; una dependencia inesperada aborta toda
   la transacción. Verificar que `columna_retirada` sea verdadera.

En una instalación nueva, `schema.sql` crea directamente la tabla sin
esa columna. En una instalación existente ya actualizada, la migración
incluida en el esquema es idempotente. El reloj y la espera de búsqueda
conservan sus temporizadores.

## 13. Utilidad acumulada por encargado

El perfil administrativo conserva el histórico de reservas creadas por la cuenta
y consulta por separado todas las reservas del grupo, paginadas y con los campos
financieros estrictamente necesarios. Se aplica la fórmula existente por reserva
y se acumula según el campo `encargado`, no según `created_by`.

El resumen distingue eventos pasados y proyección futura según la fecha y hora
de Colombia, muestra únicamente importes individuales por encargado y conserva las pérdidas y los ceros calculados. Los eventos sin encargado
o sin datos financieros suficientes se excluyen del desglose y de las sumas; solo
se informa el número de reservas excluidas. Como en la fórmula existente, los
gastos opcionales vacíos no se suman. Las diferencias de mayúsculas, espacios y
acentos tipográficos se agrupan; los apodos distintos no se fusionan.
La fecha pasada no equivale a confirmación de pago. Solo el administrador ve el
resumen individual de todos los encargados; se mantienen las políticas RLS existentes. No se necesitan cambios
en el esquema ni nuevos campos de Supabase.

## 14. Guardado atómico y datos obligatorios

Antes de publicar esta versión en una instalación existente, ejecutar únicamente
[03-guardado-atomico.sql](./supabase/maintenance/03-guardado-atomico.sql)
en SQL Editor. La migración instala la RPC y limita su ejecución a authenticated;
no actualiza ni elimina ninguna reserva. El esquema completo también incluye la función.

La RPC usa SECURITY INVOKER y las políticas RLS existentes; obtiene el propietario
de la reserva en PostgreSQL, no del cliente. Una sola llamada guarda la reserva
y sus detalles privados. Una excepción revierte ambas escrituras. No hay fallback
a escrituras separadas cuando falta la función o falla la transacción.

Son obligatorios fecha, hora, lugar, encargado, número de músicos (entero positivo),
pago por músico, transporte y pago de sonido (importes no negativos, 0 si no hay costo).
El sonido conserva su visibilidad privada. Notas, contacto, valor contratado,
abono, saldo y gastos extras son opcionales; se pueden completar más adelante.
Los registros históricos incompletos no se modifican; al editarlos deben completarse
los campos obligatorios. La migración conserva los permisos de escritura directa
para compatibilidad con la versión previa; las validaciones nuevas se aplican
al formulario y a la RPC, no al acceso directo histórico.

Después de la migración, publicar la rama y probar el formulario con datos básicos,
sin guardar reservas de prueba en producción. Las pruebas SQL de CI se ejecutan
sobre una base desechable con usuarios ficticios y verifican RLS y rollback.

## 15. Notas privadas

Las notas son opcionales y pertenecen a `event_private_details.notas`. Solo
el creador de la reserva y los administradores con sesión activa pueden leer,
agregar, modificar o vaciar su contenido. No forman parte de las consultas
públicas ni del mensaje compartido. Si la reserva histórica no tiene una
cuenta creadora, únicamente los administradores pueden gestionar su nota.

Antes de publicar esta versión en una instalación existente:

1. Exportar un respaldo CSV de `select id, notas from public.events where
   coalesce(notas, '') <> '';` y conservarlo de forma privada.
2. Ejecutar [04-notas-privadas.sql](./supabase/maintenance/04-notas-privadas.sql)
   en SQL Editor. Traslada el texto exacto, conserva otros detalles privados,
   verifica la copia, retira la columna pública e instala la nueva RPC en una
   sola transacción. No modifica la cantidad de reservas. Si hay textos
   contradictorios o dependencias inesperadas, se revierte todo.
3. Verificar con la consulta siguiente:

   ```sql
   select
     (select count(*) from public.events) as total_reservas,
     (select count(*) from public.event_private_details where notas <> '') as notas_privadas,
     not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'events' and column_name = 'notas'
     ) as columna_publica_retirada,
     not has_table_privilege('anon', 'public.event_private_details', 'SELECT') as acceso_anonimo_bloqueado;
   ```

4. Publicar la rama y recargar la agenda en todas las pestañas. Entre los pasos
   2 y 4, la versión anterior no puede consultar las reservas ni guardar notas.
   No intentar restaurar la columna pública ni volver a ejecutar la migración 03.
   La búsqueda, ambas tablas, el calendario y el detalle solo muestran notas
   autorizadas. Los datos ya descargados por clientes de versiones anteriores
   (o exportaciones previas) no pueden retirarse retroactivamente.

### Visibilidad de la columna NOTAS

Sin una sesión activa, la tabla principal y la histórica tienen nueve columnas:
no muestran encabezado, celdas ni espacio reservado para notas. La búsqueda
pública no incluye notas. Con sesión activa se muestran las diez columnas;
solo aparecen los textos que permiten las políticas RLS. No se requieren
cambios adicionales en Supabase.


## 16. Desactivar, reactivar y eliminar cuentas

En una instalación existente, aplicar únicamente [08-ciclo-usuarios.sql](./supabase/maintenance/08-ciclo-usuarios.sql) después de las migraciones 06 y 07. No cambia ninguna cuenta ni reserva al instalarse. Después, desplegar la función actualizada `admin-manage-users` y publicar la web.

- Desactivar usa el bloqueo de Auth y la política consultada en tiempo real para impedir el acceso con JWT previos. Reactivar restaura el inicio de sesión; se exige una sesión nueva respecto a la suspensión.
- Eliminar exige desactivar primero y confirmar escribiendo el correo. Usa la eliminación irreversible de Auth (soft deletion), que mantiene el UUID técnico necesario para las referencias de reservas y notas; no es una desactivación reversible. Solo elimina el acceso de la cuenta, no sus reservas ni su atribución histórica.
- La cuenta propia y las cuentas administradoras están protegidas en el servidor. El navegador nunca recibe una clave de servicio.
- `public.admin_user_audit` conserva el actor, objetivo, acción, fecha y resultado de las operaciones; solo es accesible desde el servidor o SQL Editor autorizado. Las copias diarias posteriores incluyen esa auditoría. Un registro pendiente impide operaciones simultáneas sobre la cuenta: si hay una interrupción, verificar su estado real en Authentication y conciliar el registro pendiente en SQL Editor antes de reintentar. No borrar el registro.
- El panel no ofrece las acciones si la migración 08 aún no está instalada. No es necesario volver a ejecutar las migraciones anteriores.

### Eventos aplazados y abonos pendientes

En instalaciones existentes aplica [09-eventos-aplazados.sql](./supabase/maintenance/09-eventos-aplazados.sql) después de las migraciones anteriores. En nuevas instalaciones ya está incluido en `schema.sql`.
Esta migración no elimina ni modifica datos de las reservas previas: permite fechas y horas nulas únicamente con el estado `aplazado` y conserva los abonos privados.
El guardado transaccional exige un abono positivo para aplazar, y registra los cambios de estado en el historial. Al reprogramar, se vuelve a validar la disponibilidad del horario.
El panel **Aplazados y abonos** usa `pending_deposits_by_manager()`: por encargado, total de abonos de eventos futuros más aplazados y subtotal de aplazados. No muestra un importe global. Los eventos pasados y en papelera no cuentan. Para horarios antiguos sin formato reconocido, un evento del día permanece pendiente hasta terminar el día. Los administradores ven todos los encargados y los usuarios únicamente los importes de las reservas que crearon. Las cantidades son abonos registrados, no un saldo bancario.

Para optimizar una instalación existente, aplica [10-abonos-por-encargado.sql](./supabase/maintenance/10-abonos-por-encargado.sql) después de la migración 09. No altera ninguna reserva ni su abono. Normaliza diferencias tipográficas del encargado, sin fusionar la ñ ni los apodos distintos. Los abonos positivos sin encargado se identifican como «Sin encargado» para facilitar su corrección. Si aún no se aplica la migración 10, el panel calcula el mismo desglose con una consulta paginada de abonos privados protegida por las políticas RLS existentes. No requiere modificar las reservas. La función anterior se conserva para compatibilidad; el panel nuevo consulta exclusivamente el desglose por encargado.


## Confirmación manual de realización

En instalaciones existentes, aplicar [10-confirmacion-realizacion.sql](./supabase/maintenance/10-confirmacion-realizacion.sql) antes de desplegar la interfaz. En nuevas instalaciones se incluye en `schema.sql`. La migración conserva las reservas históricas como realizadas, deja las futuras pendientes y exige confirmación manual para las nuevas. El creador o administrador puede confirmar o revertir desde los detalles después de la fecha y hora del evento; cada cambio usa revisión y auditoría. Reprogramar una reserva invalida su confirmación. Las vencidas sin confirmar se excluyen de las estadísticas de pagos realizados y proyecciones futuras.
