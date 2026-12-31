const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = vm.createContext({
  console,
  document: {
    addEventListener() {},
    createElement() {
      return {
        set textContent(value) {
          this.innerHTML = String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        }
      };
    }
  },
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
vm.runInContext(fs.readFileSync('js/auth.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/reservations.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/calendar.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/stats.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/agenda-views.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/agenda-data.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/profile.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/share-agenda.js', 'utf8'), context);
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
  notas: 'public legacy value must never be displayed',
  lugar: 'Querétaro',
  encargado: 'Tatan',
  pago: 150000,
  num_musicos: 8,
  trans_pago: 50000,
})`, context);

assert.equal(databaseEvent.id, 'event-1');
assert.equal(databaseEvent.notas, '');
assert.equal(databaseEvent.hora, '7:30 PM');
assert.equal(databaseEvent._timeValue, '19:30');
assert.equal(databaseEvent.pago, '150000');
assert.equal(databaseEvent.numMusicos, '8');
assert.equal(databaseEvent.pagoMusico, '150000');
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
  pago: 560000,
  pago_musico: 70000,
  num_musicos: 8,
  event_private_details: {
    notas: 'Nota privada',
    cliente_contacto: '555-0100',
    valor_evento: 300000,
    abono_cliente: 50000,
    valor_cobrar_cliente: 250000,
    pago_sonido: 20000,
    gasto_extra: 10000
  }
})`, context);
assert.equal(privateDatabaseEvent.createdBy, 'owner-1');
assert.equal(privateDatabaseEvent.pago, '70000');
assert.equal(privateDatabaseEvent.pagoMusico, '70000');
assert.equal(privateDatabaseEvent.notas, 'Nota privada');
assert.equal(privateDatabaseEvent.clienteContacto, '555-0100');
assert.equal(privateDatabaseEvent.valorEvento, '300000');
assert.equal(privateDatabaseEvent.abonoCliente, '50000');
assert.equal(privateDatabaseEvent.valorCobrarCliente, '250000');
assert.equal(privateDatabaseEvent.pagoSonido, '20000');
assert.equal(privateDatabaseEvent.gastoExtra, '10000');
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
  pagoMusico: {value: '125000'},
  numMusicos: {value: '7'},
  transPago: {value: '25000'},
  clienteContacto: {value: '  555-0100  '},
  valorEvento: {value: '300000'},
  abonoCliente: {value: '50000'},
  valorCobrarCliente: {value: '250000'},
  pagoSonido: {value: '20000'},
  gastoExtra: {value: '10000'}
}};
const databasePayload = vm.runInContext('eventFormToDatabase(eventForm)', context);

assert.equal(databasePayload.fecha, '2026-12-23');
assert.equal(databasePayload.hora, '20:15');
assert.equal(databasePayload.dia.length > 0, true);
assert.equal(databasePayload.pago, 125000);
assert.equal(Object.hasOwn(databasePayload, 'notas'), false);
assert.equal(Object.hasOwn(databasePayload, 'avisos'), false);
assert.equal(databasePayload.pago_musico, 125000);
assert.equal(databasePayload.num_musicos, 7);
assert.equal(databasePayload.trans_pago, 25000);
context.defaultPayForm = {elements: {
  fecha: {value: '2026-12-23'},
  hora: {value: '20:15'},
  lugar: {value: 'Centro'},
  encargado: {value: 'Cacho'},
  notas: {value: ''},
  pagoMusico: {value: '70000'},
  numMusicos: {value: '8'},
  transPago: {value: '0'}
}};
const defaultPayPayload = vm.runInContext('eventFormToDatabase(defaultPayForm)', context);
assert.equal(defaultPayPayload.pago_musico, 70000);
assert.equal(defaultPayPayload.pago, 70000);

context.legacyEditForm = {elements: {
  fecha: {value: '2026-12-23'},
  hora: {value: '20:15'},
  lugar: {value: 'Centro'},
  encargado: {value: 'Cacho'},
  notas: {value: ''},
  pagoMusico: {value: '100000'},
  numMusicos: {value: '3'},
  transPago: {value: '0'}
}};
assert.equal(
  vm.runInContext('eventFormToDatabase(legacyEditForm).pago', context),
  100000
);
const privateDatabasePayload = vm.runInContext(
  'window.ReservasEventData.privateEventFormToDatabase(eventForm)',
  context
);
assert.equal(privateDatabasePayload.notas, 'Prueba');
assert.equal(privateDatabasePayload.cliente_contacto, '555-0100');
assert.equal(privateDatabasePayload.valor_evento, 300000);
assert.equal(privateDatabasePayload.abono_cliente, 50000);
assert.equal(privateDatabasePayload.valor_cobrar_cliente, 250000);
assert.equal(privateDatabasePayload.pago_sonido, 20000);
assert.equal(privateDatabasePayload.gasto_extra, 10000);

context.emptyPrivateForm = {elements: {
  notas: {value: ''},
  clienteContacto: {value: ' '},
  valorEvento: {value: ''},
  abonoCliente: {value: ''},
  valorCobrarCliente: {value: ''},
  pagoSonido: {value: ''},
  gastoExtra: {value: ''}
}};
const emptyPrivatePayload = vm.runInContext(
  'window.ReservasEventData.privateEventFormToDatabase(emptyPrivateForm)',
  context
);
assert.equal(emptyPrivatePayload.cliente_contacto, null);
assert.equal(emptyPrivatePayload.valor_evento, null);
assert.equal(emptyPrivatePayload.abono_cliente, null);
assert.equal(emptyPrivatePayload.valor_cobrar_cliente, null);
assert.equal(emptyPrivatePayload.pago_sonido, null);
assert.equal(emptyPrivatePayload.gasto_extra, null);

assert.equal(
  vm.runInContext(
    `window.ReservasEventData.calculateEventUtility(300000, [70000, 20000, 50000, 10000])`,
    context
  ),
  150000
);
assert.equal(
  vm.runInContext(`window.ReservasEventData.calculateEventUtility('', [70000, 0, 0, 0])`, context),
  null
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.calculateTotalMusicianPay({
      pago: '70000', pagoMusico: '70000', numMusicos: '8'
    })`,
    context
  ),
  560000
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.calculateTotalMusicianPay({
      pago: '150000', pagoMusico: '', numMusicos: '8'
    })`,
    context
  ),
  1200000
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.individualMusicianPay({
      pago: '420000', pagoMusico: '70000', numMusicos: '6'
    })`,
    context
  ),
  70000
);
assert.equal(
  vm.runInContext(
    `window.ReservasEventData.individualMusicianPay({
      pago: '80000', pagoMusico: '', numMusicos: '6'
    })`,
    context
  ),
  80000
);

const validForm = {
  elements: {
    fecha: {value: '2026-12-23', min: '2026-12-01', max: '2026-12-31'},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    encargado: {value: 'Cacho'},
    pagoMusico: {value: '125000'},
    numMusicos: {value: '7'},
    transPago: {value: '25000'},
    pagoSonido: {value: '0'},
    gastoExtra: {value: ''},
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
    encargado: {value: '   '},
    pagoMusico: {value: '-1'},
    numMusicos: {value: '2.5'},
    transPago: {value: 'abc'},
    pagoSonido: {value: '-5'},
    gastoExtra: {value: 'x'},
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
assert(validationErrors.some(error => error.field === 'encargado'));
assert(validationErrors.some(error => error.field === 'pagoMusico'));
assert(validationErrors.some(error => error.field === 'numMusicos'));
assert(validationErrors.some(error => error.field === 'transPago'));
assert(validationErrors.some(error => error.field === 'pagoSonido'));
assert(validationErrors.some(error => error.field === 'gastoExtra'));
assert(validationErrors.some(error => error.field === 'valorEvento'));

const outOfMonthForm = {
  elements: {
    fecha: {value: '2027-01-01', min: '2026-12-01', max: '2026-12-31'},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    encargado: {value: 'Cacho'},
    pagoMusico: {value: '0'},
    numMusicos: {value: '1'},
    transPago: {value: '0'},
    pagoSonido: {value: '0'},
    gastoExtra: {value: ''}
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
    encargado: {value: 'Cacho'},
    pagoMusico: {value: '0'},
    numMusicos: {value: '1'},
    transPago: {value: '0'},
    pagoSonido: {value: '0'},
    gastoExtra: {value: ''}
  }
};
context.futureDateForm = futureDateForm;
assert.equal(vm.runInContext('window.ReservasEventData.validateEventForm(futureDateForm).valid', context), true);

const pastDateForm = {
  elements: {
    fecha: {value: '2026-12-22', min: '2026-12-23', max: ''},
    hora: {value: '20:15'},
    lugar: {value: 'Centro'},
    encargado: {value: 'Cacho'},
    pagoMusico: {value: '0'},
    numMusicos: {value: '1'},
    transPago: {value: '0'},
    pagoSonido: {value: '0'},
    gastoExtra: {value: ''}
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
assert(agendaText.startsWith('DICIEMBRE DE 2026\n23/12 Miércoles\n'));
assert(agendaText.includes('\n\nENERO DE 2027\n02/01 Sábado\n'));
assert(agendaText.includes('Hoy'));
assert(agendaText.includes('María'));
assert(agendaText.includes('7:01am 📍Hoy 👤María'));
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
  'DICIEMBRE DE 2026\n23/12 Miércoles\n• 6:30pm 📍Marinilla 👤Cacho'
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
  (orderedAgendaText.match(/24\/12 Jueves/g) || []).length,
  1
);
const reservationOrder = [
  '• 7:00pm 📍Alfa 👤Ana',
  '• 7:00pm 📍Alfa 👤Zoe',
  '• 7:00pm 📍Zeta 👤Andrés',
  '• 8:00pm 📍Casa 👤Ximena'
].map(reservation => orderedAgendaText.indexOf(reservation));
assert(reservationOrder.every((position, index) =>
  position !== -1 && (index === 0 || reservationOrder[index - 1] < position)
));
assert.deepEqual(orderedAgendaText.split('\n'), [
  'DICIEMBRE DE 2026',
  '24/12 Jueves',
  '• 7:00pm 📍Alfa 👤Ana',
  '• 7:00pm 📍Alfa 👤Zoe',
  '• 7:00pm 📍Zeta 👤Andrés',
  '• 8:00pm 📍Casa 👤Ximena'
]);
context.whitespaceReservations = [
  {fecha: '2026-12-24', hora: '00:00:00', lugar: ' Salón\n  principal ', encargado: '  Tatan\n  Pérez '},
  {fecha: '2026-12-25', hora: '12:00:00', lugar: 'Casa', encargado: 'Ana'},
  {fecha: '2026-12-26', hora: 'Por\n definir', lugar: 'Centro', encargado: ''}
];
assert.equal(
  vm.runInContext('window.ReservasEventData.formatAgendaText(whitespaceReservations)', context),
  ['DICIEMBRE DE 2026', '24/12 Jueves', '• 12:00am 📍Salón principal 👤Tatan Pérez',
    '25/12 Viernes', '• 12:00pm 📍Casa 👤Ana', '26/12 Sábado', '• Por definir 📍Centro'].join('\n')
);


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

context.profileEvents = [
  {
    id: 'profile-future',
    fecha: '2026-12-24',
    hora: '19:30:00',
    lugar: '<Casa>',
    encargado: 'Ana',
    pago: 560000,
    num_musicos: 8,
    trans_pago: 50000,
    event_private_details: {
      valor_evento: 800000,
      pago_sonido: 20000,
      gasto_extra: 10000
    }
  },
  {id: 'profile-past', fecha: '2026-12-22', hora: '18:00:00', lugar: 'Centro', encargado: 'Luis'}
];
const profileHtml = vm.runInContext(
  `currentUser = {email: 'usuario@example.test'};
   renderProfileEvents(profileEvents, {date: '2026-12-23', time: '07:00'})`,
  context
);
assert(profileHtml.includes('<strong>2</strong><span>Total agendado</span>'));
assert(profileHtml.includes('<strong>1</strong><span>Pasados</span>'));
assert(!profileHtml.includes('Próximos eventos'));
assert(!profileHtml.includes('Utilidad estimada'));

context.utilityEvents = [
  {
    encargado: 'Mateo',
    valorEvento: '800000',
    pagoMusico: '70000',
    numMusicos: '8',
    pago: '70000',
    pagoSonido: '20000',
    transPago: '50000',
    gastoExtra: '10000'
  },
  {
    encargado: 'Mateo',
    valorEvento: '300000',
    pagoMusico: '70000',
    numMusicos: '2',
    pago: '70000',
    pagoSonido: '',
    transPago: '20000',
    gastoExtra: '10000'
  },
  {
    encargado: 'Sin valor',
    valorEvento: '',
    pagoMusico: '70000',
    numMusicos: '5',
    pago: '350000',
    pagoSonido: '',
    transPago: '0',
    gastoExtra: ''
  },
  {
    encargado: 'Sin músicos registrados',
    valorEvento: '100000',
    pagoMusico: '70000',
    numMusicos: '0',
    pago: '0',
    pagoSonido: '',
    transPago: '0',
    gastoExtra: ''
  }
];
const monthlyUtilities = JSON.parse(vm.runInContext(
  'JSON.stringify(window.ReservasEventData.summarizeEventUtilities(utilityEvents))',
  context
));
assert.deepEqual(monthlyUtilities, {
  total: 290000,
  eventCount: 2,
  byEncargado: [{encargado: 'Mateo', total: 290000, eventCount: 2}]
});
const adminProfileHtml = vm.runInContext(`
  isEventAdmin = true;
  currentUser = {email: 'admin@example.test'};
  profileEvents[0].pagoMusico = '70000';
  profileEvents[0].pago = '70000';
  profileEvents[0].numMusicos = '8';
  profileEvents[0].transPago = '50000';
  profileEvents[0].valorEvento = '800000';
  profileEvents[0].pagoSonido = '20000';
  profileEvents[0].gastoExtra = '10000';
  renderProfileEvents(profileEvents, {date: '2026-12-23', time: '07:00'},
    window.ReservasEventData.summarizeProfileUtilities(profileEvents, {date: '2026-12-23', time: '07:00'}))
`, context);
assert(adminProfileHtml.includes('Utilidad estimada'));
assert(adminProfileHtml.includes('160.000'));
assert(!adminProfileHtml.includes('Próximos eventos'));



for (const row of [{pago: 70000}, {pago: 420000, pago_musico: 70000}, {pago: 70000, pago_musico: 70000}]) {
  const data = context.window.ReservasEventData;
  const event = data.databaseRowToEvent({...row, fecha: '2026-12-23', num_musicos: 6, trans_pago: 70000});
  assert.equal(event.pago, '70000');
  assert.equal(data.individualMusicianPay(event), 70000);
  assert.equal(data.calculateEventExpenses(event), 490000);
  assert.equal(data.calculateEventUtilityForEvent(event), null);
  Object.assign(event, {pagoSonido: '20000', gastoExtra: '10000', valorEvento: '800000'});
  assert.equal(data.calculateEventExpenses(event), 520000);
  assert.equal(data.calculateEventUtilityForEvent(event), 280000);
  event.numMusicos = '0';
  assert.equal(data.calculateEventExpenses(event), null);
  assert.equal(data.calculateEventUtilityForEvent(event), null);
}

// Si no hay valor contratado explícito, se deduce del abono y del saldo.
{
  const data = context.window.ReservasEventData;
  const event = data.databaseRowToEvent({
    id:'synthetic-deposit-balance', fecha:'2027-01-10', hora:'19:00', encargado:'Prueba',
    pago_musico:70000, num_musicos:5, trans_pago:40000,
    event_private_details:{valor_evento:null, abono_cliente:100000, valor_cobrar_cliente:500000, pago_sonido:10000}
  });
  assert.equal(data.calculateEventExpenses(event),400000);
  assert.equal(data.calculateEventUtilityForEvent(event),200000);
  assert.equal(data.calculateEventUtilityForEvent({...event, valorEvento:'700000'}),300000);
  assert.equal(data.calculateEventUtilityForEvent({...event, valorEvento:'0'}),-400000);
  assert.equal(data.calculateEventUtilityForEvent({...event, abonoCliente:'0'}),100000);
  assert.equal(data.calculateEventUtilityForEvent({...event, valorCobrarCliente:'0'}),-300000);
  for (const missing of [null, '', undefined, '-1', 'no válido']) {
    assert.equal(data.calculateEventUtilityForEvent({...event, abonoCliente:missing}),null);
    assert.equal(data.calculateEventUtilityForEvent({...event, valorCobrarCliente:missing}),null);
  }
  assert.equal(data.calculateEventUtilityForEvent({...event, valorEvento:'-1'}),null);
  const projection = data.summarizeProfileUtilities([event], {date:'2026-12-24',time:'19:00'});
  assert.equal(projection.byYear[0].total,0);
  assert.equal(projection.byYear[0].futureTotal,200000);
  assert.equal(projection.byYear[0].byEncargado[0].futureTotal,200000);
  assert.equal(projection.byYear[0].missingCount,0);
}

const report = context.window.ReservasEventData.summarizeProfileUtilities([
  {...context.utilityEvents[0],encargado:'Andrés',fecha:'2026-12-23',hora:'6:00 AM',_timeValue:'06:00:00'},
  {...context.utilityEvents[1],encargado:'  andres  ',fecha:'2026-12-23',hora:'9:00 PM',_timeValue:'21:00:00'},
  {...context.utilityEvents[2],encargado:'No incluido',fecha:'2026-12-21'},
  {...context.utilityEvents[0],encargado:'Otra persona',fecha:'2026-12-21',valorEvento:'0'},
  {...context.utilityEvents[0],encargado:'',fecha:'2026-12-21'},
  {...context.utilityEvents[0],encargado:'Saldo cero',fecha:'2026-12-21',valorEvento:'640000'}
],{date:'2026-12-23',time:'07:00'});
const byName = Object.fromEntries(report.byEncargado.map(manager=>[manager.encargado, manager]));
assert.equal(byName['Andrés'].pastTotal,160000);
assert.equal(byName['Andrés'].futureTotal,130000);
assert.equal(byName['Andrés'].total,160000);
assert.equal(byName['Andrés'].eventCount,2);
assert.equal(byName['Otra persona'].pastTotal,-640000);
assert.equal(byName['Saldo cero'].pastTotal,0);
assert.equal(byName['Saldo cero'].eventCount,1);
assert.equal(report.eventCount,4);
assert.equal(report.missingCount,2);
assert.deepEqual(JSON.parse(JSON.stringify(report.missingReasons)), {valorEvento:1,musicos:0,gastos:0,encargado:1});
assert.equal(report.total,-480000);
assert.equal(byName['No incluido'],undefined);

// Las utilidades mensuales usan el día del evento, incluso al cruzar años.
const baseUtility = context.utilityEvents[0];
const monthlyReport = context.window.ReservasEventData.summarizeProfileUtilities([
  {...baseUtility,encargado:'Tatán',fecha:'2025-12-31',valorEvento:'700000',createdBy:'otro'},
  {...baseUtility,encargado:'Tatán',fecha:'2026-12-23',_timeValue:'06:59:00',valorEvento:'800000'},
  {...baseUtility,encargado:' tatan ',fecha:'2026-12-23',_timeValue:'07:01:00',valorEvento:'650000',createdBy:'otro'},
  {...baseUtility,encargado:'Ana',fecha:'2026-12-24',valorEvento:'640000'},
  {...baseUtility,encargado:'Ana',fecha:'2026-12-30',valorEvento:''},
  {...baseUtility,encargado:'Ana',fecha:'2027-01-01',valorEvento:'500000'},
  {...baseUtility,encargado:'',fecha:'2027-02-01'}
],{date:'2026-12-23',time:'07:00'});
assert.equal(monthlyReport.currentMonth,'2026-12');
assert.equal(monthlyReport.currentYear,'2026');
assert.deepEqual(Array.from(monthlyReport.byYear, period => period.year), ['2027','2026','2025']);
assert.equal(monthlyReport.byYear[0].total,0);
assert.equal(monthlyReport.byYear[0].futureTotal,-140000);
assert.equal(monthlyReport.byYear[0].missingCount,1);
assert.equal(monthlyReport.byYear[1].total,160000);
assert.equal(monthlyReport.byYear[1].missingCount,1);
assert.equal(monthlyReport.byYear[2].total,60000);
assert.deepEqual(Array.from(monthlyReport.byMonth, period => period.month), ['2027-02','2027-01','2026-12','2025-12']);
const [excludedMonth, nextYear, december, priorYear] = monthlyReport.byMonth;
assert.equal(excludedMonth.eventCount,0);
assert.equal(excludedMonth.missingCount,1);
assert.equal(nextYear.futureTotal,-140000);
assert.equal(nextYear.total,0);
assert.equal(nextYear.pastCount,0);
assert.equal(december.pastTotal,160000);
assert.equal(december.total,160000);
assert.equal(december.futureTotal,10000);
assert.equal(december.eventCount,3);
assert.equal(december.missingCount,1);
assert.equal(december.missingReasons.valorEvento,1);
assert.equal(december.byEncargado.find(m => m.encargado === 'Tatán').eventCount,2);
assert.equal(december.byEncargado.find(m => m.encargado === 'Tatán').total,160000);
assert.equal(december.byEncargado.find(m => m.encargado === 'Ana').total,0);
assert.equal(priorYear.total,60000);
assert.equal(monthlyReport.total,220000);
for (const period of [monthlyReport, ...monthlyReport.byMonth, ...monthlyReport.byYear]) {
  assert.equal(period.total, period.pastTotal);
  assert.equal(period.byEncargado.reduce((total, manager) => total + manager.total, 0), period.total);
  for (const manager of period.byEncargado) assert.equal(manager.total, manager.pastTotal);
}
for (const field of ['total','eventCount','missingCount','pastTotal','futureTotal','pastCount','futureCount']) {
  assert.equal(monthlyReport.byMonth.reduce((total,period) => total + period[field], 0),monthlyReport[field]);
  assert.equal(monthlyReport.byYear.reduce((total,period) => total + period[field], 0),monthlyReport[field]);
}
for (const reason of Object.keys(monthlyReport.missingReasons)) {
  assert.equal(monthlyReport.byMonth.reduce((total,period) => total + period.missingReasons[reason], 0), monthlyReport.missingReasons[reason]);
  assert.equal(monthlyReport.byYear.reduce((total,period) => total + period.missingReasons[reason], 0), monthlyReport.missingReasons[reason]);
}
const emptyMonthlyReport = context.window.ReservasEventData.summarizeProfileUtilities([], {date:'2026-12-23',time:'07:00'});
assert.equal(emptyMonthlyReport.byMonth.length,1);
assert.equal(emptyMonthlyReport.byMonth[0].month,'2026-12');
assert.equal(emptyMonthlyReport.byMonth[0].eventCount,0);
assert.equal(emptyMonthlyReport.byYear.length,1);
assert.equal(emptyMonthlyReport.byYear[0].year,'2026');
assert.equal(emptyMonthlyReport.byYear[0].eventCount,0);
console.log('Event data mapping tests passed.');

{
  const data = context.window.ReservasEventData;
  assert.equal(data.clientBalance('800000', '200000'), 600000);
  assert.equal(data.clientBalance('0.30', '0.10'), 0.2);
  assert.equal(data.clientBalance('500000', '0'), 500000);
  assert.equal(data.clientBalance('500000', '500000'), 0);
  assert.equal(data.clientBalance('500000', ''), null);
  assert.equal(data.clientBalance(null, '100000'), null);
  const fields = {...context.eventForm.elements,
    valorEvento: {value:'800000',defaultValue:'800000'},
    abonoCliente: {value:'200000',defaultValue:'200000'},
    valorCobrarCliente: {value:'450000',defaultValue:'450000'}};
  const savedBalance = () => data.privateEventFormToDatabase({elements:fields}).valor_cobrar_cliente;
  assert.equal(savedBalance(),450000);
  fields.abonoCliente.value='300000';
  assert.equal(savedBalance(),500000);
  fields.abonoCliente.value='900000';
  assert.ok(data.validateEventForm({elements:{...validForm.elements,abonoCliente:fields.abonoCliente,
    valorEvento:fields.valorEvento}}).errors.some(error => error.field === 'abonoCliente'));
}

// La confirmación manual no depende solamente de la fecha programada.
{
  const data = context.window.ReservasEventData;
  const now = {date:'2030-05-20',time:'10:00'};
  const old = {fecha:'2030-05-19',hora:'12:00',encargado:'Ana',pagoMusico:'70000',numMusicos:'5',valorEvento:'600000',pagoSonido:'20000',transPago:'50000'};
  assert.equal(data.reservationPeriod({...old,realizado:true},now),'past');
  assert.equal(data.reservationPeriod({...old,realizado:false},now),'unconfirmed');
  assert.equal(data.reservationPeriod({...old,fecha:'2030-05-21',realizado:false},now),'future');
  assert.equal(data.reservationPeriod({...old,aplazado:true,fecha:null},now),'postponed');
  const utility = data.summarizeProfileUtilities([
    {...old,realizado:true},
    {...old,realizado:false},
    {...old,fecha:'2030-05-21',realizado:false}
  ], now);
  assert.equal(utility.pastCount,1);
  assert.equal(utility.futureCount,1);
  assert.equal(utility.unconfirmedCount,1);
  assert.equal(utility.pastTotal,180000);
  assert.equal(utility.futureTotal,180000);
}
