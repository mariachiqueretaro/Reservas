const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js', 'js/reservations.js', 'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js', 'js/profile.js', 'js/share-agenda.js', 'app.js'];
const root = path.join(__dirname, '..');
const member = {id: 'member'};
const existing = {id: 'existing', createdBy: 'owner'};
const date = '2030-05-15';

function fixture({conflicts = [], rpcError = null, refreshError = null, confirm = true} = {}) {
  const calls = [];
  const ui = [];
  const client = {
    async rpc(name, args) {
      assert.equal(name, 'write_reservation');
      calls.push(['rpc', args]);
      return rpcError ? {data: null, error: rpcError} : {data: args.p_event_id || 'new', error: null};
    },
    from(table) {
      return {
        select(columns) {
          assert.equal(table, 'events');
          assert.equal(columns, 'id,fecha,hora,lugar,encargado');
          return {async eq(key, value) {
            calls.push(['schedule', key, value]);
            return {data: conflicts};
          }};
        },
        delete() {
          return {eq(key, id) {
            calls.push(['delete', table, key, id]);
            return {error: null, select: () => ({single: async () => ({error: null})})};
          }};
        }
      };
    }
  };
  const ctx = vm.createContext({
    console: {error() {}}, window: {confirm: () => confirm},
    document: {addEventListener() {}, getElementById: () => ({dataset: {revision: '7'}})}, client, member, existing, ui, refreshError
  });
  for (const file of scripts) {
    vm.runInContext(readFileSync(path.join(root, file), 'utf8'), ctx, {filename: file});
  }
  const run = code => vm.runInContext(code, ctx);
  run(`
    supabaseClient = client;
    currentUser = member;
    allEvents = [existing];
    closeModal = () => { activeEventId = null; ui.push('close'); };
    refreshAvailableMonths = async () => { ui.push('refresh'); if (refreshError) throw refreshError; };
    hideDataSections = () => { ui.push('hide'); };
    showBackendStatus = (message, level) => { ui.push([level, message]); };
    showPasswordChangeForm = () => { ui.push('password'); };
    showLoginForm = () => { ui.push('login'); };
  `);
  return {ctx, run, calls, ui};
}

function form(overrides = {}) {
  const values = {
    fecha: date, hora: '19:00', lugar: 'Lugar de prueba', encargado: 'Encargado de prueba',
    notas: '', pagoMusico: '70000', numMusicos: '6', transPago: '0',
    clienteContacto: 'Contacto de prueba', valorEvento: '600000', abonoCliente: '',
    valorCobrarCliente: '', pagoSonido: '0', gastoExtra: '', ...overrides
  };
  const elements = Object.fromEntries(Object.entries(values).map(([key, value]) => [
    key, {value, setAttribute() {}, focus() {}}
  ]));
  const errorBox = {textContent: ''};
  const submit = {disabled: false};
  return {
    elements, errorBox, submit, dataset: {revision: '7'}, reportValidity: () => true,
    querySelector: selector => selector === '#formError' ? errorBox : submit
  };
}

async function save(f, values = {}) {
  f.ctx.form = form(values);
  await f.run('saveEvent(form)');
  return f.ctx.form;
}

function renderUtilityDetail(f, overrides = {}) {
  f.ctx.detailOverrides = overrides;
  return f.run(`
    (() => {
      const body = {dataset: {}, innerHTML: '', querySelector: () => null};
      openModal = () => body;
      loadReservationHistory = async () => {};
      escapeHtml = value => String(value ?? '');
      const event = {
        id: 'utility-event', createdBy: 'member', encargado: 'Tatan',
        _dateObj: new Date(2030, 4, 15), _isPast: true,
        _safe: {hora: '7:00 PM', lugar: 'Lugar de prueba', encargado: 'Tatan', notas: ''},
        numMusicos: '6', pagoMusico: '70000', transPago: '50000',
        valorEvento: '800000', abonoCliente: '', valorCobrarCliente: '',
        pagoSonido: '20000', gastoExtra: '10000', ...detailOverrides
      };
      renderEventDetails(event);
      return body.innerHTML.match(/<div class="modal-row event-utility-row">.*?<div class="modal-value[^"]*">([^<]*)<\\/div>/)?.[0] || '';
    })()
  `);
}

test('admin detail shows the same individual utility as the manager analysis, including projections and losses', () => {
  const f = fixture();
  f.run('isEventAdmin = true');
  const realized = renderUtilityDetail(f);
  assert.match(realized, /UTILIDAD DEL ENCARGADO · Tatan/);
  assert.ok(realized.includes(f.run('formatMoney(300000)')));
  const projected = renderUtilityDetail(f, {
    _isPast: false, valorEvento: '', abonoCliente: '200000', valorCobrarCliente: '600000'
  });
  assert.match(projected, /UTILIDAD PROYECTADA DEL ENCARGADO · Tatan/);
  assert.ok(projected.includes(f.run('formatMoney(300000)')));
  assert.ok(renderUtilityDetail(f, {valorEvento: '400000'}).includes(f.run('formatMoney(-100000)')));
  assert.ok(renderUtilityDetail(f, {valorEvento: '500000'}).includes(f.run('formatMoney(0)')));
});

test('individual utility is hidden for reservations excluded from the analysis and non-admin sessions', () => {
  const f = fixture();
  f.run('isEventAdmin = true');
  for (const overrides of [{valorEvento: ''}, {numMusicos: '0'}, {gastoExtra: '-1'}, {encargado: '  '}]) {
    assert.equal(renderUtilityDetail(f, overrides), '');
  }
  f.run('isEventAdmin = false');
  assert.equal(renderUtilityDetail(f), '');
  f.run('currentUser = {id: "other"}');
  assert.equal(renderUtilityDetail(f), '');
  f.run('currentUser = null');
  assert.equal(renderUtilityDetail(f), '');
  f.run('currentUser = member; isEventAdmin = true; mustChangePassword = true');
  assert.equal(renderUtilityDetail(f), '');
});

test('anonymous and temporary-password sessions cannot create or delete reservations', async () => {
  const f = fixture();
  f.run('currentUser = null; openEventForm()');
  await save(f);
  await f.run('deleteEvent(existing.id)');
  f.run('currentUser = member; mustChangePassword = true; openEventForm()');
  await save(f);
  await f.run('deleteEvent(existing.id)');
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.ui, ['login', 'password', 'password', 'password']);
});

test('a member cannot edit or delete another owner’s reservation', async () => {
  const f = fixture();
  f.run('activeEventId = existing.id');
  const submitted = await save(f);
  assert.match(submitted.errorBox.textContent, /Solo el creador o el administrador/);
  await f.run('deleteEvent(existing.id)');
  assert.deepEqual(f.calls, []);
  assert.match(f.ui[0][1], /Solo el creador o el administrador/);
});

test('invalid reservation stops before querying Supabase', async () => {
  const f = fixture();
  const submitted = await save(f, {lugar: ''});
  assert.match(submitted.errorBox.textContent, /lugar es obligatorio/);
  assert.deepEqual(f.calls, []);
});

test('a scheduling conflict prevents any write', async () => {
  const f = fixture({conflicts: [{id: 'other', fecha: date, hora: '19:20', lugar: 'Prueba'}]});
  const submitted = await save(f);
  assert.match(submitted.errorBox.textContent, /30 minutos/);
  assert.deepEqual(f.calls, [['schedule', 'fecha', date]]);
  assert.equal(submitted.submit.disabled, false);
});

test('all basic fields are required and zero musicians is rejected', async () => {
  for (const field of ['fecha', 'hora', 'lugar', 'encargado', 'pagoMusico', 'numMusicos', 'transPago', 'pagoSonido']) {
    const f = fixture();
    const submitted = await save(f, {[field]: ''});
    assert.notEqual(submitted.errorBox.textContent, '', field);
    assert.deepEqual(f.calls, [], field);
  }
  for (const numMusicos of ['0', '-1', '2.5']) {
    const f = fixture();
    const submitted = await save(f, {numMusicos});
    assert.match(submitted.errorBox.textContent, /número de músicos/);
    assert.deepEqual(f.calls, []);
  }
});

test('a new reservation sends both payloads in exactly one RPC without client-supplied owner', async () => {
  const f = fixture();
  const submitted = await save(f, {notas:'Nota privada de prueba'});
  assert.equal(submitted.errorBox.textContent, '');
  assert.deepEqual(f.calls.map(c => c[0]), ['schedule', 'rpc']);
  const args = f.calls[1][1];
  assert.equal(args.p_event_id, null);
  assert.equal(args.p_revision, null);
  assert.equal(args.p_event.pago_musico, 70000);
  assert.equal(args.p_event.cliente_contacto, undefined);
  assert.equal(args.p_event.notas, undefined);
  assert.equal(args.p_private.notas, 'Nota privada de prueba');
  assert.equal(args.p_private.owner_id, undefined);
  assert.equal(args.p_private.event_id, undefined);
  assert.equal(args.p_private.cliente_contacto, 'Contacto de prueba');
  assert.equal(args.p_private.valor_evento, 600000);
  assert.deepEqual(f.ui, ['close', 'refresh']);
  assert.equal(submitted.submit.disabled, false);
});

test('administrator edits a reservation with one RPC and without changing its owner', async () => {
  const f = fixture({conflicts: [{id: existing.id, fecha: date, hora: '19:00'}]});
  f.run('isEventAdmin = true; activeEventId = existing.id');
  const submitted = await save(f);
  assert.equal(submitted.errorBox.textContent, '');
  assert.deepEqual(f.calls.map(c => c[0]), ['schedule', 'rpc']);
  assert.equal(f.calls[1][1].p_event_id, existing.id);
  assert.equal(f.calls[1][1].p_revision, 7);
  assert.equal(f.calls[1][1].p_private.owner_id, undefined);
});

test('basic data alone saves with zero transport and sound; optional values remain null', async () => {
  const f = fixture();
  const submitted = await save(f, {clienteContacto: '', valorEvento: '', gastoExtra: ''});
  assert.equal(submitted.errorBox.textContent, '');
  const args = f.calls[1][1];
  assert.equal(args.p_event.trans_pago, 0);
  assert.equal(args.p_private.pago_sonido, 0);
  for (const field of ['cliente_contacto','valor_evento','abono_cliente','valor_cobrar_cliente','gasto_extra']) {
    assert.equal(args.p_private[field], null, field);
  }
});

test('a failed atomic save never attempts an independent write or deletion', async () => {
  for (const editing of [false, true]) {
    const f = fixture({rpcError: {message: 'Simulated failure'}});
    if (editing) f.run('isEventAdmin = true; activeEventId = existing.id');
    const submitted = await save(f);
    assert.deepEqual(f.calls.map(c => c[0]), ['schedule', 'rpc']);
    assert.match(submitted.errorBox.textContent, /No fue posible guardar el evento/);
    assert.equal(submitted.submit.disabled, false);
    assert.deepEqual(f.ui, []);
  }
});

test('refresh failure after success does not report a failed save or retry it', async () => {
  const f = fixture({refreshError: new Error('connection lost')});
  const submitted = await save(f);
  assert.deepEqual(f.calls.map(c => c[0]), ['schedule', 'rpc']);
  assert.equal(submitted.errorBox.textContent, '');
  assert.match(f.ui.at(-1)[1], /La reserva se guardó/);
});

test('authorized deletion respects confirmation', async () => {
  const cancelled = fixture({confirm: false});
  cancelled.run('currentUser = {id: existing.createdBy}');
  await cancelled.run('deleteEvent(existing.id)');
  assert.deepEqual(cancelled.calls, []);
  const confirmed = fixture();
  confirmed.run('currentUser = {id: existing.createdBy}');
  await confirmed.run('deleteEvent(existing.id)');
  assert.equal(confirmed.calls.length, 1);
  assert.equal(confirmed.calls[0][0], 'rpc');
  const args = confirmed.calls[0][1];
  assert.equal(args.p_event_id, existing.id);
  assert.equal(args.p_revision, 7);
  assert.equal(args.p_delete, true);
  assert.equal(args.p_event, null);
  assert.equal(args.p_private, null);
  assert.equal(confirmed.ui[0], 'close');
  assert.match(confirmed.ui[1][1], /Papelera de reciclaje/);
  assert.deepEqual(confirmed.ui.slice(2), ['refresh', 'hide']);
});

test('postponed payload has no date or time and requires an advance', () => {
  const f = fixture();
  f.ctx.form = form({fecha:'', hora:'', abonoCliente:'120000'});
  f.ctx.form.elements.aplazado = {checked:true};
  assert.equal(f.run('window.ReservasEventData.validateEventForm(form).valid'),true);
  const payload = f.run('eventFormToDatabase(form)');
  assert.equal(payload.aplazado, true);
  assert.equal(payload.fecha, null);
  assert.equal(payload.hora, null);
  assert.equal(payload.dia, null);
  assert.equal(f.run('privateEventFormToDatabase(form).abono_cliente'),120000);
  f.ctx.form.elements.abonoCliente.value = '0';
  assert.equal(f.run('window.ReservasEventData.validateEventForm(form).valid'),false);
  f.ctx.form.elements.aplazado.checked = false;
  assert.equal(f.run('window.ReservasEventData.validateEventForm(form).valid'),false);
});

test('postponed save calls the atomic RPC without checking a nonexistent schedule', async () => {
  const f = fixture();
  f.ctx.form = form({fecha:'', hora:'', abonoCliente:'120000'});
  f.ctx.form.elements.aplazado = {checked:true};
  f.run("openPostponedPanel = () => ui.push('aplazados')");
  await f.run('saveEvent(form)');
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0][0],'rpc');
  assert.equal(f.calls[0][1].p_event.aplazado,true);
  assert.equal(f.calls[0][1].p_private.abono_cliente,120000);
});

test('postponed events never count as completed events in financial utility reports', () => {
  const f = fixture();
  f.run(`globalThis.postponed = databaseRowToEvent({
    id:'p', fecha:null, hora:null, aplazado:true, encargado:'Tatan', pago_musico:70000,
    num_musicos:6, trans_pago:0, event_private_details:{valor_evento:900000,abono_cliente:250000,pago_sonido:0,gasto_extra:0}
  })`);
  assert.equal(f.run('postponed.fecha'),'Sin fecha');
  assert.equal(f.run("window.ReservasEventData.isFutureReservation(postponed,{date:'2030-01-01',time:'12:00'})"),false);
  assert.equal(f.run("window.ReservasEventData.summarizeProfileUtilities([postponed],{date:'2030-01-01',time:'12:00'}).eventCount"),0);
});

test('pending deposits are rendered only within individual manager cards', () => {
  const f=fixture();
  f.ctx.deposits=[
    {encargado:'Tatan', total_pendiente:350000,total_aplazado:100000},
    {encargado:'Cacho',total_pendiente:270000,total_aplazado:70000}
  ];
  f.run('escapeHtml = value => String(value ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")');
  const html=f.run('renderDepositsByManager(deposits)');
  const cards=[...html.matchAll(/<article class="profile-utility-manager deposit-manager">([\s\S]*?)<\/article>/g)].map(m=>m[1]);
  assert.equal(cards.length,2);
  for(const [i,row] of f.ctx.deposits.entries()){
    assert.ok(cards[i].includes('<strong>'+row.encargado+'</strong>'));
    assert.ok(cards[i].includes(f.run('formatMoney('+row.total_pendiente+')')));
    assert.ok(cards[i].includes(f.run('formatMoney('+row.total_aplazado+')')));
  }
  assert.ok(!html.includes(f.run('formatMoney(620000)')));
  assert.ok(!html.includes(f.run('formatMoney(170000)')));
  assert.match(f.run('renderDepositsByManager([])'),/No hay abonos pendientes/);
  assert.match(f.run('renderDepositsByManager([{encargado:"<encargado>",total_pendiente:100,total_aplazado:0}])'),/&lt;encargado&gt;/);
  assert.match(f.run('renderDepositsByManager([{encargado:null,total_pendiente:100,total_aplazado:0}])'),/Sin encargado/);
});
