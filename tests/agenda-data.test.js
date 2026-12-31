const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['js/date-utils.js', 'js/event-data.js', 'js/auth.js', 'js/reservations.js',
  'js/calendar.js', 'js/stats.js', 'js/agenda-views.js', 'js/agenda-data.js', 'js/profile.js', 'js/share-agenda.js', 'app.js'];
const root = path.join(__dirname, '..');

function fixture(responses = [], metadata = []) {
  const calls = [], ui = [], frames = [], nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      innerHTML: '', textContent: '', value: '', classList: {contains: () => false}
    });
    return nodes.get(id);
  };
  const client = {
    from(table) {
      const q = {table, operations: []};
      calls.push(q);
      const chain = {};
      for (const method of ['select','order','limit','eq','gte','lt','range','or','gt']) {
        chain[method] = (...args) => {q.operations.push([method,...args]); return chain;};
      }
      chain.then = (resolve, reject) => {
        const response = responses.shift();
        if (response === undefined) return Promise.reject(new Error('Missing mock response')).then(resolve,reject);
        return Promise.resolve(response).then(resolve,reject);
      };
      return chain;
    },
    async rpc(name, args) {
      calls.push({rpc:name,args});
      return metadata.shift() || {data: [], error: null};
    }
  };
  const ctx = vm.createContext({
    console: {error() {}, log() {}, warn() {}}, window: {}, client, ui,
    document: {
      addEventListener() {}, getElementById: node,
      createElement() {
        return {set textContent(value) {
          this.innerHTML = String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        }};
      }
    },
    requestAnimationFrame: callback => frames.push(callback)
  });
  for (const file of scripts) {
    vm.runInContext(readFileSync(path.join(root,file),'utf8'),ctx,{filename:file});
  }
  const run = code => vm.runInContext(code,ctx);
  run(`
    supabaseClient = client;
    currentMonth = 'mayo-2030';
    SHEETS_CONFIG[currentMonth] = {year:2030,month:4,label:'Mayo 2030'};
    SHEETS_CONFIG['junio-2030'] = {year:2030,month:5,label:'Junio 2030'};
    initMonthSelector = () => ui.push('selector');
    hideDataSections = () => ui.push('hide');
    showBackendStatus = (message,type) => ui.push([type,message]);
    clearBackendStatus = () => ui.push('clear');
    switchMonth = key => ui.push(['month',key]);
    renderAll = () => ui.push('render');
    switchToDefaultTab = key => ui.push(['default',key]);
    switchTab = key => ui.push(['tab',key]);
  `);
  return {node, run, ctx, calls, ui, frames};
}

function row(id, fecha = '2030-05-10', hora = '19:00') {
  return {id, fecha, hora, lugar:'Lugar <prueba>', encargado:'Tatan', notas:'Nota migrada',
    pago:70000, pago_musico:70000, num_musicos:6, trans_pago:10000};
}
const ok = data => ({data,error:null});
const operation = (call, name) => call.operations.find(x=>x[0]===name);
const json = value => JSON.parse(JSON.stringify(value));
function deferred() {
  let resolve;
  const promise = new Promise(r => {resolve=r;});
  return {promise,resolve};
}

test('available months are deduplicated and invalid date strings are ignored', async () => {
  const f = fixture([], [ok(['2030-06-03','2030-05-10','2030-05-12','bad'])]);
  await f.run('refreshAvailableMonths(false)');
  assert.deepEqual(json(f.run('Object.keys(SHEETS_CONFIG).sort()')), ['junio-2030','mayo-2030']);
  assert.equal(f.calls[0].rpc, 'reservation_months');
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.ui,['selector']);
});

test('an empty or failed month lookup does not select a nonexistent month', async () => {
  const empty = fixture([ok([])]);
  await empty.run('refreshAvailableMonths()');
  assert.equal(empty.run('monthSelected'),false);
  assert.deepEqual(json(empty.ui),['selector','hide',['info','No hay eventos con fecha programada.']]);
  const failed = fixture([{data:null,error:new Error('offline')}], [{data:null,error:{code:'PGRST202'}}]);
  await assert.rejects(failed.run('refreshAvailableMonths()'),/offline/);
});

test('public month load requests only public columns, maps and escapes rows, and renders', async () => {
  const f = fixture([ok([row('public')])]);
  await f.run('loadMonthData(currentMonth)');
  const q=f.calls[0];
  assert.equal(operation(q,'select')[1],f.run('PUBLIC_EVENT_COLUMNS'));
  assert.deepEqual(operation(q,'gte'),['gte','fecha','2030-05-01']);
  assert.deepEqual(operation(q,'lt'),['lt','fecha','2030-06-01']);
  assert.equal(f.run('allEvents[0].id'),'public');
  assert.equal(f.run('allEvents[0]._safe.lugar'),'Lugar &lt;prueba&gt;');
  assert.equal(f.run('allEvents[0].clienteContacto'),'');
  assert.equal(f.run('allEvents[0].notas'),'');
  assert.doesNotMatch(operation(q,'select')[1],/notas/);
  assert.equal(f.run('filteredEvents.length'),1);
  f.frames.shift()();
  assert.deepEqual(json(f.ui),['clear','render',['default','mayo-2030']]);
});

test('authenticated loads request private relation; creation metadata is admin-only', async () => {
  const event={...row('member-event'),created_by:'member',
    event_private_details:{notas:'Privada <prueba>',cliente_contacto:'Test client',valor_evento:300000}};
  const f=fixture([ok([event]),ok([event])],[ok([{event_id:'member-event',creator_email:'test@example.test'}])]);
  f.run('currentUser={id:"member"}');
  await f.run('loadMonthData(currentMonth)');
  assert.match(operation(f.calls[0],'select')[1],/event_private_details/);
  assert.equal(f.run('allEvents[0].clienteContacto'),'Test client');
  assert.equal(f.run('allEvents[0]._safe.notas'),'Privada &lt;prueba&gt;');
  assert.match(operation(f.calls[0],'select')[1],/event_private_details\(notas,/);
  assert.equal(f.calls.length,1);
  f.run('isEventAdmin=true');
  await f.run('loadMonthData(currentMonth)');
  assert.equal(f.calls[2].rpc,'get_event_creation_metadata');
  assert.deepEqual(json(f.calls[2].args),{p_event_ids:['member-event']});
  assert.equal(f.run('allEvents[0].creatorEmail'),'test@example.test');
});

test('a different member cannot receive or search another owner’s notes', async () => {
  const f = fixture([ok([{...row('foreign'),created_by:'owner',event_private_details:{notas:'Secreto'}}])]);
  f.run('currentUser={id:"member"}');
  await f.run('loadMonthData(currentMonth)');
  assert.equal(f.run('allEvents[0].notas'),'');
  assert.equal(f.run('allEvents[0]._safe.notas'),'');
});

test('a failed metadata lookup preserves reservations and warns the administrator',async()=>{
  const f=fixture([ok([row('event')])],[{data:null,error:{message:'missing RPC'}}]);
  f.run('currentUser={id:"admin"}; isEventAdmin=true');
  await f.run('loadMonthData(currentMonth)');
  assert.equal(f.run('allEvents[0].creationMetadataUnavailable'),true);
  f.frames.shift()();
  assert.match(f.ui.at(-1)[1],/missing RPC/);
  assert.equal(f.ui.at(-1)[0],'warning');
});

test('monthly query errors show feedback without rendering a stale result',async()=>{
  const f=fixture([{data:null,error:new Error('connection lost')}]);
  await f.run('loadMonthData(currentMonth)');
  assert.match(f.node('tableBody').innerHTML,/connection lost/);
  assert.equal(f.ui.at(-1)[0],'error');
  assert.equal(f.frames.length,0);
});

test('overlapping month loads discard an older successful or failed request',async()=>{
  for (const stale of [ok([row('old')]),{data:null,error:new Error('stale failure')}]) {
    const slow=deferred();
    const f=fixture([slow.promise,ok([row('new','2030-06-05')])]);
    const first=f.run('loadMonthData(currentMonth)');
    await Promise.resolve(); await Promise.resolve();
    f.run('currentMonth="junio-2030"');
    await f.run('loadMonthData(currentMonth)');
    slow.resolve(stale);
    await first;
    assert.equal(f.run('allEvents[0].id'),'new');
    assert.equal(f.frames.length,1);
    assert.ok(!f.ui.some(x=>Array.isArray(x)&&x[0]==='error'));
  }
});

test('a session invalidation discards a pending private data response and scheduled render',async()=>{
  const slow=deferred();
  const f=fixture([ok([row('ready')]),slow.promise]);
  await f.run('loadMonthData(currentMonth)');
  f.run('currentUser={id:"member"}');
  const pending=f.run('loadMonthData(currentMonth)');
  await Promise.resolve();
  f.run('currentUser=null; monthLoadRequestId++');
  slow.resolve(ok([{...row('private'),event_private_details:{cliente_contacto:'private'}}]));
  await pending;
  assert.equal(f.run('allEvents[0].id'),'ready');
  f.frames.shift()();
  assert.ok(!f.ui.includes('render'));
  assert.equal(f.frames.length,0);
});

test('share query paginates only public fields and excludes past times',async()=>{
  const page=Array.from({length:1000},(_,i)=>row('future-'+i,'2030-05-16','19:00'));
  const f=fixture([ok(page),ok([row('past','2030-05-15','06:00'),row('next','2030-05-15','09:00')])]);
  await assert.rejects(f.run('fetchReservationsForSharing({date:"2030-05-15",time:"07:00"})'),/Inicia sesión/);
  f.run('currentUser={id:"member"}');
  const data=await f.run('fetchReservationsForSharing({date:"2030-05-15",time:"07:00"})');
  assert.equal(data.length,1001);
  assert.ok(data.every(e=>e.id!=='past'));
  assert.equal(operation(f.calls[0],'select')[1],'fecha,hora,lugar,encargado');
  assert.deepEqual(operation(f.calls[0],'range'),['range',0,999]);
  assert.deepEqual(operation(f.calls[1],'range'),['range',1000,1999]);
});

test('profile requests use the current user filter and reject a mismatched session',async()=>{
  const page=Array.from({length:1000},(_,i)=>row('own-'+i));
  const f=fixture([ok(page),ok([]),ok([row('admin-owned')])]);
  f.run('currentUser={id:"member"}');
  await assert.rejects(f.run('fetchEventsCreatedBy("other")'),/sesión cambió/);
  const result=await f.run('fetchEventsCreatedBy("member")');
  assert.equal(result.length,1000);
  assert.deepEqual(operation(f.calls[0],'eq'),['eq','created_by','member']);
  assert.equal(operation(f.calls[0],'select')[1],'id,fecha,hora,lugar,encargado');
  assert.deepEqual(operation(f.calls[1],'range'),['range',1000,1999]);
  f.run('currentUser={id:"admin"}; isEventAdmin=true');
  await f.run('fetchEventsCreatedBy("admin")');
  assert.equal(operation(f.calls[2],'select')[1],'id,fecha,hora,lugar,encargado');
  assert.deepEqual(operation(f.calls[2],'eq'),['eq','created_by','admin']);
});

test('admin utilities query all reservations with minimal financial fields and stable pagination',async()=>{
  const page=Array.from({length:1000},(_,i)=>row('all-'+i));
  const f=fixture([ok(page),ok([row('other-creator')])]);
  await assert.rejects(f.run('fetchAdminUtilityEvents("admin",0)'),/administrador/);
  f.run('currentUser={id:"member"}');
  await assert.rejects(f.run('fetchAdminUtilityEvents("member",0)'),/administrador/);
  assert.equal(f.calls.length,0);
  f.run('currentUser={id:"admin"}; isEventAdmin=true');
  await assert.rejects(f.run('fetchAdminUtilityEvents("admin",1)'),/administrador/);
  const result=await f.run('fetchAdminUtilityEvents("admin",0)');
  assert.equal(result.length,1001);
  assert.equal(operation(f.calls[0],'select')[1],
    'fecha,hora,encargado,pago,pago_musico,num_musicos,trans_pago,realizado,event_private_details(valor_evento,abono_cliente,valor_cobrar_cliente,pago_sonido,gasto_extra)');
  assert.ok(!operation(f.calls[0],'eq'));
  assert.deepEqual(json(f.calls[0].operations.filter(op=>op[0]==='order')),
    [['order','fecha',{ascending:true}],['order','hora',{ascending:true}],['order','id',{ascending:true}]]);
  assert.deepEqual(operation(f.calls[1],'range'),['range',1000,1999]);
});

test('admin utility query stops if role or session changes before a response',async()=>{
  for(const change of ['isEventAdmin=false','agendaSessionVersion++','mustChangePassword=true']) {
    const slow=deferred();
    const f=fixture([slow.promise]);
    f.run('currentUser={id:"admin"}; isEventAdmin=true');
    const pending=f.run('fetchAdminUtilityEvents("admin",0)');
    await Promise.resolve();
    f.run(change);
    slow.resolve(ok(Array.from({length:1000},(_,i)=>row('all-'+i))));
    await assert.rejects(pending,/administrador/);
    assert.equal(f.calls.length,1);
  }
});

test('month loading and period selection use Bogota time even at UTC New Year', async () => {
  const f = fixture([ok([
    row('past', '2026-12-31', '18:59:00'),
    row('same-minute', '2026-12-31', '19:00:00'),
    row('future', '2026-12-31', '21:00:00')
  ])]);
  f.run(`
    const originalNow = window.ReservasDateUtils.currentDateTimeInBogota;
    window.ReservasDateUtils.currentDateTimeInBogota = () => originalNow(new Date('2027-01-01T00:00:00Z'));
    currentMonth = 'diciembre-2026';
    SHEETS_CONFIG[currentMonth] = {year:2026, month:11, label:'Diciembre 2026'};
    SHEETS_CONFIG['enero-2027'] = {year:2027, month:0, label:'Enero 2027'};
    SHEETS_CONFIG['noviembre-2026'] = {year:2026, month:10, label:'Noviembre 2026'};
  `);
  await f.run('loadMonthData(currentMonth)');
  assert.deepEqual(json(f.run('allEvents.map(e => [e.id, e._isPast, e._dateObj.getHours(), e.hora])')), [
    ['past', true, 18, '6:59 PM'],
    ['same-minute', true, 19, '7:00 PM'],
    ['future', false, 21, '9:00 PM']
  ]);
  assert.equal(f.run('isCurrentMonth(currentMonth)'), true);
  assert.equal(f.run('isPastMonth("noviembre-2026")'), true);
  assert.equal(f.run('isFutureMonth("enero-2027")'), true);
  assert.equal(f.run('getCurrentColombiaMonth()'), 'diciembre-2026');
});

test('deposits use the server aggregate when available and never fall back on permission errors',async()=>{
  const serverRows=[{encargado:'Tatan',total_pendiente:120000,total_aplazado:100000}];
  const f=fixture([], [ok(serverRows),{data:null,error:{code:'42501',message:'No autorizado'}}]);
  f.run('currentUser={id:"member"}; isEventAdmin=false;');
  assert.deepEqual(json(await f.run('fetchPendingDepositsByManager("member",0,false)')),serverRows);
  await assert.rejects(f.run('fetchPendingDepositsByManager("member",0,false)'),error=>error.code==='42501');
  assert.deepEqual(f.calls.map(call=>call.rpc),['pending_deposits_by_manager','pending_deposits_by_manager']);
});

test('compatibility query groups pending amounts by manager with RLS and explicit scope',async()=>{
  const date='2030-05-10';
  const deposit=(id,encargado,amount,fecha,hora,created_by='member',aplazado=false)=>({
    id,encargado,fecha,hora,created_by,aplazado,event_private_details:{abono_cliente:amount}
  });
  const rows=[
    deposit('a','Tatán',120000,null,null,'member',true),
    deposit('b',' tatan  ',35000,date,'20:00'),
    deposit('c','Cacho',45000,date,'19:01'),
    deposit('d','Cacho',900000,'2030-05-09','19:00'),
    deposit('e','Cacho',900000,date,'19:00:00'),
    deposit('f','Sin abonos',0,date,'20:30'),
    deposit('g','Tatán',85000,null,null,'other',true),
    deposit('h','Peña',60000,null,null,'other',true),
    deposit('i','Pena',50000,null,null,'other',true)
  ];
  const missing={data:null,error:{code:'PGRST202',message:'RPC no instalada'}};
  const f=fixture([ok(rows),ok(rows)],[missing,missing]);
  f.run('currentUser={id:"member"}; isEventAdmin=false; window.ReservasDateUtils.currentDateTimeInBogota=()=>({date:"2030-05-10",time:"19:00"})');
  const member=json(await f.run('fetchPendingDepositsByManager("member",0,false)'));
  assert.deepEqual(member,[
    {encargado:'Cacho',total_pendiente:'45000.00',total_aplazado:'0.00',cantidad_aplazados:0},
    {encargado:'Tatán',total_pendiente:'155000.00',total_aplazado:'120000.00',cantidad_aplazados:1}
  ]);
  assert.deepEqual(operation(f.calls[1],'eq'),['eq','created_by','member']);
  assert.deepEqual(operation(f.calls[1],'or'),['or','aplazado.eq.true,fecha.gte.2030-05-10']);
  assert.deepEqual(operation(f.calls[1],'gt'),['gt','event_private_details.abono_cliente',0]);
  f.run('isEventAdmin=true;');
  const admin=json(await f.run('fetchPendingDepositsByManager("member",0,true)'));
  assert.equal(admin.length,4);
  assert.deepEqual(admin.find(row=>row.encargado==='Tatán'),{encargado:'Tatán',total_pendiente:'240000.00',total_aplazado:'205000.00',cantidad_aplazados:2});
  assert.ok(admin.some(row=>row.encargado==='Peña')&&admin.some(row=>row.encargado==='Pena'));
  assert.ok(!operation(f.calls[3],'eq'));
});

test('compatibility query paginates and rejects a changed session',async()=>{
  const page=Array.from({length:1000},(_,i)=>({id:String(i),encargado:'Ana',aplazado:true,created_by:'member',event_private_details:{abono_cliente:'0.01'}}));
  const slow=deferred();
  const f=fixture([ok(page),ok([page[0]]),slow.promise],Array.from({length:2},()=>({data:null,error:{code:'42883'}})));
  f.run('currentUser={id:"member"}; isEventAdmin=false;');
  const result=json(await f.run('fetchPendingDepositsByManager("member",0,false)'));
  assert.equal(result[0].total_pendiente,'10.01');
  assert.deepEqual(operation(f.calls[2],'range'),['range',1000,1999]);
  const pending=f.run('fetchPendingDepositsByManager("member",0,false)');
  await Promise.resolve();
  await Promise.resolve();
  f.run('agendaSessionVersion++');
  slow.resolve(ok(page));
  await assert.rejects(pending,/sesión cambió/);
});
