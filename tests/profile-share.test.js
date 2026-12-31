const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const scripts = ['js/date-utils.js','js/event-data.js','js/auth.js','js/reservations.js',
  'js/calendar.js','js/stats.js','js/agenda-views.js','js/agenda-data.js','js/profile.js',
  'js/share-agenda.js','app.js'];
const root = path.join(__dirname,'..');
const member = {id:'member',email:'miembro@example.test',app_metadata:{}};
const other = {id:'other',email:'otro@example.test',app_metadata:{}};
const sample = {
  id:'sample', fecha:'2026-12-23', hora:'18:30:00', lugar:'Marinilla', encargado:'Cacho',
  clienteContacto:'TEST-CLIENTE-PRIVADO', valorEvento:987654321,
  event_private_details:{cliente_contacto:'TEST-CLIENTE-PRIVADO', valor_evento:987654321}
};
const expected = 'DICIEMBRE DE 2026\n23/12 Miércoles\n• 6:30pm 📍Marinilla 👤Cacho';
const profileRows = [
  {id:'old',realizado:true,fecha:'2000-01-02',hora:'19:00',lugar:'<Lugar de prueba>',encargado:'Cacho',
    pago:70000,pago_musico:70000,num_musicos:6,trans_pago:50000,
    event_private_details:{cliente_contacto:'PRIVADO',valor_evento:800000,pago_sonido:20000,gasto_extra:10000}},
  {id:'future',realizado:false,fecha:'2099-01-02',hora:'20:00',lugar:'Futuro de prueba',encargado:'Tatan'}
];

function fixture({profile=profileRows, utility=profileRows, reservations=[sample]} = {}) {
  const nodes = new Map(), titles=[], calls=[], timers=[], copied=[], shared=[];
  function node(id) {
    if (!nodes.has(id)) {
      const classes=new Set();
      nodes.set(id,{innerHTML:'',textContent:'',disabled:false,dataset:{},listeners:{},
        classList:{add:c=>classes.add(c),remove:(...items)=>items.forEach(c=>classes.delete(c)),
          contains:c=>classes.has(c)},
        querySelector(selector) {
          const id=selector.slice(1);
          return this.innerHTML.includes(`id="${id}"`) ? node(id) : null;
        },
        addEventListener(type,listener){this.listeners[type]=listener;},
        setAttribute(){}, replaceChildren(){this.innerHTML='';}});
    }
    return nodes.get(id);
  }
  const navigator={
    clipboard:{async writeText(text){copied.push(text);}},
    async share(payload){shared.push(payload);}
  };
  const ctx=vm.createContext({
    console:{error(){}}, window:{}, navigator, member, other, profile, utility, reservations, titles, calls,
    document:{
      addEventListener(){}, body:{style:{}},
      getElementById(id){return id==='passwordChangeForm' ? nodes.get(id)||null : node(id);},
      createElement(){return {set textContent(v){
        this.innerHTML=String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      }};}
    },
    setTimeout(fn){timers.push(fn);}
  });
  for(const file of scripts) vm.runInContext(readFileSync(path.join(root,file),'utf8'),ctx,{filename:file});
  const run=code=>vm.runInContext(code,ctx);
  run(`
    supabaseClient={};
    currentUser=member;
    openModal=title=>{modalRevision++;titles.push(title);return document.getElementById('modalBody');};
    showPasswordChangeForm=()=>titles.push('password');
    fetchEventsCreatedBy=async id=>{calls.push(['profile',id]);return profile;};
    fetchAdminUtilityEvents=async (id,version)=>{calls.push(['utility',id,version]);return utility;};
    fetchReservationsForSharing=async now=>{calls.push(['share',now.date]);return reservations;};
  `);
  return {ctx,run,node,titles,calls,copied,shared,navigator};
}
function managerAmount(content, managerName, kind) {
  const managers = [...content.matchAll(/<article class="profile-utility-manager">([\s\S]*?)<\/article>/g)].map(m => m[1]);
  const manager = managers.find(item => item.includes('<strong>'+managerName+'</strong>'));
  return manager?.match(new RegExp('data-utility-kind="'+kind+'"><strong>([^<]*)</strong>'))?.[1];
}

function assertNoGlobalAmounts(html) {
  assert.doesNotMatch(html, /profile-utility-period-(?:total|projection|amounts)|profile-utility-period-body">\s*<div class="profile-utility-grid"/);
  for (const [,header] of html.matchAll(/<summary>([\s\S]*?)<\/summary>/g)) assert.doesNotMatch(header, /\$/);
}

function deferred() {
  let resolve;
  const promise=new Promise(r=>{resolve=r;});
  return {promise,resolve};
}

test('anonymous and temporary-password users cannot open profile or share, copy, or use native sharing',async()=>{
  const f=fixture();
  f.run('currentUser=null');
  await f.run('openProfilePanel()');
  await f.run('prepareAgendaShare()');
  await f.run('copyPreparedAgenda()');
  await f.run('sharePreparedAgenda()');
  assert.match(f.node('shareStatus').textContent,/Inicia sesión/);
  assert.deepEqual(f.calls,[]);
  assert.deepEqual(f.titles,[]);
  f.run('currentUser=member; mustChangePassword=true; preparedAgendaText="texto de prueba"');
  await f.run('openProfilePanel()');
  await f.run('prepareAgendaShare()');
  await f.run('copyPreparedAgenda()');
  await f.run('sharePreparedAgenda()');
  assert.deepEqual(f.titles,['password','password','password','password']);
  assert.deepEqual(f.copied,[]);
  assert.deepEqual(f.shared,[]);
});

test('profile queries own user and shows escaped historical details without private utility for members',async()=>{
  const f=fixture();
  await f.run('openProfilePanel()');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[['profile','member']]);
  assert.deepEqual(f.titles,['Mi perfil']);
  const html=f.node('modalBody').innerHTML;
  assert.match(html,/miembro@example\.test/);
  assert.match(html,/<strong>2<\/strong><span>Total agendado/);
  assert.match(html,/<strong>1<\/strong><span>Pasados/);
  assert.match(html,/&lt;Lugar de prueba&gt;/);
  assert.match(html,/7:00 PM/);
  assert.doesNotMatch(html,/7:00 AM/);
  assert.doesNotMatch(html,/<Lugar de prueba>|Futuro de prueba|Utilidad estimada|PRIVADO/);
});

test('admin profile accumulates all calculable events by manager, not by creator',async()=>{
  const utility = [
    {...profileRows[0],created_by:'someone-else'},
    {...profileRows[0],id:'second',encargado:' cACHO ',created_by:'third',fecha:'2000-02-03',
      event_private_details:{valor_evento:600000,pago_sonido:20000,gasto_extra:10000}},
    {...profileRows[0],id:'future',encargado:'Tatan',fecha:'2099-01-02',created_by:'someone-else'},
    {...profileRows[0],id:'negative',encargado:'Tatan',fecha:'2000-01-01',
      event_private_details:{valor_evento:400000,pago_sonido:20000,gasto_extra:10000}},
    {...profileRows[1],id:'missing',encargado:'EXCLUIDO-SIN-VALOR'},
    {...profileRows[0],id:'missing-manager',encargado:' '},
    {...profileRows[0],id:'missing-musicians',encargado:'EXCLUIDO-SIN-MUSICOS',num_musicos:0}
  ];
  const f=fixture({profile:[],utility});
  f.run('isEventAdmin=true; window.ReservasDateUtils.currentDateTimeInBogota=()=>({date:"2000-01-15",time:"07:00"})');
  await f.run('openProfilePanel()');
  const html=f.node('modalBody').innerHTML;
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[['profile','member'],['utility','member',0]]);
  assert.match(html,/Utilidad estimada por encargado/);
  assert.match(html,/<strong>0<\/strong><span>Total agendado/);
  assert.match(html,/<strong>Cacho<\/strong>/);
  assert.match(html,/<strong>Tatan<\/strong>/);
  const periods=Object.fromEntries([...html.matchAll(/data-utility-period="([^"]+)"( open)?>([\s\S]*?)<\/details>/g)]
    .map(([,key,open,content])=>[key,{open:Boolean(open),content}]));
  assert.match(html,/<option value="2000" selected>2000<\/option>/);
  assert.match(html,/<option value="2099">2099<\/option>/);
  assert.match(html,/<option value="all">Todos los años<\/option>/);
  assert.deepEqual(Object.keys(periods),['2000-02','2000-01','year-2000']);
  assert.equal(periods['2000-01'].open,true);
  assert.equal(periods['2000-02'].open,false);
  assert.equal(periods['year-2000'].open,false);
  assert.match(periods['2000-01'].content,/Enero de 2000/);
  assert.match(periods['2000-02'].content,/Febrero de 2000/);
  assert.equal((periods['2000-01'].content.match(/class="profile-utility-manager"/g)||[]).length,2);
  assert.equal((periods['2000-02'].content.match(/class="profile-utility-manager"/g)||[]).length,1);
  assert.doesNotMatch(periods['2000-02'].content,/<strong>Tatan<\/strong>/);
  assert.equal((periods['year-2000'].content.match(/class="profile-utility-manager"/g)||[]).length,2);
  const money = value => f.run('formatMoney('+value+')');
  assertNoGlobalAmounts(html);
  assert.equal(managerAmount(periods['2000-01'].content,'Cacho','realized'),money(300000));
  assert.equal(managerAmount(periods['2000-01'].content,'Tatan','realized'),money(-100000));
  assert.equal(managerAmount(periods['2000-02'].content,'Cacho','projected'),money(100000));
  assert.equal(managerAmount(periods['2000-02'].content,'Cacho','realized'),undefined);
  assert.equal(managerAmount(periods['year-2000'].content,'Cacho','realized'),money(300000));
  assert.equal(managerAmount(periods['year-2000'].content,'Cacho','projected'),money(100000));
  assert.equal(managerAmount(periods['year-2000'].content,'Tatan','realized'),money(-100000));
  assert.ok(!html.includes(money(200000))); // No combinar los importes de ambos encargados.
  assert.match(html,/2 evento\(s\) excluidos/);
  assert.doesNotMatch(html,/PRIVADO|EXCLUIDO-SIN|cACHO/);
  const selector=f.node('profileUtilityYear'), content=f.node('profileUtilityPeriods');
  selector.value='2099'; selector.listeners.change();
  assert.match(content.innerHTML,/data-utility-period="2099-01" open/);
  assert.match(content.innerHTML,/Acumulado 2099/);
  assert.match(content.innerHTML,/<strong>Tatan<\/strong>/);
  assert.doesNotMatch(content.innerHTML,/2000-01|Cacho/);
  assertNoGlobalAmounts(content.innerHTML);
  assert.equal(managerAmount(content.innerHTML,'Tatan','projected'),money(300000));
  assert.equal(managerAmount(content.innerHTML,'Tatan','realized'),undefined);
  selector.value='all'; selector.listeners.change();
  assert.match(content.innerHTML,/data-utility-period="all"/);
  assert.match(content.innerHTML,/3 evento\(s\) excluidos/);
  const allContent = content.innerHTML.split('data-utility-period="all"')[1];
  assertNoGlobalAmounts(content.innerHTML);
  assert.equal(managerAmount(allContent,'Cacho','realized'),money(300000));
  assert.equal(managerAmount(allContent,'Cacho','projected'),money(100000));
  assert.equal(managerAmount(allContent,'Tatan','realized'),money(-100000));
  assert.equal(managerAmount(allContent,'Tatan','projected'),money(300000));
  assert.ok(!allContent.includes(money(400000)));
  assert.ok(!content.innerHTML.includes(money(600000)));
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[['profile','member'],['utility','member',0]]);
  f.ctx.utility=[];
  await f.run('openProfilePanel()');
  assert.match(f.node('modalBody').innerHTML,/No hay reservas con datos suficientes/);
});

test('future-only 2027 shows individual projected amounts and explains missing data without combined amounts', async () => {
  const upcoming = [
    {...profileRows[0], id:'jan-calculable', fecha:'2027-01-02', encargado:'Tatan',
      event_private_details:{valor_evento:null,abono_cliente:100000,valor_cobrar_cliente:700000,pago_sonido:20000,gasto_extra:10000}},
    {...profileRows[0], id:'jan-missing', fecha:'2027-01-06', encargado:'Men', event_private_details:[]},
    {...profileRows[0], id:'feb-calculable', fecha:'2027-02-06', encargado:'Men'}
  ];
  const f=fixture({profile:[], utility:upcoming});
  f.run('isEventAdmin=true; window.ReservasDateUtils.currentDateTimeInBogota=()=>({date:"2026-12-24",time:"19:00"})');
  await f.run('openProfilePanel()');
  const selector=f.node('profileUtilityYear'), content=f.node('profileUtilityPeriods');
  selector.value='2027';
  selector.listeners.change();
  const html=content.innerHTML;
  const summaries=Object.fromEntries([...html.matchAll(/data-utility-period="([^"]+)"( open)?>\s*<summary>([\s\S]*?)<\/summary>/g)]
    .map(([,key,open,summary])=>[key,{open:Boolean(open),summary}]));
  const money = value => f.run('formatMoney('+value+')');
  assert.deepEqual(Object.keys(summaries),['2027-02','2027-01','year-2027']);
  assert.equal(summaries['2027-01'].open,false);
  assert.equal(summaries['year-2027'].open,false);
  assertNoGlobalAmounts(html);
  const periods=Object.fromEntries([...html.matchAll(/data-utility-period="([^"]+)"(?: open)?>([\s\S]*?)<\/details>/g)].map(([,key,body])=>[key,body]));
  assert.equal(managerAmount(periods['2027-01'],'Tatan','projected'),money(300000));
  assert.equal(managerAmount(periods['2027-01'],'Men','projected'),undefined);
  assert.equal(managerAmount(periods['2027-02'],'Men','projected'),money(300000));
  assert.equal(managerAmount(periods['year-2027'],'Tatan','projected'),money(300000));
  assert.equal(managerAmount(periods['year-2027'],'Men','projected'),money(300000));
  assert.equal(managerAmount(periods['year-2027'],'Tatan','realized'),undefined);
  assert.ok(!html.includes(money(600000)));
  assert.match(summaries['2027-01'].summary,/0 realizados · 1 futuros/);
  assert.match(summaries['2027-01'].summary,/1 sin datos suficientes/);
  assert.match(html,/1 sin valor del evento válido/);
});

test('year selector rejects invalid years and does not render after access or modal state changes',async()=>{
  const f=fixture();
  f.run('isEventAdmin=true');
  await f.run('openProfilePanel()');
  const selector=f.node('profileUtilityYear'), content=f.node('profileUtilityPeriods');
  selector.value='invalid'; selector.listeners.change();
  assert.equal(content.innerHTML,'');
  selector.value='all'; selector.listeners.change();
  const previous=content.innerHTML;
  assert.match(previous,/Acumulado de todos los años por encargado/);
  selector.value='2000';
  f.run('isEventAdmin=false');
  selector.listeners.change();
  assert.equal(content.innerHTML,previous);
  f.run('isEventAdmin=true; closeModal(true)');
  selector.listeners.change();
  assert.equal(content.innerHTML,previous);
});

test('an admin utility lookup failure preserves the personal profile',async()=>{
  const f=fixture();
  f.run('isEventAdmin=true; fetchAdminUtilityEvents=async()=>{throw new Error("<fallo de utilidades>")};');
  await f.run('openProfilePanel()');
  const html=f.node('modalBody').innerHTML;
  assert.match(html,/Total agendado/);
  assert.match(html,/No fue posible cargar las utilidades: &lt;fallo de utilidades&gt;/);
  assert.match(html,/&lt;Lugar de prueba&gt;/);
  assert.match(html,/7:00 PM/);
  assert.doesNotMatch(html,/7:00 AM/);
});

test('pending utility results cannot render after closing profile, changing account or losing admin role',async()=>{
  for(const change of [
    'closeModal(true); document.getElementById("modalBody").innerHTML="Otro contenido"',
    'handleAuthStateChange("SIGNED_IN",{user:other})',
    'isEventAdmin=false'
  ]) {
    const slow=deferred();
    const f=fixture({utility:slow.promise});
    f.run('isEventAdmin=true');
    const pending=f.run('openProfilePanel()');
    await Promise.resolve();
    await Promise.resolve();
    assert.match(f.node('modalBody').innerHTML,/Cargando utilidades por encargado/);
    f.run(change);
    slow.resolve(profileRows);
    await pending;
    const html=f.node('modalBody').innerHTML;
    assert.ok(!html.includes(f.run('formatMoney(300000)')));
    if(change==='isEventAdmin=false') assert.doesNotMatch(html,/Utilidad estimada/);
    if(change.startsWith('closeModal')) assert.equal(html,'Otro contenido');
  }
});

test('profile failure displays an escaped error',async()=>{
  const f=fixture();
  f.run('fetchEventsCreatedBy=async()=>{throw new Error("<fallo>")};');
  await f.run('openProfilePanel()');
  assert.match(f.node('modalBody').innerHTML,/No fue posible cargar tus reservas: &lt;fallo&gt;/);
});

test('profile result from a prior session is discarded even after re-entering the same account',async()=>{
  const slow=deferred();
  const f=fixture({profile:slow.promise});
  const pending=f.run('openProfilePanel()');
  f.run('handleAuthStateChange("SIGNED_IN",{user:other}); handleAuthStateChange("SIGNED_IN",{user:member})');
  slow.resolve(profileRows);
  await pending;
  assert.equal(f.node('modalBody').innerHTML,'');
  assert.equal(f.run('agendaSessionVersion'),2);
});

test('share preview preserves the exact agenda format and URL encoding, excluding private fields',async()=>{
  const f=fixture();
  await f.run('prepareAgendaShare()');
  assert.equal(f.run('preparedAgendaText'),expected);
  const html=f.node('modalBody').innerHTML;
  assert.ok(html.includes(expected));
  const href=html.match(/href="(https:\/\/wa\.me\/\?text=[^"]+)"/)[1];
  assert.equal(decodeURIComponent(href.split('?text=')[1]),expected);
  assert.doesNotMatch(html,/TEST-CLIENTE-PRIVADO|987654321/);
  assert.match(html,/target="_blank" rel="noopener noreferrer"/);
  assert.match(html,/native-share-agenda/);
  assert.match(f.node('shareStatus').textContent,/1 reservas preparadas/);
  assert.equal(f.node('shareAgendaButton').disabled,false);
  assert.deepEqual(f.copied,[]);
  assert.deepEqual(f.shared,[]);
});

test('share handles no future reservations and connection failures without opening preview',async()=>{
  const empty=fixture({reservations:[]});
  await empty.run('prepareAgendaShare()');
  assert.match(empty.node('shareStatus').textContent,/No hay reservas futuras/);
  assert.deepEqual(empty.titles,[]);
  assert.equal(empty.node('shareAgendaButton').disabled,false);
  empty.run('supabaseClient=null');
  await empty.run('prepareAgendaShare()');
  assert.match(empty.node('shareStatus').textContent,/Supabase no está conectado/);
  const failed=fixture();
  failed.run('fetchReservationsForSharing=async()=>{throw new Error("offline")};');
  await failed.run('prepareAgendaShare()');
  assert.match(failed.node('shareStatus').textContent,/offline/);
  assert.equal(failed.node('shareAgendaButton').disabled,false);
});

test('copy and native share use the exact prepared text and no message is sent by preparation',async()=>{
  const f=fixture();
  await f.run('prepareAgendaShare()');
  await f.run('copyPreparedAgenda()');
  await f.run('sharePreparedAgenda()');
  assert.deepEqual(f.copied,[expected]);
  assert.deepEqual(JSON.parse(JSON.stringify(f.shared)),[{title:'Agenda de reservas futuras',text:expected}]);
  assert.equal(f.node('sharePreviewStatus').textContent,'Agenda compartida.');
  f.run('closeModal(true)');
  await f.run('copyPreparedAgenda()');
  assert.equal(f.copied.length,1);
  assert.equal(f.run('preparedAgendaText'),'');
});

test('missing clipboard and cancelled native sharing do not report success',async()=>{
  const f=fixture();
  await f.run('prepareAgendaShare()');
  f.navigator.clipboard={};
  await f.run('copyPreparedAgenda()');
  assert.match(f.node('sharePreviewStatus').textContent,/No se pudo copiar/);
  f.navigator.share=async()=>{throw Object.assign(new Error('cancelled'),{name:'AbortError'});};
  f.node('sharePreviewStatus').textContent='';
  await f.run('sharePreparedAgenda()');
  assert.equal(f.node('sharePreviewStatus').textContent,'');
});

test('share result and its feedback are discarded when session changes during preparation',async()=>{
  const slow=deferred();
  const f=fixture({reservations:slow.promise});
  const pending=f.run('prepareAgendaShare()');
  assert.equal(f.node('shareAgendaButton').disabled,true);
  f.run('handleAuthStateChange("SIGNED_IN",{user:other})');
  const status=f.node('shareStatus').textContent;
  slow.resolve([sample]);
  await pending;
  assert.equal(f.run('preparedAgendaText'),'');
  assert.equal(f.node('modalBody').innerHTML,'');
  assert.equal(f.node('shareStatus').textContent,status);
  assert.deepEqual(f.titles,[]);
  assert.equal(f.node('shareAgendaButton').disabled,false);
});

test('a previous clipboard request cannot update the preview of a new session',async()=>{
  const slow=deferred();
  const f=fixture();
  await f.run('prepareAgendaShare()');
  f.navigator.clipboard.writeText=()=>slow.promise;
  const pending=f.run('copyPreparedAgenda()');
  f.run('handleAuthStateChange("SIGNED_IN",{user:other})');
  f.node('sharePreviewStatus').textContent='Nueva sesión';
  slow.resolve();
  await pending;
  assert.equal(f.node('sharePreviewStatus').textContent,'Nueva sesión');
  assert.equal(f.run('preparedAgendaText'),'');
});

test('a calculable zero utility is not hidden or confused with missing data',async()=>{
  const row={...profileRows[0],encargado:'Cacho',event_private_details:{valor_evento:500000,pago_sonido:20000,gasto_extra:10000}};
  const f=fixture({profile:[],utility:[row]});
  f.run('isEventAdmin=true; window.ReservasDateUtils.currentDateTimeInBogota=()=>({date:"2000-01-15",time:"07:00"})');
  await f.run('openProfilePanel()');
  assert.equal(managerAmount(f.node('modalBody').innerHTML,'Cacho','realized'),f.run('formatMoney(0)'));
  assert.equal(managerAmount(f.node('modalBody').innerHTML,'Cacho','projected'),undefined);
});
