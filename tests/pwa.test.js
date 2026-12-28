const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => readFileSync(path.join(root, file), 'utf8');

test('manifest scopes installation to the project and publishes valid icons', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.id, './');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.match(read('index.html'), /rel="manifest" href="manifest\.webmanifest"/);
  assert.match(read('index.html'), /rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/);
  for (const icon of [...manifest.icons, {src: 'icons/apple-touch-icon.png', sizes: '180x180'}]) {
    const data = readFileSync(path.join(root, icon.src));
    const size = Number(icon.sizes.split('x')[0]);
    assert.equal(data.toString('hex', 0, 8), '89504e470d0a1a0a');
    assert.equal(data.readUInt32BE(16), size);
    assert.equal(data.readUInt32BE(20), size);
  }
  const workflow = read('.github/workflows/deploy-pages.yml');
  assert.match(workflow, /cp .*manifest\.webmanifest sw\.js _site\//);
  assert.match(workflow, /cp -R icons _site\/icons/);
});

function workerFixture(offline = false) {
  const handlers = {};
  const calls = [];
  const context = vm.createContext({
    URL, Response,
    self: {
      registration: {scope: 'https://example.test/Reservas/'},
      addEventListener(type, fn) {handlers[type] = fn;}
    },
    fetch(request, options) {
      calls.push({request, options});
      return offline ? Promise.reject(Error('offline')) : Promise.resolve(new Response('fresh'));
    },
    get caches() {throw Error('PWA must not access Cache Storage');}
  });
  vm.runInContext(read('sw.js'), context);
  function request(url, mode = 'navigate', method = 'GET') {
    let response;
    handlers.fetch({request: {url, mode, method}, respondWith(value) {response = value;}});
    return response;
  }
  return {request, calls};
}

test('worker serves live navigation only and never intercepts data, writes, scripts or other projects', async () => {
  const {request, calls} = workerFixture();
  for (const [url, mode, method] of [
    ['https://project.supabase.co/rest/v1/events', 'cors', 'GET'],
    ['https://project.supabase.co/auth/v1/token', 'cors', 'POST'],
    ['https://example.test/Reservas/', 'navigate', 'POST'],
    ['https://example.test/Reservas/js/auth.js', 'no-cors', 'GET'],
    ['https://example.test/Reservas/other.html', 'navigate', 'GET'],
    ['https://example.test/Reservas2/', 'navigate', 'GET'],
    ['https://other.test/Reservas/', 'navigate', 'GET']
  ]) assert.equal(request(url, mode, method), undefined);
  assert.equal(calls.length, 0);
  for (const url of ['https://example.test/Reservas/', 'https://example.test/Reservas/index.html?fresh=1']) {
    assert.equal(await (await request(url)).text(), 'fresh');
  }
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.options.cache === 'no-store'));
});

test('offline navigation responds with a no-store page, not a previous reservation or session', async () => {
  const {request} = workerFixture(true);
  const response = await request('https://example.test/Reservas/?test=offline');
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.match(await response.text(), /Sin conexión a Internet/);
});

function installFixture({ios = false, standalone = false} = {}) {
  const listeners = new Map();
  const nodes = new Map();
  for (const id of ['pwaInstall', 'pwaInstallButton', 'pwaInstallStatus']) {
    nodes.set(id, {hidden: id !== 'pwaInstallButton', addEventListener(type, listener) {listeners.set(id + ':' + type, listener);}});
  }
  const registered = [];
  const displayMode = {matches: standalone, addEventListener(type, fn) {listeners.set(type, fn);}};
  vm.runInNewContext(read('js/pwa.js'), {
    navigator: {
      userAgent: ios ? 'iPhone' : 'Android',
      serviceWorker: {register(path, options) {registered.push({path, options}); return Promise.resolve();}}
    },
    document: {getElementById: id => nodes.get(id)},
    window: {isSecureContext: true, matchMedia: () => displayMode, addEventListener(type, fn) {listeners.set(type, fn);}},
    console
  });
  return {nodes, registered, listeners, displayMode};
}

test('PWA installation is optional, registers in its relative scope and hides after install', async () => {
  const {nodes, registered, listeners} = installFixture();
  const panel = nodes.get('pwaInstall');
  assert.equal(panel.hidden, true);
  assert.equal(registered[0].path, './sw.js');
  assert.equal(registered[0].options.scope, './');
  assert.equal(registered[0].options.updateViaCache, 'none');
  let prompted = 0, prevented = false;
  listeners.get('beforeinstallprompt')({
    preventDefault() {prevented = true;},
    async prompt() {prompted++;},
    userChoice: Promise.resolve({outcome: 'accepted'})
  });
  assert.ok(prevented);
  assert.equal(panel.hidden, false);
  await listeners.get('pwaInstallButton:click')();
  assert.equal(prompted, 1);
  listeners.get('appinstalled')();
  assert.equal(panel.hidden, true);
});
test('iOS manual instructions appear on request; standalone does not offer reinstallation', async () => {
  const {nodes, listeners} = installFixture({ios: true});
  assert.equal(nodes.get('pwaInstall').hidden, false);
  await listeners.get('pwaInstallButton:click')();
  assert.match(nodes.get('pwaInstallStatus').textContent, /Añadir a pantalla de inicio/);
  assert.equal(nodes.get('pwaInstallStatus').hidden, false);
  assert.equal(installFixture({ios: true, standalone: true}).nodes.get('pwaInstall').hidden, true);
});
