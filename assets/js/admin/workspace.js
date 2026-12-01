'use strict';
(() => {
  const base=window.ECOLLAB_BASE||'', me=window.ADMIN_WORKSPACE||{}, doc=document;
  const $=id=>doc.getElementById(id);
  const titles={overview:'Overview',users:'People',servers:'Spaces',courses:'Courses & interests',reports:'Reports',facilitatorrequests:'Facilitator requests',feedback:'Feedback',analytics:'Activity insights',aimatching:'AI & ML',capacity:'System capacity',syshealth:'VPS monitoring',activitylogs:'Audit trail',announcements:'Announcements',settings:'Preferences',tools:'Tools & workflows',monitor:'Space monitor'};
  const aliases={channels:'servers',moderation:'reports',roles:'users',servermonitoring:'monitor',servermonitor:'monitor'};
  const paths={grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',users:'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M13 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0',layers:'m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5',book:'M4 3h14v18H4a2 2 0 0 1 0-4h14 M4 3v14 M8 7h6',flag:'M4 22V3 M4 4c5-4 10 4 16 0v10c-6 4-11-4-16 0',check:'m9 12 2 2 4-4 M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z',message:'M21 15a3 3 0 0 1-3 3H7l-4 4V5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z M7 7h10 M7 11h6',chart:'M3 3v18h18 M7 15v-4 M12 15V7 M17 15V4',spark:'m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8z',gauge:'M3 18a10 10 0 1 1 18 0 M12 13l5-5 M11 13a1 1 0 1 0 2 0 1 1 0 0 0-2 0',pulse:'M2 12h5l3-8 4 16 3-8h5',clock:'M12 8v4l3 2 M22 12a10 10 0 1 0-20 0 10 10 0 0 0 20 0',megaphone:'M3 8v8h5l10 4V4L8 8z M8 16l2 6 M22 9v6',settings:'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',logout:'M9 3H3v18h6 M9 12h12 M17 8l4 4-4 4',menu:'M3 6h18 M3 12h18 M3 18h18',search:'M21 21l-5-5 M18 10a8 8 0 1 0-16 0 8 8 0 0 0 16 0',refresh:'M20 7v5h-5 M4 17v-5h5 M6 6a8 8 0 0 1 14 6 M18 18a8 8 0 0 1-14-6',plus:'M12 4v16 M4 12h16'};
  function icon(name){const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const path=doc.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]||paths.grid);svg.append(path);return svg;}
  doc.querySelectorAll('[data-icon]').forEach(el=>el.replaceChildren(icon(el.dataset.icon)));
  function node(tag,attrs={},...children){const el=doc.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(v===null||v===undefined)continue;if(k==='class')el.className=v;else if(k==='text')el.textContent=String(v);else if(k.startsWith('data-'))el.setAttribute(k,String(v));else el.setAttribute(k,String(v));}for(const child of children.flat(Infinity))if(child!==null&&child!==undefined)el.append(child instanceof Node?child:doc.createTextNode(String(child)));return el;}
  const number=v=>v===null||v===undefined?'—':Number(v).toLocaleString(undefined,{maximumFractionDigits:2});
  const label=v=>String(v??'').replaceAll('_',' ');
  const pill=(v,state=v)=>node('span',{class:'workspace-pill','data-state':state,text:label(v)});
  const accountTypeBadge=type=>{
    const labels={student:'Student',professor:'Professor',personal:'Personal'};
    const key=Object.hasOwn(labels,type)?type:'personal';
    return node('span',{class:'account-type-badge','data-account-type':key,text:labels[key]});
  };
  const empty=text=>node('p',{class:'workspace-empty',text});
  const button=(text,action,cls='btn-secondary')=>{const el=node('button',{type:'button',class:cls,text});el.addEventListener('click',action);return el;};
  const tableRows=(id,rows,cols)=>{$(id).replaceChildren(...(rows.length?rows.map(cells=>node('tr',{},cells.map(cell=>node('td',{},cell)))):[node('tr',{},node('td',{colspan:cols,class:'workspace-empty',text:'No records match this view.'}))]));};
  const listRow=(title,detail,right)=>node('div',{class:'workspace-list-row'},node('div',{},node('strong',{text:title}),node('p',{text:detail||''})),right??null);
  let current='overview', timer=null, saving=false, dialogHandler=null, dialogBusy=false, overviewData=null, capacityData=null, servicesData=null;
  const pages={users:1,spaces:1,audit:1,feedback:1,reports:1}, cache={}, controllers=new Map(), charts=new Map();
  let spaceKind='servers', userItems=new Map();
  const storageKey='ecollab.admin.workspace.'+(me.userId||'unknown');
  let preferences={theme:'dark',refresh:30,compact:false};
  try {const saved=JSON.parse(localStorage.getItem(storageKey)||'null');if(saved){if(['dark','light','system'].includes(saved.theme))preferences.theme=saved.theme;if([0,30,60].includes(saved.refresh))preferences.refresh=saved.refresh;preferences.compact=saved.compact===true;}}catch(_){}
  function applyPreferences(){const system=window.matchMedia?.('(prefers-color-scheme: light)').matches;doc.documentElement.dataset.theme=preferences.theme==='system'?(system?'light':'dark'):preferences.theme;doc.body.dataset.compact=String(preferences.compact);$('workspaceTheme').value=preferences.theme;$('workspaceInterval').value=String(preferences.refresh);$('workspaceCompact').checked=preferences.compact;window.ADMIN_WORKSPACE_REFRESH_INTERVAL=preferences.refresh;if(timer)clearInterval(timer);timer=preferences.refresh?setInterval(()=>{if(!doc.hidden)loadCurrent(true);},preferences.refresh*1000):null;window.dispatchEvent(new CustomEvent('admin-refresh-preference',{detail:preferences.refresh}));}
  window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change',()=>{if(preferences.theme==='system')applyPreferences();});
  applyPreferences();
  function notice(text,error=false){$('workspaceNotice').hidden=!text;$('workspaceNotice').textContent=text;$('workspaceNotice').dataset.error=String(error);}
  let toastTimer;function toast(text,error=false){$('workspaceToast').textContent=text;$('workspaceToast').dataset.error=String(error);$('workspaceToast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('workspaceToast').hidden=true,6000);}
  const csrf=()=>doc.querySelector('meta[name="csrf-token"]')?.content||'';
  async function request(path,{body=null,key=null,timeout=16000}={}){
    const controller=new AbortController();if(key){controllers.get(key)?.abort();controllers.set(key,controller);}const watchdog=setTimeout(()=>controller.abort(),timeout);
    try{const options={credentials:'same-origin',cache:'no-store',signal:controller.signal,headers:{Accept:'application/json'}};if(body){options.method='POST';options.headers['Content-Type']='application/json';options.headers['X-CSRF-Token']=csrf();options.body=JSON.stringify(body);}const response=await fetch(base+path,options);let data;try{data=await response.json();}catch(_){throw new Error('Unexpected response. Refresh your session or check application logs.');}if(!response.ok||data.success===false)throw new Error(data.error||'Request failed ('+response.status+').');return data;}catch(error){if(error.name==='AbortError'&&(!key||controllers.get(key)===controller))throw new Error('Request timed out. Retry when the service is available.');throw error;}finally{clearTimeout(watchdog);if(key&&controllers.get(key)===controller)controllers.delete(key);}
  }
  async function workspace(action,params={},key=action){const query=new URLSearchParams({action,...params});return(await request('/API/admin/workspace.php?'+query,{key})).data;}
  function setLive(state,text){$('workspaceLive').dataset.state=state;$('workspaceLive').textContent=text;}
  function closeSidebar(){$('workspaceSidebar').classList.remove('open');$('sidebarOverlay').hidden=true;$('workspaceMenu').setAttribute('aria-expanded','false');doc.body.style.overflow='';}
  window.closeSidebar=closeSidebar;
  function showPage(id,update=true){const aliased=aliases[id];if(id==='channels')spaceKind='channels';id=aliased||id;if(!titles[id])id='overview';current=id;doc.querySelectorAll('.page-section').forEach(el=>el.classList.toggle('active',el.id==='page-'+id));doc.querySelectorAll('.workspace-sidebar [data-page]').forEach(el=>{const active=el.dataset.page===id;el.classList.toggle('active',active);if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');});$('workspaceBreadcrumb').textContent=titles[id];closeSidebar();notice('');if(update){const url=new URL(location.href);url.searchParams.set('page',id);if(id==='monitor'){if(monitorId)url.searchParams.set('server_id',monitorId);else url.searchParams.delete('server_id');url.searchParams.set('tab',monitorTab);url.searchParams.set('days',$('monitorDays').value);}else{url.searchParams.delete('tab');url.searchParams.delete('days');if(id==='reports'&&$('reportsServer').value)url.searchParams.set('server_id',$('reportsServer').value);else url.searchParams.delete('server_id');}if(url.href!==location.href)history.pushState(null,'',url);}for(const chart of charts.values())chart.resize();loadCurrent();}
  window.showPage=id=>showPage(id);
  window.addEventListener('popstate',()=>{const q=new URLSearchParams(location.search);monitorId=Math.max(0,Number(q.get('server_id'))||0);monitorTab=['overview','channels','members','activity','reports'].includes(q.get('tab'))?q.get('tab'):'overview';$('reportsServer').value=q.get('server_id')||'';if(['7','30','90'].includes(q.get('days')))$('monitorDays').value=q.get('days');showPage(q.get('page')||'overview',false);});
  $('workspaceMenu').addEventListener('click',()=>{const open=!$('workspaceSidebar').classList.contains('open');$('workspaceSidebar').classList.toggle('open',open);$('sidebarOverlay').hidden=!open;$('workspaceMenu').setAttribute('aria-expanded',String(open));doc.body.style.overflow=open?'hidden':'';});$('sidebarOverlay').addEventListener('click',closeSidebar);
  $('workspaceRefresh').addEventListener('click',()=>current==='capacity'?$('capacityRefresh').click():loadCurrent());
  function pager(name,data){cache[name]=data;const el=doc.querySelector('[data-pager="'+name+'"]');if(!el)return;el.querySelector('[data-summary]').textContent=data.total?`${number((data.page-1)*data.limit+1)}–${number(Math.min(data.page*data.limit,data.total))} of ${number(data.total)} records`:'No matching records';el.querySelector('[data-number]').textContent=String(data.page);el.querySelector('[data-prev]').disabled=data.page<=1;el.querySelector('[data-next]').disabled=data.page*data.limit>=data.total;}
  doc.querySelectorAll('[data-pager]').forEach(el=>{for(const [selector,delta]of [['[data-prev]',-1],['[data-next]',1]])el.querySelector(selector).addEventListener('click',()=>{pages[el.dataset.pager]=Math.max(1,pages[el.dataset.pager]+delta);loadCurrent();});});
  function activityRows(data){if(data.activity===null)return[];const lookup=new Map(data.activity.map(r=>[r.day,r]));const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Manila',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const origin=new Date(today+'T00:00:00Z');return Array.from({length:data.days},(_,i)=>{const d=new Date(origin);d.setUTCDate(d.getUTCDate()-data.days+1+i);const day=d.toISOString().slice(0,10);return lookup.get(day)||{day,messages:0,contributors:0};});}
  function plot(id,rows){if(!window.Chart){if(id==='overviewActivityChart')$('overviewChartFallback').hidden=false;return;}if(!charts.has(id)){charts.set(id,new Chart($(id),{type:'line',data:{labels:[],datasets:[{label:'Messages',data:[],borderColor:'#bba4ff',backgroundColor:'#bba4ff16',fill:true,tension:.35,pointRadius:2,yAxisID:'messages'},{label:'Contributors',data:[],borderColor:'#71d3bc',tension:.35,pointRadius:2,yAxisID:'contributors'}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{x:{ticks:{color:'#8b9ab0',maxTicksLimit:7},grid:{display:false}},messages:{position:'left',beginAtZero:true,ticks:{color:'#8b9ab0',precision:0},grid:{color:'#8b9ab015'}},contributors:{position:'right',beginAtZero:true,ticks:{color:'#71d3bc',precision:0},grid:{drawOnChartArea:false}}}}}));}const chart=charts.get(id);chart.data.labels=rows.map(r=>r.day.slice(5));chart.data.datasets[0].data=rows.map(r=>Number(r.messages));chart.data.datasets[1].data=rows.map(r=>Number(r.contributors));chart.update('none');}
  const percent=value=>value==null?'—':number(value)+'%';
  const checkedAt=time=>'Checked '+new Date(time).toLocaleTimeString();
  const names={database:'Database',realtime:'Centrifugo delivery',matching:'Semantic peer matching',local_ai:'Local AI',cloud_ai:'Cloud AI'};
  function renderServices(data){servicesData=data;const rows=Object.entries(data.services);$('serviceRows').replaceChildren(...rows.map(([key,value])=>listRow(names[key]||key,value.detail,pill(value.state))));$('aiServiceRows').replaceChildren(...rows.filter(([key])=>['matching','local_ai','cloud_ai'].includes(key)).map(([key,value])=>listRow(names[key],value.detail+(value.model?' · '+value.model:''),pill(value.state))));$('overviewServices').replaceChildren(...rows.filter(([key])=>['database','realtime','matching','local_ai'].includes(key)).map(([key,value])=>pill(names[key]+': '+value.state,value.state)));$('serviceChecked').textContent=checkedAt(data.checked_at);$('aiServiceChecked').textContent=checkedAt(data.checked_at);$('outboxSummary').textContent=data.outbox?`${number(data.outbox.pending)} pending saved-message notifications${data.outbox.oldest_created_at?' · oldest recorded '+data.outbox.oldest_created_at:''}. Availability checks do not confirm every delivery.`:'Delivery outbox metrics unavailable.';}
  async function loadServices(force=false){if(!force&&servicesData&&Date.now()-(cache.serviceTime||0)<60000)return;try{const data=await request('/API/admin/service-status.php',{key:'services'});renderServices(data);cache.serviceTime=Date.now();}catch(error){if(error.name==='AbortError')return;servicesData=null;$('serviceChecked').textContent='Check unavailable';$('aiServiceChecked').textContent='Check unavailable';$('outboxSummary').textContent='Delivery outbox metrics unavailable.';$('overviewServices').replaceChildren(pill('Service check unavailable','unavailable'));$('serviceRows').replaceChildren(empty(error.message));$('aiServiceRows').replaceChildren(empty(error.message));}}
  async function loadCapacity(){try{const result=await request('/API/admin/system-capacity.php',{key:'capacity-summary'});capacityData=result.data;$('statActive').textContent=number(capacityData.current.active_users);$('overviewCapacity').textContent=number(capacityData.current.active_users)+' / '+number(capacityData.baseline?.tested_users);$('overviewCapacityPercent').textContent=capacityData.capacity_percent===null?'No tested reference':number(capacityData.capacity_percent)+'%';$('overviewCapacityProgress').value=Math.min(100,capacityData.capacity_percent||0);}catch(error){if(error.name==='AbortError')return;$('statActive').textContent='—';$('overviewCapacity').textContent='Capacity source unavailable';$('overviewCapacityPercent').textContent='Unavailable';$('overviewCapacityProgress').value=0;}}
  async function loadOverview(){const data=await workspace('overview',{days:7});overviewData=data;$('statUsers').textContent=number(data.stats.users);$('statNew').textContent=number(data.stats.new_today)+' joined today · excludes test accounts';$('statMessages').textContent=number(data.stats.messages_today);$('statSpaces').textContent=number(data.stats.servers);
    const queue=[['Reports to review',data.stats.reports_pending,'Student-owned spaces','reports','flag'],['Facilitator requests',data.stats.requests_pending,'Verify submitted proof','facilitatorrequests','check'],['Open feedback',data.stats.feedback_open,'Bugs and suggestions','feedback','message']];
    $('overviewQueues').replaceChildren(...queue.map(([title,count,detail,page,ico])=>{const el=node('button',{type:'button',class:'workspace-queue','data-page':page},node('span',{'data-icon':ico},icon(ico)),node('div',{},node('strong',{text:title}),node('p',{text:detail})),node('b',{text:number(count)}));return el;}));
    for(const [id,count]of [['reports',data.stats.reports_pending],['facilitatorrequests',data.stats.requests_pending]]){const el=$('navCount-'+id);el.hidden=!count;el.textContent=number(count);}
    const count=queue.reduce((sum,r)=>sum+(r[1]||0),0), incomplete=data.unavailable.length>0;$('overviewAttention').dataset.state=count||incomplete?'attention':'ready';$('overviewAttention').querySelector('strong').textContent=incomplete?'Some data sources need attention':count?`${number(count)} items are waiting for review`:'Review queues are clear';$('overviewAttention').querySelector('p').textContent=incomplete?'Unavailable: '+data.unavailable.map(label).join(', '):'Review queues are shown below. Open System status for separate service checks.';
    $('overviewPeople').replaceChildren(...(data.recent_users.length?data.recent_users.map(u=>node('div',{class:'workspace-person'},node('span',{class:'workspace-avatar',text:(u.full_name||u.username).slice(0,2).toUpperCase()}),node('div',{},node('strong',{text:u.full_name||u.username}),node('small',{text:'@'+u.username})),pill(u.role))):[empty('No people recorded yet.')]));
    plot('overviewActivityChart',activityRows(data));await Promise.allSettled([loadCapacity(),loadServices()]);
  }
  async function loadUsers(){const data=await workspace('users',{page:pages.users,q:$('peopleSearch').value,role:$('peopleRole').value,account_type:$('peopleAccountType').value,status:$('peopleStatus').value,include_tests:$('peopleIncludeTests').checked?'1':'0'});userItems=new Map(data.items.map(u=>[String(u.id),u]));tableRows('peopleRows',data.items.map(u=>[node('div',{},node('strong',{text:u.full_name||u.username}),' ',accountTypeBadge(u.account_type),node('small',{text:u.email})),pill(u.role),pill(u.status),u.course_name||'—',u.created_at,node('div',{class:'workspace-table-actions'},button('View',()=>viewUser(u)),Number(u.id)!==Number(me.userId)&&u.role!=='super_admin'?button('Manage',()=>manageUser(u)):null)]),6);pager('users',data);}
  function viewUser(u){openDialog('Account details',[node('p',{text:u.full_name+' · @'+u.username}),node('p',{text:u.email}),accountTypeBadge(u.account_type),node('p',{text:'Role: '+label(u.role)+' · Account status: '+u.status}),node('p',{text:'Joined: '+u.created_at+' · Course: '+(u.course_name||'Not set')}),node('p',{text:'Last presence: '+(u.last_active_at||u.last_seen_at||'Not recorded')})],null,'Close');}
  function manageUser(u){const select=field('Operation','operation','select',[['role','Change role'],...(u.role==='admin'?[]:[[u.status==='banned'?'unban':'ban',u.status==='banned'?'Unban account':'Ban account']])]);const role=field('New role','role','select',['student','facilitator','moderator','admin'].map(r=>[r,label(r)]));role.querySelector('select').value=u.role;const reason=field('Reason (required for ban/unban)','reason','textarea');openDialog('Manage @'+u.username,[node('p',{text:'Changes are recorded in the audit trail. Your own account and super admins are protected.'}),select,role,reason],async values=>{await request('/API/admin/workspace.php',{body:{action:values.operation,user_id:Number(u.id),expected_role:u.role,expected_status:u.status,role:values.role,reason:values.reason}});await loadUsers();},'Apply change');}
  async function loadSpaces(){const data=await workspace('spaces',{page:pages.spaces,kind:spaceKind,q:$('spacesSearch').value});doc.querySelectorAll('[data-space-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.spaceKind===spaceKind)));const headers=spaceKind==='servers'?['Server','Owner','Members','Channels','Status','Actions']:['Channel','Server','Type','Visibility','Status','Actions'];const body=node('tbody');const table=node('table',{},node('thead',{},node('tr',{},headers.map(h=>node('th',{scope:'col',text:h})))),body);for(const s of data.items){let cells;if(spaceKind==='servers'){cells=[node('div',{},node('strong',{text:s.name}),node('small',{text:label(s.visibility)})),node('div',{},s.owner||'Unknown',node('small',{text:label(s.owner_role)})),number(s.members),number(s.channels),pill(s.status),button('Monitor →',()=>openMonitor(s.id),'text-link')];}else{cells=[s.name,s.server_name,pill(s.type),Number(s.is_private)?'Private':'Public',Number(s.is_locked)?'Locked':'Open',button('Monitor server →',()=>openMonitor(s.server_id),'text-link')];}body.append(node('tr',{},cells.map(c=>node('td',{},c))));}if(!data.items.length)body.append(node('tr',{},node('td',{colspan:6,class:'workspace-empty',text:'No matching spaces.'})));$('spacesTable').replaceChildren(node('div',{class:'workspace-table-wrap'},table));pager('spaces',data);}
  async function loadCatalog(){const data=await workspace('catalog');$('programRows').replaceChildren(...(data.programs.length?data.programs.map(p=>listRow(p.name,p.code+' · '+(p.institution||'Institution not set'),pill(Number(p.is_active)?'Active':'Inactive'))):[empty('No academic programs recorded.')]));$('interestTags').replaceChildren(...(data.tags.length?data.tags.map(t=>node('div',{class:'workspace-tag'},t.name,node('small',{text:t.category||'General'}))):[empty('No interests recorded.')]));}
  function statusField(currentStatus){const el=field('Status','status','select',['open','reviewing','resolved','closed'].map(s=>[s,label(s)]));el.querySelector('select').value=currentStatus;return el;}
  function reviewCard(title,status,details,content,actions=[]){return node('article',{class:'workspace-review-card'},node('div',{class:'workspace-review-head'},node('h3',{text:title}),pill(status)),node('small',{text:details}),content,node('footer',{},actions));}
  async function loadReports(){const query=new URLSearchParams({status:$('reportsStatus').value,page:pages.reports,q:$('reportsSearch').value,server_id:$('reportsServer').value||0});const data=(await request('/API/admin/reports.php?'+query,{key:'reports'})).data;$('reportsCount').textContent=number(data.total)+' matching reports'+(data.server_id?' · space #'+data.server_id:'');$('reportCards').replaceChildren(...(data.items.length?data.items.map(r=>{
    const actions=[];if(r.server_id)actions.push(button('Monitor space',()=>openMonitor(r.server_id,'reports'),'text-link'));
    if(['pending','reviewing'].includes(r.status))actions.push(button('Dismiss',()=>resolveReport(r,'dismissed')),button(r.message_id&&!Number(r.message_deleted)?'Resolve & remove message':'Resolve report',()=>resolveReport(r,'resolved')));
    return reviewCard(label(r.reason)+' · '+(r.server_name||'Unassigned space'),r.status,'Report #'+r.id+' · '+r.created_at+' · reporter @'+(r.reporter_username||'Unknown'),node('div',{},node('p',{text:r.description||'No additional description.'}),node('p',{text:'Reported account: @'+(r.reported_username||'Unknown')}),node('blockquote',{text:r.message_content||'This report has no available message evidence.'}),Number(r.message_deleted)?node('p',{text:'The message is already marked deleted.'}):null,r.resolution_note?node('p',{text:'Review note: '+r.resolution_note}):null),actions);
  }):[empty('No reports match these filters.')]));pager('reports',data);}
  function resolveReport(r,resolution){const removes=resolution==='resolved'&&r.message_id&&!Number(r.message_deleted);openDialog(removes?'Resolve report & remove message':resolution==='resolved'?'Resolve report':'Dismiss report',[node('p',{text:'Report #'+r.id+' in '+(r.server_name||'unassigned space')+'. '+(removes?'The reported message will be marked deleted.':'The decision will be recorded without removing content.')}),node('blockquote',{text:r.message_content||r.description||'No message evidence.'}),field('Review note','note','textarea')],async values=>{await request('/API/admin/reports.php',{body:{report_id:Number(r.id),resolution,note:values.note,revision:r.revision}});await loadReports();},removes?'Resolve & remove':resolution==='resolved'?'Resolve report':'Dismiss report');}
  function safeProof(path){const clean=String(path||'').replace(/^\/+/, '');if(!clean||clean.includes('..')||clean.includes('\\')||/^[a-z]+:/i.test(clean)||!clean.startsWith('storage/'))return null;return base+'/'+clean.split('/').map(encodeURIComponent).join('/');}
  async function loadRequests(){const data=await request('/API/admin/facilitator-requests.php?status='+encodeURIComponent($('requestsStatus').value),{key:'requests'});$('requestCards').replaceChildren(...(data.requests?.length?data.requests.map(r=>{const proof=safeProof(r.proof_path);return reviewCard(r.full_name||r.username,r.status,'@'+r.username+' · '+r.created_at,node('div',{},node('p',{text:r.reason||'No reason provided.'}),r.review_note?node('p',{text:'Review note: '+r.review_note}):null),[proof?node('a',{href:proof,target:'_blank',rel:'noopener noreferrer',class:'text-link',text:'View '+(r.proof_original_name||'proof')}):node('small',{text:'Proof unavailable'}),...(r.status==='pending'?[button('Approve',()=>reviewRequest(r,'approve')),button('Reject',()=>reviewRequest(r,'reject'))]:[])]);}):[empty('No facilitator requests in this view.')]));}
  function reviewRequest(r,decision){openDialog(decision==='approve'?'Approve facilitator access':'Reject facilitator request',[node('p',{text:(r.full_name||r.username)+(decision==='approve'?' will receive the facilitator role. Verify their proof before proceeding.':' will keep their existing role.')}),field('Review note','note','textarea')],async values=>{await request('/API/admin/facilitator-requests.php',{body:{request_id:Number(r.id),decision,note:values.note}});await loadRequests();},decision==='approve'?'Approve access':'Reject request');}
  async function loadFeedback(){const data=await workspace('feedback',{page:pages.feedback,status:$('feedbackStatus').value});$('feedbackCards').replaceChildren(...(data.items.length?data.items.map(f=>reviewCard(f.title,f.status,label(f.type)+' · '+(f.author||'Unknown user')+' · '+f.created_at,node('p',{text:f.description}),[button('Update status',()=>openDialog('Update feedback #'+f.id,[statusField(f.status)],async values=>{await request('/API/admin/workspace.php',{body:{action:'feedback_status',feedback_id:Number(f.id),status:values.status,expected_status:f.status}});await loadFeedback();}))])):[empty('No feedback in this view.')]));pager('feedback',data);}
  async function loadAnalytics(){const data=await workspace('overview',{days:$('analyticsDays').value},'analytics');cache.activity=activityRows(data);plot('analyticsChart',cache.activity);tableRows('analyticsRows',cache.activity.map(r=>[r.day,number(r.messages),number(r.contributors)]),3);const total=data.roles.reduce((sum,r)=>sum+Number(r.count),0);$('roleDistribution').replaceChildren(...data.roles.map(r=>node('div',{class:'workspace-role-row'},node('span',{text:label(r.role)}),node('progress',{max:Math.max(1,total),value:r.count,'aria-label':label(r.role)+' accounts'}),node('b',{text:number(r.count)}))));if(data.unavailable.length)notice('Some metrics unavailable: '+data.unavailable.map(label).join(', '));}
  const operationFields = {
    ai: [
      ['jarred_queue_limit', 'Jarred active job limit', 5, 100, value => number(value) + ' jobs'],
      ['peer_rules_only', 'Peer matching mode', 0, 1, value => value ? 'Rules only' : 'Use VPS setting'],
      ['peer_timeout_ms', 'Peer scoring timeout', 100, 3000, value => number(value) + ' ms']
    ],
    vps: [
      ['memory_warning', 'Memory warning threshold', 50, 99, percent],
      ['disk_warning', 'Disk warning threshold', 50, 99, percent]
    ]
  };
  const operations = {ai:null, vps:null};
  const operationsUi = {
    ai: ['aiOperationsRows', 'editAiOperations', 'AI & ML settings'],
    vps: ['vpsOperationsRows', 'editVpsOperations', 'VPS monitoring settings']
  };

  async function loadOperations(area) {
    const [rowsId, editId] = operationsUi[area];
    const rows = $(rowsId);
    const edit = $(editId);
    try {
      const data = await workspace('operations', {}, 'operations-'+area);
      operations[area] = data;
      rows.replaceChildren(...operationFields[area].map(([key, title, , , format]) =>
        listRow(title, '', node('span', {text:format(data.values[key])}))));
      if (edit) {
        edit.disabled = data.revision === null;
        if (edit.disabled) rows.append(empty('Settings storage is unavailable. Showing defaults.'));
      }
    } catch (error) {
      if (error.name === 'AbortError') return;
      operations[area] = null;
      if (edit) edit.disabled = true;
      rows.replaceChildren(empty('Operations settings unavailable.'));
    }
  }

  function editOperations(area) {
    const settings = operations[area];
    if (settings?.revision == null) return;
    const fields = operationFields[area];
    const inputs = fields.map(([key, title, min, max]) => {
      const setting = key === 'peer_rules_only'
        ? field(title, key, 'select', [['0','Use VPS setting'],['1','Rules only']])
        : field(`${title} (${min}–${max})`, key, 'number');
      const input = setting.querySelector('input,select');
      input.value = settings.values[key];
      if (input.type === 'number') {
        input.min = min;
        input.max = max;
        input.required = true;
      }
      return setting;
    });
    openDialog(operationsUi[area][2], [
      node('p', {text:area === 'ai'
        ? 'Changes apply to new queue admissions and peer scoring requests. Existing jobs and user matching preferences are preserved.'
        : 'These thresholds control warnings in the VPS monitoring dashboard.'}),
      ...inputs
    ], async values => {
      const changes = Object.fromEntries(fields.map(([key]) => [key, Number(values[key])])
        .filter(([key, value]) => value !== settings.values[key]));
      if (!Object.keys(changes).length) throw new Error('Change at least one setting.');
      try {
        await request('/API/admin/workspace.php', {body:{action:'operations_settings', revision:settings.revision, changes}});
      } catch (error) {
        await loadOperations(area);
        throw error;
      }
      await (area === 'ai' ? loadAI() : loadHealth()).catch(error => notice(error.message, true));
    }, 'Apply settings');
  }
  for (const [area, [, editId]] of Object.entries(operationsUi)) {
    $(editId)?.addEventListener('click', () => editOperations(area));
  }

  function renderJarredQueue(queue) {
    const rows = $('jarredQueueRows');
    if (!queue) {
      rows.replaceChildren(empty('Queue data unavailable.'));
      return;
    }
    const limit = operations.ai?.values.jarred_queue_limit;
    const activeLabel = limit == null ? number(queue.active) : `${number(queue.active)} / ${number(limit)}`;
    rows.replaceChildren(
      listRow('Active jobs', 'Includes preparing, queued and running', pill(activeLabel, limit != null && queue.active >= limit ? 'degraded' : 'ready')),
      listRow('Waiting', queue.oldest_waiting_at ? 'Oldest queued at '+new Date(queue.oldest_waiting_at).toLocaleString() : 'No jobs waiting', number(queue.queued)),
      listRow('Running', queue.expired ? number(queue.expired)+' job leases expired' : 'Jobs claimed by workers', pill(number(queue.running), queue.expired ? 'degraded' : 'ready'))
    );
  }

  async function loadAI() {
    const [result] = await Promise.allSettled([workspace('ai'), loadOperations('ai'), loadServices(true)]);
    if (result.status === 'rejected') {
      if (result.reason.name !== 'AbortError') {
        renderJarredQueue(null);
        $('matchingRows').replaceChildren(empty('Matching records unavailable.'));
        throw result.reason;
      }
      return;
    }
    const data = result.value;
    renderJarredQueue(data.queue);
    const matches = data.matches === null ? [empty('Matching records unavailable.')]
      : data.matches.length ? data.matches.map(row =>
        listRow(label(row.status), number(row.count)+' matches · mean compatibility '+number(row.mean_score), pill(row.status)))
        : [empty('No matching records yet.')];
    $('matchingRows').replaceChildren(...matches, listRow('Recorded assistant sessions', number(data.sessions)));
  }
  async function loadAudit(){const data=await workspace('audit',{page:pages.audit,q:$('auditSearch').value,level:$('auditLevel').value});tableRows('auditRows',data.items.map(r=>[r.created_at,r.actor||'System',r.action,r.description||'—',pill(r.level)]),5);pager('audit',data);}
  let lastCpuSample = null;
  let cpuFollowUp = null;
  function renderHost(h) {
    const sample = h?.cpu_sample;
    let cpu = null;
    if (sample && lastCpuSample && h.uptime_seconds >= lastCpuSample.uptime) {
      const elapsed = sample.total - lastCpuSample.total;
      const idle = sample.idle - lastCpuSample.idle;
      if (elapsed > 0 && idle >= 0 && idle <= elapsed) cpu = 100 * (elapsed - idle) / elapsed;
    }
    lastCpuSample = sample ? {...sample, uptime:h.uptime_seconds} : null;
    $('hostCpu').textContent = percent(cpu === null ? null : Math.round(cpu * 10) / 10);
    $('hostCpuDetail').textContent = !sample ? 'CPU sample unavailable' : cpu === null ? 'Waiting for a second sample' : 'Since the previous sample';
    $('hostCores').textContent = h ? `${number(h.cpu_cores)} logical cores · 1-min load ${number(h.load_1m)}` : '—';
    $('hostMemory').textContent = percent(h?.memory.percent);
    $('hostMemoryDetail').textContent = h?.memory.used_kb == null ? 'Unavailable'
      : `${number(h.memory.used_kb / 1048576)} / ${number(h.memory.total_kb / 1048576)} GiB`;
    $('hostDisk').textContent = percent(h?.disk_percent);
    $('hostDiskDetail').textContent = h?.disk_free_bytes == null ? 'Application filesystem'
      : number(h.disk_free_bytes / 1073741824)+' GiB free';
    const uptime = h?.uptime_seconds;
    $('hostUptime').textContent = uptime == null ? '—'
      : number(Math.floor(uptime / 86400))+'d '+Math.floor(uptime % 86400 / 3600)+'h';
    $('hostPhp').textContent = h ? 'PHP '+h.php_version : '—';
    const values = operations.vps?.values;
    for (const [id, usage, limit] of [
      ['hostMemoryStatus', h?.memory.percent, values?.memory_warning],
      ['hostDiskStatus', h?.disk_percent, values?.disk_warning]
    ]) {
      $(id).replaceChildren(...(usage != null && limit != null && usage >= limit
        ? [pill('At or above warning threshold', 'degraded')] : []));
    }
    return sample && cpu === null;
  }

  async function loadHealth() {
    clearTimeout(cpuFollowUp);
    const [host, warnings] = await Promise.allSettled([
      request('/API/admin/system-health.php', {key:'host'}),
      workspace('audit', {limit:5, level:'error'}, 'health-warnings'),
      loadOperations('vps'),
      loadServices(true)
    ]);
    if (warnings.status === 'fulfilled') {
      const items = warnings.value.items;
      $('healthWarnings').replaceChildren(...(items.length
        ? items.map(row => listRow(row.action, row.description || row.created_at, pill(row.level)))
        : [empty('No recorded application errors in this view.')]));
    } else if (warnings.reason.name !== 'AbortError') {
      $('healthWarnings').replaceChildren(empty('Application log source unavailable.'));
    }
    if (host.status === 'rejected') {
      if (host.reason.name !== 'AbortError') {
        renderHost(null);
        throw new Error('Host measurements unavailable.');
      }
      return;
    }
    if (renderHost(host.value.health) && current === 'syshealth') {
      cpuFollowUp = setTimeout(async () => {
        if (current !== 'syshealth' || doc.hidden) return;
        try {
          const fresh = await request('/API/admin/system-health.php', {key:'host'});
          renderHost(fresh.health);
        } catch (error) {
          if (error.name !== 'AbortError') $('hostCpuDetail').textContent = 'Refresh to retry the CPU sample';
        }
      }, 1100);
    }
  }
  async function loadAnnouncements(){const data=await workspace('spaces',{kind:'servers',limit:100},'announcement-servers');const select=$('announcementServer'),old=select.value;select.replaceChildren(node('option',{value:'',text:'Choose a server · latest 100'}),...data.items.map(s=>node('option',{value:s.id,text:s.name})));if(data.items.some(s=>String(s.id)===old))select.value=old;}
  const loaders={overview:loadOverview,monitor:loadMonitor,tools:async()=>{},users:loadUsers,servers:loadSpaces,courses:loadCatalog,reports:loadReports,facilitatorrequests:loadRequests,feedback:loadFeedback,analytics:loadAnalytics,aimatching:loadAI,syshealth:loadHealth,activitylogs:loadAudit,announcements:loadAnnouncements};
  let activeLoad=0;async function loadCurrent(silent=false){if(doc.hidden||saving||dialogBusy)return;if(!loaders[current])return;const id=++activeLoad,view=current;if(!silent)setLive('loading','Refreshing');try{await loaders[view]();if(id===activeLoad){setLive('ready',(preferences.refresh?'Auto':'Manual')+' · '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}));}}catch(error){if(error.name==='AbortError')return;if(id===activeLoad){setLive('error','Data unavailable');notice(error.message,true);}}}
  function debounce(fn,ms=350){let t;return()=>{clearTimeout(t);t=setTimeout(fn,ms);};}
  for(const [id,page]of [['peopleSearch','users'],['spacesSearch','spaces'],['auditSearch','audit'],['reportsSearch','reports']])$(id).addEventListener('input',debounce(()=>{pages[page]=1;loadCurrent();}));
  for(const id of ['peopleRole','peopleAccountType','peopleStatus','peopleIncludeTests'])$(id).addEventListener('change',()=>{pages.users=1;loadCurrent();});
  for(const id of ['requestsStatus','analyticsDays','auditLevel'])$(id).addEventListener('change',()=>{pages.audit=1;loadCurrent();});$('feedbackStatus').addEventListener('change',()=>{pages.feedback=1;loadCurrent();});
  doc.querySelectorAll('[data-space-kind]').forEach(el=>el.addEventListener('click',()=>{spaceKind=el.dataset.spaceKind;pages.spaces=1;loadSpaces().catch(e=>notice(e.message,true));}));
  for(const id of ['reportsStatus','reportsServer'])$(id).addEventListener('change',()=>{pages.reports=1;const url=new URL(location.href);if($('reportsServer').value)url.searchParams.set('server_id',$('reportsServer').value);else url.searchParams.delete('server_id');history.replaceState(null,'',url);loadCurrent();});
  $('reportsClearScope').addEventListener('click',()=>{$('reportsServer').value='';pages.reports=1;const url=new URL(location.href);url.searchParams.delete('server_id');history.replaceState(null,'',url);loadCurrent();});
  function field(title,name,type='text',options=[]){const labelEl=node('label',{},title);const input=type==='select'?node('select',{name},options.map(([value,text])=>node('option',{value,text}))):type==='textarea'?node('textarea',{name,rows:3,maxlength:500}):node('input',{name,type});labelEl.append(input);return labelEl;}
  function openDialog(title,children,handler,submit='Save'){$('workspaceDialogTitle').textContent=title;$('workspaceDialogBody').replaceChildren(...children);$('workspaceDialogError').textContent='';$('workspaceDialogSubmit').textContent=submit;dialogHandler=handler;$('workspaceDialog').showModal();}
  const closeDialog=()=>{if(!dialogBusy)$('workspaceDialog').close();};
  $('workspaceDialog').addEventListener('cancel',event=>{if(dialogBusy)event.preventDefault();});
  $('workspaceDialogForm').addEventListener('submit',async event=>{event.preventDefault();if(dialogBusy)return;if(!dialogHandler){closeDialog();return;}dialogBusy=true;$('workspaceDialogSubmit').disabled=true;$('workspaceDialogError').textContent='';try{await dialogHandler(Object.fromEntries(new FormData(event.currentTarget)));$('workspaceDialog').close();toast('Saved successfully.');}catch(error){$('workspaceDialogError').textContent=error.message;}finally{dialogBusy=false;$('workspaceDialogSubmit').disabled=false;}});
  function createUser(){const fields=[field('Full name','full_name'),field('Username · letters, digits, dots, underscores, hyphens','username'),field('Email','email','email'),field('Initial password · 12–72 characters','password','password'),field('Role','role','select',['student','facilitator','admin'].map(r=>[r,label(r)]))];for(const f of fields)f.querySelector('input,select').required=true;fields[3].querySelector('input').minLength=12;fields[3].querySelector('input').maxLength=72;openDialog('Add person',fields,async values=>{await request('/API/admin/workspace.php',{body:{action:'create_user',...values}});if(current==='users')await loadUsers();else await loadOverview();},'Create account');}
  function createTag(){openDialog('Add interest',[field('Interest name','name'),field('Category (optional)','category')],async values=>{await request('/API/admin/workspace.php',{body:{action:'create_tag',...values}});await loadCatalog();},'Add interest');}
  function downloadCsv(filename,headers,rows){const escape=value=>{let text=String(value??'');if(/^(?:[\t\r\n]|\s*[=+@\-])/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';};const blob=new Blob(['\uFEFF'+[headers,...rows].map(r=>r.map(escape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob);const link=node('a',{href:url,download:filename});link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function exportView(kind){if(kind==='users'){const rows=cache.users?.items||[];downloadCsv('ecollab-people-page.csv',['ID','Name','Username','Email','Role','Status','Course'],rows.map(u=>[u.id,u.full_name,u.username,u.email,u.role,u.status,u.course_name]));}else if(kind==='audit'){downloadCsv('ecollab-audit-page.csv',['Recorded time (DB)','Actor','Event','Details','Level'],(cache.audit?.items||[]).map(r=>[r.created_at,r.actor,r.action,r.description,r.level]));}else{downloadCsv('ecollab-activity.csv',['Day (Asia/Manila)','Messages','Unique contributors'],(cache.activity||[]).map(r=>[r.day,r.messages,r.contributors]));}}
  function logout(){openDialog('Sign out',[node('p',{text:'Sign out of your current eCollab session?'})],async()=>{await request('/API/auth/logout.php',{body:{}});location.href=base+'/modules/auth/login.php';},'Sign out');}
  doc.addEventListener('click',event=>{const nav=event.target.closest('[data-page]');if(nav){showPage(nav.dataset.page);return;}const action=event.target.closest('[data-action]')?.dataset.action;if(action==='create-user')createUser();if(action==='create-tag')createTag();if(action==='close-dialog')closeDialog();if(action==='logout')logout();if(action==='close-command')$('workspaceCommand').close();if(action?.startsWith('export-'))exportView(action.slice(7));});
  function commandResults(){const q=$('workspaceCommandInput').value.toLowerCase();$('workspaceCommandResults').replaceChildren(...Object.entries(titles).filter(([,title])=>title.toLowerCase().includes(q)).map(([id,title])=>button(title,()=>{$('workspaceCommand').close();showPage(id);})));}
  function openCommand(){$('workspaceCommand').showModal();$('workspaceCommandInput').value='';commandResults();$('workspaceCommandInput').focus();}
  $('workspaceFind').addEventListener('click',openCommand);$('workspaceCommandInput').addEventListener('input',commandResults);
  doc.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();if(!$('workspaceDialog').open&&!$('workspaceCommand').open)openCommand();}if(event.key==='Escape')closeSidebar();});
  $('preferencesForm').addEventListener('submit',event=>{event.preventDefault();preferences={theme:$('workspaceTheme').value,refresh:Number($('workspaceInterval').value),compact:$('workspaceCompact').checked};try{localStorage.setItem(storageKey,JSON.stringify(preferences));applyPreferences();toast('Workspace preferences saved.');}catch(_){toast('Browser storage is unavailable. Preferences were not saved.',true);}});
  async function submitForm(form,handler){if(saving)return;saving=true;const submit=form.querySelector('[type=submit]');submit.disabled=true;try{await handler(Object.fromEntries(new FormData(form)));}catch(error){toast(error.message,true);}finally{saving=false;submit.disabled=false;}}
  $('passwordForm').addEventListener('submit',event=>{event.preventDefault();submitForm(event.currentTarget,async values=>{await request('/API/auth/change-password.php',{body:values});event.target.reset();toast('Password changed successfully.');});});
  $('groupForm').addEventListener('submit',event=>{
    event.preventDefault();
    submitForm(event.currentTarget,async values=>{
      if(!values.topic.trim()&&!values.task.trim())throw new Error('Provide a topic or task.');
      $('groupStatus').textContent='Generating…';
      try {
        const result=await request('/API/admin/group-recommendations.php',{body:{...values,group_size:Number(values.group_size)},timeout:55000});
        $('groupStatus').textContent=(result.model||'Local model')+' · '+number(result.candidate_count)+' candidates';
        const groups=(result.groups||[]).map((group,index)=>{
          const members=node('div',{class:'workspace-tags'},group.members.map(member=>node('span',{class:'workspace-tag',text:(member.name||member.username)+' · '+member.role})));
          return reviewCard('Suggested group '+(index+1),'Suggested','Human review required',node('div',{},node('p',{text:group.reason||''}),members));
        });
        $('groupResults').replaceChildren(...(groups.length?groups:[empty(result.message||'No valid group returned.')]));
      } catch(error) { $('groupStatus').textContent='Recommendation unavailable';throw error; }
    });
  });
  $('announcementForm').addEventListener('submit',event=>{event.preventDefault();if(saving)return;const form=event.currentTarget,values=Object.fromEntries(new FormData(form));const server=Number(values.server_id);if(!Number.isSafeInteger(server)||server<1){toast('Select a server.',true);return;}const serverName=$('announcementServer').selectedOptions[0].textContent;openDialog('Publish announcement',[node('p',{text:'Publish to the announcement channels in '+serverName+'?'}),node('blockquote',{text:values.title+'\n\n'+values.message})],async()=>{await request('/API/admin/workspace.php',{body:{action:'announcement',...values,server_id:server}});form.reset();$('announcementResult').textContent='Published to '+serverName+'. Saved-message notifications use the existing delivery outbox.';},'Publish now');});
  let monitorId=Math.max(0,Number(new URLSearchParams(location.search).get('server_id'))||0),monitorTab=new URLSearchParams(location.search).get('tab')||'overview',monitorData=null,monitorSequence=0,pickerLoaded=false;
  const monitorState={channels:{page:1,q:''},members:{page:1,q:''},activity:{page:1,q:''},reports:{page:1,q:''}};
  if(!['overview','channels','members','activity','reports'].includes(monitorTab))monitorTab='overview';
  function monitorUrl(){const url=new URL(location.href);url.searchParams.set('page','monitor');if(monitorId)url.searchParams.set('server_id',monitorId);else url.searchParams.delete('server_id');url.searchParams.set('tab',monitorTab);url.searchParams.set('days',$('monitorDays').value);return url;}
  function openMonitor(id,tab='overview'){monitorId=Number(id)||0;monitorTab=tab;monitorData=null;for(const state of Object.values(monitorState)){state.page=1;state.q='';}history.pushState(null,'',monitorUrl());$('monitorPicker').open=!monitorId;renderMonitor();showPage('monitor',false);}
  async function loadMonitorPicker(){const q=$('monitorSpaceSearch').value;const data=await workspace('spaces',{page:1,limit:25,kind:'servers',q},'monitor-picker');if(q!==$('monitorSpaceSearch').value)return;$('monitorSpaceResults').replaceChildren(...(data.items.length?data.items.map(s=>listRow(s.name,'Owner: '+(s.owner||'Unknown')+' · '+number(s.members)+' members',button('Monitor →',()=>openMonitor(s.id),'text-link'))):[empty('No matching spaces.')]));pickerLoaded=true;}
  async function loadMonitor(){const seq=++monitorSequence,id=monitorId,days=Number($('monitorDays').value);if(monitorData&&Number(monitorData.server.id)!==id){monitorData=null;renderMonitor();}if(!pickerLoaded)await loadMonitorPicker();if(seq!==monitorSequence)return;if(!id){monitorData=null;renderMonitor();return;}try{const r=await request('/API/admin/server-monitor.php?server_id='+id+'&days='+days,{key:'space-monitor'});if(seq!==monitorSequence||id!==monitorId||days!==Number($('monitorDays').value))return;monitorData=r.data;renderMonitor();}catch(e){if(seq===monitorSequence){monitorData=null;renderMonitor();$('monitorBody').replaceChildren(empty('Space activity unavailable. '+e.message));}throw e;}}
  function monitorTable(key,headers,map){const rows=monitorData[key];if(rows===null||rows===undefined)return empty('This data source is unavailable.');const state=monitorState[key==='recent'?'activity':key],q=state.q.toLowerCase(),matched=q?rows.filter(r=>Object.values(r).some(v=>String(v??'').toLowerCase().includes(q))):rows;state.page=Math.min(state.page,Math.max(1,Math.ceil(matched.length/20)));const start=(state.page-1)*20,shown=matched.slice(start,start+20);const input=node('input',{type:'search','aria-label':'Filter '+key,placeholder:'Filter this list…',value:state.q});input.addEventListener('input',()=>{state.q=input.value;state.page=1;const at=input.selectionStart;const next=monitorTable(key,headers,map);wrapper.replaceWith(next);const field=next.querySelector('input');field.focus();field.setSelectionRange(at,at);});const table=node('table',{},node('thead',{},node('tr',{},headers.map(h=>node('th',{scope:'col',text:h})))),node('tbody',{},shown.length?shown.map(r=>node('tr',{},map(r).map(c=>node('td',{},c)))):node('tr',{},node('td',{colspan:headers.length,class:'workspace-empty',text:'No matching records.'}))));const prev=button('Previous',()=>{state.page--;renderMonitor();}),next=button('Next',()=>{state.page++;renderMonitor();});prev.disabled=state.page<=1;next.disabled=start+20>=matched.length;const wrapper=node('div',{},node('div',{class:'workspace-monitor-table-controls'},input,node('small',{text:'Up to '+monitorData.limits[key]+' loaded records'})),node('div',{class:'workspace-table-wrap'},table),node('div',{class:'workspace-pager'},node('span',{text:matched.length?`${start+1}–${Math.min(start+20,matched.length)} of ${matched.length} shown`:'No results'}),node('div',{},prev,next)));return wrapper;}
  function monitorCard(title,subtitle,body){return node('article',{class:'card'},node('div',{class:'card-header'},node('div',{},node('h2',{text:title}),node('p',{text:subtitle}))),body);}
  function monitorStat(title,value,detail){return node('article',{class:'workspace-stat'},node('span',{text:title}),node('strong',{text:number(value)}),node('small',{text:value===null?'Information unavailable':detail}));}
  function renderMonitor(){doc.querySelectorAll('[data-monitor-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.monitorTab===monitorTab)));const root=$('monitorBody');root.replaceChildren();const d=monitorData;$('monitorExport').disabled=!d?.daily;$('monitorSummary').hidden=!d?.unavailable?.length;$('monitorSummary').textContent=d?.unavailable?.length?'Some data sources are unavailable: '+d.unavailable.join(', ')+'.':'';if(!d){$('monitorTitle').textContent='Space monitor';$('monitorDescription').textContent='Choose a space to inspect collaboration and participation.';root.append(empty('Choose a space above.'));return;}const s=d.server;$('monitorTitle').textContent=s.name;$('monitorDescription').textContent='Space #'+s.id+' · Owner: @'+(s.owner_username||'Unknown')+' · '+label(s.status)+' · '+d.days+' days · Asia/Manila';
    if(monitorTab==='overview'){
      root.append(node('div',{class:'workspace-stats'},monitorStat('Members',d.stats.members,'Current members · owner excluded'),monitorStat('Contributors',d.stats.contributors,'Unique message senders · owner excluded'),monitorStat('Messages',d.stats.messages,'Non-deleted messages · selected period'),monitorStat('Open reports',d.stats.reports_pending,'Pending or reviewing · all time')));
      const owner=node('div',{class:'workspace-monitor-owner'},node('div',{},node('strong',{text:s.owner_name||s.owner_username||'Unknown owner'}),node('p',{text:'Server owner · '+label(s.owner_role)})),pill(s.status));root.append(monitorCard('Space owner','Identified from servers.owner_id, even when membership is missing.',owner));
      const graph=d.daily===null?empty('Activity data unavailable.'):node('div',{},node('div',{class:'workspace-chart large'},node('canvas',{id:'monitorActivityChart',role:'img','aria-label':'Messages and contributors over the selected period'})),node('div',{class:'workspace-chart-foot'},node('span',{},node('i',{class:'workspace-dot violet'}),'Messages'),node('span',{},node('i',{class:'workspace-dot teal'}),'Contributors')),node('p',{class:'workspace-mini-note',text:'A contributor sent at least one non-deleted message. The owner is excluded from contributor counts. Participation does not measure learning outcomes.'}));root.append(monitorCard('Collaboration activity','Day boundaries use Philippines time.',graph));if(d.daily!==null){plot('monitorActivityChart',d.daily);root.append(node('details',{class:'card workspace-monitor-picker'},node('summary',{text:'Recorded daily values'}),node('div',{class:'workspace-table-wrap'},node('table',{},node('thead',{},node('tr',{},['Day · Philippines','Messages','Contributors · owner excluded'].map(h=>node('th',{scope:'col',text:h})))),node('tbody',{},d.daily.map(r=>node('tr',{},[r.day,number(r.messages),number(r.contributors)].map(v=>node('td',{},v)))))))));if(!window.Chart)root.append(empty('The chart library could not load. Recorded daily values are available above.'));}
      const links=node('div',{class:'workspace-tools-links'},button('Inspect channels',()=>selectMonitorTab('channels')),button('Inspect members',()=>selectMonitorTab('members')),button('Read recent activity',()=>selectMonitorTab('activity')),button('Inspect reports',()=>selectMonitorTab('reports')));root.append(monitorCard('Next steps','Explore this space with the same filters and permissions.',links));
    }else if(monitorTab==='channels')root.append(monitorCard('Channels','Message and contributor counts use the selected period.',monitorTable('channels',['Channel','Type','Visibility','State','Messages','Contributors'],c=>[c.name,pill(c.type),Number(c.is_private)?'Private':'Public',Number(c.is_locked)?'Locked':'Open',number(c.messages),number(c.contributors)])));
    else if(monitorTab==='members')root.append(monitorCard('Current members','Member message counts use the selected period. Owner is identified separately.',monitorTable('members',['Member','Space role','Account state','Messages'],m=>[node('div',{},node('strong',{text:m.full_name||m.username}),node('small',{text:'@'+m.username})),Number(m.is_owner)?pill('Owner'):label(m.server_role),pill(m.status),number(m.messages)])));
    else if(monitorTab==='activity')root.append(monitorCard('Recent messages','Latest 30 non-deleted messages, independent of the chart date range.',monitorTable('recent',['Author & channel','Message','Time · Philippines'],r=>[node('div',{},node('strong',{text:'@'+r.username}),node('small',{text:'#'+r.channel_name})),node('div',{class:'workspace-monitor-message',text:r.content}),new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(r.created_at))])));
    else if(monitorTab==='reports'){
      root.append(monitorCard('Reports in this space','Latest 30 records. Review actions retain the existing student-owned-space scope.',monitorTable('reports',['Report','Reason','Status','Recorded'],r=>['#'+r.id,label(r.reason),pill(r.status),new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'}).format(new Date(r.created_at))])));
      root.append(node('div',{class:'workspace-tools-links'},d.can_review_reports?button('Open this space’s review queue',()=>reportsForSpace(s.id),'btn-primary'):node('p',{class:'workspace-mini-note',text:'Reports in facilitator-owned spaces are handled by their facilitator.'})));
    }
  }
  function selectMonitorTab(tab){monitorTab=tab;history.replaceState(null,'',monitorUrl());renderMonitor();}
  function reportsForSpace(id){$('reportsServer').value=String(id);$('reportsStatus').value='pending';pages.reports=1;const url=new URL(location.href);url.searchParams.set('server_id',id);url.searchParams.set('page','reports');history.pushState(null,'',url);showPage('reports',false);}
  doc.querySelectorAll('[data-monitor-tab]').forEach(b=>b.addEventListener('click',()=>selectMonitorTab(b.dataset.monitorTab)));
  $('monitorDays').addEventListener('change',()=>{history.replaceState(null,'',monitorUrl());loadCurrent();});
  $('monitorSpaceSearch').addEventListener('input',debounce(()=>loadMonitorPicker().catch(e=>notice(e.message,true))));
  $('monitorExport').addEventListener('click',()=>{if(monitorData?.daily)downloadCsv('ecollab-space-'+monitorId+'-activity.csv',['Day · Asia/Manila','Messages','Contributors · owner excluded'],monitorData.daily.map(r=>[r.day,r.messages,r.contributors]));});

  doc.addEventListener('visibilitychange',()=>{if(!doc.hidden)loadCurrent(true);});
  const initialQuery=new URLSearchParams(location.search);$('reportsServer').value=initialQuery.get('server_id')||'';if(['7','30','90'].includes(initialQuery.get('days')))$('monitorDays').value=initialQuery.get('days');$('monitorPicker').open=!monitorId;showPage(initialQuery.get('page')||'overview',false);
})();
