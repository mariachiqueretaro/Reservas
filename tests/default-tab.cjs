// node tests/default-tab.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const context = vm.createContext({
  window: {ReservasDateUtils: {currentDateTimeInBogota: () => ({date: '2030-05-20'})}},
  document: {addEventListener() {}},
});
vm.runInContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), context);
vm.runInContext(`
  Object.assign(SHEETS_CONFIG, {
    'abril-2030': {month: 3, year: 2030},
    'mayo-2030': {month: 4, year: 2030},
    'junio-2030': {month: 5, year: 2030},
    'diciembre-2029': {month: 11, year: 2029},
    'enero-2031': {month: 0, year: 2031},
  });
  let selectedTab;
  switchTab = name => { selectedTab = name; };
`, context);

function check(key, events, expected) {
  // Una búsqueda sin coincidencias no debe alterar la vista por defecto.
  context.testEvents = events;
  context.testKey = key;
  assert.equal(vm.runInContext('allEvents = testEvents; filteredEvents = []; switchToDefaultTab(testKey); selectedTab;', context), expected);
}

const completed = {_isPast: true};
const pending = {_isPast: false};
check('mayo-2030', [completed, completed], 'estadisticas');
check('mayo-2030', [completed, pending], 'tabla');
check('mayo-2030', [pending], 'tabla');
check('mayo-2030', [], 'estadisticas');
check('abril-2030', [completed], 'estadisticas');
check('diciembre-2029', [completed], 'estadisticas');
check('junio-2030', [pending], 'tabla');
check('enero-2031', [pending], 'tabla');
console.log('8 casos de selección automática aprobados.');
