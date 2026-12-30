const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const user = {id: 'member', email: 'member@example.test', app_metadata: {}};
const admin = {id: 'admin', email: 'admin@example.test', app_metadata: {}};
const temporaryUser = {...user, app_metadata: {must_change_password: true}};
const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js', 'js/reservations.js', 'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js', 'js/profile.js', 'js/share-agenda.js', 'app.js'];

function fixture() {
  const nodes = new Map();
  const timers = [];
  const calls = [];
  function node(id) {
    if (!nodes.has(id)) {
      nodes.set(id, {
        textContent: '', innerHTML: '', hidden: false, disabled: false,
        dataset: {}, classList: {contains: () => false, remove() {}},
        setAttribute() {},
        replaceChildren() {this.innerHTML = ''; }
      });
    }
    return nodes.get(id);
  }
  const ctx = vm.createContext({
    console: {error() {}}, window: {location: {hash: '', pathname: '/Reservas/'}}, Response, URLSearchParams,
    document: {
      addEventListener() {},
      getElementById(id) {
        return id === 'passwordChangeForm' ? nodes.get(id) || null : node(id);
      },
      body: {style: {}}
    },
    setTimeout(fn) {timers.push(fn);}
  });
  for (const file of scripts) {
    vm.runInContext(readFileSync(path.join(root, file), 'utf8'), ctx, {filename: file});
  }
  const client = {
    auth: {
      async signInWithPassword(credentials) {
        calls.push(['signInWithPassword', credentials]);
        return {data: {user}, error: null};
      },
      async signOut() {
        calls.push(['signOut']);
        return {error: null};
      }
    },
    functions: {
      async invoke(name, {body}) {
        calls.push([name, body]);
        return {data: {email: body.email}, error: null};
      }
    },
    from(table) {
      assert.equal(table, 'event_admins');
      return {
        select(column) {
          assert.equal(column, 'user_id');
          return {
            eq(key, id) {
              assert.equal(key, 'user_id');
              return {
                async maybeSingle() {return {data: id === admin.id ? {user_id: id} : null};}
              };
            }
          };
        }
      };
    }
  };
  Object.assign(ctx, {client, user, admin, temporaryUser});
  const run = code => vm.runInContext(code, ctx);
  run('supabaseClient = client');
  return {ctx, client, run, node, timers, calls};
}

function form(values) {
  const fields = {};
  for (const [key, value] of Object.entries(values)) fields[key] = {value};
  const elements = new Map();
  return {
    elements: fields, resetCalled: false,
    reportValidity() {return true;},
    reset() { this.resetCalled = true; },
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, {textContent: '', disabled: false});
      return elements.get(selector);
    }
  };
}

test('script order loads shared auth bindings before app.js', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const sources = Array.from(html.matchAll(/<script src="([^"]+)"/g), match => match[1]);
  const files = sources.map(source => source.split('?')[0]);
  const version = sources.find(source => source.startsWith('app.js?'))?.split('?')[1];
  assert.match(version || '', /^v=.+$/);
  const lazy = ['js/calendar.js', 'js/profile.js', 'js/statistics-view.js'];
  const eager = scripts.filter(file => !lazy.includes(file));
  assert.deepEqual(files.filter(file => scripts.includes(file)), eager);
  for (const file of eager) {
    assert.match(sources.find(source => source.startsWith(file + '?')) || '', /\?v=.+$/);
  }
  const app = readFileSync(path.join(root, 'app.js'), 'utf8');
  for (const file of lazy) {
    assert.ok(!files.includes(file));
    assert.ok(app.includes("'" + path.basename(file, '.js') + "'"), file);
  }
  const {run} = fixture();
  assert.equal(run('typeof initializeSupabase'), 'function');
  assert.equal(run('typeof openEventForm'), 'function');
});

test('anonymous, member, admin and temporary-password controls remain distinct', async () => {
  const {run, node} = fixture();
  run('updateAuthControls()');
  assert.equal(node('authStatus').textContent, 'Solo lectura');
  assert.equal(node('loginButton').hidden, false);
  assert.equal(node('addEventButton').disabled, true);
  assert.equal(node('addEventButton').hidden, true);
  assert.equal(node('shareAgendaButton').hidden, true);
  assert.equal(node('inviteUserButton').hidden, true);

  run('currentUser = user; updateAuthControls()');
  assert.equal(node('profileButton').hidden, false);
  assert.equal(node('addEventButton').disabled, false);
  assert.equal(node('addEventButton').hidden, false);
  assert.equal(node('shareAgendaButton').hidden, false);
  assert.equal(node('inviteUserButton').hidden, true);

  run('currentUser = admin');
  await run('refreshEventAdminStatus(admin)');
  assert.equal(node('inviteUserButton').hidden, false);
  assert.match(node('authStatus').textContent, /Administrador/);

  run('currentUser = temporaryUser; mustChangePassword = true; isEventAdmin = false; updateAuthControls()');
  assert.equal(node('profileButton').hidden, true);
  assert.equal(node('addEventButton').disabled, true);
  assert.equal(node('addEventButton').hidden, true);
  assert.equal(node('shareAgendaButton').hidden, true);
  assert.equal(node('shareAgendaButton').disabled, true);
  assert.match(node('authStatus').textContent, /Cambio de contraseña requerido/);
});

test('login uses the existing SDK call; invalid credentials show an error', async () => {
  const {ctx, run, client, calls} = fixture();
  ctx.form = form({email: ' member@example.test ', password: 'temporary-password'});
  await run('login(form)');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['signInWithPassword', {
    email: user.email, password: 'temporary-password'
  }]);
  assert.equal(ctx.form.querySelector('[type="submit"]').disabled, false);
  client.auth.signInWithPassword = async () => ({error: new Error('Invalid login')});
  await run('login(form)');
  assert.match(ctx.form.querySelector('#formError').textContent, /Invalid login/);
});

test('admin creation uses the existing Edge Function and validates password confirmation', async () => {
  const {ctx, run, calls} = fixture();
  ctx.form = form({email: ' MEMBER@example.test ', temporaryPassword: 'temporary-password', confirmTemporaryPassword: 'wrong'});
  run('currentUser = user');
  await run('createUser(form)');
  assert.equal(calls.length, 0);
  run('currentUser = admin; isEventAdmin = true');
  await run('createUser(form)');
  assert.match(ctx.form.querySelector('#createUserError').textContent, /no coinciden/);
  assert.equal(calls.length, 0);
  ctx.form.elements.confirmTemporaryPassword.value = 'temporary-password';
  await run('createUser(form)');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), ['admin-create-user', {
    email: user.email, temporaryPassword: 'temporary-password'
  }]);
  assert.equal(ctx.form.resetCalled, true);
});

test('mandatory password change invokes Edge Function and signs in with the new password', async () => {
  const {ctx, run, calls, node} = fixture();
  ctx.form = form({currentPassword: 'temporary-password', newPassword: 'new-password-123', confirmNewPassword: 'new-password-123'});
  run('currentUser = temporaryUser; mustChangePassword = true; reloadAgendaAfterPasswordChange = async () => {}');
  await run('changePassword(form)');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['complete-password-change', {currentPassword: 'temporary-password', newPassword: 'new-password-123'}],
    ['signInWithPassword', {email: user.email, password: 'new-password-123'}]
  ]);
  assert.equal(run('mustChangePassword'), false);
  assert.equal(node('addEventButton').disabled, false);
  assert.equal(node('addEventButton').hidden, false);
  assert.equal(node('shareAgendaButton').hidden, false);
});

test('logout and user changes clear private data and pending agenda requests', async () => {
  const {run, calls, node, timers} = fixture();
  run(`currentUser = admin; isEventAdmin = true;
    allEvents = [{createdBy: 'admin', clienteContacto: 'private', valorEvento: '100', notas:'secret', _safe:{notas:'secret'}}];
    handleAuthStateChange('SIGNED_OUT', null)`);
  assert.equal(run('currentUser'), null);
  assert.equal(run('isEventAdmin'), false);
  assert.equal(run('allEvents[0].clienteContacto'), '');
  assert.equal(run('allEvents[0].valorEvento'), '');
  assert.equal(run('allEvents[0].notas'), '');
  assert.equal(run('allEvents[0]._safe.notas'), '');
  assert.equal(run('monthLoadRequestId'), 1);
  assert.equal(node('addEventButton').disabled, true);
  assert.equal(node('addEventButton').hidden, true);
  assert.equal(node('shareAgendaButton').hidden, true);

  run("handleAuthStateChange('SIGNED_IN', {user})");
  assert.equal(run('currentUser.id'), user.id);
  assert.equal(run('monthLoadRequestId'), 2);
  assert.equal(timers.length, 1);
  run("handleAuthStateChange('TOKEN_REFRESHED', {user})");
  assert.equal(run('monthLoadRequestId'), 2);
  await run('logout()');
  assert.deepEqual(calls, [['signOut']]);
});

test('late admin lookup does not grant permissions to a different account', async () => {
  const {run, client} = fixture();
  let resolveLookup;
  client.from = () => ({select: () => ({eq: () => ({
    maybeSingle: () => new Promise(resolve => {resolveLookup = resolve;})
  })})});
  run('currentUser = admin');
  const refresh = run('refreshEventAdminStatus(admin)');
  run('currentUser = user');
  resolveLookup({data: {user_id: admin.id}});
  await refresh;
  assert.equal(run('isEventAdmin'), false);
});

test('initialization restores a session, checks the role and subscribes to auth changes', async () => {
  const {ctx, run, client, node} = fixture();
  let onAuthChange;
  let monthsRefreshed = 0;
  client.auth.getSession = async () => ({data: {session: {user: admin}}, error: null});
  client.auth.onAuthStateChange = callback => {onAuthChange = callback;};
  ctx.window.SUPABASE_CONFIG = {url: 'https://mock.example.test', anonKey: 'public-test-key'};
  ctx.loadSdk = async () => ({
    createClient(url, key) {
      assert.equal(url, ctx.window.SUPABASE_CONFIG.url);
      assert.equal(key, ctx.window.SUPABASE_CONFIG.anonKey);
      return client;
    }
  });
  ctx.refreshMonths = async () => {monthsRefreshed++;};
  run('supabaseClient = null; refreshAvailableMonths = refreshMonths');
  await run('initializeSupabase(loadSdk)');
  assert.equal(run('currentUser.id'), admin.id);
  assert.equal(run('isEventAdmin'), true);
  assert.equal(monthsRefreshed, 1);
  assert.match(node('authStatus').textContent, /Administrador/);
  assert.equal(typeof onAuthChange, 'function');

  onAuthChange('SIGNED_OUT', null);
  assert.equal(run('currentUser'), null);
  assert.equal(run('isEventAdmin'), false);
  assert.equal(node('authStatus').textContent, 'Solo lectura');
});

test('missing Supabase config preserves the setup warning without importing the SDK', async () => {
  const {ctx, run, node} = fixture();
  ctx.loadSdk = async () => {assert.fail('SDK must not load without config');};
  run('supabaseClient = null');
  await run('initializeSupabase(loadSdk)');
  assert.match(node('backendStatusPanel').textContent, /Configura la URL/);
  assert.match(node('tableBody').innerHTML, /Configura Supabase/);
  assert.equal(node('addEventButton').disabled, true);
  assert.equal(node('addEventButton').hidden, true);
  assert.equal(node('shareAgendaButton').hidden, true);
});

test('reset form validates matching passwords and authorizes only an active admin', async () => {
  const {ctx, run, client, calls} = fixture();
  ctx.form = form({temporaryPassword:'temporary-pass-123', confirmTemporaryPassword:'mismatch'});
  ctx.form.dataset = {userId: 'member', page: '1'};
  run('currentUser = user; openAdminUsersPanel = async () => {}');
  await run('resetUserPassword(form)');
  assert.equal(calls.length, 0);
  run('currentUser = admin; isEventAdmin = true');
  await run('resetUserPassword(form)');
  assert.match(ctx.form.querySelector('#resetUserError').textContent, /no coinciden/);
  assert.equal(calls.length, 0);
  ctx.form.elements.confirmTemporaryPassword.value = 'temporary-pass-123';
  client.functions.invoke = async (name, {body}) => {calls.push([name, body]); return {data: {reset: true}};};
  await run('resetUserPassword(form)');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['admin-manage-users', {action:'reset',userId:'member',temporaryPassword:'temporary-pass-123'}]]);
  assert.equal(ctx.form.resetCalled, true);
});


test('only non-admin user cards get lifecycle buttons; deletion requires prior suspension', () => {
  const {ctx, run} = fixture();
  run('escapeHtml = value => String(value)');
  ctx.cardUser = {id:'member', email:'member@example.test', canManageLifecycle:true, canReset:true};
  assert.match(run('renderAdminUserCard(cardUser, 0)'), /Desactivar/);
  assert.doesNotMatch(run('renderAdminUserCard(cardUser, 0)'), />Eliminar</);
  ctx.cardUser.isDisabled=true;
  assert.match(run('renderAdminUserCard(cardUser, 0)'), /Reactivar/);
  assert.match(run('renderAdminUserCard(cardUser, 0)'), />Eliminar</);
  ctx.cardUser.isAdmin=true;
  assert.doesNotMatch(run('renderAdminUserCard(cardUser, 0)'), /Restablecer contraseña|Reactivar|>Eliminar</);
});

test('lifecycle requests are authorized and deletion sends the typed confirmation', async () => {
  const {ctx, run, client, calls} = fixture();
  ctx.form = form({confirmation:'member@example.test'});
  ctx.form.dataset = {userId:'member',page:'1',actionName:'delete'};
  run('currentUser = user; openAdminUsersPanel = async () => {}');
  await run('changeUserLifecycle(form)');
  assert.equal(calls.length,0);
  run('currentUser = admin; isEventAdmin = true');
  client.functions.invoke = async (name,{body})=>{calls.push([name,body]);return {data:{changed:true,action:'delete'}};};
  await run('changeUserLifecycle(form)');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['admin-manage-users',{action:'delete',userId:'member',confirmation:'member@example.test'}]]);
});
