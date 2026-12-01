(function(){
'use strict';
const cfg=window.LEARNING_WORKSPACE,fac=cfg.mode==='facilitator',base=String(window.ECOLLAB_BASE||'').replace(/\/$/,''),csrf=document.querySelector('meta[name="csrf-token"]').content;
const $=s=>document.querySelector(s),view=$('#lw-view'),dialog=$('#lw-dialog');
let monitorOnlyId=Math.max(0,Number(new URLSearchParams(location.search).get('monitor_server_id'))||0);let toolData={};const toolLoading=new Set();
let data={},sid=0,page='overview',search='',generation=0,extra={},extraLoading=false,formHandler=null,offset=0,focusBeforeModal=null;
const preferencesKey='ecollab-learning-preferences';
const searchablePages = new Set(['overview','spaces','members','announcements','sessions','resources','reports','notes','calendar','notifications','workspace','banned']);
const searchField = $('#lw-search');
const mobileNav = matchMedia('(max-width: 900px)');
const sidebar = $('.lw-sidebar');
const descriptions={overview:'Your next step, your spaces, and what needs attention.',spaces:fac?'Spaces you own, ready for your next learning session.':'Keep your learning communities close.',discover:'Explore public spaces and find your next community.',members:'Participation in this space over the last 30 days. The owner is excluded.',announcements:'Share updates with members of the selected space.',studygroupinvites:'Review invitations from your facilitators.',studygroups:'Plan study groups with students in the space you select.',sessions:'Upcoming study sessions in your accessible channels. Times shown in the Philippines (UTC+8).',resources:'Files shared in channels you can access. Open the channel to download.',notes:'Private notes for your ideas, questions, and revision.',calendar:'Your upcoming personal events and deadlines. Times shown in the Philippines (UTC+8).',activity:'Your messages over the last 30 days, across your spaces.',notifications:'Updates sent to you, all in one place.',reports:'Review reports in the space you own.',permissions:'Decide how members collaborate in the selected space.',preferences:'Make this workspace comfortable for you.',tools:'Your learning workflows, together in one place.',profile:'Your study preferences and learning identity.',workspace:'Public documents and whiteboards in accessible channels.',monitor:'Recorded message participation in the selected learning space.',banned:'Active bans in your selected space.',spacesettings:'Manage the selected space without leaving your workspace.',facaccess:'Submit or review your request for facilitator access.',help:'Find your next step and review platform policy.'};
function el(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v]of Object.entries(attrs)){if(k==='class')n.className=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v);}for(const c of children.flat())if(c!==null&&c!==undefined)n.append(c instanceof Node?c:document.createTextNode(String(c)));return n;}
function btn(label,fn,primary=false){return el('button',{type:'button',class:primary?'primary':'',onclick:fn},label);}
function link(label,path,primary=false){return el('a',{href:base+path,class:'lw-button'+(primary?' primary':'')},label);}
function chat(s,c){return '/modules/chat/chat.php?server_id='+Number(s)+(c?'&channel_id='+Number(c):'');}

function empty(title,text=''){return el('div',{class:'lw-empty'},el('strong',{},title),text);}
function available(key){return data[key]?.available===true;}
function items(key){return data[key]?.items||[];}
function filtered(rows){const q=search.toLocaleLowerCase();return q?rows.filter(r=>Object.values(r).some(v=>String(v??'').toLocaleLowerCase().includes(q))):rows;}
function date(raw){if(!raw)return 'Not recorded';const d=new Date(String(raw).replace(' ','T'));return Number.isNaN(d.getTime())?String(raw):new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(d);}
function toast(message){const n=$('#lw-toast');n.textContent=message;n.hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>n.hidden=true,4500);}
window.toast=toast;
async function request(path,body){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);try{const r=await fetch(base+path,{credentials:'same-origin',cache:'no-store',signal:controller.signal,...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)})});const d=await r.json();if(!r.ok||d.success===false)throw new Error(d.error||'Unable to complete request.');return d;}catch(e){if(e.name==='AbortError')throw new Error('The request took too long. Please try again.');throw e;}finally{clearTimeout(timer);}}
function endpoint(action=''){return '/API/student/workspace.php?mode='+cfg.mode+'&server_id='+sid+(action?'&action='+action:'');}
async function load(){const g=++generation;$('#lw-refresh').disabled=true;view.setAttribute('aria-busy','true');if(fac)view.inert=true;$('#lw-status').textContent='';try{const d=await request(endpoint());if(g!==generation)return;data=d.data;if(fac){if(!available('spaces'))throw new Error('Your owned spaces are temporarily unavailable.');const select=$('#lw-space');select.replaceChildren(...items('spaces').map(s=>el('option',{value:s.id},s.name)));if(!items('spaces').length)select.append(el('option',{value:0},'No owned spaces'));if(!sid&&items('spaces').length){sid=Number(items('spaces')[0].id);select.value=String(sid);await load();return;}if(sid&&!items('spaces').some(s=>Number(s.id)===sid)){sid=0;await load();return;}select.value=String(sid);}extra={};extraLoading=false;toolData={};$('#lw-updated').textContent='Updated '+new Date().toLocaleTimeString();render();}catch(e){if(g!==generation)return;$('#lw-status').textContent=e.message;view.replaceChildren(empty('Could not load your workspace','Use Refresh to try again.'));}finally{if(g===generation){$('#lw-refresh').disabled=false;view.setAttribute('aria-busy','false');if(fac)view.inert=false;}}}
function panel(title,subtitle,content,action){return el('section',{class:'lw-panel'},el('div',{class:'lw-panel-head'},el('div',{},el('h2',{},title),subtitle?el('p',{},subtitle):null),action||null),el('div',{class:'lw-panel-body'},content));}
function sourcePanel(key,title,subtitle,renderer,action,limit){if(!available(key))return panel(title,subtitle,empty('This information is unavailable','Refresh to try again.'),action);const rows=filtered(items(key));return panel(title,subtitle,rows.length?rows.slice(0,limit||rows.length).map(renderer):empty(search?'No matching results':'Nothing here yet'),action);}
function row(title,detail,meta,actions=[]){return el('article',{class:'lw-row'},el('div',{},el('h3',{},title),detail?el('p',{},detail):null,meta?el('small',{},meta):null),el('div',{class:'lw-row-actions'},actions));}
function stat(label,key,value,note){return el('div',{class:'lw-stat'},el('small',{},label),el('strong',{},available(key)?value:'—'),el('span',{},available(key)?note:'Information unavailable'));}
function spaceCard(s,discover=false){return el('article',{class:'lw-space-card'},el('span',{class:'lw-space-icon'},'▦'),el('h3',{},s.name),el('p',{},String(s.description||'A space to learn and collaborate.').slice(0,220)),el('footer',{},el('span',{class:'lw-badge'},discover?'Public space':Number(s.members)+' members'),discover?btn('Join space',async()=>{if(!confirm('Join '+s.name+'?'))return;try{await request(endpoint('join_space'),{server_id:Number(s.id)});toast('Joined '+s.name+'.');await load();navigate('spaces');}catch(e){toast(e.message);}}):el('div',{class:'lw-row-actions'},link('Open space ↗',chat(s.id)),fac?btn('Manage',async()=>{sid=Number(s.id);await load();navigate('permissions');}):null)));}
function noteRow(n){return row(n.title,String(n.content||'').slice(0,180),date(n.updated_at),[btn('Edit',()=>noteForm(n))]);}
function sessionRow(s){return row(s.title,s.description,date(s.scheduled_start)+' · '+s.server_name,[link('Open channel',chat(s.server_id,s.channel_id))]);}
function notificationRow(n) {
  const actions = [el('span', {class:'lw-badge'}, Number(n.is_read) ? 'Read' : 'Unread')];
  const prefix = new URL(base || '/', location.origin).pathname.replace(/\/$/, '');
  const target = String(n.link_url || '');
  if (target.startsWith('/') && !target.startsWith('//')) {
    const url = new URL(target, location.origin);
    const path = url.pathname;
    const page = url.searchParams.get('page');
    const invitation = path === prefix + '/modules/student/dashboard.php' && page === 'studygroupinvites';
    const organizer = path === prefix + '/modules/facilitator/dashboard.php' && page === 'studygroups';
    const group = path === prefix + '/modules/chat/chat.php' && url.searchParams.has('group_id') && n.title === 'Study group chat is ready';
    if (url.origin === location.origin && (invitation || organizer || group)) {
      actions.push(el('a', {class:'lw-button', href:url.href}, 'Open study group'));
    }
  }
  return row(n.title, n.body, date(n.created_at), actions);
}
function facilitatorOverview() {
  const space = available('spaces') ? items('spaces').find(item => Number(item.id) === sid) : null;
  const active = items('members').filter(member => Number(member.messages) > 0).length;
  const unread = items('notifications').filter(item => !Number(item.is_read)).length;
  const actions = space ? [
    btn('Write announcement', announcementForm, true),
    btn('Schedule session', sessionForm),
    btn('Review reports', () => navigate('reports')),
    link('Open channels ↗', chat(sid))
  ] : [btn('View my spaces', () => navigate('spaces'), true)];
  view.append(
    el('section', {class:'lw-hero lw-fac-hero'}, el('div', {},
      el('h2', {}, space?.name || 'Your learning spaces'),
      el('p', {}, space
        ? 'Announcements and reports apply to this space. Choose another space above to manage it.'
        : 'Open My spaces to choose or create a space you manage.'),
      el('div', {class:'lw-row-actions'}, actions)
    )),
    el('div', {class:'lw-stats'},
      stat('Owned spaces', 'spaces', items('spaces').length, 'Listed spaces'),
      stat('Participating members', 'members', active, 'Messaged in the last 30 days'),
      stat('Upcoming sessions', 'sessions', items('sessions').length, 'In accessible channels'),
      stat('Unread updates', 'notifications', unread, 'In your latest 100 updates')
    ),
    el('div', {class:'lw-grid'},
      sourcePanel('sessions', 'Upcoming sessions', '', sessionRow, btn('All sessions', () => navigate('sessions')), 3),
      sourcePanel('spaces', 'My spaces', '', item => row(item.name, item.description, Number(item.members) + ' members',
        [link('Open channels', chat(item.id))]), btn('All spaces', () => navigate('spaces')), 3),
      sourcePanel('notifications', 'Recent updates', '', notificationRow, btn('All notifications', () => navigate('notifications')), 3),
      sourcePanel('notes', 'Private notes', '', noteRow, btn('New note', () => noteForm()), 3)
    )
  );
}

function overview(){
  const name=cfg.name.split(' ')[0];
  const hero=el('section',{class:'lw-hero'},el('div',{},el('p',{class:'lw-eyebrow'},'MAKE ROOM FOR PROGRESS'),el('h2',{},'Welcome back, '+name+'.'),el('p',{},'Pick a space, gather your ideas, and take one small step toward your learning goals.'),el('div',{class:'lw-row-actions'},link('Start collaborating ↗','/modules/collaboration/index.php',true),btn('Plan my week',()=>navigate('calendar')))),el('div',{class:'lw-hero-mark','aria-hidden':'true'},'✧'));
  const stats=el('div',{class:'lw-stats'},stat('Joined spaces','spaces',items('spaces').length,'Spaces listed · up to 200'),stat('Upcoming sessions','sessions',items('sessions').length,'Sessions listed · up to 100'),stat('Private notes','notes',items('notes').length,'Notes listed · up to 200'),stat('Unread updates','notifications',items('notifications').filter(n=>!Number(n.is_read)).length,'In your latest 100 updates'));
  view.append(hero,stats,el('div',{class:'lw-grid'},sourcePanel('sessions','Up next','Study together, with a little preparation.',sessionRow,btn('View all',()=>navigate('sessions')),3),sourcePanel('spaces','Continue learning','Your communities, a click away.',s=>row(s.name,s.description,Number(s.members)+' members',[link('Open',chat(s.id))]),btn('View all',()=>navigate('spaces')),3),sourcePanel('notifications','Recent updates','Stay connected to what matters.',notificationRow,btn('View all',()=>navigate('notifications')),3),sourcePanel('notes','Your notebook','Capture the thought before it slips away.',noteRow,btn('New note',()=>noteForm(),true),3)));
}
function paginate(rows,renderer){const size=20;offset=Math.min(offset,Math.max(0,Math.floor((rows.length-1)/size)*size));const output=renderer(rows.slice(offset,offset+size));const prev=btn('Previous',()=>{offset=Math.max(0,offset-size);render();}),next=btn('Next',()=>{offset+=size;render();});prev.disabled=offset===0;next.disabled=offset+size>=rows.length;return el('div',{},output,el('div',{class:'lw-pagination'},rows.length?(offset+1)+'–'+Math.min(offset+size,rows.length)+' of '+rows.length:'0 results',prev,next));}
function listPage(key,title,renderer,action){if(!available(key)){view.append(empty('Information unavailable','Refresh to try again.'));return;}const rows=filtered(items(key));view.append(panel(title,'Search filters this view. Showing up to '+(data.limits?.[key]||200)+' most recent records.',rows.length?paginate(rows,r=>r.map(renderer)):empty(search?'No matching results':'Nothing here yet'),action));}
function table(headers,rows){return el('div',{class:'lw-table-wrap'},el('table',{class:'lw-table'},el('thead',{},el('tr',{},headers.map(h=>el('th',{scope:'col'},h)))),el('tbody',{},rows.map(r=>el('tr',{},r.map(c=>el('td',{},c)))))));}
function activity(){if(!available('activity')){view.append(empty('Activity unavailable'));return;}const records=items('activity'),counts=new Map(records.map(r=>[String(r.day).slice(0,10),Number(r.messages)])),days=[];for(let i=29;i>=0;i--){const d=new Date();d.setDate(d.getDate()-i);const key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');days.push({day:key,messages:counts.get(key)||0});}const max=Math.max(1,...days.map(d=>d.messages));view.append(panel('A month of conversation','Messages you sent · deleted messages excluded',el('div',{},el('div',{class:'lw-bars',role:'img','aria-label':days.map(d=>d.day+': '+d.messages+' messages').join('; ')},days.map(d=>el('div',{style:'height:'+Math.max(2,d.messages/max*100)+'%',title:d.day+': '+d.messages+' messages'}))),el('div',{class:'lw-bar-labels'},el('span',{},days[0].day),el('span',{},days[29].day)),el('p',{},days.reduce((n,d)=>n+d.messages,0)+' messages in 30 days. This is participation, not a grade.'))));}
async function loadExtra(){if(!sid){extra={};return;}const selected=sid,g=generation;extraLoading=true;render();try{const r=await Promise.all(['announcements','reports','permissions'].map(async action=>{try{if(action==='reports')return [action,(await request(toolEndpoint('reports'))).data];return [action,await request('/API/facilitator/server-tools.php?action='+action+'&server_id='+selected)];}catch(e){return [action,{error:e.message}];}}));if(selected!==sid||g!==generation)return;extra=Object.fromEntries(r);}finally{if(selected===sid&&g===generation){extraLoading=false;render();}}}
function renderExtra(){if(!sid){view.append(empty('Create or choose a space first'),btn('Create space',createSpaceForm,true));return;}const x=extra[page];if(!x){view.append(empty(extraLoading?'Loading…':'Load this view'),btn('Load',loadExtra));if(!extraLoading)loadExtra();return;}if(x.error){view.append(empty('Information unavailable',x.error),btn('Retry',loadExtra));return;}
if(page==='announcements'){const a=filtered(x.announcements||[]);view.append(panel('Announcements','Visible in this space’s announcement channel.',a.length?paginate(a,r=>r.map(n=>row(n.author_name||'Announcement',n.content,date(n.created_at),[link('Open',chat(sid,n.channel_id))]))):empty('No announcements yet'),btn('Write announcement',announcementForm,true)));}
if(page==='reports'){const a=filtered(x.reports||[]);view.append(panel('Reports','Review evidence and record a decision · up to 200 latest reports.',a.length?paginate(a,r=>r.map(n=>row(n.reported_name||'Reported content',n.reason||n.description||n.message_content||'Open moderation tools to review details.',n.status+' · '+date(n.created_at),['pending','reviewing'].includes(n.status)?[btn('Review',()=>reviewReportForm(n))]:[]))):empty('No reports for this space')));}
if(page==='permissions'){const p=x.permissions||{};view.append(panel('Member permissions','Changes apply only to the selected space.',el('form',{class:'lw-form-grid',onsubmit:async ev=>{ev.preventDefault();const f=ev.currentTarget,b={server_id:sid,apply_scope:f.elements.apply_all.checked?'all':'server'};if(b.apply_scope==='all'&&!confirm('Apply these permissions to every space you own?'))return;for(const k of ['allow_member_invites','allow_member_messages','allow_voice','allow_polls','allow_files'])b[k]=f.elements[k].checked;const submit=f.querySelector('[type=submit]');submit.disabled=true;try{await request('/API/facilitator/server-tools.php?action=permissions',b);toast('Space permissions saved.');await loadExtra();}catch(e){toast(e.message);}finally{submit.disabled=false;}}},[['allow_member_invites','Members can invite people'],['allow_member_messages','Members can send messages'],['allow_voice','Voice collaboration'],['allow_polls','Polls'],['allow_files','File sharing']].map(([k,label])=>{const input=el('input',{type:'checkbox',name:k});input.checked=!!Number(p[k]);return el('label',{class:'lw-check'},input,label);}),el('label',{class:'lw-check'},el('input',{type:'checkbox',name:'apply_all'}),'Apply to all owned spaces'),el('button',{type:'submit',class:'primary'},'Save permissions'),btn('More space settings',()=>navigate('spacesettings')))));}}
function preferences(){let prefs={};try{prefs=JSON.parse(localStorage.getItem(preferencesKey)||'{}');}catch{}const theme=el('select',{name:'theme'},el('option',{value:'dark'},'Dark'),el('option',{value:'light'},'Light'),el('option',{value:'auto'},'Follow device'));theme.value=prefs.theme||'dark';const density=el('input',{type:'checkbox'});density.checked=!!prefs.compact;view.append(panel('Your workspace','Saved on this device.',el('div',{class:'lw-form-grid'},el('label',{},'Appearance',theme),el('label',{class:'lw-check'},density,'Compact lists'),btn('Save preferences',()=>{const p={theme:theme.value,compact:density.checked};try{localStorage.setItem(preferencesKey,JSON.stringify(p));applyPreferences(p);toast('Preferences saved.');}catch{toast('Your browser could not save preferences.');}},true),el('p',{},'Keyboard shortcuts: / to search, Escape to close a dialog.')),null),el('div',{style:'margin-top:20px'},panel('More learning tools','Existing collaboration and profile workflows.',el('div',{class:'lw-row-actions'},btn('Learning profile',()=>navigate('profile')),link('Collaboration hub','/modules/collaboration/index.php'),link('Colors & appearance','/modules/chat/settings.php?section=appearance')))));}
function applyPreferences(p){if(p.theme)document.documentElement.dataset.theme=p.theme==='light'||p.theme==='auto'&&matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.body.classList.toggle('light',p.theme==='light'||p.theme==='auto'&&matchMedia('(prefers-color-scheme: light)').matches);document.body.classList.toggle('compact',!!p.compact);}
function render(){view.replaceChildren();if(fac){
  searchField.disabled = !searchablePages.has(page);
  searchField.closest('label').hidden = searchField.disabled;
  searchField.placeholder = 'Search ' + cfg.pages[page].toLowerCase() + '…';
  searchField.setAttribute('aria-label', searchField.placeholder.slice(0, -1));
}if(fac)$('.lw-space-select').hidden=page==='monitor'&&!!monitorOnlyId;$('#lw-title').textContent=cfg.pages[page];$('#lw-description').textContent=descriptions[page]||'';$('#lw-unread').textContent=available('notifications')?(items('notifications').filter(n=>!Number(n.is_read)).length||''):'';document.querySelectorAll('[data-page]').forEach(n=>{n.classList.toggle('active',n.dataset.page===page);if(n.closest('nav'))n.setAttribute('aria-current',n.dataset.page===page?'page':'false');});
switch(page){case 'overview':if(fac)facilitatorOverview();else overview();break;case 'spaces':case 'discover':{if(!available(page)){view.append(empty('Spaces unavailable','Refresh to try again.'));break;}const rows=filtered(items(page));view.append(rows.length?paginate(rows,r=>el('div',{class:'lw-card-grid'},r.map(s=>spaceCard(s,page==='discover')))):empty(search?'No matching spaces':page==='discover'?'No new public spaces':'No spaces yet',page==='discover'?'Check back later.':'Open messages to join or create a learning space.'));view.append(el('div',{style:'margin-top:20px'},btn('Create learning space',createSpaceForm,true)));break;}
case 'notes':listPage('notes','My notes',noteRow,btn('New note',()=>noteForm(),true));break;
case 'sessions':listPage('sessions','Study sessions',sessionRow,fac?btn('Schedule session',sessionForm,true):link('Open study channels','/modules/chat/chat.php'));break;
case 'resources':listPage('resources','Shared resources',n=>row(n.title,'',n.server_name+' · '+Math.round(Number(n.file_size)/1024)+' KB · '+date(n.created_at),[link('Open channel',chat(n.server_id,n.channel_id))]),link('Collaboration hub','/modules/collaboration/index.php'),link('Colors & appearance','/modules/chat/settings.php?section=appearance'));break;
case 'calendar':listPage('calendar','My planner',n=>row(n.title,n.description,n.event_type.replaceAll('_',' ')+' · '+date(n.starts_at)),btn('Add event',calendarForm,true));break;
case 'notifications':listPage('notifications','Your updates',notificationRow,btn('Mark all as read',async()=>{try{await request(endpoint('read_notifications'),{});await load();toast('Notifications marked as read.');}catch(e){toast(e.message);}}));break;
case 'members':{if(!available('members')){view.append(empty('Participation unavailable','Choose a space and refresh.'));break;}const rows=filtered(items('members'));view.append(panel('Members & participation','Messages in the last 30 days. Owner excluded. Up to 500 current members.',rows.length?paginate(rows,r=>table(['Member','Space role','Messages','Last message'],r.map(n=>[n.full_name||n.username,n.server_role,Number(n.messages),date(n.last_message)]))):empty('No members match this view'),link('Open space members',chat(sid))));break;}
case 'studygroups':studyGroups();break;case 'studygroupinvites':view.append(studyInvitationList());break;case 'tools':toolsPage();break;case 'help':helpPage();break;case 'profile':case 'workspace':case 'monitor':case 'banned':case 'spacesettings':case 'facaccess':learningTool();break;case 'activity':activity();break;case 'announcements':case 'reports':case 'permissions':renderExtra();break;case 'preferences':preferences();break;
}}
function toolsPage(){const entries=[['My notes','Capture and revise your private notes.','notes'],['My planner','Organize study time, deadlines, and exams.','calendar'],['Study sessions','Find scheduled sessions in accessible channels.','sessions'],['Resources','Open files shared in your channels.','resources'],['Documents & whiteboards','Browse public collaboration items you can access.','workspace'],['Learning profile','Keep your study preferences current.','profile'],...(fac?[['Space monitor','Inspect message participation in the selected space.','monitor'],['Reports','Review evidence and choose a recorded action.','reports'],['Banned users','Review active bans and restore eligibility to join.','banned'],['Space permissions','Manage how your members collaborate.','permissions'],['Space settings','Update this space’s name, visibility, and channel access.','spacesettings'],['Announcements','Publish an update to your selected space.','announcements']]:[['Discover spaces','Join a public learning community.','discover'],['My activity','View your recorded message activity.','activity'],...(cfg.role==='student'?[['Facilitator access','Submit proof for an administrator to review.','facaccess']]:[])])];view.append(el('div',{class:'lw-card-grid'},entries.map(([title,detail,p])=>el('article',{class:'lw-space-card'},el('span',{class:'lw-badge'},'Learning workflow'),el('h3',{},title),el('p',{},detail),btn('Open '+title,()=>navigate(p))))),el('div',{style:'margin-top:20px'},panel('Collaboration modules','Dedicated tools for your next study task.',el('div',{class:'lw-row-actions'},link('Messages & channels','/modules/chat/chat.php'),link('Collaboration hub','/modules/collaboration/index.php'),link('Colors & appearance','/modules/chat/settings.php?section=appearance'),link('Academic library','/modules/library/library.php'),btn('Jarred assistant',()=>window.openModal('aiModal')),!fac?btn('Find study buddies',()=>window.openModal('findBuddiesModal')):null))));}
function studyGroups() {
  const selected = sid;
  const space = items('spaces').find(item => Number(item.id) === selected);
  if (!space) {
    view.append(empty('No owned space selected', 'Create a learning space or choose one from the workspace selector.'));
    return;
  }

  const groupSize = el('select', {name:'group_size'}, Array.from({length:7}, (_, i) => el('option', {value:i + 2}, i + 2)));
  groupSize.value = '4';
  const submit = el('button', {type:'submit', class:'primary'}, 'Suggest groups');
  const status = el('p', {role:'status'});
  const results = el('div', {class:'lw-card-grid'});
  const invitations = studyInvitationList(selected);
  function renderGroup(title, members, group = null) {
    const card = el('article', {class:'lw-space-card'}, el('h3', {}, title),
      el('ol', {}, members.map(member => el('li', {}, member.name + ' (@' + member.username + ')'))));
    if (!group) return card;

    const reason = el('p', {}, group.justification);
    const feedback = el('p', {role:'status'});
    const key = crypto.randomUUID();
    const send = btn('Invite this group', async () => {
      send.disabled = true;
      feedback.textContent = 'Sending invitations…';
      try {
        await request('/API/study-groups/invitations.php', {
          action:'propose', server_id:selected, group_size:Number(groupSize.value),
          member_ids:members.map(member => member.id), request_key:key
        });
        send.textContent = 'Invitations sent';
        feedback.textContent = 'Waiting for every student to respond.';
        if (invitations.isConnected && selected === sid) invitations.refresh();
      } catch (error) {
        feedback.textContent = error.message;
        send.disabled = false;
      }
    }, true);
    card.append(reason, el('footer', {}, send), feedback);
    return card;
  }
  const form = el('form', {class:'lw-form-grid', onsubmit:async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    groupSize.disabled = true;
    status.textContent = 'Forming groups…';
    results.replaceChildren();
    try {
      const response = await request('/API/facilitator/group-recommendations.php', {
        server_id:selected,
        group_size:Number(groupSize.value)
      });
      if (!results.isConnected || sid !== selected || page !== 'studygroups') return;
      const draft = response.data;
      if (!draft.student_count) {
        status.textContent = 'There are no eligible student members in this space.';
        return;
      }
      status.textContent = draft.groups.length
        ? draft.groups.length + (draft.groups.length === 1 ? ' suggested group.' : ' suggested groups.')
        : 'Add at least two eligible student members to form a group.';
      results.replaceChildren(
        ...draft.groups.map(group => renderGroup('Group ' + group.group, group.members, group)),
        ...(draft.unassigned.length ? [renderGroup('Needs a group', draft.unassigned)] : [])
      );
    } catch (error) {
      status.textContent = error.message;
    } finally {
      submit.disabled = false;
      groupSize.disabled = false;
    }
  }}, el('label', {}, 'Maximum group size', groupSize), el('div', {}, submit));
  groupSize.addEventListener('change', () => {
    results.replaceChildren();
    status.textContent = '';
  });
  view.append(panel('Suggest groups for ' + space.name, 'Review the suggestions before assigning students.',
    el('div', {}, form, status, results)), invitations);
}
function studyInvitationList(space = null) {
  const organizer = space !== null;
  const root = '/API/study-groups/invitations.php';
  const query = new URLSearchParams();
  const focus = Number(new URL(location.href).searchParams.get('invite_id'));
  if (organizer) query.set('server_id', space);
  else if (Number.isSafeInteger(focus) && focus > 0) query.set('invite_id', focus);
  const list = el('div', {}, empty('Loading invitations…'));
  const section = panel(organizer ? 'Invitations sent' : 'Your invitations',
    organizer ? '' : 'A group chat opens after everyone accepts.', list);
  let generation = 0;
  section.refresh = async () => {
    const current = ++generation;
    try {
      const response = await request(root + '?' + query);
      if (current !== generation || !section.isConnected) return;
      const invitations = response.data.invitations;
      list.replaceChildren(...(invitations.length ? invitations.map(invite => {
        const status = {
          pending: invite.response === 'accepted' ? 'You accepted. Waiting for the other students.' : 'Waiting for responses',
          declined: 'Invitation declined',
          withdrawn: 'Invitation closed',
          created: 'Group chat created'
        }[invite.state];
        const actions = el('div', {class:'lw-row-actions'});
        const notice = el('p', {role:'status'});
        const respond = async body => {
          const buttons = actions.querySelectorAll('button');
          buttons.forEach(button => {button.disabled = true;});
          try {
            await request(root, body);
            await section.refresh();
          } catch (error) {
            notice.textContent = error.message;
            buttons.forEach(button => {button.disabled = false;});
          }
        };

        if (invite.state === 'pending' && organizer) {
          actions.append(btn('Withdraw invitation', () => respond({action:'withdraw', server_id:space, invite_id:Number(invite.id)})));
        } else if (invite.state === 'pending' && invite.response === 'pending') {
          actions.append(
            btn('Accept', () => respond({action:'respond', invite_id:Number(invite.id), response:'accepted'}), true),
            btn('Decline', () => respond({action:'respond', invite_id:Number(invite.id), response:'declined'}))
          );
        } else if (!organizer && invite.state === 'created' && Number(invite.dm_group_id) > 0) {
          actions.append(link('Open group messages', '/modules/chat/chat.php?group_id=' + Number(invite.dm_group_id), true));
        }
        return el('article', {class:'lw-row'},
          el('div', {}, el('h3', {}, invite.name), el('p', {}, invite.justification),
            el('p', {}, invite.member_names.join(', ')),
            el('small', {}, status + ' · ' + invite.accepted_count + '/' + invite.member_names.length + ' accepted'),
            notice),
          actions);
      }) : [empty('No study group invitations yet')]));
    } catch (error) {
      if (current === generation) list.replaceChildren(empty('Could not load invitations', error.message), btn('Retry', section.refresh));
    }
  };
  section.refresh();
  return section;
}
function toolEndpoint(action){return '/API/student/tools.php?mode='+cfg.mode+'&action='+action+'&server_id='+(action==='monitor'&&monitorOnlyId?monitorOnlyId:sid);}
async function fetchTool(p){const selected=sid,g=generation,key=p+':'+selected;toolLoading.add(key);try{const action=p==='spacesettings'?'settings':p;const r=await request(p==='facaccess'?'/API/facilitator/status.php':toolEndpoint(action));if(g!==generation||selected!==sid)return;toolData[key]=p==='facaccess'?r:r.data;}catch(e){if(g===generation&&selected===sid)toolData[key]={error:e.message};}finally{toolLoading.delete(key);if(g===generation&&selected===sid)render();}}
function learningTool(){const p=page,key=p+':'+sid;if(fac&&['monitor','spacesettings','banned','workspace'].includes(p)&&!sid&&!(p==='monitor'&&monitorOnlyId)){view.append(empty('Choose or create a space first'),btn('Create space',createSpaceForm,true));return;}const x=toolData[key];if(!x){view.append(empty('Loading…'));if(!toolLoading.has(key))fetchTool(p);return;}if(x.error){view.append(empty('Information unavailable',x.error),btn('Retry',()=>{delete toolData[key];render();}));return;}
if(p==='profile'){const profile=x.profile;view.append(panel('Your learning profile','These preferences describe you; they do not change your account role.',el('div',{},row(profile.full_name,'@'+profile.username,profile.program_name||'Academic program not recorded',[btn('Edit profile',()=>profileForm(profile),true)]),row('About me',profile.bio||'No bio yet.',''),row('Study preferences','Style: '+(profile.study_style||'Not set')+' · Goal: '+String(profile.primary_goal||'Not set').replaceAll('_',' '),'Year: '+(profile.year_level||'Not set')),link('Profile photo, password & account','/modules/chat/settings.php'))));}
if(p==='spacesettings'){const s=x.settings;view.append(panel('Space settings','Changes apply only to the selected space.',el('div',{},row(s.name,s.description,s.visibility+' · '+(s.lock_channels?'Channels locked':'Member channels open'),[btn('Edit space',()=>settingsForm(s),true)]),el('p',{},'Announcement channels remain locked for member posting.'),btn('Member collaboration permissions',()=>navigate('permissions')))));}
if(p==='banned'){const users=filtered(x.users||[]);view.append(panel('Active bans','Restoring eligibility does not automatically rejoin a former member.',users.length?paginate(users,r=>r.map(u=>row(u.full_name||u.username,u.reason,date(u.created_at),[btn('Unban',()=>unbanForm(u))]))):empty('No active bans for this space')));}
if(p==='workspace'){const rows=filtered(x.items||[]);view.append(panel('Public documents & whiteboards','Public items in public workspaces of accessible channels · up to 200.',rows.length?paginate(rows,r=>r.map(n=>row(n.title,n.kind,n.server_name+' · '+date(n.updated_at),[link('Open coworkspace','/modules/collaboration/server-coworkspaces.php?server_id='+Number(n.server_id)+'&channel_id='+Number(n.channel_id))]))):empty('No public collaboration items here'),link('All my collaboration items','/modules/collaboration/index.php')));}
if(p==='monitor'){const days=x.daily||[],max=Math.max(1,...days.map(d=>Number(d.messages)));view.append(panel(x.server_name+' · participation','Last 30 days · Philippines day boundaries · owner excluded from contributors',el('div',{},el('div',{class:'lw-bars',role:'img','aria-label':days.map(d=>d.day+': '+d.messages+' messages, '+d.contributors+' contributors').join('; ')},days.map(d=>el('div',{style:'height:'+Math.max(2,Number(d.messages)/max*100)+'%',title:d.day+': '+d.messages+' messages · '+d.contributors+' contributors'}))),el('p',{},'Message counts include owner messages. Participation does not measure learning outcomes.'),table(['Day · Philippines','Messages','Contributors · owner excluded'],days.map(d=>[d.day,Number(d.messages),Number(d.contributors)])),el('div',{class:'lw-row-actions'},x.can_manage?btn('Members & participation',()=>navigate('members')):null,x.can_manage?btn('Reports',()=>navigate('reports')):null))));}
if(p==='facaccess'){const q=x.request;view.append(panel('Facilitator access','Administrators review your reason and proof before changing access.',el('div',{},q?row('Latest request',q.reason,q.status+' · '+date(q.created_at),[el('span',{class:'lw-badge'},q.status)]):empty('No request submitted'),q?.review_note?el('p',{},'Review note: '+q.review_note):null)));if(x.role==='student'&&!['pending','approved'].includes(q?.status))view.append(facilitatorRequestForm());}
}
function profileForm(p){showForm('Edit learning profile',[field('Display name','full_name',p.full_name||'','text',80),field('About me','bio',p.bio||'','textarea',500),field('Year level · optional','year_level',p.year_level||'','number'),el('label',{},'Study style',el('select',{name:'study_style'},[['','Not set'],['solo','Solo'],['group','Group'],['mixed','Mixed']].map(([value,label])=>{const o=el('option',{value},label);o.selected=value===(p.study_style||'');return o;}))),el('label',{},'Learning goal',el('select',{name:'primary_goal'},['','pass_exams','build_projects','find_study_partners','improve_skills','network_collaborate'].map(value=>{const o=el('option',{value},value?value.replaceAll('_',' '):'Not set');o.selected=value===(p.primary_goal||'');return o;})))],async b=>{const r=await request(toolEndpoint('profile'),b);cfg.name=r.data.full_name;document.querySelector('.lw-account strong').textContent=cfg.name;toast('Learning profile saved.');});}
function settingsForm(s){const lock=el('input',{type:'checkbox',name:'lock_channels'});lock.checked=!!s.lock_channels;showForm('Edit '+s.name,[field('Space name','name',s.name,'text',120),field('Description','description',s.description||'','textarea',4000),el('label',{},'Visibility',el('select',{name:'visibility'},['public','private'].map(v=>{const o=el('option',{value:v},v);o.selected=v===s.visibility;return o;}))),el('label',{class:'lw-check'},lock,'Lock non-announcement channels')],async b=>{await request(toolEndpoint('settings'),{...b,server_id:s.id,revision:s.revision,lock_channels:!!b.lock_channels});toast('Space settings saved.');});}
function createSpaceForm(){showForm('Create a learning space',[field('Space name','name','','text',120),field('Description','description','','textarea',4000),el('label',{},'Visibility',el('select',{name:'visibility'},el('option',{value:'private'},'Private'),el('option',{value:'public'},'Public')))],async b=>{const r=await request('/API/chat/create-server.php',{...b,type:b.visibility});if(fac)sid=Number(r.server.id);toast('Learning space created.');});}
function reviewReportForm(r){const selected=sid;const choices=[['dismiss','Dismiss · no restriction'],['resolve','Resolve · record review only'],...(r.can_moderate?[['mute','Mute · 24 hours'],['suspend','Suspend · 24 hours'],['ban','Ban from this space']]:[])];showForm('Review report #'+r.id,[el('p',{},'Selected space: '+(items('spaces').find(s=>Number(s.id)===selected)?.name||selected)),el('p',{class:'lw-evidence'},r.message_content||r.description||'No message evidence.'),el('label',{},'Decision',el('select',{name:'kind'},choices.map(([value,label])=>el('option',{value},label)))),field('Review note · required for moderation','reason','','textarea',2000),el('p',{},'Mute and suspension use the existing server restrictions for 24 hours. Ban removes membership. No decision is applied until you save.')],async b=>{await request(toolEndpoint('review_report'),{...b,server_id:selected,report_id:r.id,revision:r.revision});toast('Report decision recorded.');});}
function unbanForm(u){const selected=sid;showForm('Unban '+(u.full_name||u.username),[el('p',{},'Remove active bans for this account in the selected space? This does not automatically restore membership.')],async()=>{await request(toolEndpoint('unban'),{server_id:selected,ban_id:u.id,revision:u.revision});toast('Ban removed. The user can join again where allowed.');});}
function facilitatorRequestForm(){const proof=el('input',{type:'file',name:'proof',accept:'.jpg,.jpeg,.png,.pdf',required:'required'}),reason=el('textarea',{name:'reason',maxlength:'2000',rows:'4',required:'required'});return panel('Submit request','JPG, PNG, or PDF proof · maximum 5 MB.',el('form',{class:'lw-form-grid',onsubmit:async ev=>{ev.preventDefault();const button=ev.currentTarget.querySelector('[type=submit]');if(!proof.files[0]||proof.files[0].size>5*1024*1024){toast('Choose a proof file no larger than 5 MB.');return;}if(!confirm('Submit your reason and proof for administrator review?'))return;button.disabled=true;try{const r=await fetch(base+'/API/facilitator/request.php',{method:'POST',credentials:'same-origin',headers:{'X-CSRF-Token':csrf},body:new FormData(ev.currentTarget)}),d=await r.json();if(!r.ok||d.success===false)throw new Error(r.status>=500?'The request service is temporarily unavailable.':d.error||'Request failed.');delete toolData['facaccess:'+sid];toast('Request submitted for review.');render();}catch(e){toast(e.message);}finally{button.disabled=false;}}},el('label',{},'Reason',reason),el('label',{},'Proof / identification',proof),el('button',{type:'submit',class:'primary'},'Submit for review')));}
function helpPage(){view.append(panel('Use your learning workspace','A few clear paths for everyday tasks.',el('div',{},row('Study together','Open a space, select a channel, and use its study and collaboration tools.','',[link('Messages & channels','/modules/chat/chat.php')]),row('Organize your work','Keep personal notes and planner events here. Documents and whiteboards open in their dedicated editors.','',[btn('Open tools',()=>navigate('tools'))]),row('Use Jarred responsibly','Ask for explanations and study guidance. Follow your course’s academic integrity rules.','',[btn('Open Jarred',()=>window.openModal('aiModal'))]),row('Help & policy','Review the platform’s published terms and report concerns through the existing platform workflows.','',[link('Terms & policy','/terms.php')]))));}

function navigate(p,update=true){if(p!=='monitor'&&monitorOnlyId){monitorOnlyId=0;toolData={};}if(!Object.hasOwn(cfg.pages,p))p='overview';page=p;offset=0;search='';$('#lw-search').value='';if(update){const url=new URL(location.href);url.searchParams.set('page',p);if(!monitorOnlyId)url.searchParams.delete('monitor_server_id');if(fac&&sid)url.searchParams.set('server_id',sid);history.pushState({},'',url);}closeNav();render();if(fac&&update)$('#lw-title').focus();}
function field(label,name,value='',type='text',max){const n=type==='textarea'?el('textarea',{name,rows:'8'}):el('input',{name,type});n.value=value;if(max)n.maxLength=max;n.required=['title','starts_at','ends_at','message'].includes(name);return el('label',{},label,n);}
function showForm(title,fields,handler){$('#lw-dialog-title').textContent=title;$('#lw-fields').replaceChildren(el('div',{class:'lw-form-grid'},fields));$('#lw-form-error').textContent='';formHandler=handler;dialog.showModal();}
function noteForm(n={}){showForm(n.id?'Edit note':'New private note',[field('Title','title',n.title||'','text',200),field('Note','content',n.content||'','textarea',60000)],async b=>{await request(endpoint('save_note'),{...b,id:n.id||0,revision:n.revision||''});toast('Note saved.');});}
function calendarForm(){showForm('Add personal event',[field('Title','title','','text',120),field('Date and time · Philippines (UTC+8)','starts_at','','datetime-local'),el('label',{},'Event type',el('select',{name:'event_type'},['personal','exam','deadline','study_session'].map(t=>el('option',{value:t},t.replaceAll('_',' '))))),field('Details','description','','textarea',10000)],async b=>{await request(endpoint('calendar'),b);toast('Event added to your planner.');});}
function sessionForm(){if(!sid||!items('channels').length){toast('Choose a space with a channel first.');return;}const selected=sid;showForm('Schedule a study session',[field('Title','title','','text',120),el('label',{},'Channel',el('select',{name:'channel_id'},items('channels').map(c=>el('option',{value:c.id},c.name)))),field('Starts · Philippines (UTC+8)','starts_at','','datetime-local'),field('Ends · Philippines (UTC+8)','ends_at','','datetime-local'),field('Details','description','','textarea',10000)],async b=>{await request(endpoint('session'),{...b,server_id:selected});toast('Study session scheduled.');});}
function announcementForm(){const selected=sid;showForm('Announcement to '+(items('spaces').find(s=>Number(s.id)===sid)?.name||'this space'),[field('Title','title','','text',120),field('Announcement','message','','textarea',10000)],async b=>{await request(endpoint('announcement'),{...b,server_id:selected});toast('Announcement published.');});}
$('#lw-form').addEventListener('submit',async ev=>{ev.preventDefault();const submit=ev.currentTarget.querySelector('[type=submit]');submit.disabled=true;$('#lw-form-error').textContent='';try{await formHandler(Object.fromEntries(new FormData(ev.currentTarget)));dialog.close();await load();}catch(e){$('#lw-form-error').textContent=e.message;}finally{submit.disabled=false;}});
document.querySelectorAll('[data-close]').forEach(n=>n.onclick=()=>dialog.close());
document.querySelectorAll('[data-page]').forEach(n=>n.addEventListener('click',()=>navigate(n.dataset.page)));
$('#lw-search').addEventListener('input',ev=>{search=ev.target.value;offset=0;render();});$('#lw-refresh').onclick=load;
if(fac)$('#lw-space').onchange=ev=>{sid=Number(ev.target.value);if(page==='studygroups')view.replaceChildren();monitorOnlyId=0;extra={};extraLoading=false;offset=0;const url=new URL(location.href);url.searchParams.set('server_id',sid);history.replaceState({},'',url);load();};
function closeNav(restoreFocus=false){
  const wasOpen = sidebar.classList.contains('open');
  sidebar.classList.remove('open');
  $('.lw-scrim').hidden=true;
  $('#lw-menu').setAttribute('aria-expanded','false');
  if(fac)sidebar.inert = mobileNav.matches;
  if(wasOpen && restoreFocus)$('#lw-menu').focus();
}
$('#lw-menu').onclick=()=>{
  if(sidebar.classList.contains('open')){closeNav(true);return;}
  sidebar.classList.add('open');
  $('.lw-scrim').hidden=false;
  $('#lw-menu').setAttribute('aria-expanded','true');
  if(fac){
    sidebar.inert=false;
    (sidebar.querySelector('[aria-current="page"]') || sidebar.querySelector('button'))?.focus();
  }
};
$('.lw-scrim').onclick=()=>closeNav(true);
if(fac){closeNav();mobileNav.addEventListener?.('change',()=>closeNav());}
window.openModal=id=>{if(id==='dmModal'){location.href=base+'/modules/chat/chat.php';return;}const modal=document.getElementById(id);if(!modal)return;focusBeforeModal=document.activeElement;modal.classList.add('show');modal.querySelector('button')?.focus();};
window.closeModal=id=>{document.getElementById(id)?.classList.remove('show');focusBeforeModal?.focus();};
document.querySelectorAll('[data-modal]').forEach(n=>n.onclick=()=>window.openModal(n.dataset.modal));
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'){closeNav(true);document.querySelectorAll('.mo.show').forEach(m=>window.closeModal(m.id));}if(ev.key==='/'&&!searchField.disabled&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){ev.preventDefault();$('#lw-search').focus();}if(ev.key==='Tab'){const modal=document.querySelector('.mo.show');if(modal){const nodes=[...modal.querySelectorAll('button,input,textarea,a[href],select')].filter(n=>!n.disabled&&n.offsetParent!==null);if(nodes.length&&ev.shiftKey&&document.activeElement===nodes[0]){ev.preventDefault();nodes.at(-1).focus();}else if(nodes.length&&!ev.shiftKey&&document.activeElement===nodes.at(-1)){ev.preventDefault();nodes[0].focus();}}}});
window.addEventListener('popstate',()=>{const url=new URL(location.href);monitorOnlyId=Math.max(0,Number(url.searchParams.get('monitor_server_id'))||0);toolData={};const nextSid=Number(url.searchParams.get('server_id'))||0;navigate(url.searchParams.get('page')||'overview',false);if(fac&&nextSid!==sid){sid=nextSid;load();}});
try{applyPreferences(JSON.parse(localStorage.getItem(preferencesKey)||'{}'));}catch{}
const aliases={dashboard:'overview',courses:'spaces',rooms:'sessions',mychannel:'spaces',servermonitoring:'spaces',useractivity:'members',notifpage:'notifications',files:fac?'workspace':'resources',chsettings:'spacesettings',roles:'permissions',insights:'profile',achievements:'activity',whiteboard:'workspace',engagement:'monitor',leaderboards:'monitor',chlogs:'monitor',polls:'tools',messages:'tools',modqueue:'reports',announcements:'announcements'};
const initial=new URL(location.href);sid=fac?Number(initial.searchParams.get('server_id'))||0:0;const requested=initial.searchParams.get('page')||'overview';page=aliases[requested]||requested;if(!Object.hasOwn(cfg.pages,page))page='overview';load();
})();
