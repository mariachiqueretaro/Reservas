// Browser-only layout checks. All data and authentication are synthetic; no Supabase requests are sent.
// npm install --no-save --package-lock=false playwright@1.51.1
// npx playwright install chromium webkit && node tests/mobile-layout.cjs
const {chromium, webkit} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const longName = 'EncargadoConUnNombreExtraordinariamenteLargoDePrueba';
const example = {
  realizado: false, fecha: '2030-05-20', dia: 'lunes', hora: '19:00:00',
  lugar: 'Salón de eventos de prueba en una dirección muy larga',
  encargado: longName, pago: 70000, pago_musico: 70000, num_musicos: 5,
  trans_pago: 30000,
  created_by: 'admin', event_private_details: {
    notas: 'Nota de prueba '.repeat(12),
    valor_evento: 650000, pago_sonido: 0, gasto_extra: 0,
    cliente_contacto: 'Cliente ficticio', abono_cliente: 100000, valor_cobrar_cliente: 550000
  }
};
const rows = [
  ...Array.from({length: 6}, (_, i) => ({...example, id: 'future-' + i, hora: '1' + (i + 3) + ':00:00'})),
  {...example, id: 'completed', realizado: true, fecha: '2030-05-02', encargado: 'Ana'},
  {...example, id: 'incomplete', realizado: true, fecha: '2030-05-03', encargado: 'Incompleto', event_private_details: []},
  {...example, id: 'prior-month', realizado: true, fecha: '2030-04-25', encargado: 'Ana'},
  {...example, id: 'next-month', fecha: '2030-06-01'},
  {...example, id: 'prior-year', realizado: true, fecha: '2029-12-31', encargado: 'Ana'},
  {...example, id: 'next-year', fecha: '2031-01-01',
    event_private_details: {...example.event_private_details, valor_evento: null}}
];
const mock = `
export function createClient() {
  const rows = ${JSON.stringify(rows)};
  const postponed = {...rows[0], id:'postponed-fixture', revision:1, fecha:null, dia:null, hora:null, aplazado:true, lugar:'Reserva aplazada de prueba'};
  let session = null, listener = () => {}, passwordReset = false;
  return {
    auth: {
      getSession: async () => ({data: {session}, error: null}),
      onAuthStateChange(fn) { listener = fn; return {data: {subscription: {unsubscribe(){}}}}; },
      async signInWithPassword({email}) {
        const user = {id: 'admin', email, app_metadata: {}};
        session = {user}; listener('SIGNED_IN', session);
        return {data: {user, session}, error: null};
      },
      async signOut() {session = null; listener('SIGNED_OUT', null); return {error: null};}
    },
    functions: {async invoke(name, {body}) {
      if (name !== 'admin-manage-users' || session?.user.id !== 'admin') return {error: new Error('No autorizado')};
      if (body.action === 'list') return {data: {users: [
        {id:'admin', email:'admin@example.test', isAdmin:true, isSelf:true, canReset:false},
        {id:'member', email:'usuario-con-correo-extraordinariamente-largo@example.test', isAdmin:false, isSelf:false, canReset:true, mustChangePassword:passwordReset}
      ], hasNext:false}};
      if (body.action === 'reset' && body.userId === 'member') {passwordReset = true; return {data:{reset:true}};}
      return {error: new Error('Solicitud inválida')};
    }},
    from(table) {
      let selection = '', selected = rows, start = 0, end = rows.length;
      const q = {
        select(s) {selection = s; return q;},
        eq(key, value) {if (table === 'events' && (key === 'aplazado' && value === true || key === 'id' && value === postponed.id)) selected = [postponed]; else selected = selected.filter(row => row[key] === value); return q;},
        gte(key, value) {selected = selected.filter(row => row[key] >= value); return q;},
        lt(key, value) {selected = selected.filter(row => row[key] < value); return q;},
        order() {return q;},
        limit(n) {end = n; return q;},
        range(from, to) {start = from; end = to + 1; return q;},
        maybeSingle: async () => ({data: table === 'events' ? selected[0] : {user_id: 'admin'}, error: null}),
        then(resolve, reject) {
          const privateColumns = selection.split('event_private_details(')[1]?.split(')')[0].split(',') || [];
          const data = selected.slice(start, end).map(row => Object.fromEntries(
            Object.entries(row).filter(([key]) => selection.split(',').includes(key) ||
              (key === 'event_private_details' && privateColumns.length > 0))
              .map(([key,value]) => {
                if (key !== 'event_private_details') return [key,value];
                if (!session || (session.user.id !== 'admin' && row.created_by !== session.user.id)) return [key, null];
                const project = detail => Object.fromEntries(Object.entries(detail || {}).filter(([field]) => privateColumns.includes(field)));
                return [key, Array.isArray(value) ? value.map(project) : value == null ? null : project(value)];
              })
          ));
          return Promise.resolve({data, error: null}).then(resolve, reject);
        }
      };
      return q;
    },
    rpc: async (name) => ({data: name === 'pending_deposits_by_manager' ? [{encargado: 'Ana',total_pendiente:250000,total_aplazado:0,cantidad_aplazados:0},{encargado: postponed.encargado,total_pendiente:400000,total_aplazado:100000,cantidad_aplazados:1}] : name === 'reservation_months' ? [...new Set(rows.map(row => row.fecha.slice(0, 7) + '-01'))].sort() : [], error: null})
  };
}
`;

const layoutFailures = [];
async function assertLayout(page, label) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const result = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const selectors = [
      '.account-menu nav', '.header-actions', '.search-control', '.tabs-nav', '.calendar-grid', '.stats-metrics-grid', '.stats-analysis-grid',
      '.stats-indicators-grid', '.weekly-earnings-row', '.profile-utility-grid', '.profile-utility-period', '.profile-utility-period > summary', '.deposit-manager', '.profile-utility-year-filter', '#profileUtilityYear',
      '.form-grid', '.modal-body', '.table-responsive', '.admin-users-panel', '.admin-user-card'
    ];
    const outside = [];
    for (const element of document.querySelectorAll(selectors.join(','))) {
      if (!element.getClientRects().length || !element.clientWidth) continue;
      const box = element.getBoundingClientRect();
      if (box.left < -2 || box.right > width + 2 ||
          (!element.matches('.table-responsive') && !(element.matches('.tabs-nav') && width > 600) && element.scrollWidth > element.clientWidth + 2)) {
        outside.push({class: element.className, client: element.clientWidth, scroll: element.scrollWidth,
          left: Math.round(box.left), right: Math.round(box.right)});
      }
    }
    const overflow = [...document.querySelectorAll('body *')].filter(el => {
      if (!el.getClientRects().length || el.closest('.table-responsive table') ||
          (el.closest('.tabs-nav') && width > 600)) return false;
      const r = el.getBoundingClientRect();
      return r.right > width + 2 || r.left < -2;
    }).slice(0, 20).map(el => ({tag: el.tagName, id: el.id, class: String(el.className), right: Math.round(el.getBoundingClientRect().right)}));
    return {width, scroll: document.documentElement.scrollWidth, outside, overflow};
  });
  if (result.scroll > result.width + 2 || result.outside.length) {
    const message = label + ': overflow ' + JSON.stringify(result);
    layoutFailures.push(message);
    console.error(message);
  }
}

async function run(engine, name) {
  const browser = await engine.launch(name === 'Chromium' && process.env.SYSTEM_CHROME ? {channel: 'chrome'} : {});
  try {
    const page = await browser.newPage({
      viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, serviceWorkers: 'block',
      deviceScaleFactor: 1, timezoneId: name === 'Chromium' ? 'UTC' : 'America/Bogota', reducedMotion: 'reduce'
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(7000);
    await page.addInitScript(() => {
      const RealDate = Date;
      const now = RealDate.parse('2030-05-16T00:00:00Z');
      window.Date = class extends RealDate {
        constructor(...args) {super(...(args.length ? args : [now]));}
        static now() {return now;}
      };
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'esm.sh') {
        return route.fulfill({contentType: 'text/javascript', headers: {'access-control-allow-origin': '*'}, body: mock});
      }
      if (url.hostname !== 'reservas.test') return route.abort();
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (file === 'supabase-config.js') return route.fulfill({
        contentType: 'text/javascript',
        body: "window.SUPABASE_CONFIG={url:'https://mock.example.test',anonKey:'test-publishable'};"
      });
      const full = path.resolve(root, file);
      if (!full.startsWith(root + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) return route.fulfill({status: 404});
      const mime = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html';
      return route.fulfill({contentType: mime, body: fs.readFileSync(full)});
    });
    await page.goto('https://reservas.test/');
    const auth = text => page.waitForFunction(text => document.querySelector('#authStatus').textContent.includes(text), text);
    const tab = async name => {
      await page.locator('#tabsNav').getByRole('button', {name}).click();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const close = () => page.locator('#modalClose').click();
    const row = page.locator('#tableBody tr[onclick]').first();
    await auth('Solo lectura');
    for (const id of ['addEventButton', 'shareAgendaButton', 'shareStatus']) {
      assert.equal(await page.locator('#' + id).isVisible(), false, id);
    }
    assert.equal(await page.locator('#accountMenu').isVisible(), false);
    await row.waitFor();
    assert(await page.locator('#addEventButton').isDisabled());
    const assertPublicColumns = async () => {
      assert.equal(await page.locator('#eventsTable thead th:visible').count(), 9);
      assert.equal(await row.locator('td').count(), 9);
      assert.equal(await page.locator('#reservationNotesHeader').isVisible(), false);
      assert.equal(await page.locator('#reservationNotesCol').evaluate(el => getComputedStyle(el).display), 'none');
      assert.equal(await page.locator('#searchInput').getAttribute('aria-label'), 'Buscar por fecha, lugar o encargado');
      await tab(/Histórico/);
      assert.equal(await page.locator('.historico-table thead th').count(), 9);
      assert.equal(await page.locator('.historico-table tbody tr').first().locator('td').count(), 9);
      assert.equal(await page.locator('.historico-table thead').getByText('NOTAS', {exact:true}).count(),0);
      await tab(/Tabla/);
      await row.waitFor();
    };
    await assertPublicColumns();
    await row.locator('td').first().click();
    assert.equal(await page.locator('.modal-notes').count(), 0);
    await close();
    await assertLayout(page, name + ' public');
    await page.locator('#loginButton').click();
    await page.locator('#loginForm').waitFor();
    await assertLayout(page, name + ' login');
    await page.locator('#loginForm [name="email"]').fill('admin@example.test');
    await page.locator('#loginForm [name="password"]').fill('test-password');
    await page.locator('#loginForm [type="submit"]').click();
    await auth('Administrador');
    for (const id of ['addEventButton', 'shareAgendaButton']) {
      assert.equal(await page.locator('#' + id).isVisible(), true, id);
    }
    await row.waitFor();

    const toggle = page.locator('#accountMenu summary');
    const panel = page.locator('#accountMenu nav');
    const chooseAccountAction = async id => {
      await toggle.click();
      await page.locator(id).click();
      assert.equal(await panel.isVisible(), false);
    };
    for (const width of [320, 360, 390, 430, 600, 768, 1024, 1280]) {
      await page.setViewportSize({width, height: 844});
      const check = view => assertLayout(page, name + ' ' + width + 'px ' + view);
      await tab(/Tabla/);
      await row.waitFor();
      await check('tabla');
      await toggle.click();
      await check('menú de cuenta');
      await page.keyboard.press('Escape');
      assert.equal(await panel.isVisible(), false);
      await toggle.click();
      await page.locator('h1').click();
      assert.equal(await panel.isVisible(), false);
      assert.equal(await page.locator('#eventsTable thead th').count(), 10);
      const tableRows = page.locator('#tableBody tr[onclick]');
      const invalidTableRows = await tableRows.evaluateAll(rows => rows.flatMap(row => {
        const cells = [...row.cells];
        const heights = cells.map(cell => cell.getBoundingClientRect().height);
        const invalid = cells.length !== 10 ||
          cells.some(cell => getComputedStyle(cell).whiteSpace !== 'nowrap') ||
          cells.some(cell => Math.abs(cell.getBoundingClientRect().top - cells[0].getBoundingClientRect().top) > 1) ||
          row.getBoundingClientRect().height > 44 ||
          getComputedStyle(row.querySelector('.badge-person')).whiteSpace !== 'nowrap';
        return invalid ? [{cellCount: cells.length, heights, height: row.getBoundingClientRect().height}] : [];
      }));
      assert.deepEqual(invalidTableRows, [], name + ' ' + width + 'px: main table must stay on one line');
      assert.equal(await row.locator('td').nth(3).getAttribute('title'), example.lugar);
      assert.equal(await row.locator('td').nth(4).getAttribute('title'), longName);
      assert.equal(await row.locator('td').nth(5).getAttribute('title'), example.event_private_details.notas);
      assert.equal(await row.locator('.table-date').innerText(), '20/05');
      assert.equal(await row.locator('td').nth(2).innerText(), '1:00 PM');
      if (width <= 600) {
        assert(await page.locator('#reservationsScrollHint').isVisible());
        assert(await page.locator('#tab-tabla .table-responsive').evaluate(el => el.scrollWidth > el.clientWidth));
      }
      await row.locator('td').first().click();
      await page.locator('#eventModal.active').waitFor();
      await check('detalle');
      assert((await page.locator('#modalBody').innerText()).includes(longName));
      assert((await page.locator('#modalBody').innerText()).includes(example.lugar));
      assert.match(await page.locator('.modal-date-time').innerText(), /1:00 PM/);
      const utilityRow = page.locator('.event-utility-row');
      assert.equal(await utilityRow.locator('.modal-label').innerText(), 'UTILIDAD PROYECTADA DEL ENCARGADO · ' + longName.toUpperCase());
      assert.equal(await utilityRow.locator('.modal-value').innerText(),
        await page.evaluate(() => formatMoney(270000)));
      if (width === 390) {
        await page.locator('[data-action="edit-event"]').click();
        await page.locator('#eventForm').waitFor();
        assert.equal(await page.locator('#eventForm [name="hora"]').inputValue(), '13:00');
        assert.equal(await page.locator('#eventForm [name="avisos"]').count(), 0);
      }
      await close();
      await tab(/Lista/);
      await page.locator('#listaView:not(.loading)').waitFor();
      await check('lista');
      await tab(/Calendario/);
      const day = page.locator('.calendar-day[data-day="20"]');
      await day.waitFor();
      assert.equal(await page.locator('.calendar-day.today').getAttribute('data-day'), '15');
      await check('calendario');
      await day.click();
      await page.locator('.calendar-event-card').first().waitFor();
      assert.equal(await page.locator('.calendar-event-card').count(), 6);
      await check('eventos del día');
      await close();
      await tab(/Estadísticas/);
      await page.locator('.stats-metrics-grid').first().waitFor();
      await check('estadísticas');
      await tab(/Histórico/);
      await page.locator('.historico-table').waitFor();
      assert.equal(await page.locator('.historico-table thead th').count(), 10);
      await check('histórico');
      for (const id of ['statsDetails', 'upcomingSection']) {
        const details = page.locator('#' + id);
        if (await details.isVisible()) {
          if (!(await details.evaluate(el => el.open))) await details.locator('summary').click();
          await check(id);
          if (id === 'upcomingSection') {
            const events = details.locator('.upcoming-event');
            assert.equal(await events.count(), 6);
            const invalidRows = await events.evaluateAll(rows => rows.flatMap(row => {
              const fields = Array.from(row.children).map(el => {
                const rect = el.getBoundingClientRect();
                return {class: el.className, left: rect.left, right: rect.right,
                  center: rect.top + rect.height / 2, width: rect.width};
              });
              const bounds = row.getBoundingClientRect();
              const invalid = fields.length !== 3 ||
                fields.some(field => field.width <= 0 || field.left < bounds.left - 2 || field.right > bounds.right + 2) ||
                fields.some((field, i) => i > 0 && (field.left < fields[i - 1].right - 2 ||
                  Math.abs(field.center - fields[0].center) > 2)) ||
                row.scrollWidth > row.clientWidth + 2 ||
                getComputedStyle(row.querySelector('.upcoming-place')).whiteSpace !== 'nowrap' ||
                getComputedStyle(row.querySelector('.badge-person')).whiteSpace !== 'nowrap';
              return invalid ? [{fields, width: bounds.width, scrollWidth: row.scrollWidth}] : [];
            }));
            assert.deepEqual(invalidRows, [], name + ' ' + width + 'px: upcoming events must occupy one row');
            assert.equal(await events.first().locator('.badge-person').getAttribute('title'), longName);
            await events.first().click();
            await page.locator('#eventModal.active').waitFor();
            assert((await page.locator('#modalBody').innerText()).includes(longName));
            await close();
          }
          await details.locator('summary').click();
        }
      }
      await chooseAccountAction('#profileButton');
      const currentPeriod = page.locator('[data-utility-period="2030-05"]');
      await currentPeriod.locator('.profile-utility-manager').first().waitFor();
      const selector = page.locator('#profileUtilityYear');
      assert.equal(await selector.inputValue(), '2030');
      assert.deepEqual(await selector.locator('option').evaluateAll(options => options.map(option => option.value)),
        ['2031','2030','2029','all']);
      assert.equal(await currentPeriod.locator('.profile-utility-manager').count(), 2);
      assert.deepEqual(await page.locator('.profile-utility-period').evaluateAll(periods =>
        periods.map(period => [period.dataset.utilityPeriod, period.open])),
        [['2030-06',false],['2030-05',true],['2030-04',false],['year-2030',false]]);
      assert(!(await page.locator('.profile-utility').innerText()).includes('Incompleto'));
      const formatUtility = value => page.evaluate(value => formatMoney(value), value);
      const manager = (period, encargado) => period.locator('.profile-utility-manager').filter({
        has: page.getByText(encargado,{exact:true})
      });
      const amount = (period, encargado, kind) => manager(period, encargado).locator('[data-utility-kind="'+kind+'"] strong');
      assert.equal(await page.locator('.profile-utility-period-total,.profile-utility-period-projection,.profile-utility-period-amounts,.profile-utility-period-body > .profile-utility-grid').count(),0);
      assert.equal(await amount(currentPeriod,'Ana','realized').textContent(),await formatUtility(270000));
      assert.equal(await amount(currentPeriod,'Ana','projected').count(),0);
      assert.equal(await amount(currentPeriod,longName,'projected').textContent(),await formatUtility(1620000));
      assert.equal(await amount(currentPeriod,longName,'realized').count(),0);
      assert.equal(await amount(page.locator('[data-utility-period="2030-06"]'),longName,'projected').textContent(),await formatUtility(270000));
      assert.equal(await amount(page.locator('[data-utility-period="year-2030"]'),'Ana','realized').textContent(),await formatUtility(540000));
      assert.equal(await amount(page.locator('[data-utility-period="year-2030"]'),longName,'projected').textContent(),await formatUtility(1890000));
      await check('perfil y utilidades');
      const history = page.locator('.profile-history');
      await history.locator('summary').click();
      const historyText = await history.innerText();
      assert.match(historyText, /7:00 PM/);
      assert.doesNotMatch(historyText, /7:00 AM/);
      await history.locator('summary').click();
      for (const key of ['2030-04','2030-06','year-2030']) {
        const period = page.locator('[data-utility-period="' + key + '"]');
        await period.locator('summary').click();
        await period.locator('.profile-utility-manager').first().waitFor();
        assert.equal(await period.locator('.profile-utility-manager').count(), key === 'year-2030' ? 2 : 1);
        await check('utilidades ' + key);
        await period.locator('summary').click();
      }
      for (const [year, month] of [['2029','2029-12'],['2031','2031-01']]) {
        await selector.selectOption(year);
        assert.deepEqual(await page.locator('.profile-utility-period').evaluateAll(periods =>
          periods.map(period => [period.dataset.utilityPeriod, period.open])), [[month,true],['year-' + year,false]]);
        if (year === '2031') {
          const futureAnnual = page.locator('[data-utility-period="year-2031"]');
          assert.equal(await amount(futureAnnual,longName,'realized').count(),0);
          assert.equal(await amount(futureAnnual,longName,'projected').textContent(),await formatUtility(270000));
        }
        await check('utilidades del año ' + year);
      }
      await selector.selectOption('all');
      assert.deepEqual(await page.locator('.profile-utility-period').evaluateAll(periods =>
        periods.map(period => period.dataset.utilityPeriod)),
        ['2031-01','2030-06','2030-05','2030-04','2029-12','all']);
      await check('utilidades de todos los años');
      const all = page.locator('[data-utility-period="all"]');
      assert.equal(await amount(all,'Ana','realized').textContent(),await formatUtility(810000));
      assert.equal(await amount(all,longName,'projected').textContent(),await formatUtility(2160000));
      await selector.selectOption('2030');
      assert(await currentPeriod.evaluate(period => period.open));
      await close();
      await chooseAccountAction('#inviteUserButton');
      const userCards = page.locator('.admin-user-card');
      await userCards.first().waitFor();
      assert.equal(await userCards.count(), 2);
      assert.equal(await userCards.first().locator('[data-admin-reset]').count(), 0);
      await check('usuarios');
      await userCards.nth(1).locator('[data-admin-reset]').click();
      await page.locator('#resetUserForm').waitFor();
      await check('restablecer contraseña');
      if (width === 390) {
        await page.locator('#resetUserForm [name="temporaryPassword"]').fill('temporary-test-password');
        await page.locator('#resetUserForm [name="confirmTemporaryPassword"]').fill('temporary-test-password');
        await page.locator('#resetUserForm [type="submit"]').click();
        await userCards.nth(1).getByText('Cambio de contraseña pendiente').waitFor();
        assert.equal(await page.locator('#resetUserForm').count(), 0);
      }
      await close();
      await page.locator('#addEventButton').click();
      await page.locator('#eventForm').waitFor();
      for (const name of ['fecha','hora','lugar','encargado','pagoMusico','numMusicos','transPago','pagoSonido']) {
        assert.equal(await page.locator(`#eventForm [name="${name}"]`).evaluate(el => el.required), true);
      }
      for (const name of ['notas','clienteContacto','valorEvento','abonoCliente','valorCobrarCliente','gastoExtra']) {
        assert.equal(await page.locator(`#eventForm [name="${name}"]`).evaluate(el => el.required), false);
      }
      assert.equal(await page.locator('#eventForm [name="numMusicos"]').getAttribute('min'), '1');
      const transport = page.locator('[name=transPago]');
      const sound = page.locator('[name=pagoSonido]');
      assert.equal(await transport.inputValue(), '70000');
      assert.equal(await sound.inputValue(), '20000');
      await page.locator('[name=numMusicos]').fill('5');
      const expenses = page.locator('#eventExpenses');
      assert.equal(await expenses.textContent(), await formatUtility(440000));
      await transport.fill('15000');
      await sound.fill('0');
      assert.equal(await expenses.textContent(), await formatUtility(365000));
      const price = page.locator('[name=valorEvento]');
      const deposit = page.locator('[name=abonoCliente]');
      const balance = page.locator('[name=valorCobrarCliente]');
      await price.fill('800000');
      await deposit.fill('200000');
      assert.equal(await balance.inputValue(), '600000');
      assert.equal(await balance.isEditable(), false);
      await price.fill('900000');
      assert.equal(await balance.inputValue(), '700000');
      await deposit.fill('900000');
      assert.equal(await balance.inputValue(), '0');
      await deposit.fill('');
      assert.equal(await balance.inputValue(), '');
      assert.equal(await balance.isEditable(), true);
      await deposit.fill('100000');
      await check('formulario');
      await page.locator('[name=aplazado]').check();
      assert.equal(await page.locator('[name=fecha]').isVisible(),false);
      assert.equal(await page.locator('[name=hora]').isVisible(),false);
      assert.equal(await page.locator('[name=abonoCliente]').evaluate(el => el.required),true);
      assert.equal(await balance.inputValue(), '800000');
      await check('formulario de aplazados');
      await page.locator('[name=aplazado]').uncheck();
      assert.equal(await page.locator('[name=fecha]').isVisible(),true);
      await close();
      await chooseAccountAction('#postponedButton');
      await page.locator('.postponed-card').waitFor();
      assert.equal(await page.locator('.deposit-manager').count(),2);
      assert.equal(await page.locator('.deposit-summary .profile-summary-card').count(),4);
      const ana = page.locator('.deposit-manager').filter({has:page.getByText('Ana',{exact:true})});
      const otherDeposits = page.locator('.deposit-manager').filter({has:page.getByText(longName,{exact:true})});
      assert.equal(await ana.locator('[data-deposit-kind=pending] strong').innerText(),await formatUtility(250000));
      assert.equal(await otherDeposits.locator('[data-deposit-kind=postponed] strong').innerText(),await formatUtility(100000));
      assert(!(await page.locator('[data-deposit-summary]').innerText()).includes(await formatUtility(650000)));
      await check('aplazados y abonos');
      await page.locator('[data-postponed-index]').click();
      await page.locator('.postponed-date').waitFor();
      await check('detalle aplazado');
      await page.locator('[data-action=reschedule-event]').click();
      await page.locator('#eventForm').waitFor();
      assert.equal(await page.locator('[name=aplazado]').isChecked(),false);
      assert.equal(await page.locator('[name=abonoCliente]').inputValue(),'100000');
      assert.equal(await page.locator('[name=fecha]').isVisible(),true);
      assert.equal(await transport.inputValue(), '30000');
      assert.equal(await sound.inputValue(), '0');
      assert.equal(await balance.inputValue(), '550000');
      await check('reprogramación');
      await close();
      await page.locator('#shareAgendaButton').click();
      await page.locator('#shareMessage').waitFor();
      await check('compartir');
      await close();
      console.log(name + ' ' + width + 'px: views and dialogs checked');
    }
    // Closing the session must also remove both note columns and private text.
    await chooseAccountAction('#logoutButton');
    await auth('Solo lectura');
    for (const id of ['addEventButton', 'shareAgendaButton', 'shareStatus']) {
      assert.equal(await page.locator('#' + id).isVisible(), false, id);
    }
    assert.equal(await page.locator('#accountMenu').isVisible(), false);
    assert.equal(await page.locator('#inviteUserButton').isVisible(), false);
    assert.equal(await page.locator('#postponedButton').isVisible(), false);
    await tab(/Tabla/);
    await row.waitFor();
    await assertPublicColumns();
    assert.deepEqual(errors, []);
    assert.equal(layoutFailures.length, 0, layoutFailures.join('\n'));
  } finally {
    await browser.close();
  }
}

(async () => {
  if (process.env.LAYOUT_ENGINE !== 'webkit') await run(chromium, 'Chromium');
  if (process.env.LAYOUT_ENGINE !== 'chromium') await run(webkit, 'WebKit');
})().catch(error => {console.error(error); process.exitCode = 1;});
