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

function fixture({conflicts = [], privateError = null, confirm = true} = {}) {
  const calls = [];
  const ui = [];
  const client = {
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
        insert(payload) {
          assert.equal(table, 'events');
          calls.push(['insert', payload]);
          return {select: () => ({single: async () => ({data: {id: 'new'}})})};
        },
        update(payload) {
          assert.equal(table, 'events');
          calls.push(['update', payload]);
          return {eq(key, id) {
            assert.equal(key, 'id');
            calls.push(['update-id', id]);
            return {select: () => ({single: async () => ({data: {id}})})};
          }};
        },
        upsert(payload, options) {
          assert.equal(table, 'event_private_details');
          calls.push(['upsert-private', payload, options]);
          return Promise.resolve({error: privateError});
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
    document: {addEventListener() {}}, client, member, existing, ui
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
    refreshAvailableMonths = async () => { ui.push('refresh'); };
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
    notas: '', avisos: '', pagoMusico: '70000', numMusicos: '6', transPago: '0',
    clienteContacto: 'Contacto de prueba', valorEvento: '600000', abonoCliente: '',
    valorCobrarCliente: '', pagoSonido: '', gastoExtra: '', ...overrides
  };
  const elements = Object.fromEntries(Object.entries(values).map(([key, value]) => [
    key, {value, setAttribute() {}, focus() {}}
  ]));
  const errorBox = {textContent: ''};
  const submit = {disabled: false};
  return {
    elements, errorBox, submit, reportValidity: () => true,
    querySelector: selector => selector === '#formError' ? errorBox : submit
  };
}

async function save(f, values = {}) {
  f.ctx.form = form(values);
  await f.run('saveEvent(form)');
  return f.ctx.form;
}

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

test('new reservation separates public and private fields and refreshes the agenda', async () => {
  const f = fixture();
  const submitted = await save(f);
  assert.equal(submitted.errorBox.textContent, '');
  assert.deepEqual(f.calls.map(c => c[0]), ['schedule', 'insert', 'upsert-private']);
  const publicData = f.calls[1][1];
  const privateData = f.calls[2][1];
  assert.equal(publicData.pago_musico, 70000);
  assert.equal(publicData.cliente_contacto, undefined);
  assert.equal(privateData.owner_id, member.id);
  assert.equal(privateData.event_id, 'new');
  assert.equal(privateData.cliente_contacto, 'Contacto de prueba');
  assert.equal(privateData.valor_evento, 600000);
  assert.deepEqual(f.ui, ['close', 'refresh']);
  assert.equal(submitted.submit.disabled, false);
});

test('administrator edits a reservation without changing its owner or conflicting with itself', async () => {
  const f = fixture({conflicts: [{id: existing.id, fecha: date, hora: '19:00'}]});
  f.run('isEventAdmin = true; activeEventId = existing.id');
  const submitted = await save(f);
  assert.equal(submitted.errorBox.textContent, '');
  assert.deepEqual(f.calls.map(c => c[0]), ['schedule', 'update', 'update-id', 'upsert-private']);
  assert.equal(f.calls[3][1].owner_id, existing.createdBy);
  assert.equal(f.calls[3][1].event_id, existing.id);
});

test('empty private details remove the old private row', async () => {
  const f = fixture();
  f.run('currentUser = {id: existing.createdBy}; activeEventId = existing.id');
  await save(f, {clienteContacto: '', valorEvento: ''});
  assert.deepEqual(f.calls.at(-1), ['delete', 'event_private_details', 'event_id', existing.id]);
});

test('a failed private save rolls back the new public reservation', async () => {
  const f = fixture({privateError: {message: 'Simulated failure'}});
  const submitted = await save(f);
  assert.deepEqual(f.calls.at(-1), ['delete', 'events', 'id', 'new']);
  assert.match(submitted.errorBox.textContent, /No se guardó el evento/);
  assert.equal(submitted.submit.disabled, false);
  assert.deepEqual(f.ui, []);
});

test('authorized deletion respects confirmation', async () => {
  const cancelled = fixture({confirm: false});
  cancelled.run('currentUser = {id: existing.createdBy}');
  await cancelled.run('deleteEvent(existing.id)');
  assert.deepEqual(cancelled.calls, []);
  const confirmed = fixture();
  confirmed.run('currentUser = {id: existing.createdBy}');
  await confirmed.run('deleteEvent(existing.id)');
  assert.deepEqual(confirmed.calls, [['delete', 'events', 'id', existing.id]]);
  assert.deepEqual(confirmed.ui, ['close', 'refresh', 'hide']);
});
