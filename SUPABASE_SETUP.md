# Configuración de Supabase

La agenda ahora lee los eventos de `public.events` en Supabase. Google Sheets deja de ser la fuente activa; importa y verifica los eventos antes de usar la aplicación con datos reales.

## 1. Crear la tabla y políticas

En Supabase, abre **SQL Editor**, pega el contenido de [`supabase/schema.sql`](./supabase/schema.sql) y ejecútalo. Si la tabla ya existe, vuelve a ejecutar el script actualizado para agregar los campos privados y limitar la lectura pública a las columnas de la agenda. Los registros existentes se conservan.

La configuración permite leer la agenda sin iniciar sesión, pero requiere una sesión para insertar, editar o eliminar. Todos los usuarios autenticados tienen permiso de edición. Mantén desactivado el registro público y crea/invita usuarios desde el panel de Supabase.

## 2. Configurar el cliente

En **Project Settings → API** copia la Project URL y la clave pública (`publishable` o la clave heredada `anon`) en [`supabase-config.js`](./supabase-config.js).

Estas dos propiedades son públicas por diseño. Nunca pongas una `service_role` o una clave secreta en el navegador. La seguridad de escritura depende de las políticas RLS aplicadas por `schema.sql`.

## 3. Iniciar sesión

Crea usuarios en **Authentication → Users** o envía invitaciones. Usa el botón **Iniciar sesión** de la aplicación para entrar con correo y contraseña. El formulario de registro público no está habilitado.

Los datos de contacto y cobro solo se consultan con una sesión autenticada. Ejecuta primero el `schema.sql` actualizado en Supabase antes de publicar la versión de la aplicación que los utiliza.
