const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({
  console,
  document: {addEventListener() {}},
  window: {},
  performance: {now: () => 0},
  localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
  requestAnimationFrame: fn => fn(),
  setInterval,
  clearInterval,
  setTimeout,
  clearTimeout
});

vm.runInContext(fs.readFileSync('js/date-utils.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/csv.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/event-data.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);

const valid = vm.runInContext(`validateCSV([
  ['Fecha','Día','Hora','Notas','Lugar','Encargado','Pago','Número de músicos','Pago de transporte','Avisos'],
  ['22 de diciembre de 2026','martes','7:30 PM','','Querétaro','Tatan','150000','8','50000','']
])`, context);

assert.equal(valid.valid, true);
assert.equal(valid.validRows, 1);
assert.equal(valid.errors.length, 0);
assert.equal(valid.warnings.length, 0);

const invalid = vm.runInContext(`validateCSV([
  ['Fecha','Día','Hora'],
  ['', 'martes', 'hora rara', 'extra']
])`, context);

assert.equal(invalid.valid, false);
assert(invalid.errors.some(error => error.includes('se requieren exactamente 10')));
assert(invalid.errors.some(error => error.includes('Fecha')));
assert(invalid.errors.some(error => error.includes('Hora')));

const badNumbersAndDate = vm.runInContext(`validateCSV([
  ['Fecha','Día','Hora','Notas','Lugar','Encargado','Pago','Número de músicos','Pago de transporte','Avisos'],
  ['fecha inválida','martes','mañana','','Querétaro','Tatan','no es pago','muchos','-','']
])`, context);

assert.equal(badNumbersAndDate.valid, false);
assert(badNumbersAndDate.errors.some(error => error.includes('Pago')));
assert(badNumbersAndDate.errors.some(error => error.includes('Número de músicos')));
assert(badNumbersAndDate.errors.some(error => error.includes('Pago de transporte')));
assert(badNumbersAndDate.errors.some(error => error.includes('Fecha/Hora')));

console.log('CSV validation tests passed.');
