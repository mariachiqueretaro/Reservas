const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js', 'js/reservations.js',
  'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js', 'js/profile.js', 'js/share-agenda.js', 'app.js'];
const root = path.join(__dirname, '..');

function fixture() {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) {
      const classes = new Set(['loading']);
      nodes.set(id, {innerHTML: '', textContent: '', value: '', classList: {
        remove: name => classes.delete(name), contains: name => classes.has(name)
      }});
    }
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    console, window: {},
    document: {
      addEventListener() {}, getElementById: node,
      createElement() {
        return {
          set textContent(value) {
            this.innerHTML = String(value).replace(/&/g, '&amp;')
              .replace(/</g, '&lt;').replace(/>/g, '&gt;');
          }
        };
      }
    }
  });
  for (const file of scripts) {
    vm.runInContext(readFileSync(path.join(root, file), 'utf8'), ctx, {filename: file});
  }
  const run = code => vm.runInContext(code, ctx);
  run(`
    currentMonth = 'mayo-2030';
    SHEETS_CONFIG[currentMonth] = {year: 2030, month: 4, label: 'Mayo 2030'};
    function sample(date, name, pay, transport, musicians, past, notice) {
      return {_dateObj: new Date(date), encargado: name, pagoMusico: String(pay),
        transPago: String(transport), numMusicos: String(musicians), _isPast: past, _hasAviso: notice,
        clienteContacto: 'PRIVADO-TEST-123', valorEvento: '987654321', abonoCliente: '123456789',
        valorCobrarCliente: '555555555', pagoSonido: '777777777', gastoExtra: '888888888'};
    }
    allEvents = [
      sample('2030-05-04T18:00:00','Tatan',70000,10000,6,true,false),
      sample('2030-05-04T20:00:00','Cacho',90000,20000,8,true,true),
      sample('2030-05-10T19:00:00','Tatan',80000,30000,6,false,true),
      sample('2030-05-12T19:00:00','Cacho',60000,40000,6,false,false)
    ];
    filteredEvents = [...allEvents];
  `);
  const money = value => run('formatMoney(' + value + ')');
  return {node, run, money};
}

test('summary counts completed and pending events and sums completed payment per musician', () => {
  const {node, run, money} = fixture();
  run('renderStats()');
  const html = node('statsIcons').innerHTML;
  assert.match(html, /value">2<\/div><div class="label">Realizados/);
  assert.match(html, /value">2<\/div><div class="label">Pendientes/);
  assert.ok(html.includes(money(160000)));
  assert.ok(!html.includes(money(300000)));
});

test('monthly history summary respects filtered completed events and sums transport', () => {
  const {node, run, money} = fixture();
  run('renderMonthResume()');
  const html = node('monthResumeContainer').innerHTML;
  assert.match(html, /Resumen de Mayo 2030/);
  assert.ok(html.includes(money(160000)));
  assert.ok(html.includes(money(30000)));
  assert.match(html, /resume-card-value">2<\/span><span class="resume-card-label">Músicos Encargados/);
  run('filteredEvents = [allEvents[0]]; renderMonthResume()');
  assert.ok(node('monthResumeContainer').innerHTML.includes(money(70000)));
  assert.ok(!node('monthResumeContainer').innerHTML.includes(money(160000)));
  run('filteredEvents = [allEvents[2]]; renderMonthResume()');
  assert.equal(node('monthResumeContainer').innerHTML, '');
});

test('partial summary only counts completed events in the selected month', () => {
  const {node, run, money} = fixture();
  run(`
    allEvents.push(sample('2030-06-04T18:00:00', 'Otro', 500000, 500000, 6, true, false));
    renderMonthEndingStats(document.getElementById('upcomingCards'), SHEETS_CONFIG[currentMonth]);
  `);
  const html = node('upcomingCards').innerHTML;
  assert.match(html, /2 eventos realizados/);
  assert.ok(html.includes(money(160000)));
  assert.ok(html.includes(money(30000)));
  assert.match(html, /Top Encargado/);
  assert.match(html, /Cacho/);
  assert.ok(!html.includes(money(500000)));
});

test('mixed statistics distinguish completed payments and future projections', () => {
  const {node, run, money} = fixture();
  run('renderEstadisticas()');
  assert.equal(node('estadisticasView').classList.contains('loading'), false);
  const html = node('estadisticasView').innerHTML;
  assert.match(html, /class="stats-analysis-grid"/);
  assert.match(html, /Total pago por músico/);
  assert.ok(html.includes(money(160000)));
  assert.ok(html.includes(money(140000)));
  assert.ok(html.includes(money(30000)));
  assert.match(html, /Por Encargado/);
  assert.match(html, /50\.0%/);
  assert.match(html, /75\.0% \(3\)/);
  assert.match(html, /25\.0% \(1\)/);
  assert.match(html, /2 eventos|1 evt\./);
});

test('future-only statistics render projected payment and projected transport', () => {
  const {node, run, money} = fixture();
  run('filteredEvents = allEvents.filter(e => !e._isPast); renderEstadisticas()');
  const html = node('estadisticasView').innerHTML;
  assert.match(html, /Ingreso Proyectado Por Musico/);
  assert.match(html, /Transporte Proyectado/);
  assert.match(html, /Proyección por Encargado/);
  assert.match(html, /Eventos Proyectados por Día/);
  assert.ok(html.includes(money(140000)));
  assert.ok(html.includes(money(70000)));
  assert.ok(!html.includes(money(160000)));
});

test('empty statistics show the appropriate empty state and escape search text', () => {
  const {node, run} = fixture();
  run('filteredEvents = []; renderEstadisticas()');
  assert.match(node('estadisticasView').innerHTML, /No hay datos para mostrar estadísticas/);
  node('searchInput').value = '<prueba>';
  run('renderEstadisticas()');
  assert.match(node('estadisticasView').innerHTML, /&lt;prueba&gt;/);
  assert.doesNotMatch(node('estadisticasView').innerHTML, /<prueba>/);
});

test('public statistics do not expose client details or private amounts', () => {
  const {node, run, money} = fixture();
  run(`
    renderStats(); renderMonthResume(); renderEstadisticas();
    renderMonthEndingStats(document.getElementById('upcomingCards'), SHEETS_CONFIG[currentMonth]);
  `);
  const html = ['statsIcons','monthResumeContainer','estadisticasView','upcomingCards']
    .map(id => node(id).innerHTML).join('');
  assert.doesNotMatch(html, /PRIVADO-TEST-123/);
  for (const amount of [987654321,123456789,555555555,777777777,888888888]) {
    assert.ok(!html.includes(money(amount)));
    assert.ok(!html.includes(String(amount)));
  }
});
