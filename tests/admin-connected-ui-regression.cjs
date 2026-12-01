const {JSDOM}=require('jsdom'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),tick=()=>new Promise(r=>setTimeout(r,25));
const php=`require ${JSON.stringify(root+'/config.php')};require ROOT_PATH.'/security/middleware/AuthMiddleware.php';AuthMiddleware::startSession();$_SESSION=['user_id'=>9,'username'=>'admin','full_name'=>'Test Admin','role'=>'admin','csrf_token'=>'test-csrf'];include ROOT_PATH.'/modules/admin/dashboard.php';`;
const render=role=>execFileSync(process.env.PHP_BIN||'php',['-n','-d','session.save_path=/tmp','-r',php.replace("'role'=>'admin'","'role'=>'"+role+"'")],{encoding:'utf8'});
async function run(initial='tools',role='admin'){
const dom=new JSDOM(render(role),{url:'https://ecollab.test/modules/admin/dashboard.php?page='+initial+(initial==='monitor'?'&server_id=10&tab=reports&days=30':''),runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document;w.ECOLLAB_BASE='';w.ADMIN_WORKSPACE={userId:9,role};w.matchMedia=()=>({matches:false,addEventListener(){}});w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.URL.createObjectURL=()=> 'blob:test';w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){};w.Chart=function(){this.data={labels:[],datasets:[{},{}]};this.resize=()=>{};this.update=()=>{};};
let calls=[],failReports=false,failMonitor=false;
const ops={revision:0,values:{memory_warning:85,disk_warning:85,jarred_queue_limit:7,peer_rules_only:0,peer_timeout_ms:1500}};
let hostSamples=0;
const spaces=[{id:10,name:'Study space',owner:'student',owner_role:'student',visibility:'public',status:'active',members:25,channels:25}];
const report={id:1,reason:'spam',description:'<img src=x onerror=alert(1)>',status:'pending',created_at:'2026-10-13',server_id:10,server_name:'Study space',message_id:2,message_content:'Evidence',reported_username:'member',reporter_username:'owner',revision:'revision-1'};
const monitor=(sid,days)=>({server:{id:sid,name:sid===10?'Study space':'Facilitator space',owner_username:'owner',owner_name:'Owner',owner_role:sid===10?'student':'facilitator',status:'active'},stats:{members:25,channels:25,messages:70,contributors:12,reports_pending:1},days,timezone:'Asia/Manila',daily:[{day:'2026-10-13',messages:70,contributors:12}],channels:Array.from({length:25},(_,i)=>({id:i+1,name:'Channel '+i,type:'text',is_private:i%2,is_locked:0,messages:i,contributors:1})),members:Array.from({length:25},(_,i)=>({id:i+1,username:'member'+i,full_name:'Member '+i,server_role:'member',is_owner:i===0,messages:i,status:'active'})),recent:[{id:1,content:'<img src=x onerror=alert(1)>',username:'member',channel_name:'general',created_at:'2026-10-13T01:00:00Z'}],reports:[{id:1,reason:'spam',status:'pending',created_at:'2026-10-13T01:00:00Z'}],unavailable:[],can_review_reports:sid===10,limits:{channels:200,members:500,recent:30,reports:30}});
w.fetch=async(url,o)=>{calls.push({url,o});const q=new URL(url,'https://ecollab.test');let result={success:true,data:{}};if(q.pathname.includes('workspace.php')){const action=q.searchParams.get('action');if(action==='spaces')result.data={items:spaces,total:1,page:1,limit:25};if(action==='overview')result.data={stats:{users:2,reports_pending:1,requests_pending:0,feedback_open:0},roles:[],recent_users:[],activity:[],unavailable:[]};if(action==='audit')result.data={items:[],total:0,page:1,limit:25};
if(action==='ai')result.data={matches:[],sessions:0,queue:{active:7,queued:3,running:2,expired:1}};
if(action==='operations')result.data=structuredClone(ops);
if(o.method==='POST'){const body=JSON.parse(o.body);if(body.action==='operations_settings'){Object.assign(ops.values,body.changes);ops.revision++;}}
}
if(q.pathname.includes('/system-health.php')){
  hostSamples++;
  result.health={cpu_sample:{total:100*hostSamples,idle:70*hostSamples},cpu_cores:2,load_1m:.5,
    memory:{percent:85,used_kb:891289,total_kb:1048576},disk_percent:80,disk_free_bytes:2*1073741824,uptime_seconds:1000+hostSamples,php_version:'8.3'};
}
if(q.pathname.includes('/reports.php')){if(failReports)return {ok:false,json:async()=>({error:'Reports unavailable'})};result.data=o.method==='POST'?{id:1,status:'resolved'}:{items:[report],total:21,page:Number(q.searchParams.get('page')||1),limit:20,server_id:Number(q.searchParams.get('server_id')||0)};}
if(q.pathname.includes('server-monitor.php')){if(failMonitor)return {ok:false,json:async()=>({error:'Monitor unavailable'})};result.data=monitor(Number(q.searchParams.get('server_id')),Number(q.searchParams.get('days')));}
if(q.pathname.includes('service-status.php'))Object.assign(result,{services:{},checked_at:'2026-10-13',outbox:{pending:0}});if(q.pathname.includes('system-capacity.php'))result.data={current:{active_users:0,presence_users:0},baseline:{tested_users:300},capacity_percent:0,history:{},settings:{},records:[]};return{ok:true,json:async()=>result};};
const errors=[];w.addEventListener('error',e=>errors.push(e.message));w.eval(fs.readFileSync(root+'/assets/js/admin/workspace.js','utf8'));await tick();
const go=p=>{d.querySelector('.workspace-sidebar [data-page='+p+']').click();};
if(initial==='aimatching'){
  assert.equal(d.querySelector('.workspace-sidebar [data-page=aimatching]').getAttribute('aria-current'),'page');
  assert.match(d.getElementById('jarredQueueRows').textContent,/7 \/ 7/);
  assert.match(d.getElementById('jarredQueueRows').textContent,/job leases expired/);
  const edit=d.getElementById('editAiOperations');
  if(role==='super_admin'){
    assert.equal(edit.disabled,false);
    edit.click();
    d.getElementById('workspaceDialogForm').elements.peer_rules_only.value='1';
    d.getElementById('workspaceDialogForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
    await tick();
    const post=calls.find(call=>call.o.method==='POST');
    assert.equal(post.o.headers['X-CSRF-Token'],'test-csrf');
    assert.deepEqual(JSON.parse(post.o.body),{action:'operations_settings',revision:0,changes:{peer_rules_only:1}});
  }else{
    assert.equal(edit,null);
  }
  go('syshealth');
  await tick();
  assert.equal(d.getElementById('editVpsOperations').disabled,false);
  assert.match(d.getElementById('hostMemoryStatus').textContent,/warning threshold/);
  assert.equal(d.getElementById('hostDiskStatus').textContent,'');
  assert.equal(d.getElementById('hostDiskDetail').textContent,'2 GiB free');
  d.getElementById('workspaceRefresh').click();
  await tick();
  assert.equal(d.getElementById('hostCpu').textContent,'30%');
  assert.deepEqual(errors,[]);
  dom.window.close();
  return;
}
if(initial==='monitor'){assert.equal(d.getElementById('monitorTitle').textContent,'Study space');assert.equal(d.querySelector('[data-monitor-tab=reports]').getAttribute('aria-pressed'),'true');assert.ok(calls.some(c=>c.url.includes('server-monitor.php?server_id=10&days=30')));}
go('tools');assert.equal(d.querySelectorAll('.workspace-tool').length,12);assert.ok([...d.querySelectorAll('.workspace-tool button')].every(b=>b.dataset.page));
go('servers');await tick();const open=[...d.querySelectorAll('#spacesTable button')].find(n=>n.textContent==='Monitor →');assert.ok(open);open.click();await tick();assert.equal(w.location.pathname,'/modules/admin/dashboard.php');assert.equal(new URL(w.location.href).searchParams.get('page'),'monitor');assert.equal(d.getElementById('monitorTitle').textContent,'Study space');
d.querySelector('[data-monitor-tab=channels]').click();assert.equal(d.querySelectorAll('#monitorBody tbody tr').length,20);[...d.querySelectorAll('#monitorBody button')].find(n=>n.textContent==='Next').click();assert.equal(d.querySelectorAll('#monitorBody tbody tr').length,5);const filter=d.querySelector('#monitorBody input');filter.value='Channel 24';filter.dispatchEvent(new w.Event('input'));assert.equal(d.querySelectorAll('#monitorBody tbody tr').length,1);
d.querySelector('[data-monitor-tab=activity]').click();assert.equal(d.querySelectorAll('#monitorBody img').length,0);assert.match(d.getElementById('monitorBody').textContent,/<img/);
d.getElementById('monitorDays').value='90';d.getElementById('monitorDays').dispatchEvent(new w.Event('change'));await tick();assert.ok(calls.some(c=>c.url.includes('days=90')));
d.querySelector('[data-monitor-tab=reports]').click();[...d.querySelectorAll('#monitorBody button')].find(n=>n.textContent.includes('review queue')).click();await tick();assert.equal(d.getElementById('reportsServer').value,'10');assert.ok(calls.some(c=>c.url.includes('/reports.php?')&&new URL(c.url,'https://ecollab.test').searchParams.get('server_id')==='10'));assert.equal(d.querySelectorAll('#reportCards img').length,0);
d.querySelector('[data-pager=reports] [data-next]').click();await tick();assert.ok(calls.some(c=>c.url.includes('/reports.php?')&&c.url.includes('page=2')));
[...d.querySelectorAll('#reportCards button')].find(n=>n.textContent==='Resolve & remove message').click();assert.equal(d.getElementById('workspaceDialog').open,true);d.getElementById('workspaceDialogForm').elements.note.value='Verified';d.getElementById('workspaceDialogForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();const post=calls.find(c=>c.o.method==='POST'&&c.url.includes('/reports.php'));assert.equal(post.o.headers['X-CSRF-Token'],'test-csrf');assert.equal(JSON.parse(post.o.body).revision,'revision-1');
failReports=true;d.getElementById('workspaceRefresh').click();await tick();assert.match(d.getElementById('workspaceNotice').textContent,/Reports unavailable/);failReports=false;
w.history.pushState({},'','?page=monitor&server_id=20&tab=reports&days=30');w.dispatchEvent(new w.PopStateEvent('popstate'));await tick();assert.equal(d.getElementById('monitorTitle').textContent,'Facilitator space');assert.ok(![...d.querySelectorAll('#monitorBody button')].some(n=>n.textContent.includes('review queue')));
failMonitor=true;d.getElementById('workspaceRefresh').click();await tick();assert.match(d.getElementById('monitorBody').textContent,/Monitor unavailable/);assert.deepEqual(errors,[]);const ids=[...d.querySelectorAll('[id]')].map(n=>n.id);assert.equal(ids.length,new Set(ids).size,'Unique IDs');dom.window.close();
}
(async()=>{await run();await run('monitor');await run('aimatching');await run('aimatching','super_admin');console.log('Admin connected UI checks passed.');})().catch(e=>{console.error(e);process.exitCode=1;});
