// Reservas PWA, v1. Política: siempre online, sin Cache Storage ni datos privados.
// Las actualizaciones siguen el ciclo de vida del navegador y no fuerzan recargas.
const scope = new URL(self.registration.scope);
const offlinePage = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#f5f7fa">
<title>Reservas sin conexión</title>
<style>
  body{margin:0;padding:24px;background:#f5f7fa;color:#2c3e50;font:16px/1.6 system-ui,sans-serif}
  main{max-width:440px;margin:12vh auto;padding:24px;border-radius:12px;background:#fff;border-top:4px solid #1976d2}
  h1{font-size:1.35rem;margin:0 0 12px}
</style>
</head>
<body><main><h1>Sin conexión a Internet</h1>
<p>Conéctate a Internet para consultar o modificar tus reservas.</p>
<p>Cuando recuperes la conexión, recarga la página o vuelve a abrir la aplicación.</p>
</main></body></html>`;

// Al activarse normalmente puede controlar la pestaña actual sin recargarla.
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  // No interceptar scripts, autenticación, API, CDN ni otras rutas del mismo dominio.
  if (url.origin !== scope.origin ||
      (url.pathname !== scope.pathname && url.pathname !== scope.pathname + 'index.html')) return;

  event.respondWith(fetch(request, {cache: 'no-store'}).catch(() => new Response(offlinePage, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
    }
  })));
});
