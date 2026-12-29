// Real local HTTP server: no production Supabase traffic, no credentials.
const {chromium, webkit} = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const type = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png'};

let navigationCount = 0;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (!url.pathname.startsWith('/Reservas/')) return res.writeHead(404).end();
  const file = url.pathname.slice('/Reservas/'.length) || 'index.html';
  if (file === 'supabase-config.js') return res.writeHead(200, {'Content-Type': 'text/javascript'})
    .end('window.SUPABASE_CONFIG = {};');
  if (file === 'test-api') return res.writeHead(200, {'Content-Type': 'application/json'})
    .end(JSON.stringify({method: req.method, live: true}));
  const full = path.resolve(root, file);
  if (!full.startsWith(root + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return res.writeHead(404).end();
  if (file === 'index.html') {
    navigationCount++;
    // A real connection failure, including requests initiated by the worker.
    if (url.searchParams.get('pwa') === 'offline') return req.socket.destroy();
  }
  const headers = {'Content-Type': type[path.extname(file)] || 'application/octet-stream'};
  // Block external traffic without Playwright routing, which can bypass workers.
  if (file === 'index.html') headers['Content-Security-Policy'] =
    "default-src 'self'; connect-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:";
  res.writeHead(200, headers);
  res.end(fs.readFileSync(full));
});

// Poll from Node instead of injecting waitForFunction's eval-based predicate into the CSP page.
async function waitForWorker(page, predicate, timeout = 10000) {
  const deadline = Date.now() + timeout;
  do {
    if (await page.evaluate(predicate)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < deadline);
  throw new Error('Service worker did not reach the expected state within the timeout.');
}

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/Reservas/';
  const isWebKit = process.env.LAYOUT_ENGINE === 'webkit';
  const engine = isWebKit ? webkit : chromium;
  const options = isWebKit ? {} : process.env.SYSTEM_CHROME ? {channel: 'chrome'} :
    process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {};
  let browser;
  try {
    browser = await engine.launch(options);
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(url);
    // The active worker can still be activating. Wait for both completed
    // activation and clients.claim() to control this document before navigating.
    await waitForWorker(page, async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return registration?.active?.state === 'activated' &&
        navigator.serviceWorker.controller?.state === 'activated';
    });
    const reg = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return {scope: registration.scope, updateViaCache: registration.updateViaCache};
    });
    assert.equal(reg.scope, url);
    assert.equal(reg.updateViaCache, 'none');
    const before = navigationCount;
    // Exercise a normal page-initiated navigation, not devtools reload.
    await Promise.all([
      page.waitForURL(url + '?pwa=controlled', {waitUntil: 'load'}),
      page.evaluate(target => {window.location.assign(target);}, url + '?pwa=controlled')
    ]);
    await waitForWorker(page, () => navigator.serviceWorker.controller !== null);
    assert.ok(navigationCount > before);
    assert.equal(await page.title(), 'Mariachi - Agenda de Reservas');
    const manifest = await page.evaluate(async () => {
      const manifestURL = document.querySelector('link[rel="manifest"]').href;
      const data = await (await fetch(manifestURL)).json();
      return {data, absoluteScope: new URL(data.scope, manifestURL).href};
    });
    assert.equal(manifest.absoluteScope, url);
    assert.equal(manifest.data.display, 'standalone');
    for (const icon of manifest.data.icons) {
      const response = await context.request.get(new URL(icon.src, url).href);
      assert.equal(response.status(), 200);
    }
    assert.deepEqual(await page.evaluate(() => caches.keys()), []);
    assert.deepEqual(await page.evaluate(async () => (await fetch('test-api', {method: 'POST'})).json()), {method: 'POST', live: true});

    // Test the native-prompt integration without requiring actual OS installation.
    await page.evaluate(() => {
      window.promptInvocations = 0;
      const event = new Event('beforeinstallprompt', {cancelable: true});
      event.prompt = async () => {window.promptInvocations++;};
      event.userChoice = Promise.resolve({outcome: 'accepted'});
      window.dispatchEvent(event);
      const button = document.getElementById('pwaInstallButton');
      if (document.getElementById('pwaInstall').hidden) throw Error('Install button hidden');
      button.click();
    });
    assert.equal(await page.evaluate(() => window.promptInvocations), 1);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    assert.equal(await page.locator('#pwaInstall').isVisible(), false);

    if (!isWebKit) {
      // Test an actual server-side transport failure rather than page-level offline emulation.
      // The failing endpoint cannot serve an HTML response. Seeing our specific
      // offline document therefore verifies the worker, independent of CDP's
      // occasionally inconsistent fromServiceWorker network metadata.
      await Promise.all([
        page.waitForURL(url + '?pwa=offline', {waitUntil: 'load'}),
        page.evaluate(target => {window.location.assign(target);}, url + '?pwa=offline')
      ]);
      assert.equal(await page.title(), 'Reservas sin conexión');
      assert.match(await page.locator('h1').textContent(), /Sin conexión/);
      assert.equal(await page.locator('#tableBody').count(), 0);
      await page.goto(url + '?pwa=reconnected');
      assert.equal(await page.title(), 'Mariachi - Agenda de Reservas');
      assert.deepEqual(await page.evaluate(() => caches.keys()), []);
    }
    await context.close();

    // Verify iPhone guidance and the standalone condition in a separate context.
    const ios = await browser.newContext({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1',
      viewport: {width: 320, height: 700}, isMobile: true, hasTouch: true,
      serviceWorkers: 'block'
    });
    await ios.route('**/*', route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const phone = await ios.newPage();
    await phone.goto(url);
    await phone.getByRole('button', {name: 'Instalar aplicación'}).click();
    assert.match(await phone.locator('#pwaInstallStatus').textContent(), /Añadir a pantalla de inicio/);
    const fits = await phone.locator('#pwaInstall').evaluate(el => el.getBoundingClientRect().right <= document.documentElement.clientWidth);
    assert.ok(fits);
    await phone.addInitScript(() => Object.defineProperty(navigator, 'standalone', {value: true, configurable: true}));
    await phone.reload();
    assert.equal(await phone.locator('#pwaInstall').isVisible(), false);
    await ios.close();
    console.log('PWA manifest, scoped worker, live requests, install controls and standalone mode: OK (' + (isWebKit ? 'WebKit' : 'Chromium') + ')');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
run().catch(error => {console.error(error); process.exitCode = 1;});
