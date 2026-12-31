// node tests/statistics-periods.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'js/statistics-view.js'), 'utf8');
const container = {classList: {remove() {}}, innerHTML: ''};
const context = vm.createContext({
  document: {getElementById: id => id === 'estadisticasView' ? container : {value: ''}},
  individualMusicianPay: event => event.pago,
  getEventPeriod: event => event._isPast ? (event.realizado === false ? 'unconfirmed' : 'past') : 'future',
  isCompletedEvent: event => event._isPast && event.realizado !== false,
  formatMoney: value => '$' + value,
  escapeHtml: text => text,
  getPersonColor: () => '#123456',
});
vm.runInContext(source, context);
const make = (encargado, _isPast, pago, pagoSonido) => ({encargado, _isPast, pago, pagoSonido, numMusicos: 5});
const past = [make('Ana', true, 70000, '35000'), make('Ana', true, 50000, 0), make('Otro', true, 60000, '')];
const future = [make('Ana', false, 80000, '25000'), make('Otro', false, 90000, null)];
const events = [...past, ...future];
const json = value => JSON.parse(JSON.stringify(value));
context.events = events;
assert.deepEqual(json(vm.runInContext('summarizeRecordedSound(events.filter(e => e._isPast))', context)), {total: 35000, available: 2, count: 3});
assert.deepEqual(json(vm.runInContext('summarizeRecordedSound(events.filter(e => !e._isPast))', context)), {total: 25000, available: 1, count: 2});
assert.deepEqual(json(vm.runInContext('summarizeManagersByPeriod(events)', context)), [
  {name: 'Ana', past: {count: 2, pago: 120000}, future: {count: 1, pago: 80000}},
  {name: 'Otro', past: {count: 1, pago: 60000}, future: {count: 1, pago: 90000}},
]);
context.filteredEvents = events;
vm.runInContext('renderEstadisticas()', context);
for (const text of ['Sonido (realizado)', '$35000', '2 de 3 importes disponibles', 'Sonido (proyectado)', '$25000', '1 de 2 importes disponibles', '2 evt. | $120000', '1 evt. | $80000']) assert(container.innerHTML.includes(text), text);
context.filteredEvents = [make('Ana', false, 80000, '')];
vm.runInContext('renderEstadisticas()', context);
assert(container.innerHTML.includes('Sin datos'));
assert(!container.innerHTML.includes('Sonido (realizado)'));
context.filteredEvents = [make('Ana', true, 70000, 0)];
vm.runInContext('renderEstadisticas()', context);
assert(container.innerHTML.includes('$0'));
assert(!container.innerHTML.includes('Sonido (proyectado)'));
context.filteredEvents = [{...make('Ana', true, 70000, 35000), realizado: false}];
vm.runInContext('renderEstadisticas()', context);
assert(container.innerHTML.includes('1 evento(s) por confirmar'));
assert(!container.innerHTML.includes('$35000'));
assert(!container.innerHTML.includes('$70000'));
console.log('Estadísticas por período e importes de sonido: pruebas aprobadas.');
