const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js',
  'js/reservations.js', 'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js', 'js/profile.js', 'js/share-agenda.js', 'app.js'];
const root = path.join(__dirname, '..');

function fixture() {
  const nodes = new Map();
  const createNode = () => {
    const classes = new Set();
    return {
      innerHTML: '', style: {}, textContent: '', children: [],
      classList: {
        add: value => classes.add(value),
        remove: (...values) => values.forEach(value => classes.delete(value)),
        toggle: (value, force) => {
          const enabled = force ?? !classes.has(value);
          if (enabled) classes.add(value); else classes.delete(value);
          return enabled;
        },
        contains: value => classes.has(value)
      },
      querySelector: selector => node(selector),
      appendChild(child) {this.children.push(child); nodes.set(child.id, child);},
      scrollIntoView() {this.scrolled = true;},
      focus() {this.focused = true;}
    };
  };
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, createNode());
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    console, window: {}, requestAnimationFrame: fn => fn(),
    document: {
      addEventListener() {}, body: {style: {}},
      getElementById(id) {
        return id === 'weeklyEarningsSummary' ? nodes.get(id) || null : node(id);
      },
      querySelector: selector => node(selector),
      createElement() {
        const el = createNode();
        Object.defineProperty(el, 'textContent', {
          set(value) {
            el.innerHTML = String(value).replace(/&/g, '&amp;')
              .replace(/</g, '&lt;').replace(/>/g, '&gt;');
          }
        });
        return el;
      }
    }
  });
  for (const file of scripts) {
    vm.runInContext(readFileSync(path.join(root, file), 'utf8'), ctx, {filename: file});
  }
  const run = code => vm.runInContext(code, ctx);
  run(`
    currentMonth = 'febrero-2032';
    SHEETS_CONFIG[currentMonth] = {year: 2032, month: 1, label: 'Febrero 2032'};
    function sample(id, date, encargado, pay, past, aviso = false) {
      return {
        id, _dateObj: new Date(date), encargado, pagoMusico: String(pay), transPago: '10000',
        numMusicos: '6', lugar: 'Lugar ' + id, avisos: aviso ? 'Aviso de prueba' : '',
        _personColor: getPersonColor(encargado), _personIcon: getPersonIconCached(encargado),
        _hasAviso: aviso, _isPast: past,
        _safe: {encargado, hora: '7:00 PM', lugar: 'Lugar ' + id, notas: '', avisos: aviso ? 'Aviso de prueba' : ''}
      };
    }
    allEvents = [
      sample('late', '2032-02-05T20:00:00', 'Cacho', 90000, true),
      sample('early', '2032-02-05T18:00:00', 'Tatan', 70000, true, true),
      sample('third', '2032-02-05T21:00:00', 'Tatan', 10000, false),
      sample('fourth', '2032-02-05T22:00:00', 'Tatan', 10000, false),
      sample('fifth', '2032-02-05T23:00:00', 'Tatan', 10000, false),
      sample('week2', '2032-02-08T19:00:00', 'Cacho', 80000, true),
      sample('future', '2032-02-29T19:00:00', 'Tatan', 200000, false),
      sample('othermonth', '2032-03-05T19:00:00', 'Tatan', 400000, true)
    ];
    filteredEvents = [...allEvents];
  `);
  return {node, run, ctx};
}

test('calendar renders the selected leap-year month, groups events and limits visible dots', () => {
  const {node, run} = fixture();
  run('renderCalendario()');
  const html = node('calendarGrid').innerHTML;
  assert.equal((html.match(/class="calendar-weekday"/g) || []).length, 7);
  assert.equal((html.match(/data-day="/g) || []).length, 29);
  assert.match(html, /showModalDayEvents\(5\)/);
  assert.match(html, /event-count-badge">\+1/);
  assert.match(html, /event-dot has-aviso/);
  assert.match(html, /aria-label="5 de Febrero, 5 evento\(s\), 1 con aviso"/);
  assert.doesNotMatch(html, /Lugar othermonth/);
  assert.equal(node('calendarGrid').style.display, 'grid');
  assert.equal(node('calendarEmpty').style.display, 'none');
  assert.match(node('.calendar-title').textContent, /Febrero 2032/);
});

test('the filtered calendar shows an empty state when no events match the month', () => {
  const {node, run} = fixture();
  run('renderCalendario(); filteredEvents = [allEvents.at(-1)]; renderCalendario()');
  assert.equal(node('calendarGrid').style.display, 'none');
  assert.equal(node('calendarEmpty').style.display, 'block');
  assert.equal(node('weeklyEarningsSummary').innerHTML, '');
});

test('legend deduplicates managers and has an empty state', () => {
  const {node, run} = fixture();
  run('renderCalendarLegend()');
  assert.equal((node('calendarLegend').innerHTML.match(/class="legend-item"/g) || []).length, 2);
  assert.match(node('calendarLegend').innerHTML, /Tatan/);
  assert.match(node('calendarLegend').innerHTML, /Cacho/);
  run('allEvents = []; renderCalendarLegend()');
  assert.match(node('calendarLegend').innerHTML, /Sin eventos/);
});

test('daily modal sorts events by time, shows totals and links to reservation details', () => {
  const {node, run} = fixture();
  run('openModal("Mi perfil"); document.getElementById("modalBody").scrollTop=250; window.showModalDayEvents(5)');
  const html = node('modalBody').innerHTML;
  assert.match(html, /5 eventos programados/);
  assert.ok(html.indexOf("showModalEventById('early')") < html.indexOf("showModalEventById('late')"));
  assert.doesNotMatch(html, /othermonth|week2/);
  assert.ok(html.includes(run('formatMoney(190000)')));
  assert.ok(html.includes(run('formatMoney(50000)')));
  assert.equal(node('eventModal').classList.contains('active'), true);
  assert.equal(node('eventModal').classList.contains('profile-modal'), false);
  assert.equal(node('modalBody').scrollTop, 0);
  assert.equal(run('modalRevision'), 2);
});

test('a day without reservations does not open the modal', () => {
  const {node, run} = fixture();
  run('window.showModalDayEvents(1)');
  assert.equal(node('eventModal').classList.contains('active'), false);
  assert.equal(node('modalBody').innerHTML, '');
});

test('weekly payment summary includes completed events only and separates week ranges', () => {
  const {node, run} = fixture();
  run('renderCalendario()');
  const html = node('weeklyEarningsSummary').innerHTML;
  assert.ok(html.includes(run('formatMoney(240000)')));
  assert.ok(html.includes(run('formatMoney(160000)')));
  assert.ok(html.includes(run('formatMoney(80000)')));
  assert.match(html, /Semana 2/);
  assert.match(html, /2 eventos realizados/);
  assert.match(html, /1 evento realizado/);
  assert.doesNotMatch(html, /200\.000|400\.000/);
  run('renderWeeklyEarningsSummary(SHEETS_CONFIG[currentMonth], [allEvents[6]])');
  assert.equal(node('weeklyEarningsSummary').innerHTML, '');
});

test('day panel displays matching reservations and closes without changing data', () => {
  const {node, run} = fixture();
  run('window.showDayPanel(5)');
  assert.equal(node('dayPanel').classList.contains('active'), true);
  assert.equal(node('dayPanel').scrolled, true);
  assert.match(node('dayPanelTitle').textContent, /5 de Febrero/);
  assert.match(node('dayEventsList').innerHTML, /showModalEventById\('early'\)/);
  assert.doesNotMatch(node('dayEventsList').innerHTML, /othermonth/);
  run('closeDayPanel()');
  assert.equal(node('dayPanel').classList.contains('active'), false);
  assert.equal(run('allEvents.length'), 8);
});
