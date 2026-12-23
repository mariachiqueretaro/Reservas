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

const databaseEvent = vm.runInContext(`databaseRowToEvent({
  id: 'event-1',
  fecha: '2026-12-22',
  hora: '19:30',
  notas: '',
  lugar: 'Querétaro',
  encargado: 'Tatan',
  pago: 150000,
  num_musicos: 8,
  trans_pago: 50000,
  avisos: ''
})`, context);

assert.equal(databaseEvent.id, 'event-1');
assert.equal(databaseEvent.hora, '7:30 PM');
assert.equal(databaseEvent._timeValue, '19:30');
assert.equal(databaseEvent.numMusicos, '8');
assert.equal(databaseEvent.transPago, '50000');

const databasePayload = vm.runInContext(`eventFormToDatabase({elements: {
  fecha: {value: '2026-12-23'},
  hora: {value: '20:15'},
  lugar: {value: 'Centro'},
  encargado: {value: 'Cacho'},
  notas: {value: 'Prueba'},
  avisos: {value: ''},
  pago: {value: '125000'},
  numMusicos: {value: '7'},
  transPago: {value: '25000'}
}})`, context);

assert.equal(databasePayload.fecha, '2026-12-23');
assert.equal(databasePayload.hora, '20:15');
assert.equal(databasePayload.dia.length > 0, true);
assert.equal(databasePayload.pago, 125000);
assert.equal(databasePayload.num_musicos, 7);
assert.equal(databasePayload.trans_pago, 25000);

const validForm = {
  elements: {
    fecha: {value: '2026-12-23', min: '2026-12-01', max: '2026-12-31'},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    pago: {value: '125000'},
    numMusicos: {value: '7'},
    transPago: {value: '25000'}
  }
};
context.validForm = validForm;
assert.equal(vm.runInContext('window.ReservasEventData.validateEventForm(validForm).valid', context), true);

const invalidForm = {
  elements: {
    fecha: {value: '2026-02-30', min: '2026-12-01', max: '2026-12-31'},
    hora: {value: '25:70'},
    lugar: {value: '   '},
    pago: {value: '-1'},
    numMusicos: {value: '2.5'},
    transPago: {value: 'abc'}
  }
};
context.invalidForm = invalidForm;
const validationErrors = vm.runInContext('window.ReservasEventData.validateEventForm(invalidForm).errors', context);
assert(validationErrors.some(error => error.field === 'fecha'));
assert(validationErrors.some(error => error.field === 'hora'));
assert(validationErrors.some(error => error.field === 'lugar'));
assert(validationErrors.some(error => error.field === 'pago'));
assert(validationErrors.some(error => error.field === 'numMusicos'));
assert(validationErrors.some(error => error.field === 'transPago'));

const outOfMonthForm = {
  elements: {
    fecha: {value: '2027-01-01', min: '2026-12-01', max: '2026-12-31'},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    pago: {value: '0'},
    numMusicos: {value: '0'},
    transPago: {value: '0'}
  }
};
context.outOfMonthForm = outOfMonthForm;
const dateErrors = vm.runInContext('window.ReservasEventData.validateEventForm(outOfMonthForm).errors', context);
assert(dateErrors.some(error => error.field === 'fecha' && error.message.includes('mes seleccionado')));

const futureDateForm = {
  elements: {
    fecha: {value: '2099-12-31', min: '2026-12-23', max: ''},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    pago: {value: '0'},
    numMusicos: {value: '0'},
    transPago: {value: '0'}
  }
};
context.futureDateForm = futureDateForm;
assert.equal(vm.runInContext('window.ReservasEventData.validateEventForm(futureDateForm).valid', context), true);

const pastDateForm = {
  elements: {
    fecha: {value: '2026-12-22', min: '2026-12-23', max: ''},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    pago: {value: '0'},
    numMusicos: {value: '0'},
    transPago: {value: '0'}
  }
};
context.pastDateForm = pastDateForm;
const pastDateErrors = vm.runInContext('window.ReservasEventData.validateEventForm(pastDateForm).errors', context);
assert(pastDateErrors.some(error => error.field === 'fecha' && error.message.includes('fecha futura')));

console.log('Event data mapping tests passed.');
