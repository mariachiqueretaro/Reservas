const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js', 'js/reservations.js',
  'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js',
  'js/profile.js', 'js/share-agenda.js', 'app.js'];
const read = file => readFileSync(path.join(root, file), 'utf8');
const removed = /aviso-banner|avisoBanner|avisoTrack|avisoDots|avisoSlides|currentAvisoIndex|avisoInterval|AVISO_ROTATION_TIME|renderAvisoBanner|startAvisoCarousel|updateAvisoTrack|updateAvisoDots|goToAviso|showAvisoDetalle|closeAvisoBanner|pulse-banner/i;

function fixture() {
  const nodes = new Map();
  const events = new Map();
  const intervals = [];
  const timeouts = [];
  const calls = [];
  function node(id) {
    assert.doesNotMatch(id, removed);
    if (!nodes.has(id)) {
      const listeners = new Map();
      nodes.set(id, {
        value: '', innerHTML: '', textContent: '', open: true, listeners, dataset: {}, querySelector: selector => node(selector),
        classList: {contains: c => c === 'active' && id === 'tab-calendario'},
        addEventListener(type, listener) {listeners.set(type, listener);}
      });
    }
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    console, window: {}, calls, node,
    document: {
      getElementById: node,
      querySelectorAll(selector) {assert.doesNotMatch(selector, removed); return [];},
      querySelector(selector) {assert.doesNotMatch(selector, removed); return {id: 'tab-tabla'};},
      addEventListener(type, fn) {events.set(type, fn);},
      createElement() {
        return {set textContent(value) {
          this.innerHTML = String(value).replace(/&/g, '&amp;')
            .replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }};
      }
    },
    localStorage: new Proxy({}, {get() {assert.fail('Unexpected access to banner storage');}}),
    setInterval(fn, ms) {intervals.push({fn, ms});},
    setTimeout(fn, ms) {timeouts.push({fn, ms});},
    clearTimeout() {},
    requestAnimationFrame(fn) {fn();}
  });
  for (const script of scripts) vm.runInContext(read(script), ctx, {filename: script});
  const run = code => vm.runInContext(code, ctx);
  run(`
    initializeSupabase = () => calls.push('auth');
    updateMonthPickerSummary = () => calls.push('summary');
    showDataSections = () => calls.push('sections');
    loadMonthData = key => calls.push(key);
    for (const name of ['renderTabs', 'renderUpcomingCards', 'renderStats', 'renderTable',
      'renderDateRange', 'renderCalendarLegend', 'renderCalendario']) {
      // Replace only renderers, retaining the real navigation and initialization.
      globalThis[name] = () => calls.push(name);
    }
    SHEETS_CONFIG['mayo-2030'] = {year:2030, month:4, label:'Mayo 2030'};
  `);
  return {run, node, events, intervals, timeouts, calls};
}

test('rotating banner markup, styles, scripts and storage references are absent', () => {
  const html = read('index.html');
  const cssFiles = [...read('styles.css').matchAll(/@import url\("(css\/[^?" ]+)\?v=[^"]+"\);/g)].map(match => match[1]);
  assert.ok(cssFiles.length > 0);
  for (const file of ['index.html', 'styles.css', ...cssFiles, ...scripts]) assert.doesNotMatch(read(file), removed, file);
  for (const file of ['index.html', 'styles.css', ...cssFiles, ...scripts]) assert.doesNotMatch(read(file), /\bavisos?\b|_hasAviso|has-aviso|reservation-col-notice/i, file);
  assert.match(read('js/reservations.js'), /name="notas"/);
  assert.match(html, /href="styles\.css\?v=[^"]+"/);
  assert.match(html, /src="app\.js\?v=[^"]+"/);
});

test('initialization, search, month switching and renderAll need no banner', () => {
  const {node, run, events, intervals, timeouts, calls} = fixture();
  events.get('DOMContentLoaded')();
  assert.ok(node('currentDateTime').textContent);
  assert.deepEqual(intervals.map(x => x.ms), [60000]);
  assert.deepEqual(calls, ['auth']);

  node('searchInput').value = 'nota migrada';
  run(`
    currentUser = {id:"owner"};
    currentMonth = 'mayo-2030';
    allEvents = [
      {id:'notice', fecha:'15 de mayo', _dateObj:new Date(2030,4,15), notas:'Nota migrada'},
      {id:'other', fecha:'16 de mayo', _dateObj:new Date(2030,4,16), notas:''}
    ];
  `);
  node('searchInput').listeners.get('input')({});
  assert.deepEqual(timeouts.map(x => x.ms), [300]);
  timeouts[0].fn();
  assert.equal(run('filteredEvents.map(e => e.id).join(",")'), 'notice');
  assert.deepEqual(calls.splice(0), ['auth', 'renderStats', 'renderTable']);

  run('switchMonth("mayo-2030")');
  assert.equal(node('searchInput').value, '');
  assert.equal(node('monthPicker').open, false);
  assert.deepEqual(calls.splice(0), ['summary', 'sections', 'mayo-2030']);

  run('renderAll()');
  assert.deepEqual(calls, ['renderTabs', 'renderUpcomingCards', 'renderStats',
    'renderDateRange']);
  assert.deepEqual(intervals.map(x => x.ms), [60000]);
});

test('individual event details retain migrated notes with escaped text', () => {
  const {run, node} = fixture();
  run(`
    openModal = () => node('modalBody');
    loadReservationHistory = async () => {};
    currentUser = {id:'owner'};
    const example = {
      createdBy:'owner',
      id:'notice', _dateObj:new Date(2030,4,15), notas:'Nota <prueba>',
      _safe:{hora:'7 PM', lugar:'Lugar ficticio', encargado:'Tatan', notas:'Nota &lt;prueba&gt;'},
      numMusicos:'6', transPago:'0', pagoMusico:'70000'
    };
    renderEventDetails(example);
  `);
  assert.doesNotMatch(node('modalBody').innerHTML, /modal-aviso-section/);
  assert.match(node('modalBody').innerHTML, /class="modal-value modal-notes"/);
  assert.match(node('modalBody').innerHTML, /Nota &lt;prueba&gt;/);
  for (const user of ['null', '{id:"other"}']) {
    run(`currentUser=${user}; renderEventDetails(example)`);
    assert.doesNotMatch(node('modalBody').innerHTML, /modal-notes|Nota &lt;prueba&gt;/);
  }
  run('currentUser={id:"admin"}; isEventAdmin=true; renderEventDetails(example)');
  assert.match(node('modalBody').innerHTML, /Nota &lt;prueba&gt;/);
});
