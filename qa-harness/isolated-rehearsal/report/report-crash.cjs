'use strict';
// PRIVATE DRAFT. Supplemental phase after verified report-region; see report-crash.md.
const fs = require('node:fs');
const Notices = require('./report-notices.cjs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const APP = require('./review-pin.cjs');
const ORIGIN = 'http://localhost:3590';
const COOKIE = 'openplan_active_workspace';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const HEX = /^[a-f0-9]{64}$/;
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const q = value => "'"+String(value).replaceAll("'", "''")+"'";
const need = (value, reason) => {if (!value) throw Error('Crash supplement: '+reason);};
const normalized = bytes => bytes.toString('utf8').replace(/\r\n?/g,'\n');
function run(command,args,cwd,input) {
  try {return execFileSync(command,args,{cwd,input,encoding:'utf8',timeout:45000,stdio:['pipe','pipe','pipe']}).trim();}
  catch {throw Error('Crash supplement: bounded local command failed');}
}
function json(file,limit) {
  const stat=fs.lstatSync(file);
  need(stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(file)===file && stat.size>0 && stat.size<=limit,'bounded regular input');
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function queueRead(root,label,env,obs) {
  // This is the original checks output, not run.py's separate OUTPUT/queue copy.
  const dir=path.join(root,'checks','queue'), file=path.join(dir,'runs',label,'observations.json');
  need(fs.realpathSync(file)===file,'queue input path');
  const result=json(file,4*1024*1024), s=result.synthetic;
  need(result.schema==='private.queue-browser.observations.v1' && result.completed===true && result.acceptanceClaim===false &&
    result.environment?.commit===APP && result.environment.buildId===env.buildId && result.environment.catalog===461 &&
    ['blockedRequests','httpErrors','findings','console'].every(k=>Array.isArray(result[k]) && result[k].length===0) &&
    JSON.stringify(result.queueWidths)==='[1440,390]' && s && UUID.test(s.projectId) && UUID.test(s.workspaceId) &&
    s.projectId!==s.workspaceId && s.issueCount===7 && s.projectName==='Synthetic queue standing '+label+' demonstration project', 'queue completion');
  const expected=['health-start','sign-up','confirm-email','create-project','queue-setup','queue-desktop','queue-phone','health-end'];
  need(JSON.stringify(result.steps.map(v=>v.step))===JSON.stringify(expected) && result.steps.every(v=>v.status==='passed') &&
    Number.isFinite(Date.parse(result.endedAt)) && Date.parse(result.startedAt)<Date.parse(result.endedAt) &&
    Date.parse(result.endedAt)<=Date.parse(obs.startedAt),'queue precedes report');
  for (const name of ['queue-browser.cjs','queue-steps.cjs','queue-guards.cjs','queue-adapter.cjs','offline-controls.cjs','source-lock.json']) {
    const file=path.join(dir,name), bytes=fs.readFileSync(file);
    // run.py deliberately copies the committed overview lock over this copied
    // source-lock, while preserving the operator checkout unchanged.
    const committed=name==='source-lock.json'?'overview-lock.json':name;
    need(result.sourcePins[file]===sha(bytes) && sha(bytes)===sha(fs.readFileSync(path.join(root,'operator','qa-harness/isolated-rehearsal/queue',committed))) &&
      (name!=='source-lock.json' || sha(bytes)===sha(fs.readFileSync(path.join(dir,'overview-lock.json')))),'queue source');
  }
  return {result,project:s.projectId,workspace:s.workspaceId,sha256:sha(fs.readFileSync(file)),file};
}
function tableNames(sql) {
  const names=sql("select c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid where n.nspname='public' and c.relkind in ('r','p') and a.attname='workspace_id' and not a.attisdropped order by c.relname;").split('\n');
  need(names.length>20 && names.every(n=>/^[a-z][a-z0-9_]*$/.test(n)) && new Set(names).size===names.length &&
    ['workspace_members','projects','reports','stage_gate_decisions'].every(n=>names.includes(n)),'workspace table catalog');
  return names;
}
// Hash all public workspace-keyed rows in PostgreSQL, plus report children and
// selected identity fields. No source rows, addresses or Auth credentials leave SQL.
function snapshot(names,workspaces,actors,ignoreViewer=null) {
  const ids=workspaces.map(q).join(','), reports=`select id from public.reports where workspace_id in (${ids})`;
  const rows=(table,where)=>`(select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) from public.${table} t where ${where})`;
  const entries=[['workspaces',rows('workspaces',`id in (${ids})`)]];
  for (const name of names) entries.push([name,rows(name,`workspace_id in (${ids})`+
    (name==='workspace_members' && ignoreViewer?` and not (workspace_id=${q(ignoreViewer.w)} and user_id=${q(ignoreViewer.actor)})`:''))]);
  for (const name of ['report_sections','report_artifacts','report_runs']) if (!names.includes(name)) entries.push([name,rows(name,`report_id in (${reports})`)]);
  entries.push(['identities',`(select jsonb_agg(jsonb_build_object('id',id,'email',email,'confirmed',email_confirmed_at,'created',created_at,'updated',updated_at) order by id) from auth.users where id in (${actors.map(q).join(',')}))`]);
  return 'select encode(sha256(convert_to((select jsonb_object_agg(k,v) from (values '+entries.map(([k,v])=>'('+q(k)+','+v+')').join(',')+") items(k,v))::text,'UTF8')),'hex')";
}
function bound(ctx,pins,gate) {
  const {observations:obs,ids,inputs,out}=ctx, env=obs.environment;
  need(/^[a-f0-9]{40}$/.test(APP) && APP===pins.app,'reviewed application pin');
  const root=path.resolve(__dirname,'../..'), operator=path.join(root,'operator'), label=path.basename(out);
  need(process.platform==='linux' && process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_OS==='Linux' &&
    process.env.REVIEW_SCOPE==='overview461' && process.env.REVIEW_APP===APP && /^[a-f0-9]{40}$/.test(APP) &&
    Object.isFrozen(pins) && pins.app===APP && pins.operator===process.env.REVIEW_OPERATOR && /^[a-f0-9]{40}$/.test(pins.operator) && pins.operator!==APP &&
    /^ci[1-9][0-9]+a1$/.test(label) && process.env.REVIEW_LABEL===label,'CI pins');
  need(path.resolve(__dirname)===path.join(root,'checks','report') && path.resolve(out)===path.join(__dirname,'runs',label) &&
    env.buildTree===path.join(root,'application') && env.commit===APP && env.buildId===pins.buildId && /^[A-Za-z0-9_-]{1,150}$/.test(env.buildId) &&
    env.appOrigin===ORIGIN && env.stackApiOrigin==='http://127.0.0.1:58591' && env.mailpitOrigin==='http://127.0.0.1:58594' &&
    env.stackProjectId==='award1212' && env.actualMigrationCount===461 && env.actualMigrationLatest==='20261215000200' && env.productionMode==='next-start','environment');
  need(pins.projectId===ids.projectId && pins.workspaceId===ids.workspaceId && ids.projectId===obs.synthetic.projectId && ids.workspaceId===obs.synthetic.workspaceId &&
    [ids.projectId,ids.workspaceId,obs.synthetic.reportId].every(v=>UUID.test(v)) &&
    inputs.organization==='Reports '+label+' synthetic demonstration workspace' && inputs.projectName==='Synthetic report standing '+label+' demonstration project' &&
    obs.synthetic.reportTitle==='Synthetic report standing '+label && pins.heading==='Project review' && pins.holdText==='Traffic count source needs review.','original scope');
  for (const [repo,commit] of [[env.buildTree,APP],[operator,pins.operator]]) need(run('git',['rev-parse','HEAD'],repo)===commit && !run('git',['status','--porcelain'],repo),'clean source');
  // Actions uses shallow source. Exact trusted commits and bytes replace ancestry.
  need(fs.readFileSync(path.join(env.buildTree,'openplan/.next/BUILD_ID'),'utf8').trim()===env.buildId,'build ID');
  for (const name of ['report-browser.cjs','report-steps.cjs','safeguards.cjs','review-pin.cjs','review-nav.cjs','review-history.cjs','report-workspaces.cjs','report-viewer.cjs','report-viewer.py','report-region.cjs','report-region.py','report-notices.cjs','report-crash.cjs','report-crash.py']) {
    const file=path.join(__dirname,name), bytes=fs.readFileSync(file);
    need(obs.sourcePins[file]===sha(bytes) && sha(bytes)===sha(fs.readFileSync(path.join(operator,'qa-harness/isolated-rehearsal/report',name))),'operator bytes');
  }
  const history=json(path.join(out,'pages/review-history.json'),64000), owner=json(path.join(out,'pages/report-workspaces.json'),48000);
  need(history.complete===true && history.stage==='checked' && history.acceptanceClaim===false && history.db?.verifiedOwner===true && history.db.count===201 &&
    history.db.gate===gate.second && history.db.priorGate===gate.first && HEX.test(history.db.actorSha256) && HEX.test(history.db.holdSha256) &&
    Object.entries(pins).every(([k,v])=>history.pins[k]===v) && ['ca_stage_gates_v0_1','us_federal_aid_stage_gates_v0_1'].includes(gate.template),'original history');
  need(owner.status==='observations-recorded' && owner.stage==='checked' && owner.acceptanceClaim===false && owner.restored===true && owner.originalPreserved===true &&
    owner.unexpectedWrites===0 && owner.pins.app===APP && owner.pins.operator===pins.operator && owner.pins.buildId===env.buildId && owner.pins.label===label &&
    owner.pins.projectSha256===sha(ids.projectId) && owner.pins.workspaceSha256===sha(ids.workspaceId) && owner.pins.actorSha256===history.db.actorSha256 &&
    JSON.stringify(owner.visits.map(v=>[v.case,v.width]))==='[["original",1440],["original",390],["fixture",1440],["fixture",390]]' &&
    owner.visits.every(v=>['projectLink','scope','onlyTarget','unrelatedAbsent','ownerCreator','selectedProject','onlyProjectOption','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite','noOverflow'].every(k=>v[k]===true)),'completed owner exercise');
  need(new URL(ctx.page.url()).origin===ORIGIN && ['step','go','checkpoint'].every(k=>typeof ctx[k]==='function') && typeof ctx.B?.settle==='function' && typeof ctx.B?.readJson==='function','browser interface');
  need(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT && run('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],root)==='unix:///var/run/docker.sock','local docker');
  const bridge='measure-job-'+label.slice(2).replace('a','-');
  const meta=run('docker',['inspect','supabase_db_award1212','--format','{{.State.Running}}|{{index .Config.Labels "com.supabase.cli.project"}}|{{json .NetworkSettings.Networks}}'],root).split('|');
  need(meta[0]==='true' && meta[1]==='award1212' && Object.hasOwn(JSON.parse(meta[2]),bridge) &&
    run('docker',['network','inspect',bridge,'--format','{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}'],root)==='127.0.0.1','loopback stack');
  const sql=text=>run('docker',['exec','-i','supabase_db_award1212','psql','-XAtq','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],root,text);
  need(sql('select count(*),max(version) from supabase_migrations.schema_migrations;')==='461|20261215000200','catalog');
  const queue=queueRead(root,label,env,obs), p=ids.projectId,w=ids.workspaceId,r=obs.synthetic.reportId;
  const identity=`select u.id from auth.users u join public.workspace_members m on m.user_id=u.id
    join public.workspaces w on w.id=m.workspace_id join public.projects p on p.workspace_id=w.id and p.created_by=u.id
    join public.reports r on r.workspace_id=w.id and r.project_id=p.id and r.created_by=u.id
    join public.stage_gate_decisions d on d.project_id=p.id and d.workspace_id=w.id and d.decided_by=u.id
    where w.id=${q(w)} and p.id=${q(p)} and r.id=${q(r)} and m.role='owner' and w.name=${q(inputs.organization)} and p.name=${q(inputs.projectName)}
    and r.title=${q(obs.synthetic.reportTitle)} and u.email_confirmed_at is not null and u.email ~ '^report-[a-f0-9]{24}@openplan[.]test$'
    and d.gate_id=${q(gate.second)} and d.template_id=${q(gate.template)} and w.stage_gate_template_id=d.template_id and d.decision='HOLD' and d.rationale=${q(pins.holdText)}
    and encode(sha256(convert_to(u.id::text,'UTF8')),'hex')=${q(history.db.actorSha256)}
    and encode(sha256(convert_to(d.id::text,'UTF8')),'hex')=${q(history.db.holdSha256)}
    and (select count(*) from public.workspace_members where workspace_id=w.id)=1
    and (select count(*) from public.projects where workspace_id=w.id)=1 and (select count(*) from public.reports where workspace_id=w.id)=1
    and (select count(*) from public.stage_gate_decisions where workspace_id=w.id)=201`;
  const queueIdentity=`select u.id from auth.users u join public.workspace_members m on m.user_id=u.id
    join public.workspaces w on w.id=m.workspace_id join public.projects p on p.workspace_id=w.id and p.created_by=u.id
    where w.id=${q(queue.workspace)} and p.id=${q(queue.project)} and m.role='owner'
    and w.name=${q('Queue '+label+' synthetic demonstration workspace')} and p.name=${q('Synthetic queue standing '+label+' demonstration project')}
    and u.email_confirmed_at is not null and u.email ~ '^report-[a-f0-9]{24}@openplan[.]test$'
    and (select count(*) from public.workspace_members where workspace_id=w.id)=1
    and (select count(*) from public.projects where workspace_id=w.id)=1`;
  const actor=sql(identity+';'), second=sql(queueIdentity+';');
  for (const [query,id] of [[identity,actor],[queueIdentity,second]]) need(UUID.test(id) && sql(query+' and true;')===id && sql(query.replace("m.role='owner'","m.role='viewer'")+';')==='','owner controls');
  need(actor!==second && new Set([w,p,r,queue.workspace,queue.project,actor,second]).size===7,'separate synthetic owners');
  const b=sql(`select id from public.workspaces where slug=${q('report-workspaces-'+label)} and name=${q('Reports '+label+' cross-workspace fixture')};`);
  need(UUID.test(b) && sha(b)===owner.fixture.workspaceSha256 && sql(`select count(*),count(*) filter(where user_id=${q(actor)} and role='owner') from public.workspace_members where workspace_id=${q(b)};`)==='1|1' &&
    sql(`select count(*) from public.projects where workspace_id=${q(b)};`)==='2' && sql(`select count(*) from public.reports where workspace_id=${q(b)};`)==='2','prior owner fixture');
  const names=tableNames(sql), protectedSql=snapshot(names,[w,b,queue.workspace],[actor,second]), before=sql(protectedSql+';');
  need(HEX.test(before),'protected signature');
  return {root,label,p,w,r,b,actor,second,queue,names,sql,identity,queueIdentity,protectedSql,before,owner};
}
async function active(page) {
  const cookie=(await page.cookies(ORIGIN)).find(c=>c.name===COOKIE);
  return {value:cookie?.value??null,label:await page.$eval('.op-cart-ws-name',n=>n.innerText.trim())};
}
async function switchTo(ctx,id,name,state) {
  const {page,B}=ctx, old=await active(page);
  if(old.value===id && old.label===name) return;
  const trigger=await page.waitForSelector('.op-cart-ws-name button[aria-expanded="false"]',{visible:true});
  await trigger.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  const usable=await trigger.evaluate(async n=>{
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const box=()=>{const b=n.getBoundingClientRect();return [b.x,b.y,b.width,b.height];};
    for(let count=0;count<90;count++){
      const a=box();await frame();const b=box();await frame();const c=box();
      const [x,y,w,h]=c;
      if(n.isConnected && !n.disabled && w>0 && h>0 && x>=-1 && y>=-1 && x+w<=innerWidth+1 && y+h<=innerHeight+1 &&
         n.checkVisibility({visibilityProperty:true,opacityProperty:true}) && n.contains(document.elementFromPoint(x+w/2,y+h/2)) &&
         c.every((v,i)=>Math.abs(v-b[i])<0.25 && Math.abs(v-a[i])<0.25))return true;
    }
    return false;
  });
  need(usable,'workspace trigger geometry');
  await trigger.focus();
  need(await trigger.evaluate(n=>n===document.activeElement && n.getAttribute('aria-expanded')==='false'),'workspace trigger focus');
  await page.keyboard.press('Enter');
  const list=await page.waitForSelector('ul[aria-label="Switch workspace"]',{visible:true});
  need(await trigger.evaluate((n,l)=>n.getAttribute('aria-expanded')==='true' && n.getAttribute('aria-controls')===l.id,list),'visible related choices');
  const matches=[];
  for(const el of await list.$$('button')) if(await el.evaluate((n,s)=>n.innerText.trim()===s,name)) matches.push(el);
  need(matches.length===1,'unique real workspace choice');
  const route=page.url(), posts=state.posts,cookies=state.cookies;
  state.switching=true;
  try {
    const wait=page.waitForResponse(r=>r.url()===ORIGIN+'/api/workspaces/active' && r.request().method()==='POST',{timeout:30000});
    await matches[0].evaluate(n=>n.scrollIntoView({block:'nearest',behavior:'instant'}));await matches[0].focus();
    need(await matches[0].evaluate(n=>{const b=n.getBoundingClientRect();return document.activeElement===n && !n.disabled && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),'workspace option geometry');
    await page.keyboard.press('Enter');
    const response=await wait,body=JSON.parse(response.request().postData());
    need(response.status()===200 && Object.keys(body).join(',')==='workspaceId' && body.workspaceId===id && (await B.readJson(response))?.workspaceId===id,'explicit selector response');
    await B.settle(page,400);
    await page.waitForFunction(n=>document.querySelector('.op-cart-ws-name')?.innerText.trim()===n,{timeout:15000},name);
    const end=await active(page);
    need(end.value===id && end.label===name && page.url()===route && state.posts===posts+1 && state.cookies===cookies+1,'selector stability');
    state.switches++;
  } finally {state.switching=false;}
}

async function realLink(ctx,selector,route,title) {
  const links=await ctx.page.$$(selector);need(links.length===1,'unique real navigation');const el=links[0];
  need(await el.evaluate((n,t)=>(n.querySelector('h3')?.textContent.trim()||n.innerText.trim())===t,title),'navigation editorial identity');
  await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  need(await el.evaluate(n=>{const b=n.getBoundingClientRect();return n.checkVisibility({visibilityProperty:true,opacityProperty:true}) && b.width>0 && b.height>0 && b.top>=0 && b.bottom<=innerHeight && b.left>=0 && b.right<=innerWidth && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),'visible navigation hit test');
  await el.focus();await ctx.page.keyboard.press('Enter');
  await ctx.page.waitForFunction(r=>location.pathname+location.search===r,{timeout:30000},route);await ctx.B.settle(ctx.page,400);
}
// Every nonblank character is checked after scrolling its own key text into view.
// Overflow ancestors, hidden details, opacity and midpoint occlusion are included.
function fits(el) {
  const fail=(reason,position=-1,hit=null)=>({reason,position,tag:el.tagName,hit:hit?.tagName||null});
  if(!el || !el.checkVisibility({visibilityProperty:true,opacityProperty:true}) || el.closest('details:not([open])')) return fail('hidden');
  // The lane name is an accessible suffix, not a visible character. Verify
  // its exact identity and hidden layout separately. Check every other glyph.
  let suffix=null;
  if(el.tagName==='SUMMARY') {
    suffix=el.querySelector(':scope > span.sr-only');
    if(!suffix || el.children.length!==1 || suffix!==el.lastElementChild ||
       suffix.textContent.replace(/\s+/g,' ').trim()!=='for Safety evidence' ||
       suffix.getAttribute('aria-hidden')==='true' || !suffix.checkVisibility({visibilityProperty:true,opacityProperty:true}) ||
       suffix.getBoundingClientRect().width>1.5 || suffix.getBoundingClientRect().height>1.5 ||
       el.firstChild?.nodeType!==Node.TEXT_NODE || !el.firstChild.textContent.trim())return fail('summary-suffix');
  }
  const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node,seen=0;
  while((node=walker.nextNode())) for(let i=0;i<node.data.length;i++) {
    if(suffix && node.parentElement===suffix)continue;
    if(!node.data[i].trim()) continue;if(++seen>12000) return fail('too-long',seen);
    const range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1);const boxes=[...range.getClientRects()];
    if(boxes.length!==1) return fail('boxes',seen);const b=boxes[0],parent=node.parentElement;
    if(b.width<=0 || b.height<=0 || b.left<0 || b.right>innerWidth+1 || b.top<0 || b.bottom>innerHeight+1) return fail('bounds',seen);
    const hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);if(!hit || !parent.contains(hit)) return fail('midpoint',seen,hit);
    for(let a=parent;a;a=a.parentElement) {
      const style=getComputedStyle(a),ab=a.getBoundingClientRect();
      if(style.visibility!=='visible' || Number(style.opacity)===0 || Number(style.fontSize)===0) return fail('style',seen);
      if(/hidden|clip|auto|scroll/.test(style.overflowX) && (b.left<ab.left-1 || b.right>ab.right+1)) return fail('clip-x',seen);
      if(/hidden|clip|auto|scroll/.test(style.overflowY) && (b.top<ab.top-1 || b.bottom>ab.bottom+1)) return fail('clip-y',seen);
    }
  }
  return seen>0 ? true : fail('empty');
}
async function keyText(ctx,selector) {
  const items=await ctx.page.$$(selector);need(items.length>0 && items.length<=100,'bounded key text list');const failures=[];
  for(const el of items) {await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    const issue=await el.evaluate(fits);
    if(issue!==true)failures.push({index:items.indexOf(el),...issue});}
  return {ok:!failures.length,count:items.length,failures};
}
async function screen(ctx,report,width,phase,selector) {
  const el=await ctx.page.$(selector);need(el,'screen target');await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  const main=await ctx.page.$('main');need(await main.evaluate(n=>!/@|\beyJ[A-Za-z0-9_-]+\./i.test(n.innerText)),'image privacy');
  const box=await main.boundingBox(),view=ctx.page.viewport(),head=await ctx.page.$('.op-cart-hdr'),hb=head?await head.boundingBox():null;
  const x=Math.max(0,Math.ceil(box.x)),y=Math.max(0,Math.ceil(box.y),Math.ceil(hb?hb.y+hb.height:0));
  const w=Math.floor(Math.min(view.width,box.x+box.width)-x),h=Math.floor(Math.min(view.height,box.y+box.height)-y);
  need(w>=100 && h>=80,'bounded visible crop');const file=`screens/report-crash-${width}-${phase}.png`,target=path.join(ctx.out,file);
  need(!fs.existsSync(target),'fresh image');const bytes=await ctx.page.screenshot({path:target,clip:{x,y,width:w,height:h},captureBeyondViewport:false});
  need(bytes.length<=4*1024*1024,'image byte bound');report.images.push({file,width:w,height:h,viewportWidth:width,phase,sha256:sha(bytes)});
}
async function domControls(ctx,selector,expected) {
  const el=await ctx.page.$(selector);need(el,'control target');await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  // Inline the static probe so controls introduce no dynamic browser evaluation.
  return el.evaluate((el,{expected})=>{
    const measure=function(el) {
  if(!el || !el.checkVisibility({visibilityProperty:true,opacityProperty:true}) || el.closest('details:not([open])')) return false;
  const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node,seen=0;
  while((node=walker.nextNode())) for(let i=0;i<node.data.length;i++) {
    if(!node.data[i].trim()) continue;if(++seen>12000) return false;
    const range=document.createRange();range.setStart(node,i);range.setEnd(node,i+1);const boxes=[...range.getClientRects()];
    if(boxes.length!==1) return false;const b=boxes[0],parent=node.parentElement;
    if(b.width<=0 || b.height<=0 || b.left<0 || b.right>innerWidth+1 || b.top<0 || b.bottom>innerHeight+1) return false;
    const hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);if(!hit || !parent.contains(hit)) return false;
    for(let a=parent;a;a=a.parentElement) {
      const style=getComputedStyle(a),ab=a.getBoundingClientRect();
      if(style.visibility!=='visible' || Number(style.opacity)===0 || Number(style.fontSize)===0) return false;
      if(/hidden|clip|auto|scroll/.test(style.overflowX) && (b.left<ab.left-1 || b.right>ab.right+1)) return false;
      if(/hidden|clip|auto|scroll/.test(style.overflowY) && (b.top<ab.top-1 || b.bottom>ab.bottom+1)) return false;
    }
  }
  return seen>0;
},style=el.getAttribute('style'),html=el.innerHTML,focus=document.activeElement;
    const text=el.firstChild;if(!text || text.nodeType!==Node.TEXT_NODE || text.data!==expected) return false;
    const exact=()=>text.data===expected && measure(el),original=text.data;let harmless,partial,hidden,clipped,covered,overlay;
    try {
      if(!exact()) return false;el.style.setProperty('outline-offset','3px');harmless=exact();
      text.data=original.slice(0,-4);partial=!exact();text.data=original;
      el.style.setProperty('opacity','0','important');hidden=!exact();
      if(style===null)el.removeAttribute('style');else el.setAttribute('style',style);
      el.style.setProperty('height','1px','important');el.style.setProperty('overflow','hidden','important');clipped=!exact();
      if(style===null)el.removeAttribute('style');else el.setAttribute('style',style);
      const b=el.getBoundingClientRect();overlay=document.createElement('div');
      Object.assign(overlay.style,{position:'fixed',left:b.left+'px',top:b.top+'px',width:b.width+'px',height:b.height+'px',zIndex:'2147483647',background:'white'});
      document.body.append(overlay);covered=!exact();overlay.remove();
    } finally {overlay?.remove();text.data=original;if(style===null)el.removeAttribute('style');else el.setAttribute('style',style);}
    return harmless && partial && hidden && clipped && covered && exact() && el.innerHTML===html && document.activeElement===focus;
  },{expected});
}

const CASES=['failed-only','older-pending','older-failed','completed-zero'];
const FLAGS=['realNavigation','cycleIdentity','savedPartial','truthfulStatus','sourceDetails','retainedCounts','disclosures','noFalseZero','projectLinks','keyboard','textFits','domControls','noOverflow','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite'];
const SCHEMA_SQL=`select encode(sha256(convert_to(jsonb_build_object(
 'constraints',(select jsonb_agg(jsonb_build_array(n.nspname,c.conrelid::regclass::text,c.conname,c.convalidated,pg_get_constraintdef(c.oid)) order by n.nspname,c.conrelid::regclass::text,c.conname) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname in ('public','safety_comparison_private')),
 'triggers',(select jsonb_agg(jsonb_build_array(c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)) order by c.relname,t.tgname) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal),
 'functions',(select jsonb_agg(jsonb_build_array(p.oid::regprocedure::text,pg_get_functiondef(p.oid)) order by p.oid::regprocedure::text) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','safety_comparison_private') and p.prokind='f'),
 'policies',(select jsonb_agg(to_jsonb(p) order by p.tablename,p.policyname) from pg_policies p where p.schemaname='public'),
 'rls',(select jsonb_agg(jsonb_build_array(c.relname,c.relrowsecurity,c.relforcerowsecurity) order by c.relname) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p'))
 )::text,'UTF8')),'hex')`;
function flagCheck(v){for(const k of FLAGS)need(v[k]===true,'visit '+k);}
function flagControls(v){flagCheck({...v,annotation:'harmless'});for(const k of FLAGS){let reason='';try{flagCheck({...v,[k]:false});}catch(e){reason=e.message;}need(reason==='Crash supplement: visit '+k,'flag control');}return FLAGS.length+1;}
function prerequisite(s,ctx,pins){
 const file=path.join(ctx.out,'pages/report-region.json'),v=json(file,48000),digest=sha(fs.readFileSync(file));
 need(v.schema==='private.report-region.v1' && v.status==='observations-recorded' && v.stage==='checked' && v.acceptanceClaim===false &&
  v.pins.app===APP && v.pins.operator===pins.operator && v.pins.buildId===pins.buildId && v.pins.label===s.label &&
  v.pins.actorSha256===sha(s.actor) && v.restored===true && v.preserved===true && v.switches===4 && v.selectionPosts===4 && v.activeCookieWrites===4 &&
  ['unexpectedWrites','consoleErrors','httpErrors','requestFailures'].every(k=>v[k]===0),'regional prerequisite');
 // Lead sets this only after the unchanged earlier verifiers passed with six workspaces.
 need(process.env.REVIEW_CRASH_REGION_SHA256===digest,'lead verified regional phase');
 const existing=s.sql('select id from public.workspaces order by id;').split('\n');
 need(existing.length===6 && existing.every(v=>UUID.test(v)) && new Set(existing).size===6,'six existing workspaces');
 const protectedSql=snapshot(s.names,existing,[s.actor,s.second]), before=s.sql(protectedSql+';');
 const schema=s.sql(SCHEMA_SQL+';');need(HEX.test(before) && HEX.test(schema),'baseline signatures');
 need(s.sql(`select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('safety_crashes','safety_crash_ingests','safety_crash_parties') and not t.tgisinternal and t.tgenabled<>'O';`)==='0','enabled crash fences');
 for(const [slug,key] of [['report-region-', 'wSha256'],['report-region-excluded-','eSha256']]){
  const id=s.sql('select id from public.workspaces where slug='+q(slug+s.label)+';');need(UUID.test(id) && existing.includes(id) && sha(id)===v.fixture[key],'regional scope');
 }
 const previousProject=s.sql('select p.id from public.projects p join public.workspaces w on p.workspace_id=w.id where w.slug='+q('report-region-'+s.label)+';');
 need(UUID.test(previousProject) && sha(previousProject)===v.fixture.pSha256,'prior project reference');
 return {file,digest,existing,protectedSql,before,schema,previousProject};
}
function seed(s,prior){
 const w=crypto.randomUUID(),name='Reports '+s.label+' crash fixture';
 const variants=CASES.map(kind=>({kind,p:crypto.randomUUID(),c:crypto.randomUUID(),l:crypto.randomUUID(),project:'Synthetic crash '+s.label+' '+kind+' project',cycle:'Synthetic crash '+s.label+' '+kind+' plan',requests:[]}));
 const sql=[`begin; set local statement_timeout='20s'; set local lock_timeout='3s';
  do $g$ begin if (${prior.protectedSql})<>${q(prior.before)} or (${SCHEMA_SQL})<>${q(prior.schema)} then raise exception 'crash baseline changed'; end if; end $g$;
  insert into public.workspaces(id,name,slug,created_at) select ${q(w)},${q(name)},${q('report-crash-'+s.label)},created_at-interval '5 seconds' from public.workspaces where id=${q(s.w)};
  insert into public.workspace_members(workspace_id,user_id,role) values (${q(w)},${q(s.actor)},'owner');`];
 for(const f of variants){
  sql.push(`insert into public.projects(id,workspace_id,name,summary,created_by) values (${q(f.p)},${q(w)},${q(f.project)},'Disposable synthetic crash fixture. No agency or scientific claim.',${q(s.actor)});
   insert into public.rtp_cycles(id,workspace_id,title,status,geography_label,horizon_start_year,horizon_end_year,created_by) values (${q(f.c)},${q(w)},${q(f.cycle)},'draft','Synthetic crash geography',2030,2050,${q(s.actor)});
   insert into public.project_rtp_cycle_links(id,workspace_id,project_id,rtp_cycle_id,portfolio_role,priority_rationale,priority_scores,created_by) values (${q(f.l)},${q(w)},${q(f.p)},${q(f.c)},'candidate','Synthetic saved planner rating; crash evidence does not set the score.','{"safety":2}',${q(s.actor)});`);
  const older=f.kind.startsWith('older-'),statuses=older?['ready',...Array(9).fill(f.kind==='older-pending'?'pending':'failed')]:[f.kind==='completed-zero'?'ready':'failed'];
  for(const [index,status] of statuses.entries()){
   const id=crypto.randomUUID(),nonzero=older && index===0;
   const label='Synthetic '+(status==='ready'?'completed':'newer')+' '+f.kind+' '+s.label;
   f.requests.push({id,status,index,label});if(status==='ready')f.ready=id;
   sql.push(`insert into public.safety_crash_ingests(id,workspace_id,project_id,min_lon,min_lat,max_lon,max_lat,source_id,source_label,attribution,coverage_state,severity_completeness,years_requested,status,crash_count,geocoded_count,stored_count,truncated,fetch_error,requested_by,party_completeness,party_count,created_at)
    values (${q(id)},${q(w)},${q(f.p)},-121.1,39.1,-121.0,39.2,'ccrs-ca',${q(label)},'Synthetic isolated fixture; no source agency observation.','ccrs_ca_statewide','fatal_injury_only',ARRAY[2024,2025],${q(status)},${nonzero?5:0},${nonzero?4:0},${status==='ready'?(nonzero?4:0):'null'},false,${status==='failed'?q('Synthetic failed acquisition; no network request.'):'null'},${q(s.actor)},'not_retrieved',null,'2026-01-01T00:00:00Z'::timestamptz+${index}*interval '1 day');`);
   if(nonzero){
    const vals=[['fatal',1,0],['injury',0,1],['injury',0,1],['unknown',null,null]].map(([severity,killed,injured],i)=>
     `(${q(crypto.randomUUID())},${q(w)},${q(id)},'ccrs-ca',${q('synthetic-'+f.kind+'-'+i)},'2025-01-01',2025,${q(severity)},${killed??'null'},${injured??'null'},39.15,-121.05)`);
    sql.push('insert into public.safety_crashes(id,workspace_id,ingest_id,source_id,external_id,collision_date,collision_year,severity,killed_count,injured_count,latitude,longitude) values '+vals.join(',')+';');
   }
  }
 }
 sql.push(`do $g$ begin if (${prior.protectedSql})<>${q(prior.before)} or (${SCHEMA_SQL})<>${q(prior.schema)} then raise exception 'crash seed changed baseline'; end if; end $g$; commit;`);
 s.sql(sql.join('\n'));
 const immutableSql=snapshot(s.names,[w],[s.actor,s.second]),immutable=s.sql(immutableSql+';');
 need(HEX.test(immutable),'fixture signature');return {w,name,variants,immutableSql,immutable};
}
async function press(ctx,el,key='Enter'){
 need(el,'keyboard target');await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await el.focus();
 need(await el.evaluate(n=>{const b=n.getBoundingClientRect();return document.activeElement===n && n.checkVisibility({visibilityProperty:true,opacityProperty:true}) && b.width>0 && b.height>0 && b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),'keyboard visible target');
 await ctx.page.keyboard.press(key);await ctx.B.settle(ctx.page,150);
}
// This function runs unchanged on the live DOM and on detached mutation copies.
function inspect(root,{kind,p,cycle,ready,label}){
 const norm=n=>n?.textContent.replace(/\s+/g,' ').trim()||'';
 const regional=[...root.querySelectorAll('article')].filter(a=>norm(a.querySelector('h2'))==='This project in the regional plan');
 const region=regional[0],cards=[...(region?.querySelectorAll('.module-record-list > .module-record-row')||[])],card=cards[0];
 const safety=[...(card?.querySelectorAll('li')||[])].filter(n=>norm(n.querySelector('p')).startsWith('Improves safety'));
 const li=safety[0],evidence=li?.querySelector('div.min-w-0 > div'),t=norm(evidence);
 const select=li?.querySelector('select[aria-label="Rate: Improves safety"]');
 const ratings=[...(card?.querySelectorAll('select[aria-label^="Rate: "]')||[])];
 const lane=[...root.querySelectorAll('article.module-record-row')].filter(n=>norm(n.querySelector('.module-record-stamp'))==='Safety evidence');
 const l=lane[0],lt=norm(l),older=kind.startsWith('older-'),zero=kind==='completed-zero';
 const issue=kind==='older-pending'?'The latest crash data request is waiting to start.':'The latest crash data request failed.';
 const links=[...root.querySelectorAll('a[href]')].filter(n=>new URL(n.href,location.origin).pathname==='/safety');
 const informed='Crash records from the study area inform this rating. They do not set it. OpenPlan will not derive a priority score from them.';
 const flags={cycleIdentity:regional.length===1 && cards.length===1 && norm(card.querySelector('h3'))===cycle,
  savedPartial:select?.value==='2' && select.selectedOptions.length===1 && norm(select.selectedOptions[0])==='Moderate' && !select.disabled && ratings.length===8 && ratings.filter(n=>n.value==='0').length===7 && norm(card).includes('11/100') && norm(card).includes('Partial score') && norm(card).includes('1 of 8 criteria'),
  truthfulStatus:lane.length===1 && (zero?lt.includes('The latest linked acquisition returned no crash records. Check its coverage state before reading that as zero crashes.') && lt.includes('1 acquisition'):lt.includes(issue) && lt.includes((older?'10 crash data requests':'1 crash data request')) && lt.includes('This request cannot establish how many crashes occurred.')),
  sourceDetails:!!l?.querySelector('details[open]') && norm(l.querySelector('details')).includes('At least one source signal is visible; review caveats before reuse.'),
  retainedCounts:older?t.includes('1 fatal crash') && t.includes('4 collisions mapped') && t.includes('5 crashes reported, 4 geocoded') && t.includes('2024') && t.includes('2025') && t.includes('Source ingest '+ready+'.') && t.includes('Synthetic completed '+kind+' '+label):zero?t.includes('This acquisition stored no collisions.') && t.includes('0 crashes reported, 0 geocoded') && t.includes('Source ingest '+ready+'.'):t.includes('No completed crash data is available. Crash totals are unknown.'),
  disclosures:t.includes(informed) && (older || zero?t.includes('not modeled estimates') && t.includes('Missing serious-injury counts are not zero.') && t.includes('so nobody is counted by role here') && t.includes('source supplied no exact publication cutoff') && (!older || t.includes('1 of the 5 reported crashes') && t.includes('1 of these collisions carry no casualty count')):true),
  noFalseZero:older?t.includes(issue+' These records come from the last completed request.') && !/0 fatal|0 serious|0 people|0 collisions|No crash records are linked/.test(t):zero?!t.includes('Crash totals are unknown.') && t.includes('This acquisition stored no collisions.'):t.includes(issue+' No completed crash data is available. Crash totals are unknown.') && !/0 crashes|0 fatal|0 collisions|stored no collisions|No crash records are linked/.test(t),
  projectLinks:links.length>=1 && links.every(n=>n.getAttribute('href')==='/safety?projectId='+p) && (kind!=='failed-only' || !!li?.querySelector('a[href="/safety?projectId='+p+'"]'))};
 return flags;
}
async function visit(ctx,s,f,v,report,state,width){
 const {page}=ctx;await page.setViewport({width,height:width===390?900:1000});
 await ctx.go('/projects');await switchTo(ctx,f.w,f.name,state);await page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(page,350);
 await realLink(ctx,'a.module-record-row[href="/projects/'+v.p+'"]','/projects/'+v.p,v.project);
 // Leave A active while viewing F's project, proving the route follows the project.
 await switchTo(ctx,s.w,ctx.inputs.organization,state);await page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(page,350);
 const row={case:v.kind,width,realNavigation:true},start={posts:state.posts,cookies:state.cookies};report.visits.push(row);
 const marked=await page.$eval('main',main=>{
  const norm=n=>n?.textContent.replace(/\s+/g,' ').trim();
  const a=[...main.querySelectorAll('article')].filter(n=>norm(n.querySelector('h2'))==='This project in the regional plan');
  const b=[...main.querySelectorAll('article.module-record-row')].filter(n=>norm(n.querySelector('.module-record-stamp'))==='Safety evidence');
  if(a.length!==1 || b.length!==1)return false;a[0].setAttribute('data-private-crash-region','yes');b[0].setAttribute('data-private-crash-lane','yes');return true;
 });need(marked,'scoped region and safety lane');
 const region='[data-private-crash-region="yes"]',lane='[data-private-crash-lane="yes"]';
 const toggle=await page.$(region+' button[aria-expanded="false"]');need(toggle && await toggle.evaluate(n=>n.innerText.trim()==='Priority scoring and evidence'),'score toggle');await press(ctx,toggle);
 const summary=await page.$(lane+' details:not([open]) > summary');need(summary,'source disclosure closed');await press(ctx,summary);
 row.disclosureControls=await disclosureControls(summary);need(row.disclosureControls,'restored disclosure');
 const params={kind:v.kind,p:v.p,cycle:v.cycle,ready:v.ready??null,label:s.label};
 const inspected=await page.$eval('main',inspect,params);
 Object.assign(row,inspected);
 const semantic=await semanticControls(ctx,params);
 need(semantic,'semantic mutation controls');
 const tagged=await page.$eval(region,n=>{
  const li=[...n.querySelectorAll('li')].filter(x=>x.querySelector('select[aria-label="Rate: Improves safety"]'));
  if(li.length!==1)return false;li[0].setAttribute('data-private-crash-safety','yes');const e=li[0].querySelector('div.min-w-0 > div');if(!e)return false;e.setAttribute('data-private-crash-evidence','yes');return true;
 });need(tagged,'safety criterion target');
 const safety='[data-private-crash-safety="yes"]';
 const texts=await keyText(ctx,region+' .module-record-row h3,'+region+' button[aria-expanded],'+region+' .module-record-row > .mt-3 > div > p,'+safety+' p,'+lane+' p,'+lane+' summary');
 const rating=await page.$(safety+' select[aria-label="Rate: Improves safety"]');await rating.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await rating.focus();
 need(await rating.evaluate(n=>{const b=n.getBoundingClientRect(),style=getComputedStyle(n);return document.activeElement===n && n.value==='2' && n.selectedOptions[0]?.textContent.trim()==='Moderate' && n.checkVisibility({visibilityProperty:true,opacityProperty:true}) && parseFloat(style.fontSize)>0 && b.width>=80 && b.height>=24 && b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),'visible saved safety rating');
 if(!texts.ok)row.unreadable=texts.failures;row.textFits=texts.ok;row.keyTexts=texts.count;row.domControls=await domControls(ctx,region+' .module-record-row h3',v.cycle);
 row.noOverflow=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1);
 // Focus project-scoped links without opening the map or acquiring new data.
 const target=await page.$(lane+' a[href="/safety?projectId='+v.p+'"]');await target.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await target.focus();
 need(await target.evaluate(n=>document.activeElement===n && n.getAttribute('href').startsWith('/safety?projectId=')),'scoped safety link focus');
 for(const [phase,selector] of [['source',lane+' details[open]'],['rating',safety+' select[aria-label="Rate: Improves safety"]'],['evidence','[data-private-crash-evidence] > p']])await screen(ctx,report,width,v.kind+'-'+phase,selector);
 await press(ctx,summary,'Space');need(await summary.evaluate(n=>!n.parentElement.open && document.activeElement===n),'source keyboard close');
 await press(ctx,toggle,'Space');need(await toggle.evaluate(n=>n.getAttribute('aria-expanded')==='false' && document.activeElement===n),'score keyboard close');row.keyboard=true;
 const end=await active(page);Object.assign(row,{cookieStable:end.value===s.w,shellStable:end.label===ctx.inputs.organization,noSelectionWrite:state.posts===start.posts && state.cookies===start.cookies,noUnexpectedWrite:state.bad===0});
 flagCheck(row);row.controls=flagControls(row);row.semanticControls=semantic;
 await page.$eval('main',n=>{for(const el of n.querySelectorAll('[data-private-crash-region],[data-private-crash-lane],[data-private-crash-safety],[data-private-crash-evidence]'))for(const a of ['data-private-crash-region','data-private-crash-lane','data-private-crash-safety','data-private-crash-evidence'])el.removeAttribute(a);});
}
// The mutation probe embeds the same static inspector below.
// No page eval, response interception or text replacement on live nodes.
async function semanticControls(ctx,params){
 // This helper is generated below as literal JavaScript containing inspect's body.
 return semanticProbe(ctx,params);
}

async function semanticProbe(ctx,params){return ctx.page.$eval('main',(main,params)=>{
function inspect(root,{kind,p,cycle,ready,label}){
 const norm=n=>n?.textContent.replace(/\s+/g,' ').trim()||'';
 const regional=[...root.querySelectorAll('article')].filter(a=>norm(a.querySelector('h2'))==='This project in the regional plan');
 const region=regional[0],cards=[...(region?.querySelectorAll('.module-record-list > .module-record-row')||[])],card=cards[0];
 const safety=[...(card?.querySelectorAll('li')||[])].filter(n=>norm(n.querySelector('p')).startsWith('Improves safety'));
 const li=safety[0],evidence=li?.querySelector('div.min-w-0 > div'),t=norm(evidence);
 const select=li?.querySelector('select[aria-label="Rate: Improves safety"]');
 const ratings=[...(card?.querySelectorAll('select[aria-label^="Rate: "]')||[])];
 const lane=[...root.querySelectorAll('article.module-record-row')].filter(n=>norm(n.querySelector('.module-record-stamp'))==='Safety evidence');
 const l=lane[0],lt=norm(l),older=kind.startsWith('older-'),zero=kind==='completed-zero';
 const issue=kind==='older-pending'?'The latest crash data request is waiting to start.':'The latest crash data request failed.';
 const links=[...root.querySelectorAll('a[href]')].filter(n=>new URL(n.href,location.origin).pathname==='/safety');
 const informed='Crash records from the study area inform this rating. They do not set it. OpenPlan will not derive a priority score from them.';
 const flags={cycleIdentity:regional.length===1 && cards.length===1 && norm(card.querySelector('h3'))===cycle,
  savedPartial:select?.value==='2' && select.selectedOptions.length===1 && norm(select.selectedOptions[0])==='Moderate' && !select.disabled && ratings.length===8 && ratings.filter(n=>n.value==='0').length===7 && norm(card).includes('11/100') && norm(card).includes('Partial score') && norm(card).includes('1 of 8 criteria'),
  truthfulStatus:lane.length===1 && (zero?lt.includes('The latest linked acquisition returned no crash records. Check its coverage state before reading that as zero crashes.') && lt.includes('1 acquisition'):lt.includes(issue) && lt.includes((older?'10 crash data requests':'1 crash data request')) && lt.includes('This request cannot establish how many crashes occurred.')),
  sourceDetails:!!l?.querySelector('details[open]') && norm(l.querySelector('details')).includes('At least one source signal is visible; review caveats before reuse.'),
  retainedCounts:older?t.includes('1 fatal crash') && t.includes('4 collisions mapped') && t.includes('5 crashes reported, 4 geocoded') && t.includes('2024') && t.includes('2025') && t.includes('Source ingest '+ready+'.') && t.includes('Synthetic completed '+kind+' '+label):zero?t.includes('This acquisition stored no collisions.') && t.includes('0 crashes reported, 0 geocoded') && t.includes('Source ingest '+ready+'.'):t.includes('No completed crash data is available. Crash totals are unknown.'),
  disclosures:t.includes(informed) && (older || zero?t.includes('not modeled estimates') && t.includes('Missing serious-injury counts are not zero.') && t.includes('so nobody is counted by role here') && t.includes('source supplied no exact publication cutoff') && (!older || t.includes('1 of the 5 reported crashes') && t.includes('1 of these collisions carry no casualty count')):true),
  noFalseZero:older?t.includes(issue+' These records come from the last completed request.') && !/0 fatal|0 serious|0 people|0 collisions|No crash records are linked/.test(t):zero?!t.includes('Crash totals are unknown.') && t.includes('This acquisition stored no collisions.'):t.includes(issue+' No completed crash data is available. Crash totals are unknown.') && !/0 crashes|0 fatal|0 collisions|stored no collisions|No crash records are linked/.test(t),
  projectLinks:links.length>=1 && links.every(n=>n.getAttribute('href')==='/safety?projectId='+p) && (kind!=='failed-only' || !!li?.querySelector('a[href="/safety?projectId='+p+'"]'))};
 return flags;
}

 const all=v=>Object.values(inspect(v,params)).every(x=>x===true),copy=()=>{const n=main.cloneNode(true),src=main.querySelectorAll('select'),dst=n.querySelectorAll('select');dst.forEach((el,i)=>el.value=src[i].value);return n;};
 if(!all(main))return false;const good=copy();good.setAttribute('data-note','harmless');if(!all(good))return false;
 const changed=copy(),select=changed.querySelector('select[aria-label="Rate: Improves safety"]');if(!select)return false;select.value='3';if(inspect(changed,params).savedPartial)return false;
 const wrong=copy(),p=[...wrong.querySelectorAll('p')].find(n=>n.textContent.includes(params.kind==='completed-zero'?'This acquisition stored no collisions.':params.kind==='failed-only'?'Crash totals are unknown.':'4 collisions mapped'));
 if(!p)return false;p.textContent='0 collisions mapped';if(inspect(wrong,params).retainedCounts)return false;
 const link=copy();for(const a of link.querySelectorAll('a[href^="/safety"]'))a.setAttribute('href','/safety');if(inspect(link,params).projectLinks)return false;
 const details=copy(),d=[...details.querySelectorAll('article.module-record-row')].find(n=>n.querySelector('.module-record-stamp')?.textContent.trim()==='Safety evidence')?.querySelector('details');if(!d)return false;d.open=false;if(inspect(details,params).sourceDetails)return false;
 return all(main);
},params);}

function embeddedRead(req) {
 const u=new URL(req.url());
 return u.protocol==='data:' && u.origin==='null' && req.method()==='GET' &&
  req.resourceType()==='image' && req.redirectChain().length===0;
}
function embeddedControls() {
 const sample={url:()=>'data:image/gif;base64,R0lGODlhAQABAIAAAA==',method:()=>'GET',resourceType:()=>'image',redirectChain:()=>[]};
 const refused=[{method:()=>'POST'},{resourceType:()=>'fetch'},{redirectChain:()=>[{}]},{url:()=>'https://example.invalid/image'},{url:()=>'blob:http://localhost/image'},{url:()=>'http://127.0.0.1:54321/'},{resourceType:()=>'document'}];
 need(embeddedRead(sample) && embeddedRead({...sample,url:()=>'data:,'}) && refused.every(item=>!embeddedRead({...sample,...item})),'image request controls');
 return {allowed:2,rejected:refused.length};
}
async function disclosureControls(summary){
 await summary.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
 const original=await summary.evaluate(n=>[n.firstChild.textContent,n.querySelector('span.sr-only').textContent]);
 const set=(label,suffix)=>summary.evaluate((n,[a,b])=>{n.firstChild.textContent=a;n.querySelector('span.sr-only').textContent=b;},[label,suffix]);
 try{
  need(await summary.evaluate(fits)===true,'visible disclosure and suffix');
  await set(original[0],original[1]+' ');
  need(await summary.evaluate(fits)===true,'harmless suffix space');
  await set(original[0],' for Another lane');
  need((await summary.evaluate(fits)).reason==='summary-suffix','foreign disclosure label');
  await set(' ',original[1]);
  need((await summary.evaluate(fits)).reason==='summary-suffix','blank visible label');
 }finally{await set(...original);}
 return await summary.evaluate(fits)===true;
}
async function exercise(ctx,pins,gate){
 const s=bound(ctx,pins,gate),p=prerequisite(s,ctx,pins),{page,out,observations:obs}=ctx,file=path.join(out,'pages/report-crash.json');
 const initial=await active(page),viewport=page.viewport();need(initial.value===s.w && initial.label===ctx.inputs.organization && !fs.existsSync(file),'A handoff');
 const report={schema:'private.report-crash.v1',acceptanceClaim:false,status:'incomplete',stage:'seed',pins:{app:APP,operator:pins.operator,buildId:pins.buildId,label:s.label,projectSha256:sha(s.p),workspaceSha256:sha(s.w),actorSha256:sha(s.actor)},
  sourceSha256:sha(normalized(fs.readFileSync(__filename))),regionSha256:p.digest,existingSha256:p.before,schemaSha256:p.schema,fixtureChoice:'fresh-F-only',fixture:null,visits:[],images:[],policyReports:[],noticeControls:Notices.controls(),imageControls:embeddedControls(),embeddedImages:0,restored:false,preserved:false,
  blind:['Synthetic Linux fixture reads only. No hosted, human, scientific, nationwide or actual acquisition claim.',
   'Privileged setup writes synthetic database records. No acquisition service, provider or live write-RLS test.',
   'Saved partial ratings are fixture data, not a demonstrated user-save workflow. No source-count failure injection.',
   'Prior phase must pass unchanged before F exists. The lead owns split-phase orchestration and sealed grants.',
   'Character midpoint and cropped-image checks require visual review. No screen-reader or contrast claim.',
   'Signatures exclude Storage bytes, unrelated non-workspace rows and Auth session internals. Synthetic ingest UUIDs appear in private crops.']};
 const state={switching:false,switches:0,posts:0,cookies:0,bad:0,console:0,http:0,failed:0};let f=null,failed=false;
 const request=req=>{try{const u=new URL(req.url()),m=req.method();if(u.origin!==ORIGIN){
    if(embeddedRead(req)){report.embeddedImages++;return;}
    report.nonWeb??=[];
    if(report.nonWeb.length<6)report.nonWeb.push({data:u.protocol==='data:',auth:u.origin==='http://127.0.0.1:54321',type:req.resourceType(),read:m==='GET',inlineImage:/^data:image\/(?:png|svg\+xml)[,;]/i.test(u.href),redirect:req.redirectChain().length>0});
    state.bad++;return;
  }if(m==='POST' && u.href===ORIGIN+'/api/workspaces/active' && req.redirectChain().length===0){state.posts++;if(!state.switching)state.bad++;}
  else if(!['GET','HEAD'].includes(m) && !Notices.record(req,report,[s.p,p.previousProject,...(f?.variants.map(v=>v.p)||[])])){
   const refusal=report.refused?.at(-1);
   if(refusal?.policy)try{
    const b=JSON.parse(req.postData())['csp-report'],d=new URL(b['document-uri']);
    const known=[s.p,p.previousProject,...(f?.variants.map(v=>v.p)||[])].filter(Boolean);
    report.noticeIssue={known:known.some(id=>d.pathname==='/projects/'+id),overview:d.searchParams.get('tab')==='overview',tab:d.searchParams.has('tab'),list:d.pathname==='/projects',otherParams:[...d.searchParams.keys()].length,local:d.origin===ORIGIN,script:b['effective-directive']==='script-src',report:b.disposition==='report',eval:b['blocked-uri']==='eval'};
   }catch{report.noticeIssue={unreadable:true};}
   state.bad++;
  }}catch{state.bad++;}};
 const response=res=>{if(new RegExp('(?:^|[\\n,]\\s*)'+COOKIE+'=').test(res.headers()['set-cookie']||''))state.cookies++;if(res.status()>=400)state.http++;};
 const message=msg=>{if(['error','warning','warn'].includes(msg.type()))state.console++;},error=()=>state.console++,requestFailed=()=>state.failed++;
 const listeners=[['request',request],['response',response],['console',message],['pageerror',error],['requestfailed',requestFailed]];
 const save=()=>{need(Buffer.byteLength(JSON.stringify(report))<=96000,'bounded JSON');fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');ctx.checkpoint('Crash supplement checkpoint');};
 fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});for(const [event,fn] of listeners)page.on(event,fn);
 try{
  await ctx.step('report-crash-seed',async()=>{f=seed(s,p);report.fixture={workspaceSha256:sha(f.w),immutableSha256:f.immutable,variants:f.variants.map(v=>({case:v.kind,projectSha256:sha(v.p),cycleSha256:sha(v.c),linkSha256:sha(v.l),readySha256:v.ready?sha(v.ready):null,requests:v.requests.length}))};
   await page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(page,350);save();});
  for(const width of [1440,390])for(const v of f.variants){report.stage=v.kind+'-'+width;await ctx.step('report-crash-'+v.kind+'-'+width,async()=>{await visit(ctx,s,f,v,report,state,width);save();});}
  need(report.visits.length===8 && report.images.length===24,'completed matrix');
 }catch(err){failed=true;report.failure={reason:/^Crash supplement: [A-Za-z0-9 -]{1,110}$/.test(err.message)?err.message:'Crash supplement stopped',frames:(String(err.stack||'').match(/report-crash\.cjs:\d+:\d+/g)||[]).slice(0,4)};}
 finally{
  try{await page.setViewport({width:1440,height:1000});await switchTo(ctx,s.w,ctx.inputs.organization,state);await ctx.go('/projects');
   const end=await active(page);report.restored=end.value===s.w && end.label===ctx.inputs.organization;
   report.preserved=s.sql(p.protectedSql+';')===p.before && s.sql(SCHEMA_SQL+';')===p.schema && !!f && s.sql(f.immutableSql+';')===f.immutable;
   bound(ctx,pins,gate);await page.setViewport(viewport);need(report.restored && report.preserved && state.bad===0 && state.console===0 && state.http===0 && state.failed===0,'final custody and browser findings');
   if(!failed)need(state.switches===16 && state.posts===16 && state.cookies===16,'exact selector writes');
  }catch{failed=true;}
  for(const [event,fn] of listeners)page.off(event,fn);
  Object.assign(report,{switches:state.switches,selectionPosts:state.posts,activeCookieWrites:state.cookies,unexpectedWrites:state.bad,consoleErrors:state.console,httpErrors:state.http,requestFailures:state.failed,status:failed?'failed':'observations-recorded'});
  if(!failed)report.stage='checked';save();obs.reportCrash={file:'pages/report-crash.json',status:report.status,visits:report.visits.length,acceptanceClaim:false};
 }
 need(!failed,'failed inspect bounded crash evidence');return report;
}
module.exports={exercise};
