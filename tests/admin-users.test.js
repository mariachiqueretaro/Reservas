const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {stripTypeScriptTypes} = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const adminId = '00000000-0000-0000-0000-000000000001';
const memberId = '00000000-0000-0000-0000-000000000002';
const otherAdminId = '00000000-0000-0000-0000-000000000003';
const users = [
  {id: adminId, email: 'admin@example.test', app_metadata: {}, created_at: '2026-01-01', last_sign_in_at: '2026-01-02'},
  {id: memberId, email: 'member@example.test', app_metadata: {custom: true, confidential: 'not-returned'}, encrypted_password: 'not-returned'},
  {id: otherAdminId, email: 'admin2@example.test', app_metadata: {}}
];
const root = path.join(__dirname, '..');
const source = stripTypeScriptTypes(readFileSync(path.join(root, 'supabase/functions/admin-manage-users/index.ts'), 'utf8')
  .replace(/^import[^\n]+\n/, '').replace('export default', 'globalThis.edge ='));

function fixture({actorId = adminId, temporary = false, roleError = null, resetError = null, ready = true, lifecycleReady = true, disabled = false, auditError = null} = {}) {
  const calls = [];
  const roleIds = [adminId, otherAdminId];
  const client = {
    async rpc(name) {assert.ok(['admin_password_reset_ready','admin_user_lifecycle_ready'].includes(name)); return {data: name === 'admin_user_lifecycle_ready' ? lifecycleReady : ready};},
    from(table) {
      if (table === 'admin_user_audit') return {
        async insert(value) {calls.push(['audit', value]); return {error: auditError};},
        update(value) {return {async eq(key,id) {calls.push(['audit-finish',id,value]); return {error:null};}};}
      };
      assert.equal(table, 'event_admins');
      return {select(columns) {
        assert.equal(columns, 'user_id');
        return {
          eq(key, id) { return {async maybeSingle() {
            return {data: roleIds.includes(id) ? {user_id: id} : null, error: roleError};
          }}; },
          async in(key, ids) {return {data: roleIds.filter(id => ids.includes(id)).map(id => ({user_id: id})), error: null};}
        };
      }};
    },
    auth: {admin: {
      async getUserById(id) {const user = users.find(x => x.id === id); return {data: {user: user && {...user, ...(id === memberId && disabled ? {banned_until:'2099-01-01'} : {}), app_metadata: {...user.app_metadata, ...(id === actorId && temporary ? {must_change_password: true} : {})}}}};},
      async listUsers(params) {calls.push(['list', params]); return {data: {users: users.map(u => u.id === memberId && disabled ? {...u,banned_until:'2099-01-01'} : u), nextPage: 2}};},
      async updateUserById(id, params) {calls.push(['reset', id, params]); return {error: resetError};},
      async deleteUser(id, soft) {calls.push(['delete', id, soft]); return {error:null};}
    }}
  };
  const ctx = vm.createContext({Response, crypto: {randomUUID: () => 'audit-id'}, withSupabase: (options, handler) => request => handler(request, {supabaseAdmin: client, userClaims: actorId ? {id: actorId} : null})});
  vm.runInContext(source, ctx);
  const invoke = async payload => {
    const response = await ctx.edge.fetch(new Request('https://example.test', {method: 'POST', body: JSON.stringify(payload)}));
    return {status: response.status, data: await response.json(), cache: response.headers.get('Cache-Control')};
  };
  return {invoke, calls};
}

test('Edge Function rejects anonymous, members, temporary accounts and role lookup errors before Auth Admin operations', async () => {
  for (const [options, status] of [[{actorId: null}, 401], [{actorId: memberId}, 403], [{temporary: true}, 403], [{roleError: true}, 500]]) {
    const f = fixture(options);
    assert.equal((await f.invoke({action: 'list'})).status, status);
    assert.equal((await f.invoke({action: 'reset', userId: memberId, temporaryPassword: 'temporary-pass-123'})).status, status);
    assert.equal(f.calls.length, 0);
  }
});

test('user list is paginated, returns only approved fields and marks admin accounts protected', async () => {
  const f = fixture();
  const result = await f.invoke({action: 'list', page: 1});
  assert.equal(result.status, 200);
  assert.equal(result.cache, 'no-store');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0])), ['list', {page: 1, perPage: 25}]);
  assert.equal(result.data.hasNext, true);
  assert.deepEqual(result.data.users.map(x => [x.isAdmin, x.isSelf, x.canReset]), [[true,true,false], [false,false,true], [true,false,false]]);
  assert.doesNotMatch(JSON.stringify(result.data), /confidential|not-returned|encrypted_password|app_metadata/);
  assert.equal((await f.invoke({action: 'list', page: -1})).status, 400);
});

test('reset accepts only a valid non-admin target and preserves metadata without returning the password', async () => {
  const f = fixture();
  for (const userId of [adminId, otherAdminId]) assert.equal((await f.invoke({action: 'reset', userId, temporaryPassword: 'temporary-pass-123'})).status, 403);
  assert.equal((await f.invoke({action: 'reset', userId: memberId, temporaryPassword: 'short'})).status, 400);
  assert.equal((await f.invoke({action: 'reset', userId: 'invalid', temporaryPassword: 'temporary-pass-123'})).status, 400);
  assert.equal(f.calls.length, 0);
  const result = await f.invoke({action: 'reset', userId: memberId, temporaryPassword: 'temporary-pass-123'});
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, {reset: true});
  const [, id, params] = f.calls[0];
  assert.equal(id, memberId);
  assert.equal(params.password, 'temporary-pass-123');
  assert.equal(params.app_metadata.custom, true);
  assert.equal(params.app_metadata.must_change_password, true);
  assert.ok(params.app_metadata.reservas_password_reset_at > 0);
  const failure = fixture({resetError: {message: 'temporary-pass-123'}});
  const response = await failure.invoke({action: 'reset', userId: memberId, temporaryPassword: 'temporary-pass-123'});
  assert.equal(response.status, 400);
  assert.doesNotMatch(JSON.stringify(response.data), /temporary-pass-123/);
});

test('reset fails closed until the security migration has been applied', async () => {
  const f = fixture({ready: false});
  assert.equal((await f.invoke({action:'reset', userId: memberId, temporaryPassword:'temporary-pass-123'})).status, 503);
  assert.equal(f.calls.length, 0);
});


test('lifecycle actions require admin, readiness, and protect all administrators', async () => {
  for (const options of [{actorId: null}, {actorId: memberId}, {temporary:true}]) {
    const f=fixture(options);
    assert.ok([401,403].includes((await f.invoke({action:'disable',userId:memberId})).status));
    assert.equal(f.calls.length,0);
  }
  for (const action of ['disable','enable','delete']) {
    const f=fixture();
    for (const userId of [adminId,otherAdminId]) {
      assert.equal((await f.invoke({action,userId})).status,403);
    }
    assert.equal(f.calls.length,0);
  }
  const unready=fixture({lifecycleReady:false});
  assert.equal((await unready.invoke({action:'disable',userId:memberId})).status,503);
  assert.equal(unready.calls.length,0);
});
test('deactivate and reactivate are audited; the old JWT is invalidated on deactivate',async()=>{
  const f=fixture();
  const result=await f.invoke({action:'disable',userId:memberId});
  assert.equal(result.status,200);
  assert.deepEqual(result.data,{changed:true,action:'disable'});
  assert.equal(f.calls[0][0],'audit');
  assert.equal(f.calls[0][1].target_id,memberId);
  assert.equal(f.calls[1][2].ban_duration,'876000h');
  assert.ok(f.calls[1][2].app_metadata.reservas_password_reset_at>0);
  assert.equal(f.calls[2][2].status,'success');
  const disabled=fixture({disabled:true});
  const list=await disabled.invoke({action:'list'});
  assert.equal(list.data.users[1].isDisabled,true);
  assert.equal(list.data.users[1].canReset,false);
  assert.equal(list.data.users[1].canManageLifecycle,true);
  assert.equal((await disabled.invoke({action:'enable',userId:memberId})).status,200);
  assert.equal(disabled.calls[2][2].ban_duration,'none');
});
test('irreversible deletion requires suspension, exact email and prior audit',async()=>{
  const active=fixture();
  assert.equal((await active.invoke({action:'delete',userId:memberId,confirmation:'member@example.test'})).status,409);
  assert.equal(active.calls.length,0);
  const disabled=fixture({disabled:true});
  assert.equal((await disabled.invoke({action:'delete',userId:memberId,confirmation:'other@example.test'})).status,400);
  assert.equal(disabled.calls.length,0);
  assert.equal((await disabled.invoke({action:'delete',userId:memberId,confirmation:'member@example.test'})).status,200);
  assert.equal(disabled.calls[0][0],'audit');
  assert.deepEqual(disabled.calls[1],['delete',memberId,true]);
  assert.equal(disabled.calls[2][2].status,'success');
  const failure=fixture({auditError:true});
  assert.equal((await failure.invoke({action:'disable',userId:memberId})).status,500);
  assert.equal(failure.calls.length,1);
});
