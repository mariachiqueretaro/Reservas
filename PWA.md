# Reservas como aplicación instalable

La PWA usa el mismo sitio de GitHub Pages, las mismas cuentas y Supabase. No
requiere una base de datos, un backend ni un proyecto móvil adicional.

- Android (Chrome): abre la agenda y pulsa «Instalar aplicación» cuando el
  navegador lo permita, o usa su menú de instalación.
- iPhone (Safari): Compartir → Añadir a pantalla de inicio → Abrir como app web
  (si aparece) → Añadir. El botón de la agenda ofrece estas instrucciones.
- Si ya está instalada, no se muestra el botón dentro de la aplicación.
- La sesión de Safari y de la PWA puede ser independiente según el sistema; si
  se solicita, inicia sesión con la misma cuenta.

## Conexión, seguridad y actualizaciones

Se requiere Internet para acceder a las reservas. El Service Worker intercepta
exclusivamente la navegación GET a la raíz de su propio ámbito o index.html:
solicita la página a la red y, si falla la conexión, muestra un aviso sin datos.
No usa Cache Storage, no almacena respuestas de Supabase, ni autenticación,
notas o utilidades, no intercepta otras peticiones y no encola escrituras.
No modifica el mecanismo de sesión existente de Supabase.

Las rutas del manifiesto y los iconos son relativas para funcionar bajo
/Reservas/ y en entornos de prueba. GitHub Pages debe publicar también
manifest.webmanifest, sw.js, icons/ y los módulos js/ y css/.
El navegador comprueba cambios del worker con updateViaCache: none. No se
fuerza una recarga ni se interrumpe una edición en curso. Las revisiones
posteriores de HTML, CSS y JavaScript conservan su mecanismo actual de
versionado de recursos y deben incrementar sus parámetros cuando cambien.

## Validación

Ejecutar `node --test tests/*.test.js` y, con Playwright instalado,
`node tests/pwa-browser.cjs` (Chromium) y
`LAYOUT_ENGINE=webkit node tests/pwa-browser.cjs`.
Las pruebas usan un servidor local y no acceden a la base de datos real.
Comprobar también la instalación desde un iPhone y un Android físicos después
del despliegue.
