/* Run with PHP_BIN pointing at PHP and jsdom available through NODE_PATH. */
const {JSDOM}=require('jsdom'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),tick=()=>new Promise(r=>setTimeout(r,20));
async function check(mode,assigned=false){
const php=`require ${JSON.stringify(root+'/config.php')}; require ROOT_PATH.'/security/middleware/AuthMiddleware.php'; AuthMiddleware::startSession(); $_SESSION=['user_id'=>1,'username'=>'learner','full_name'=>'Test Learner','role'=>${JSON.stringify(mode)},'csrf_token'=>'test-csrf']; include ROOT_PATH.'/modules/${mode}/dashboard.php';`;
const html=execFileSync(process.env.PHP_BIN||'php',['-n','-d','session.save_path=/tmp','-r',php],{encoding:'utf8'});assert.ok(html.includes('lw-view'),'Authenticated PHP render');
const dom=new JSDOM(html,{url:'https://ecollab.test/modules/'+mode+'/dashboard.php'+(assigned?'?page=monitor&monitor_server_id=30':''),runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document;const scripts=[...d.querySelectorAll('script:not([src])')];w.eval(scripts.find(n=>n.textContent.includes('LEARNING_WORKSPACE')).textContent);w.ECOLLAB_BASE='';w.matchMedia=()=>({matches:false});w.confirm=()=>true;w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
const source=items=>({available:true,items});let invitation={id:7,name:'Class Study group',state:'pending',response:'pending',
  justification:'Shared subject: Databases',member_names:['One','Two'],accepted_count:0,dm_group_id:null};
const invitationRoute='/API/study-groups/invitations.php';
let calls=[],fail=false,notes=[{id:1,title:'<img src=x onerror=alert(1)>',content:'Personal text',updated_at:'2026-10-13T01:00:00Z',revision:'revision-1'}];
const fixture=()=>({spaces:source([{id:10,name:'Study space',description:'Welcome',members:2}]),notes:source(notes),notifications:source([{id:1,title:'Update',body:'Hello',is_read:0}]),sessions:source([{id:1,title:'Study together',scheduled_start:'2026-10-14T02:00:00Z',server_id:10,channel_id:11,server_name:'Study space'}]),calendar:source([]),resources:source(Array.from({length:25},(_,i)=>({id:i+1,title:'Resource '+i,file_size:100,server_id:10,channel_id:11,server_name:'Study space'}))),channels:source([{id:11,name:'general',server_id:10}]),activity:source([]),discover:source([{id:20,name:'Public space',description:'Join us'}]),members:source([{id:2,full_name:'Member',server_role:'member',messages:5,last_message:'2026-10-13T01:00:00Z'}]),limits:{resources:200}});
w.fetch=async(url,o)=>{calls.push({url,o});const parsed=new URL(url,'https://ecollab.test'),action=parsed.searchParams.get('action');if(parsed.pathname===invitationRoute){
  if(o.method==='POST'){
    const sent=JSON.parse(o.body);
    if(sent.action==='respond') invitation={...invitation,response:'accepted',state:'created',accepted_count:2,dm_group_id:17};
    return {ok:true,json:async()=>({success:true,data:{id:7}})};
  }
  return {ok:true,json:async()=>({success:true,data:{invitations:[invitation]}})};
}
if(parsed.pathname==='/API/facilitator/group-recommendations.php')return{ok:true,json:async()=>({success:true,data:{student_count:3,basis:'balanced_roster',groups:[{group:1,justification:'Shared subject: Databases',members:[{id:4,name:'<img src=x>',username:'one'},{id:5,name:'Two',username:'two'}]}],unassigned:[{name:'Three',username:'three'}]}})};if(parsed.pathname==='/API/chat/create-server.php')return{ok:true,json:async()=>({success:true,server:{id:10,name:'New space'}})};if(parsed.pathname==='/API/student/tools.php'){let data={};if(o.method==='POST')data={full_name:JSON.parse(o.body).full_name||'Test Learner'};else if(action==='profile')data={profile:{full_name:'Test Learner',username:'learner',bio:'Hello',study_style:'group',primary_goal:'improve_skills',year_level:3}};else if(action==='settings')data={settings:{id:10,name:'Study space',description:'Community',visibility:'private',revision:'settings-1',lock_channels:false}};else if(action==='reports')data={reports:[{id:1,status:'pending',reported_name:'Member',message_content:'Evidence',revision:'report-1',can_moderate:true}]};else if(action==='banned')data={users:[{id:1,target_user_id:3,full_name:'Member',reason:'Reviewed ban',revision:'ban-1'}]};else if(action==='workspace')data={items:[{id:1,title:'Public document',kind:'document',server_id:10,channel_id:11,workspace_id:1}]} ;else if(action==='monitor')data={daily:[],server_name:assigned?'Assigned space':'Study space',can_manage:!assigned};return{ok:true,json:async()=>({success:true,data})};}if(parsed.pathname.includes('/facilitator/status.php'))return{ok:true,json:async()=>({success:true,role:'student',request:null})};if(fail)return {ok:false,json:async()=>({error:'Temporarily unavailable'})};let result={success:true,data:fixture()};if(o.method==='POST'){result={success:true,data:{id:2}};}else if(parsed.pathname.includes('server-tools')){result={success:true,announcements:[{id:1,content:'Announcement',author_name:'Facilitator',channel_id:11}],reports:[],permissions:{allow_member_invites:1,allow_member_messages:1,allow_voice:1,allow_files:1,allow_polls:1}};}return {ok:true,json:async()=>result};};
const errors=[];w.addEventListener('error',e=>errors.push(e.message));w.eval(fs.readFileSync(root+'/assets/js/learning/workspace.js','utf8'));await tick();if(assigned){assert.equal(d.querySelector('.lw-space-select').hidden,true);assert.match(d.querySelector('#lw-view').textContent,/Assigned space/);assert.ok(calls.some(c=>c.url.includes('action=monitor')&&c.url.includes('server_id=30')));}else assert.match(d.querySelector('#lw-view').textContent,mode==='facilitator'?/Study space/:/Welcome back/);assert.equal(d.querySelectorAll('#lw-view img').length,0,'Text must not become HTML');assert.ok(!calls.some(c=>/system-|service-status/.test(c.url)),'No system endpoints');
if(mode==='facilitator'&&!assigned){
  assert.equal(d.querySelectorAll('.lw-nav-group[role="group"]').length,4);
  [...d.querySelectorAll('.lw-fac-hero button')].find(n=>n.textContent==='Write announcement').click();
  assert.equal(d.querySelector('#lw-dialog').open,true);
  assert.equal(d.querySelector('#lw-dialog-title').textContent,'Announcement to Study space');
  assert.equal(d.querySelector('#lw-title').textContent,'Overview');
  d.querySelector('#lw-dialog').close();
}
d.querySelector('.lw-account [data-page=preferences]').click();assert.equal(d.querySelector('#lw-title').textContent,'Preferences');
if(mode==='facilitator'){
  assert.equal(d.querySelector('#lw-search').disabled,true,'Nonfilterable views hide search');
  assert.equal(d.activeElement.id,'lw-title','Navigation announces the new view heading');
}
const noOldStudentLinks=()=>assert.ok(![...d.querySelectorAll('a[href]')].some(a=>a.getAttribute('href').includes('/modules/student/tools.php')),'Student buttons must not open the old dashboard');noOldStudentLinks();assert.ok(![...d.querySelectorAll('a[href]')].some(a=>a.getAttribute('href').includes('/modules/facilitator/tools.php')));
const go=p=>{d.querySelector('nav [data-page='+p+']').click();};go('notes');d.querySelector('#lw-view .lw-row button').click();assert.equal(d.querySelector('#lw-dialog').open,true);const form=d.querySelector('#lw-form');form.elements.title.value='Edited note';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();const post=calls.find(c=>c.o.method==='POST');assert.equal(post.o.headers['X-CSRF-Token'],'test-csrf');assert.equal(JSON.parse(post.o.body).revision,'revision-1');assert.match(post.url,/save_note/);
if(mode==='facilitator'&&!assigned){
  go('studygroups');
  assert.match(d.querySelector('#lw-view').textContent,/Suggest groups for Study space/);
  const groupForm=d.querySelector('#lw-view form');
  groupForm.elements.group_size.value='2';
  groupForm.dispatchEvent(new w.Event('submit',{cancelable:true}));
  await tick();
  const groupRequest=calls.find(call=>call.url.includes('/API/facilitator/group-recommendations.php'));
  assert.deepEqual(JSON.parse(groupRequest.o.body),{server_id:10,group_size:2});
  assert.equal(groupRequest.o.headers['X-CSRF-Token'],'test-csrf');
  assert.match(d.querySelector('#lw-view').textContent,/Needs a group/);
  assert.equal(d.querySelector('#lw-view img'),null);
  assert.match(d.querySelector('#lw-view').textContent,/<img src=x>/);
  assert.match(d.querySelector('#lw-view').textContent,/Shared subject: Databases/);
  [...d.querySelectorAll('#lw-view button')].find(button=>button.textContent==='Invite this group').click();
  await tick();
  const invitePost=calls.find(call=>call.url===invitationRoute&&call.o.method==='POST');
  const inviteBody=JSON.parse(invitePost.o.body);
  assert.equal(inviteBody.action,'propose');
  assert.deepEqual(inviteBody.member_ids,[4,5]);
  assert.equal(inviteBody.server_id,10);
  assert.match(d.querySelector('#lw-view').textContent,/Invitations sent/);
}else if(mode==='student'){
  assert.equal(d.querySelector('nav [data-page=studygroups]'),null);
  go('studygroupinvites');
  await tick();
  assert.match(d.querySelector('#lw-view').textContent,/Shared subject: Databases/);
  [...d.querySelectorAll('#lw-view button')].find(button=>button.textContent==='Accept').click();
  await tick();
  const reply=calls.find(call=>call.url===invitationRoute&&call.o.method==='POST');
  assert.deepEqual(JSON.parse(reply.o.body),{action:'respond',invite_id:7,response:'accepted'});
  assert.equal(d.querySelector('#lw-view a[href*="group_id=17"]').textContent,'Open group messages');
}
go('resources');assert.equal(d.querySelectorAll('#lw-view .lw-row').length,20);[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Next').click();assert.equal(d.querySelectorAll('#lw-view .lw-row').length,5);d.querySelector('#lw-search').value='Resource 24';d.querySelector('#lw-search').dispatchEvent(new w.Event('input'));assert.equal(d.querySelectorAll('#lw-view .lw-row').length,1);
go('calendar');d.querySelector('#lw-view .lw-panel-head button').click();form.elements.title.value='Exam';form.elements.starts_at.value='2026-10-14T10:00';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.url.includes('action=calendar')));
if(mode==='facilitator'){go('sessions');d.querySelector('#lw-view .lw-panel-head button').click();form.elements.title.value='Study';form.elements.starts_at.value='2026-10-14T10:00';form.elements.ends_at.value='2026-10-14T11:00';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.url.includes('action=session')&&JSON.parse(c.o.body).server_id===10));go('announcements');await tick();d.querySelector('#lw-view .lw-panel-head button').click();form.elements.title.value='News';form.elements.message.value='Learning update';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.o.method==='POST'&&c.url.includes('action=announcement')&&JSON.parse(c.o.body).server_id===10));go('permissions');await tick();d.querySelector('#lw-view form').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();const p=calls.find(c=>c.url.includes('action=permissions')&&c.o.method==='POST');assert.equal(JSON.parse(p.o.body).apply_scope,'server');}
go('spaces');[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Create learning space').click();form.elements.name.value='New space';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.o.method==='POST'&&c.url.includes('/API/chat/create-server.php')&&JSON.parse(c.o.body).name==='New space'));
go('profile');await tick();[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Edit profile').click();form.elements.full_name.value='Updated Learner';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.o.method==='POST'&&c.url.includes('action=profile')&&JSON.parse(c.o.body).full_name==='Updated Learner'));assert.equal(d.querySelector('.lw-account strong').textContent,'Updated Learner');
if(mode==='facilitator'){go('spacesettings');await tick();[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Edit space').click();form.elements.name.value='Updated space';form.elements.lock_channels.checked=true;form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.o.method==='POST'&&c.url.includes('action=settings')&&JSON.parse(c.o.body).revision==='settings-1'&&JSON.parse(c.o.body).lock_channels===true));go('reports');await tick();[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Review').click();form.elements.kind.value='mute';form.elements.reason.value='Verified';form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.o.method==='POST'&&c.url.includes('action=review_report')&&JSON.parse(c.o.body).revision==='report-1'&&JSON.parse(c.o.body).server_id===10));go('banned');await tick();[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Unban').click();form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.ok(calls.some(c=>c.o.method==='POST'&&c.url.includes('action=unban')&&JSON.parse(c.o.body).revision==='ban-1'));}
go('workspace');await tick();assert.ok([...d.querySelectorAll('#lw-view a[href]')].some(a=>a.href.includes('/modules/collaboration/server-coworkspaces.php?server_id=10&channel_id=11')));
for(const n of d.querySelectorAll('nav [data-page]')){n.click();await tick();assert.ok(d.querySelector('#lw-view').children.length,'Every section renders');if(mode==='student')noOldStudentLinks();}
go('preferences');d.querySelector('#lw-view select').value='light';[...d.querySelectorAll('#lw-view button')].find(n=>n.textContent==='Save preferences').click();assert.ok(d.body.classList.contains('light'));
fail=true;d.querySelector('#lw-refresh').click();await tick();assert.match(d.querySelector('#lw-status').textContent,/Temporarily unavailable/);assert.match(d.querySelector('#lw-view').textContent,/Could not load/);assert.deepEqual(errors,[]);const ids=[...d.querySelectorAll('[id]')].map(n=>n.id);assert.equal(ids.length,new Set(ids).size,'Unique IDs');dom.window.close();
}
(async()=>{await check('student');await check('facilitator');await check('facilitator',true);console.log('Student and facilitator UI regression checks passed.');})().catch(e=>{console.error(e);process.exitCode=1;});
