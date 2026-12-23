# Configuración de Supabase

La agenda ahora lee los eventos de `public.events` en Supabase. Google Sheets deja de ser la fuente activa; importa y verifica los eventos antes de usar la aplicación con datos reales.

## 1. Crear la tabla y políticas

Antes de ejecutar el esquema, crea en **Authentication → Users** la cuenta `mariachiqueretarooriente@gmail.com` si todavía no existe. En Supabase, abre **SQL Editor**, pega el contenido actualizado de [`supabase/schema.sql`](./supabase/schema.sql) y ejecútalo. El script asigna esa cuenta como administradora de reservas; si no encuentra la cuenta, se detiene con un error. Al actualizar una instalación existente, el script mueve los campos privados de `events` a `event_private_details`, elimina las columnas privadas de la tabla pública y conserva las reservas.

La agenda pública conserva acceso de lectura a los datos públicos. Cada creador puede gestionar sus reservas; la cuenta administradora puede gestionar todas las reservas y consultar sus datos privados. En el detalle de cada reserva, solo el administrador ve la cuenta creadora y las fechas de creación y actualización. Esa información se obtiene mediante una función SQL que solo permite consultas al administrador. Las demás cuentas solo pueden consultar los datos públicos. Los eventos antiguos sin creador registrado solo los puede gestionar la cuenta administradora. El rol está limitado a la agenda y no concede permisos de administración del proyecto Supabase.

## 2. Configurar el cliente

En **Project Settings → API** copia la Project URL y la clave pública (`publishable` o la clave heredada `anon`) en [`supabase-config.js`](./supabase-config.js).

Estas dos propiedades son públicas por diseño. Nunca pongas una `service_role` o una clave secreta en el navegador. La seguridad de escritura depende de las políticas RLS aplicadas por `schema.sql`.

## 3. Iniciar sesión

Crea usuarios en **Authentication → Users** o envía invitaciones. Usa el botón **Iniciar sesión** de la aplicación para entrar con correo y contraseña. El formulario de registro público no está habilitado. Para asignar otro administrador, agrega su UUID a `public.event_admins` desde SQL Editor; para revocarlo, elimina esa fila. Los usuarios autenticados no pueden cambiar esta tabla desde la aplicación.

Antes de publicar una versión que dependa de nuevas tablas o políticas, ejecuta el `schema.sql` actualizado en Supabase y confirma que terminó sin errores. El esquema es idempotente y aplica las políticas RLS que protegen las operaciones aunque se intenten fuera de la interfaz.

## 4. Invitar usuarios desde la aplicación

El botón **Invitar usuario** solo aparece para el administrador. Envía un enlace de invitación; la persona invitada crea su contraseña y obtiene una cuenta normal, sin permisos de administrador.

El envío usa una Edge Function protegida que verifica la sesión y el registro en `public.event_admins` antes de llamar a Supabase Auth. Nunca copies una clave `secret` o `service_role` al navegador. Despliega la función desde la raíz del proyecto con Supabase CLI:

```sh
supabase login
supabase functions deploy admin-invite-user --project-ref onudkvulykvjhavogpnm
```

Si no tienes Supabase CLI instalado, sigue la [guía oficial de instalación](https://supabase.com/docs/guides/local-development/cli/getting-started).

Configura **Authentication → URL Configuration → Site URL** con la URL publicada de la aplicación y habilita el envío de correos de Auth (SMTP) para que los enlaces de invitación lleguen correctamente. El despliegue de GitHub Pages no despliega esta Edge Function.
