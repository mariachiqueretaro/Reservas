# Configuración de Supabase

La agenda ahora lee los eventos de `public.events` en Supabase. Google Sheets deja de ser la fuente activa; importa y verifica los eventos antes de usar la aplicación con datos reales.

## 1. Crear la tabla y políticas

En Supabase, abre **SQL Editor**, pega el contenido actualizado de [`supabase/schema.sql`](./supabase/schema.sql) y ejecútalo. Al actualizar una instalación existente, el script mueve los campos privados de `events` a `event_private_details`, elimina las columnas privadas de la tabla pública y conserva las reservas.

La agenda pública conserva acceso de lectura a los datos públicos. Los datos de contacto y cobro se guardan por separado y las políticas RLS permiten leerlos o editarlos únicamente a la cuenta que creó la reserva. Solo esa cuenta puede modificar o eliminar la reserva; las demás cuentas pueden consultar sus datos públicos. Los eventos antiguos sin creador registrado siguen mostrando sus datos públicos y no se pueden modificar ni eliminar desde la aplicación. Mantén desactivado el registro público y crea/invita usuarios desde el panel de Supabase.

## 2. Configurar el cliente

En **Project Settings → API** copia la Project URL y la clave pública (`publishable` o la clave heredada `anon`) en [`supabase-config.js`](./supabase-config.js).

Estas dos propiedades son públicas por diseño. Nunca pongas una `service_role` o una clave secreta en el navegador. La seguridad de escritura depende de las políticas RLS aplicadas por `schema.sql`.

## 3. Iniciar sesión

Crea usuarios en **Authentication → Users** o envía invitaciones. Usa el botón **Iniciar sesión** de la aplicación para entrar con correo y contraseña. El formulario de registro público no está habilitado.

Ejecuta primero el `schema.sql` actualizado en Supabase y confirma que terminó sin errores para poder publicar enseguida la versión que usa la tabla privada. Al retirar las columnas antiguas, la versión actual dejará de cargar eventos para usuarios autenticados hasta que se publique la nueva; la lectura pública seguirá funcionando. Hasta completar la migración, no invites otras cuentas: el esquema anterior permitía a cualquier usuario autenticado leer esos campos.
