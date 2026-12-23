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
vm.runInContext(fs.readFileSync('js/event-data.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('app.js', 'utf8'), context);

const colombiaDateTime = vm.runInContext(
  `window.ReservasDateUtils.currentDateTimeInBogota(new Date('2026-12-23T12:00:00Z'))`,
  context
);
assert.equal(colombiaDateTime.date, '2026-12-23');
assert.equal(colombiaDateTime.time, '07:00');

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
assert.equal(databaseEvent.clienteContacto, '');
assert.equal(databaseEvent.valorEvento, '');
assert.equal(databaseEvent.abonoCliente, '');
assert.equal(databaseEvent.valorCobrarCliente, '');

const privateDatabaseEvent = vm.runInContext(`databaseRowToEvent({
  id: 'event-private',
  created_by: 'owner-1',
  fecha: '2026-12-22',
  hora: '19:30',
  lugar: 'Querétaro',
  event_private_details: {
    cliente_contacto: '555-0100',
    valor_evento: 300000,
    abono_cliente: 50000,
    valor_cobrar_cliente: 250000
  }
})`, context);
assert.equal(privateDatabaseEvent.createdBy, 'owner-1');
assert.equal(privateDatabaseEvent.clienteContacto, '555-0100');
assert.equal(privateDatabaseEvent.valorEvento, '300000');
assert.equal(privateDatabaseEvent.abonoCliente, '50000');
assert.equal(privateDatabaseEvent.valorCobrarCliente, '250000');
const eventWithCreationMetadata = vm.runInContext(`databaseRowToEvent({
  id: 'event-with-metadata',
  fecha: '2026-12-22',
  hora: '19:30',
  lugar: 'Querétaro',
  created_at: '2026-12-20T15:00:00Z',
  updated_at: '2026-12-21T16:00:00Z',
  creator_email: 'owner@example.test'
})`, context);
assert.equal(eventWithCreationMetadata.createdAt, '2026-12-20T15:00:00Z');
assert.equal(eventWithCreationMetadata.updatedAt, '2026-12-21T16:00:00Z');
assert.equal(eventWithCreationMetadata.creatorEmail, 'owner@example.test');
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.canManageEvent({createdBy: 'owner-1'}, {id: 'owner-1'})`,
    context
  ),
  true
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.canManageEvent({createdBy: 'owner-1'}, {id: 'other-user'})`,
    context
  ),
  false
);
assert.equal(
  vm.runInContext(`window.ReservasEventData.canManageEvent({}, {id: 'other-user'})`, context),
  false
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.canManageEvent({createdBy: 'owner-1'}, {id: 'admin-1'}, true)`,
    context
  ),
  true
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.requiresPasswordChange({app_metadata: {must_change_password: true}})`,
    context
  ),
  true
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.requiresPasswordChange({app_metadata: {must_change_password: false}})`,
    context
  ),
  false
);
assert.equal(
  vm.runInContext(`window.ReservasEventData.requiresPasswordChange(null)`, context),
  false
);

const privateDetailsHidden = vm.runInContext(`databaseRowToEvent({
  id: 'event-owned-by-someone-else',
  fecha: '2026-12-22',
  hora: '19:30',
  lugar: 'Querétaro',
  event_private_details: null,
  cliente_contacto: 'legacy-column-value',
  valor_evento: 300000
})`, context);
assert.equal(privateDetailsHidden.clienteContacto, '');
assert.equal(privateDetailsHidden.valorEvento, '');

context.eventForm = {elements: {
  fecha: {value: '2026-12-23'},
  hora: {value: '20:15'},
  lugar: {value: 'Centro'},
  encargado: {value: 'Cacho'},
  notas: {value: 'Prueba'},
  avisos: {value: ''},
  pago: {value: '125000'},
  numMusicos: {value: '7'},
  transPago: {value: '25000'},
  clienteContacto: {value: '  555-0100  '},
  valorEvento: {value: '300000'},
  abonoCliente: {value: '50000'},
  valorCobrarCliente: {value: '250000'}
}};
const databasePayload = vm.runInContext('eventFormToDatabase(eventForm)', context);

assert.equal(databasePayload.fecha, '2026-12-23');
assert.equal(databasePayload.hora, '20:15');
assert.equal(databasePayload.dia.length > 0, true);
assert.equal(databasePayload.pago, 125000);
assert.equal(databasePayload.num_musicos, 7);
assert.equal(databasePayload.trans_pago, 25000);
const privateDatabasePayload = vm.runInContext(
  'window.ReservasEventData.privateEventFormToDatabase(eventForm)',
  context
);
assert.equal(privateDatabasePayload.cliente_contacto, '555-0100');
assert.equal(privateDatabasePayload.valor_evento, 300000);
assert.equal(privateDatabasePayload.abono_cliente, 50000);
assert.equal(privateDatabasePayload.valor_cobrar_cliente, 250000);

context.emptyPrivateForm = {elements: {
  clienteContacto: {value: ' '},
  valorEvento: {value: ''},
  abonoCliente: {value: ''},
  valorCobrarCliente: {value: ''}
}};
const emptyPrivatePayload = vm.runInContext(
  'window.ReservasEventData.privateEventFormToDatabase(emptyPrivateForm)',
  context
);
assert.equal(emptyPrivatePayload.cliente_contacto, null);
assert.equal(emptyPrivatePayload.valor_evento, null);
assert.equal(emptyPrivatePayload.abono_cliente, null);
assert.equal(emptyPrivatePayload.valor_cobrar_cliente, null);

const validForm = {
  elements: {
    fecha: {value: '2026-12-23', min: '2026-12-01', max: '2026-12-31'},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    pago: {value: '125000'},
    numMusicos: {value: '7'},
    transPago: {value: '25000'},
    clienteContacto: {value: ''},
    valorEvento: {value: ''},
    abonoCliente: {value: ''},
    valorCobrarCliente: {value: ''}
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
    transPago: {value: 'abc'},
    clienteContacto: {value: ''},
    valorEvento: {value: '-1'},
    abonoCliente: {value: ''},
    valorCobrarCliente: {value: ''}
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
assert(validationErrors.some(error => error.field === 'valorEvento'));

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

const reservationsForSharing = [
  {fecha: '2026-12-22', hora: '19:00:00', lugar: 'Pasado'},
  {fecha: '2026-12-23', hora: '06:59:00', lugar: 'Hora pasada'},
  {fecha: '2026-12-23', hora: '07:00:00', lugar: 'Mismo minuto'},
  {
    fecha: '2026-12-23',
    hora: '07:01:00',
    lugar: 'Hoy',
    encargado: 'María',
    num_musicos: 5,
    avisos: 'Llamar al llegar',
    notas: 'Dato interno',
    cliente_contacto: '555-0100',
    valor_evento: 300000,
    abono_cliente: 50000,
    valor_cobrar_cliente: 250000,
    pago: 1000,
    trans_pago: 200
  },
  {fecha: '2027-01-02', hora: '18:30:00', lugar: 'Futuro'}
];
context.reservationsForSharing = reservationsForSharing;
context.shareNow = colombiaDateTime;
const futureReservations = vm.runInContext(
  'window.ReservasEventData.filterFutureReservations(reservationsForSharing, shareNow)',
  context
);
assert.deepEqual(Array.from(futureReservations, event => event.lugar), ['Hoy', 'Futuro']);
context.futureReservations = futureReservations;
const agendaText = vm.runInContext(
  'window.ReservasEventData.formatAgendaText(futureReservations)',
  context
);
assert(agendaText.startsWith('DICIEMBRE DE 2026\nMiércoles, 23 de diciembre de 2026\n'));
assert(agendaText.includes('\n\nENERO DE 2027\nSábado, 2 de enero de 2027\n'));
assert(agendaText.includes('Hoy'));
assert(agendaText.includes('María'));
assert(agendaText.includes('7:01a. m. 📍Hoy 👤 María'));
assert(!agendaText.includes(' · '));
assert(!agendaText.includes('\n\n\n'));
assert(!agendaText.includes('🎺 AGENDA'));
assert(!agendaText.includes('Dato interno'));
assert(!agendaText.includes('músicos'));
assert(!agendaText.includes('Llamar al llegar'));
assert(!agendaText.includes('555-0100'));
assert(!agendaText.includes('300000'));
assert(!agendaText.includes('50000'));
assert(!agendaText.includes('250000'));
assert(!agendaText.includes('1000'));
assert(!agendaText.includes('200'));

context.compactSample = [{
  fecha: '2026-12-23',
  hora: '18:30:00',
  lugar: 'Marinilla',
  encargado: 'Cacho'
}];
assert.equal(
  vm.runInContext('window.ReservasEventData.formatAgendaText(compactSample)', context),
  'DICIEMBRE DE 2026\nMiércoles, 23 de diciembre de 2026\n  • 6:30p. m. 📍Marinilla 👤 Cacho'
);

context.orderReservations = [
  {fecha: '2026-12-24', hora: '20:00:00', lugar: 'Casa', encargado: 'Ximena'},
  {fecha: '2026-12-24', hora: '19:00:00', lugar: 'Zeta', encargado: 'Andrés'},
  {fecha: '2026-12-24', hora: '19:00:00', lugar: 'Alfa', encargado: 'Zoe'},
  {fecha: '2026-12-24', hora: '19:00:00', lugar: 'Alfa', encargado: 'Ana'}
];
const orderedAgendaText = vm.runInContext(
  'window.ReservasEventData.formatAgendaText(orderReservations)',
  context
);
assert.equal(
  (orderedAgendaText.match(/Jueves, 24 de diciembre de 2026/g) || []).length,
  1
);
const reservationOrder = [
  '  • 7:00p. m. 📍Alfa 👤 Ana',
  '  • 7:00p. m. 📍Alfa 👤 Zoe',
  '  • 7:00p. m. 📍Zeta 👤 Andrés',
  '  • 8:00p. m. 📍Casa 👤 Ximena'
].map(reservation => orderedAgendaText.indexOf(reservation));
assert(reservationOrder.every((position, index) =>
  position !== -1 && (index === 0 || reservationOrder[index - 1] < position)
));

context.scheduleEvents = [
  {id: 'other', fecha: '2026-12-24', hora: '19:20:00', lugar: 'Centro'},
  {id: 'far', fecha: '2026-12-24', hora: '21:00:00', lugar: 'Norte'}
];
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.findSchedulingConflict(scheduleEvents, '2026-12-24', '19:45', null)?.id`,
    context
  ),
  'other'
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.findSchedulingConflict(scheduleEvents, '2026-12-24', '19:45', 'other')`,
    context
  ),
  null
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.findSchedulingConflict(scheduleEvents, '2026-12-24', '20:30', null)`,
    context
  ),
  null
);

console.log('Event data mapping tests passed.');
