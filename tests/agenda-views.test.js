const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js', 'js/reservations.js',
  'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js', 'js/profile.js', 'js/share-agenda.js', 'app.js'];
const root = path.join(__dirname, '..');
class FixedDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : ['2030-05-15T12:00:00Z']));
  }
  static now() { return new Date('2030-05-15T12:00:00Z').getTime(); }
}

function fixture() {
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) {
      const classes = new Set();
      nodes.set(id, {
        innerHTML: '', textContent: '', value: '',
        classList: {add: c => classes.add(c), remove: c => classes.delete(c),
          contains: c => classes.has(c)}
      });
    }
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    console, window: {}, Date: FixedDate,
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
    SHEETS_CONFIG[currentMonth] = {year:2030, month:4, label:'Mayo 2030'};
    SHEETS_CONFIG['abril-2030'] = {year:2030, month:3, label:'Abril 2030'};
    SHEETS_CONFIG['junio-2030'] = {year:2030, month:5, label:'Junio 2030'};
    function sample(id, date, past, notas = '') {
      const d = new Date(date);
      const fecha = d.toLocaleDateString('es-CO');
      const dia = d.toLocaleDateString('es-CO', {weekday:'long'});
      const hora = d.toLocaleTimeString('es-CO', {hour:'2-digit', minute:'2-digit'});
      return {id, fecha, dia, hora, _dateObj:d, encargado:'Tatan', lugar:'Lugar ' + id,
        notas, realizado:past, _isPast:past, _badgeClass:'badge-tatan',
        _personIcon:'🎹', pagoMusico:'70000', transPago:'10000', numMusicos:'6',
        clienteContacto:'TEST-CLIENTE-PRIVADO', valorEvento:'987654321',
        _safe:{fecha, dia, hora, lugar:'Lugar ' + id, encargado:'Tatan', notas}};
    }
    allEvents = [
      sample('late','2030-05-16T20:00:00',false),
      sample('old-first','2030-05-02T19:00:00',true),
      sample('day-four','2030-05-22T19:00:00',false),
      sample('early','2030-05-16T18:00:00',false,'Nota de prueba'),
      sample('day-two','2030-05-18T19:00:00',false),
      sample('old-last','2030-05-10T19:00:00',true),
      sample('day-three','2030-05-20T19:00:00',false)
    ];
    filteredEvents = [...allEvents];
  `);
  return {node, run};
}
const link = id => "showModalEventById('" + id + "')";
const card = id => 'data-event-id="' + id + '"';

test('table shows pending events chronologically, with notes and detail links', () => {
  const {node, run} = fixture();
  run('currentUser={id:"member"}; renderTable()');
  const html = node('tableBody').innerHTML;
  assert.equal((html.match(/<tr onclick=/g) || []).length, 5);
  assert.ok(html.indexOf(link('early')) < html.indexOf(link('late')));
  assert.ok(html.indexOf(link('late')) < html.indexOf(link('day-two')));
  assert.ok(html.includes('Nota de prueba'));
  assert.ok(html.includes('PENDIENTE'));
  assert.ok(!html.includes('old-first') && !html.includes('old-last'));
  const rows = [...html.matchAll(/<tr onclick=.*?<\/tr>/gs)].map(match => match[0]);
  assert.equal(rows.length, 5);
  assert.ok(rows.every(row => (row.match(/<td[ >]/g) || []).length === 10));
  assert.match(rows[0], /class="table-date">16\/05<\/span>/);
  assert.match(rows[0], /<td title="Lugar early">Lugar early<\/td><td title="Tatan">/);
  assert.match(rows[0], /<td title="Nota de prueba">Nota de prueba<\/td>/);
});

test('public and temporary-password sessions have nine columns without notes or reserved space', () => {
  const {node, run} = fixture();
  for (const session of ['currentUser=null', 'currentUser={id:"member"}; mustChangePassword=true']) {
    run(session + '; renderTable(); renderHistoricoCompleto()');
    assert.equal(node('reservationNotesHeader').hidden, true);
    assert.equal(node('reservationNotesCol').hidden, true);
    assert.doesNotMatch(node('tableBody').innerHTML, /Nota de prueba/);
    assert.doesNotMatch(node('historicoView').innerHTML, /<th>NOTAS<\/th>/);
    for (const id of ['tableBody','historicoView']) {
      for (const row of node(id).innerHTML.matchAll(/<tr onclick=.*?<\/tr>/gs)) {
        assert.equal((row[0].match(/<td[ >]/g) || []).length,9);
      }
    }
    assert.equal(run('reservationColumnCount()'),9);
  }
  run('mustChangePassword=false; renderTable(); renderHistoricoCompleto()');
  assert.equal(node('reservationNotesHeader').hidden,false);
  assert.equal(node('reservationNotesCol').hidden,false);
  assert.match(node('tableBody').innerHTML,/Nota de prueba/);
  assert.match(node('historicoView').innerHTML,/<th>NOTAS<\/th>/);
});

test('table and list handle historical months and empty filters', () => {
  const {node, run} = fixture();
  run('currentMonth = "abril-2030"; renderTable(); renderLista()');
  assert.match(node('tableBody').innerHTML, /Mes histórico/);
  assert.match(node('listaView').innerHTML, /es histórico/);
  run('currentMonth = "mayo-2030"; filteredEvents = [allEvents[1]]; renderTable(); renderLista()');
  assert.match(node('tableBody').innerHTML, /No hay eventos futuros/);
  assert.match(node('listaView').innerHTML, /No hay eventos futuros/);
});

test('list groups upcoming events by day and respects the selected filter', () => {
  const {node, run} = fixture();
  node('listaView').classList.add('loading');
  run('renderLista()');
  assert.equal(node('listaView').classList.contains('loading'), false);
  const html = node('listaView').innerHTML;
  assert.equal((html.match(/class="weekly-section"/g) || []).length, 4);
  assert.match(html, /2 eventos/);
  assert.ok(html.indexOf(link('early')) < html.indexOf(link('late')));
  assert.ok(!html.includes('old-first'));
  run('filteredEvents = [allEvents[3]]; renderLista()');
  assert.ok(node('listaView').innerHTML.includes(link('early')));
  assert.ok(!node('listaView').innerHTML.includes(link('late')));
});

test('history displays completed events newest first and the monthly summary', () => {
  const {node, run} = fixture();
  run('currentUser={id:"member"}; renderHistoricoCompleto()');
  const html = node('historicoView').innerHTML;
  assert.equal((html.match(/<tr onclick=/g) || []).length, 2);
  assert.ok(html.indexOf(link('old-last')) < html.indexOf(link('old-first')));
  assert.match(html, /Eventos anteriores - Mayo 2030/);
  assert.match(html, /id="historyScrollHint"/);
  assert.match(html, /role="region" aria-label="Tabla de eventos anteriores"/);
  assert.match(html, /REALIZADO/);
  assert.equal((html.match(/<th>/g) || []).length, 10);
  assert.ok([...html.matchAll(/<tr onclick=.*?<\/tr>/gs)].every(row => (row[0].match(/<td[ >]/g) || []).length === 10));
  assert.ok(!html.includes(link('early')));
  assert.match(node('monthResumeContainer').innerHTML, /Serenatas Realizadas/);
});

test('empty history escapes the search term and clears its summary', () => {
  const {node, run} = fixture();
  run('filteredEvents = []; renderHistoricoCompleto()');
  assert.match(node('historicoView').innerHTML, /No hay eventos anteriores/);
  node('searchInput').value = '<consulta>';
  run('renderHistoricoCompleto()');
  assert.match(node('historicoView').innerHTML, /&lt;consulta&gt;/);
  assert.equal(node('monthResumeContainer').innerHTML, '');
});

test('upcoming cards show three nearest dates, sorted and grouped', () => {
  const {node, run} = fixture();
  run('renderUpcomingCards()');
  const html = node('upcomingCards').innerHTML;
  assert.equal((html.match(/class="upcoming-card /g) || []).length, 3);
  assert.ok(html.indexOf(card('early')) < html.indexOf(card('late')));
  assert.ok(html.includes(card('day-two')) && html.includes(card('day-three')));
  assert.ok(!html.includes(card('day-four')) && !html.includes(card('old-first')));
  assert.equal(node('upcomingSection').classList.contains('hidden'), false);
  assert.match(node('upcomingTitle').textContent, /Próximas fechas/);
  // Los tres campos mantienen su orden sin indicadores de avisos.
  const firstRow = html.slice(html.indexOf(card('early')), html.indexOf(card('late')));
  assert.ok(firstRow.indexOf('upcoming-time') < firstRow.indexOf('upcoming-place'));
  assert.ok(firstRow.indexOf('upcoming-place') < firstRow.indexOf('upcoming-person'));
  assert.match(firstRow, /class="badge-person badge-tatan" title="Tatan"/);
  assert.doesNotMatch(firstRow, /badge-aviso|⚠️/);
});

test('upcoming cards use the completed-month summary when there are no future events', () => {
  const {node, run} = fixture();
  run('allEvents = allEvents.filter(e => e._isPast); renderUpcomingCards()');
  assert.match(node('upcomingTitle').textContent, /Resumen de reservas realizadas/);
  assert.match(node('upcomingCards').innerHTML, /2 eventos realizados/);
  run('currentMonth = "junio-2030"; renderUpcomingCards()');
  assert.equal(node('upcomingSection').classList.contains('hidden'), true);
});

test('date range matches the selected month and public views omit private fields', () => {
  const {node, run} = fixture();
  run('renderDateRange(); renderTable(); renderLista(); renderHistoricoCompleto(); renderUpcomingCards()');
  assert.match(node('dateRange').textContent, /1 de mayo de 2030 al 31 de mayo de 2030/);
  const html = ['tableBody','listaView','historicoView','upcomingCards']
    .map(id => node(id).innerHTML).join('');
  assert.doesNotMatch(html, /TEST-CLIENTE-PRIVADO|987654321|987\.654\.321/);
  assert.equal(run('allEvents.length'), 7);
});

test('an overdue reservation stays in history but does not count as realized before confirmation', () => {
  const {node, run} = fixture();
  run('allEvents[5].realizado = false; renderHistoricoCompleto(); renderStats()');
  const html = node('historicoView').innerHTML;
  assert.match(html, /POR CONFIRMAR/);
  assert.ok(html.includes(link('old-last')));
  assert.match(node('statsIcons').innerHTML, /Por confirmar/);
  assert.match(node('monthResumeContainer').innerHTML, /<span class="resume-card-value">1<\/span><span class="resume-card-label">Serenatas Realizadas/);
});
