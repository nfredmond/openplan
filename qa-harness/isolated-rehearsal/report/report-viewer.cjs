'use strict';
// Runs only after the owner exercise in the same disposable CI stack.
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
const need = (value, reason) => {if (!value) throw Error('Viewer supplement: '+reason);};
const normalized = bytes => bytes.toString('utf8').replace(/\r\n?/g,'\n');
const VIEW = ['regionalIdentity','savedRating','savedCost','readOnly','readControls','readableEvidence','keyboardEvidence','projectLink','scope','onlyTarget','otherDataAbsent','noCreator','figuresScoped','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite','noOverflow'];
const DETAIL = ['cardIdentity','cardVisible','cardKeyboard','loadedRoute','loadedTitle','savedMetadata','savedEvidence','tabs','packetEvidence','compositionEvidence','historyEvidence','detailsAcrossTabs','noEditAcrossTabs','readableEvidence','noOverflow','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite','registryRestored','roleStable','detailControls'];
const DENIED = ['freshServer','denied','noRecords','noCounters','noCreator','otherDataAbsent','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite','noOverflow'];
function run(command,args,cwd,input) {
  try {return execFileSync(command,args,{cwd,input,encoding:'utf8',timeout:45000,stdio:['pipe','pipe','pipe']}).trim();}
  catch {throw Error('Viewer supplement: bounded local command failed');}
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
  for (const name of ['report-browser.cjs','report-steps.cjs','safeguards.cjs','review-pin.cjs','review-nav.cjs','review-history.cjs','report-workspaces.cjs','report-viewer.cjs','report-viewer.py']) {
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
function fixture(s) {
  const [w,p,r,cycleId,linkId]=Array.from({length:5},()=>crypto.randomUUID()), cycle='Transit district regional plan '+s.label, name='Reports '+s.label+' viewer fixture', slug='report-viewer-'+s.label;
  const project='Synthetic viewer '+s.label+' project', title=project+' report';
  need(new Set([w,p,r,cycleId,linkId,s.w,s.p,s.r,s.b,s.actor,s.second,s.queue.workspace,s.queue.project]).size===13,'fresh fixture identifiers');
  need(s.sql(`select count(*) from public.workspaces where id=${q(w)} or name=${q(name)} or slug=${q(slug)};`)==='0','fresh C');
  need(s.sql('select (select count(*) from public.rtp_cycles),(select count(*) from public.project_rtp_cycle_links);')==='0|0','initial empty plan catalog');
  const guard=`if (${s.protectedSql})<>${q(s.before)} or (select count(*) from (${s.identity}) a)<>1 or (select count(*) from (${s.queueIdentity}) a)<>1 then raise exception 'synthetic identity changed'; end if;`;
  s.sql(`begin; set local statement_timeout='20s'; set local lock_timeout='3s'; do $g$ begin ${guard} end $g$;
    insert into public.workspaces(id,name,slug,created_at) select ${q(w)},${q(name)},${q(slug)},created_at-interval '2 seconds' from public.workspaces where id=${q(s.w)};
    insert into public.workspace_members(workspace_id,user_id,role) values (${q(w)},${q(s.second)},'owner'),(${q(w)},${q(s.actor)},'viewer');
    insert into public.projects(id,workspace_id,name,summary,created_by) values (${q(p)},${q(w)},${q(project)},'Disposable viewer fixture. No agency, funding or scientific claim.',${q(s.second)});
    insert into public.reports(id,workspace_id,project_id,title,report_type,created_by,metadata_json) values
      (${q(r)},${q(w)},${q(p)},${q(title)},'project_status',${q(s.second)},jsonb_build_object('syntheticReportViewer',${q(s.label)}));
    insert into public.rtp_cycles(id,workspace_id,title,status,geography_label,horizon_start_year,horizon_end_year,created_by) values
      (${q(cycleId)},${q(w)},${q(cycle)},'draft','Synthetic transit district',2026,2050,${q(s.second)});
    insert into public.project_rtp_cycle_links(id,workspace_id,project_id,rtp_cycle_id,portfolio_role,priority_rationale,priority_scores,estimated_cost,cost_basis_year,created_by) values
      (${q(linkId)},${q(w)},${q(p)},${q(cycleId)},'illustrative','Review a proposed crossing at the transit stop.',jsonb_build_object('safety',2),1200000,2026,${q(s.second)});
    do $g$ begin ${guard} end $g$; commit;`);
  const immutableSql=snapshot(s.names,[w],[s.actor,s.second],{w,actor:s.actor}), immutable=s.sql(immutableSql+';');
  const proof=(revoked=false)=>`select (select count(*) from public.workspace_members where workspace_id=${q(w)}),
    (select count(*) from public.workspace_members where workspace_id=${q(w)} and user_id=${q(s.second)} and role='owner'),
    (select count(*) from public.workspace_members where workspace_id=${q(w)} and user_id=${q(s.actor)} and role='viewer'),
    (select count(*) from public.projects where workspace_id=${q(w)} and id=${q(p)} and created_by=${q(s.second)} and name=${q(project)}),
    (select count(*) from public.reports where workspace_id=${q(w)} and id=${q(r)} and project_id=${q(p)} and created_by=${q(s.second)} and title=${q(title)} and status='draft');`;
  need(HEX.test(immutable) && s.sql(proof())==='2|1|1|1|1' && s.sql(s.protectedSql+';')===s.before,'seed proof');
  return {w,p,r,name,slug,project,title,cycle,cycleId,linkId,immutableSql,immutable,proof};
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
async function link(ctx,selector,route,label) {
  const links=await ctx.page.$$(selector), matches=[];
  for(const el of links) if(await el.evaluate((n,s)=>n.innerText.trim()===s,label)) matches.push(el);
  need(matches.length===1,'unique real link');const el=matches[0];
  await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  need(await el.evaluate(n=>{const b=n.getBoundingClientRect();return n.checkVisibility({visibilityProperty:true,opacityProperty:true}) && b.width>0 && b.height>0 && b.top>=0 && b.bottom<=innerHeight && b.left>=0 && b.right<=innerWidth && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),'visible link hit test');
  await el.focus();await ctx.page.keyboard.press('Enter');
  await ctx.page.waitForFunction(r=>location.pathname+location.search===r,{timeout:30000},route);
  await ctx.B.settle(ctx.page,400);
}
async function projectPage(ctx,s,f,state,width) {
  // Selector and registry links are exercised at the width under test.
  await ctx.page.setViewport({width,height:width===390?900:1000});
  await switchTo(ctx,f.w,f.name,state);
  await ctx.go('/projects');
  await ctx.page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(ctx.page,350);
  await ctx.go('/projects/'+f.p+'?tab=overview');
  need(await ctx.page.$eval('main',(n,name)=>n.innerText.includes(name),f.project),'C project through real registry');
  await switchTo(ctx,s.w,ctx.inputs.organization,state);
  const current=await active(ctx.page);need(current.value===s.w && current.label===ctx.inputs.organization,'A remains selected');
}
function flags(row,keys) {for(const key of keys) need(row[key]===true,'visit '+key);}
function controls(row,keys) {
  flags({...row,annotation:'harmless'},keys);
  for(const key of keys) {let reason='';try {flags({...row,[key]:false},keys);} catch(e){reason=e.message;} need(reason==='Viewer supplement: visit '+key,'targeted control '+key);}
  return keys.length+1;
}
async function image(ctx,report,row,phase) {
  const {page,out}=ctx,subject=await page.$('main');need(subject,'main capture');
  need(await subject.evaluate(n=>!/@|\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b|\beyJ[A-Za-z0-9_-]+\./i.test(n.innerText)),'capture privacy');
  const box=await subject.boundingBox(), header=await page.$('.op-cart-hdr'), hb=header?await header.boundingBox():null, view=page.viewport();
  need(box,'capture bounds');const x=Math.max(0,Math.ceil(box.x)), y=Math.max(0,Math.ceil(box.y),Math.ceil(hb?hb.y+hb.height:0));
  const width=Math.floor(Math.min(box.x+box.width,view.width)-x),height=Math.floor(Math.min(box.y+box.height,view.height)-y);
  need(width>=100 && height>=80,'visible crop');
  const file=`screens/report-viewer-${row.case}-${row.width}-${phase}.png`,target=path.join(out,file);need(!fs.existsSync(target),'fresh image');
  const data=await page.screenshot({path:target,clip:{x,y,width,height},captureBeyondViewport:false});need(data.length<=4*1024*1024,'bounded image');
  report.images.push({file,case:row.case,viewportWidth:row.width,phase,width,height,sha256:sha(data)});
}
function mark(state) {return {posts:state.posts,cookies:state.cookies,bad:state.bad};}
async function stable(ctx,state,start,row) {
  const end=await active(ctx.page);
  Object.assign(row,{cookieStable:end.value===ctx.ids.workspaceId,shellStable:end.label===ctx.inputs.organization,
    noSelectionWrite:state.posts===start.posts && state.cookies===start.cookies,noUnexpectedWrite:state.bad===start.bad && state.bad===0});
}
async function regionViewer(ctx,f,report,row) {
  const {page}=ctx;
  const root='article[data-private-rtp-viewer="yes"]';
  const found=await page.$eval('main',(n,t)=>{
    const articles=[...n.querySelectorAll('article')].filter(a=>a.querySelector('h2')?.textContent.trim()==='This project in the regional plan');
    if(articles.length!==1 || !articles[0].textContent.includes(t)) return false;
    articles[0].setAttribute('data-private-rtp-viewer','yes');
    return true;
  },f.cycle);
  need(found,'viewer regional plan');
  const toggles=await page.$$(root+' button[aria-expanded="false"]');
  need(toggles.length===1 && await toggles[0].evaluate(n=>n.innerText.trim()==='Priority scoring and evidence'),'scoring disclosure');
  const toggle=toggles[0];
  await toggle.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  await toggle.focus();
  need(await toggle.evaluate(n=>{const b=n.getBoundingClientRect();return document.activeElement===n && n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));}),'disclosure keyboard focus');
  await page.keyboard.press('Enter');await ctx.B.settle(page,150);
  const observed=await page.$eval(root,(n,{title,project})=>{
    function inspect(section){
      const norm=n=>n?.textContent.replace(/\s+/g,' ').trim()||'';
      const cards=[...section.querySelectorAll('.module-record-list > .module-record-row')],c=cards[0],txt=norm(c);
      const heading=norm(c?.querySelector('h3')), safety=[...(c?.querySelectorAll('li')||[])].filter(el=>norm(el).includes('Improves safety'));
      const cost=[...(c?.querySelectorAll('span')||[])].find(v=>norm(v).startsWith('$1,200,000 in 2026 dollars'));
      const role=norm(section).includes('Changing them requires plan editing access') &&
        norm(section).includes('Each count covers regional transportation plan cycles for this project.') &&
        !/attach the project/i.test(norm(section));
      const buttons=[...section.querySelectorAll('button')];
      const readOnly=role && buttons.length===1 && norm(buttons[0])==='Priority scoring and evidence' && buttons[0].getAttribute('aria-expanded')==='true' &&
        !section.querySelector('form,input,select,textarea,[role="textbox"],[contenteditable="true"]');
      const safetyLinks=[...(safety[0]?.querySelectorAll('a')||[])].filter(a=>norm(a)==='Open Safety');
      const detail=safety.length===1 && norm(safety[0]).includes('Saved rating · Moderate') &&
        norm(safety[0]).includes('No crash records are linked to this project. The number of crashes is unknown.') &&
        norm(safety[0]).includes('with this project’s workspace selected.') &&
        safetyLinks.length===1 && safetyLinks[0].getAttribute('href')==='/safety?projectId='+project && txt.includes('No run cited') &&
        txt.includes('11/100 · Partial score') && txt.includes('Recorded ratings cover 1 of 8 criteria.') &&
        txt.includes('Unrated criteria remain unassessed and contribute no points.') && !/lower priority/i.test(txt) &&
        [...c.querySelectorAll('strong')].filter(n=>norm(n)==='29/100').length===1 &&
        [...c.querySelectorAll('strong')].filter(n=>norm(n)==='Unrated').length===3 && (txt.match(/No saved rating/g)||[]).length===7;
      return {regionalIdentity:cards.length===1 && heading===title && txt.includes('Illustrative') && txt.includes('Review a proposed crossing at the transit stop.') && txt.includes('2026–2050'),
        savedRating:detail, savedCost:!!cost, readOnly, safety:safety[0], cost};
    }
    const actual=inspect(n);
    const harmless=n.cloneNode(true);harmless.classList.add('probe-note');
    const wrong=n.cloneNode(true);wrong.append(document.createElement('select'));
    const bad=n.cloneNode(true);const line=[...bad.querySelectorAll('p')].find(k=>k.textContent.includes('Saved rating · Moderate'));
    if(line) line.textContent='No saved rating';
    const partial=n.cloneNode(true),unknown=n.cloneNode(true),foreign=n.cloneNode(true),wrongRole=n.cloneNode(true);
    const replaceText=(root,from,to)=>{
      const iter=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      for(let i=iter.nextNode();i;i=iter.nextNode())if(i.nodeValue.includes(from)){i.nodeValue=i.nodeValue.replace(from,to);return true;}
      return false;
    };
    const link=[...foreign.querySelectorAll('a')].find(a=>a.textContent.trim()==='Open Safety');
    link?.setAttribute('href','/safety');
    const controls=inspect(harmless).readOnly && inspect(harmless).savedRating && !inspect(wrong).readOnly && !inspect(bad).savedRating &&
      replaceText(partial,'Partial score','Lower priority') && !inspect(partial).savedRating &&
      replaceText(unknown,'The number of crashes is unknown.','Zero crashes.') && !inspect(unknown).savedRating &&
      !!link && !inspect(foreign).savedRating && replaceText(wrongRole,'Each count covers','Attach the project. Each count covers') && !inspect(wrongRole).readOnly;
    actual.safety?.setAttribute('data-private-safety','yes');
    actual.cost?.setAttribute('data-private-cost','yes');
    delete actual.safety;delete actual.cost;
    return {...actual,readControls:controls};
  },{title:f.cycle,project:f.p});
  Object.assign(row,observed);
  flags(row,['regionalIdentity','savedRating','savedCost','readOnly','readControls']);
  const tests=await require('./report-region.cjs').keyText(ctx,root+' .module-record-row h3,'+root+' .module-record-summary,'+
    root+' button[aria-expanded],'+root+' [data-private-safety] p,'+root+' [data-private-cost]');
  row.readableEvidence=tests.ok && tests.count>=7 && documentFits(await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]));
  function documentFits([w,v]) {return w<=v+1;}
  for(const [phase,target] of [['cycle','.module-record-row h3'],['rating','[data-private-safety]'],['cost','[data-private-cost]']]){
    await page.$eval(root+' '+target,n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    await image(ctx,report,row,phase);
  }
  await toggle.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));await toggle.focus();
  await page.keyboard.press('Space');await ctx.B.settle(page,150);
  row.keyboardEvidence=await toggle.evaluate(n=>document.activeElement===n && n.getAttribute('aria-expanded')==='false') &&
    await page.$eval(root,n=>!n.querySelector('form,input,select,textarea,[data-private-safety]'));
  await page.$eval(root,n=>{n.querySelector('[data-private-cost]')?.removeAttribute('data-private-cost');n.removeAttribute('data-private-rtp-viewer');});
}


// Open only the existing C report card. This adds reads, not fixtures or writes.
async function reportDetail(ctx,s,f,report,state,row) {
  const {page}=ctx, start=mark(state), detail={tabsObserved:[]}, target='/reports/'+f.r;
  const cards=await page.$$('main a.module-record-row'), matches=[];
  for(const card of cards) if(await card.evaluate((n,{target,p,title})=>{
    const u=new URL(n.href);
    return n.querySelector('h3.module-record-title')?.innerText.trim()===title && u.origin===location.origin &&
      u.pathname===target && [...u.searchParams].length===1 && u.searchParams.get('projectId')===p && u.hash==='#report-controls';
  },{target,p:f.p,title:f.title}))matches.push(card);
  detail.cardIdentity=cards.length===1 && matches.length===1;need(detail.cardIdentity,'detail unique identity card');
  const card=matches[0], href=await card.evaluate(n=>n.href), entry=new URL(href);
  await card.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  detail.cardVisible=await card.evaluate(n=>{
    const b=n.getBoundingClientRect();return n.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
      b.width>0 && b.height>0 && b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight &&
      n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
  });need(detail.cardVisible,'detail visible card');
  await card.focus();detail.cardKeyboard=await card.evaluate(n=>document.activeElement===n);need(detail.cardKeyboard,'detail card focus');
  await page.keyboard.press('Enter');
  await page.waitForFunction(h=>location.href===h,{timeout:30000},href);await ctx.B.settle(page,400);
  detail.loadedRoute=page.url()===href;
  detail.entry={pathSha256:sha(entry.pathname),projectSha256:sha(entry.searchParams.get('projectId')),fragment:entry.hash,activation:'Enter'};
  // A typed URL or hidden panel is not a tab visit. Validate each real href first.
  const inspect=async key=>page.$eval('main',(main,{key,title,project,workspace,p,r,excluded})=>{
    const norm=n=>n?.textContent.replace(/\s+/g,' ').trim()||'';
    const root=main.querySelector('h1')?.closest('section.module-page');
    if(!root)throw Error('Viewer supplement: detail report root');
    function read(n) {
      const all=selector=>[...n.querySelectorAll(selector)],one=selector=>{const v=all(selector);return v.length===1?v[0]:null;};
      const details=one('article[aria-label="Read-only report details"]'),saved=one('article[aria-label="Saved report evidence"]');
      const dd=id=>norm(details?.querySelector('#detail-'+id+' dd'));
      const metadata=!!details && norm(details).includes('This report is read-only for your account.') &&
        !details.querySelector('[role="alert"]') && dd('title')===title && dd('summary')==='No summary recorded.' && dd('status')==='Draft';
      const evidence=!!saved && norm(saved).includes('These selections reflect the latest saved report.') &&
        norm(saved.querySelector('[aria-label="Saved model citations"]')).includes('No model citations are available from the sources that loaded.') &&
        norm(saved.querySelector('[aria-label="Saved model citations"]')).includes('Use these model runs only for screening.') &&
        norm(saved.querySelector('[aria-label="Saved dual-model agreement"]')).includes('Agreement measures methodological sensitivity, not accuracy. The two model volumes are never averaged.') &&
        norm(saved.querySelector('[aria-label="Saved dual-model agreement"]')).includes('No comparison results are available from the sources that loaded.') &&
        norm(saved.querySelector('[aria-label="Saved dual-model agreement"]')).includes('No corridors are selected in the saved report.') &&
        norm(saved.querySelector('[aria-label="Saved orthophoto evidence"]')).includes('No orthophoto preview is selected in the saved report.') &&
        norm(saved.querySelector('[aria-label="Saved crash evidence"]')).includes('No crash acquisition is selected in the saved report.');
      const triggers=all('nav[aria-label="Report sections"] a[data-page-tab]');
      const tabStructure=triggers.length===3 && triggers.every((a,i)=>{
        const expected=['packet','evidence','history'][i],u=new URL(a.href);
        return norm(a)===['Packet','Evidence','History'][i] && a.dataset.pageTab===expected &&
          u.origin===location.origin && u.pathname==='/reports/'+r && u.hash==='' && [...u.searchParams].length===2 &&
          u.searchParams.get('projectId')===p && u.searchParams.get('tab')===expected &&
          (a.getAttribute('aria-current')==='page')===(expected===key) && a.dataset.state===(expected===key?'active':'inactive');
      });
      const open=one('[data-page-tab-panel="'+key+'"][data-page-tab-panel-state="open"]'),text=norm(open);
      const summary=label=>{const a=all('[data-page-tab-panel="packet"] .module-summary-card').filter(v=>norm(v.querySelector('.module-summary-label'))===label);return a.length===1?norm(a[0].querySelector('.module-summary-value')):null;};
      const content=key==='packet' ? summary('Project')===project && summary('Workspace')===workspace && summary('Linked runs')==='0' && summary('Generated')==='Not yet' && text.includes('Packet release review') :
        key==='evidence' ? text.includes('Packet sections') && text.includes('0/0 enabled') && text.includes('No linked runs') && text.includes('Generated artifacts') && text.includes('No artifacts yet') :
        text.includes('Audit trail') && text.includes('No linked model run') && text.includes('This packet does not cite a model run, so there is no run gate to list.');
      const editors=all('form,input,select,textarea,[role="textbox"],[contenteditable="true"],[contenteditable=""],dialog[open]');
      const writeControls=all('button,[role="button"],a[href]').some(a=> /^(?:save|edit|generate|regenerate|attach|remove|accept|reject|clear saved|review and save)\b/i.test(norm(a)) ||
        /\/api\/reports\/[^/]+\/(?:generate|sections|runs|narrative)/.test(a.getAttribute('href')||''));
      return {title:norm(one('h1'))===title,metadata,evidence,tabStructure,content,
        noEdits:editors.length===0 && !writeControls && !all('h2').some(h=>/^(Edit and generate|Edit report details)$/.test(norm(h))),
        otherDataAbsent:excluded.every(t=>!norm(n).includes(t))};
    }
    const observed=read(root),same=root.cloneNode(true);same.classList.add('private-harmless-note');
    const equal=a=>JSON.stringify(a)===JSON.stringify(observed);
    const controls=[equal(read(same))];
    const changed=(mutate,flag)=>{const clone=root.cloneNode(true);return mutate(clone) && read(clone)[flag]===false;};
    controls.push(changed(n=>{const h=n.querySelector('h1');if(!h)return false;h.textContent='Different report';return true;},'title'));
    controls.push(changed(n=>{const d=n.querySelector('#detail-status dd');if(!d)return false;d.textContent='Generated';return true;},'metadata'));
    controls.push(changed(n=>{const d=n.querySelector('#detail-title dd');if(!d)return false;d.textContent='Different report';return true;},'metadata'));
    controls.push(changed(n=>{const d=n.querySelector('#detail-summary dd');if(!d)return false;d.textContent='Different saved summary';return true;},'metadata'));
    controls.push(changed(n=>{const d=n.querySelector('[aria-label="Saved crash evidence"]');if(!d)return false;d.remove();return true;},'evidence'));
    controls.push(changed(n=>{const d=n.querySelector('[aria-label="Saved model citations"]');if(!d)return false;d.textContent='No evidence';return true;},'evidence'));
    controls.push(changed(n=>{const a=n.querySelector('a[data-page-tab="'+key+'"]');if(!a)return false;a.setAttribute('aria-current','false');return true;},'tabStructure'));
    controls.push(changed(n=>{n.append(document.createElement('input'));return true;},'noEdits'));
    controls.push(changed(n=>{const a=document.createElement('button');a.textContent='Generate PDF packet';n.append(a);return true;},'noEdits'));
    controls.push(changed(n=>{const d=n.querySelector('[data-page-tab-panel="'+key+'"]');if(!d)return false;d.replaceChildren();return true;},'content'));
    const panel=root.querySelector('[data-page-tab-panel="'+key+'"][data-page-tab-panel-state="open"]');
    return {...observed,visiblePanel:!!panel && getComputedStyle(panel).display!=='none' && !![...panel.querySelectorAll('h2')].find(h=>h.checkVisibility({visibilityProperty:true,opacityProperty:true})),
      visibleDetails:!!root.querySelector('[aria-label="Read-only report details"]')?.checkVisibility({visibilityProperty:true,opacityProperty:true}),
      visibleEvidence:!!root.querySelector('[aria-label="Saved report evidence"]')?.checkVisibility({visibilityProperty:true,opacityProperty:true}),
      domControls:controls.length===11 && controls.every(Boolean),domControlCount:controls.length,
      noOverflow:document.documentElement.scrollWidth<=innerWidth+1};
  },{key,title:f.title,project:f.project,workspace:f.name,p:f.p,r:f.r,excluded:report.excludedTitles});
  for(const [key,label] of [['packet','Packet'],['evidence','Evidence'],['history','History']]) {
    const selector='nav[aria-label="Report sections"] a[data-page-tab="'+key+'"]', links=await page.$$(selector);
    need(links.length===1,'detail unique visible tab');
    const route=await links[0].evaluate((n,{target,p})=>{const u=new URL(n.href);return u.origin===location.origin && u.pathname===target &&
      u.hash==='' && [...u.searchParams].length===2 && u.searchParams.get('projectId')===p && u.searchParams.get('tab')===n.dataset.pageTab?u.pathname+u.search:null;},{target,p:f.p});
    need(route,'detail scoped tab href');await link(ctx,selector,route,label);
    const observed=await inspect(key);
    for (const [field,value] of Object.entries(observed)) {
      need(field==='domControlCount'?value===11:value===true,'detail '+key+' '+field);
    }
    const u=new URL(page.url());need(u.origin===ORIGIN && u.pathname===target && u.searchParams.get('projectId')===f.p && u.searchParams.get('tab')===key && !u.hash,'detail loaded tab');
    observed.key=key;observed.pathSha256=sha(u.pathname);observed.projectSha256=sha(u.searchParams.get('projectId'));
    const panel='[data-page-tab-panel="'+key+'"][data-page-tab-panel-state="open"]';
    const readable=await require('./report-region.cjs').keyText(ctx,panel+' h2');
    observed.readableCount=readable.count;observed.readable=readable.ok && readable.count>0;
    if(key==='packet') {
      const savedText=await require('./report-region.cjs').keyText(ctx,'article[aria-label="Saved report evidence"] h2,article[aria-label="Saved report evidence"] h3,article[aria-label="Saved report evidence"] p');
      observed.readable=observed.readable && savedText.ok;
      observed.savedReadableCount=savedText.count;
      for(const [phase,selector] of [['detail-title','main h1'],['detail-metadata','article[aria-label="Read-only report details"]'],['detail-saved-evidence','article[aria-label="Saved report evidence"] [aria-label="Saved model citations"]'],['detail-saved-agreement','article[aria-label="Saved report evidence"] [aria-label="Saved dual-model agreement"]'],['detail-saved-crash','article[aria-label="Saved report evidence"] [aria-label="Saved crash evidence"]']]) {
        const text=await require('./report-region.cjs').keyText(ctx,selector+(phase==='detail-metadata'?' dd':phase.startsWith('detail-saved-')?' p':''));
        observed.readable=observed.readable && text.ok;
        await page.$eval(selector,n=>n.scrollIntoView({block:'center',behavior:'instant'}));await image(ctx,report,row,phase);
      }
    }
    await page.$eval(panel+' h2',n=>n.scrollIntoView({block:'center',behavior:'instant'}));await image(ctx,report,row,'detail-'+key);
    await stable(ctx,state,start,observed);detail.tabsObserved.push(observed);
    need(s.sql(f.proof())==='2|1|1|1|1' && s.sql(s.protectedSql+';')===s.before && s.sql(f.immutableSql+';')===f.immutable,'detail read preserves roles and rows');
  }
  const tabs=detail.tabsObserved;
  Object.assign(detail,{loadedTitle:tabs.every(t=>t.title),savedMetadata:tabs.every(t=>t.metadata),savedEvidence:tabs.every(t=>t.evidence),tabs:tabs.every(t=>t.tabStructure && t.visiblePanel),
    packetEvidence:tabs[0].content,compositionEvidence:tabs[1].content,historyEvidence:tabs[2].content,
    detailsAcrossTabs:tabs.every(t=>t.visibleDetails && t.visibleEvidence),noEditAcrossTabs:tabs.every(t=>t.noEdits),
    readableEvidence:tabs.every(t=>t.readable),noOverflow:tabs.every(t=>t.noOverflow),detailControls:tabs.every(t=>t.domControls)});
  // The breadcrumb returns to the active workspace's catalog. Use the real
  // Packet > Open project > Reports for this project path to restore C's list.
  const packet=await page.$('nav[aria-label="Report sections"] a[data-page-tab="packet"]');need(packet,'detail return Packet link');
  const packetRoute=await packet.evaluate(n=>{const u=new URL(n.href);return u.pathname+u.search;});
  await link(ctx,'nav[aria-label="Report sections"] a[data-page-tab="packet"]',packetRoute,'Packet');
  await link(ctx,'[data-page-tab-panel="packet"] a[href="/projects/'+f.p+'"]','/projects/'+f.p,'Open project');
  const registry='/reports?projectId='+f.p;
  await link(ctx,'nav[aria-label="Related work"] a[href="'+registry+'"]',registry,'Reports for this project');
  detail.registryRestored=await page.$eval('main',(n,{title,name,r,p})=>{
    const cards=[...n.querySelectorAll('a.module-record-row')];if(cards.length!==1)return false;const u=new URL(cards[0].href);
    return n.querySelector('h1')?.innerText.trim()==='Reports' && n.innerText.includes('Project reports in '+name+'. Your active workspace stays the same.') &&
      cards[0].querySelector('h3.module-record-title')?.innerText.trim()===title && u.pathname==='/reports/'+r && u.searchParams.get('projectId')===p;
  },{title:f.title,name:f.name,r:f.r,p:f.p});
  detail.returnNavigation='real Packet link, Open project link, scoped Reports link';
  await stable(ctx,state,start,detail);
  detail.cookieStable=detail.cookieStable && tabs.every(t=>t.cookieStable);detail.shellStable=detail.shellStable && tabs.every(t=>t.shellStable);
  detail.noSelectionWrite=detail.noSelectionWrite && tabs.every(t=>t.noSelectionWrite);detail.noUnexpectedWrite=detail.noUnexpectedWrite && tabs.every(t=>t.noUnexpectedWrite);
  detail.roleStable=s.sql(f.proof())==='2|1|1|1|1';flags(detail,DETAIL);detail.controls=controls(detail,DETAIL);row.detail=detail;
}

async function viewer(ctx,s,f,report,state,width) {
  need(s.sql(f.proof())==='2|1|1|1|1','viewer role');
  await projectPage(ctx,s,f,state,width);
  const row={case:'viewer',width},start=mark(state),route='/reports?projectId='+f.p;
  await image(ctx,report,row,'project');
  await regionViewer(ctx,f,report,row);
  await link(ctx,'nav[aria-label="Related work"] a[href="'+route+'"]',route,'Reports for this project');row.projectLink=true;
  Object.assign(row,await ctx.page.$eval('main',(n,{p,r,name,title,excluded})=>{
    const cards=[...n.querySelectorAll('a.module-record-row')].filter(a=>a.querySelector('h3.module-record-title'));
    const ids=[...new Set([...n.querySelectorAll('a[href]')].map(a=>new URL(a.href)).filter(u=>/^\/reports\/[a-f0-9-]{36}$/.test(u.pathname)).map(u=>u.pathname.slice(9)))];
    const figures=[...n.querySelectorAll('dl[aria-label="Report figures"] [data-figure]')].map(e=>e.innerText.trim());
    return {scope:n.querySelector('h1')?.innerText.trim()==='Reports' && n.innerText.includes('Project reports in '+name+'. Your active workspace stays the same.'),
      onlyTarget:cards.length===1 && cards[0].querySelector('h3')?.innerText.trim()===title && ids.length===1 && ids[0]===r && new URL(cards[0].href).searchParams.get('projectId')===p,
      otherDataAbsent:excluded.every(t=>!n.innerText.includes(t)),noCreator:!n.querySelector('[data-testid="report-creator-open"],#create-report,#report-creator-projectId,dialog[open]') && !n.querySelector('a[href="#create-report"]'),
      figuresScoped:JSON.stringify(figures)==='["1","0","0","0"]',noOverflow:document.documentElement.scrollWidth<=innerWidth+1};
  },{p:f.p,r:f.r,name:f.name,title:f.title,excluded:report.excludedTitles}));
  await stable(ctx,state,start,row);flags(row,VIEW);row.controls=controls(row,VIEW);
  await image(ctx,report,row,'registry');
  await reportDetail(ctx,s,f,report,state,row);report.visits.push(row);
  need(s.sql(s.protectedSql+';')===s.before && s.sql(f.immutableSql+';')===f.immutable,'viewer read preserves rows');
}
async function deny(ctx,s,f,report,state,width,back=false) {
  await ctx.page.setViewport({width,height:width===390?900:1000});
  const start=mark(state),route='/reports?projectId='+f.p,row={case:'revoked',width};
  if(back) {
    await link(ctx,'main a[href="/projects"]','/projects','Open projects');
    await ctx.page.goBack({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(ctx.page,350);
    need(new URL(ctx.page.url()).pathname+new URL(ctx.page.url()).search===route,'actual history target');
    row.navigation='real Open projects link, browser Back, fresh reload';
  } else {
    await link(ctx,'nav[aria-label="Related work"] a[href="'+route+'"]',route,'Reports for this project');
    row.navigation='retained real project Reports link, fresh reload';
  }
  // Next may prefetch the prior authorized route. Only a new document response
  // from the pinned localhost server can establish this post-revocation result.
  const response=await ctx.page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(ctx.page,400);
  row.freshServer=!!response && response.request().isNavigationRequest() && response.request().method()==='GET' &&
    response.url()===ORIGIN+route && response.status()===200 && !response.fromCache() && !response.fromServiceWorker();
  Object.assign(row,await ctx.page.$eval('main',(n,excluded)=>({
    denied:n.querySelector('h1')?.innerText.trim()==='Project reports unavailable' && n.innerText.includes('Check the project link and your access to the project.'),
    noRecords:!n.querySelector('a.module-record-row,.module-record-list,.module-section-surface') && ![...n.querySelectorAll('a[href]')].some(a=>/^\/reports\/[a-f0-9-]{36}$/.test(new URL(a.href).pathname)),
    noCounters:!n.querySelector('.figure-row,[data-figure],.module-filter-count,.module-filter-rail,.module-inline-list') && !n.innerText.includes('Showing ') && !n.innerText.includes('Report packet queue'),
    noCreator:!n.querySelector('[data-testid="report-creator-open"],#create-report,#report-creator-projectId,dialog[open],a[href="#create-report"]'),
    otherDataAbsent:excluded.every(t=>!n.innerText.includes(t)),noOverflow:document.documentElement.scrollWidth<=innerWidth+1
  }),[...report.excludedTitles,f.project,f.title,f.name,f.cycle]));
  await stable(ctx,state,start,row);flags(row,DENIED);row.controls=controls(row,DENIED);
  await image(ctx,report,row,'denied');report.visits.push(row);
  need(s.sql(f.proof())==='1|1|0|1|1' && s.sql(s.protectedSql+';')===s.before && s.sql(f.immutableSql+';')===f.immutable,'revoked read preserves rows');
}
async function exercise(ctx,pins,gate) {
  const s=bound(ctx,pins,gate),{page,out,observations:obs}=ctx,file=path.join(out,'pages/report-viewer.json');
  const initial=await active(page),viewport=page.viewport();need(initial.value===s.w && initial.label===ctx.inputs.organization && !fs.existsSync(file),'A handoff');
  const report={policyReports:[],noticeControls:Notices.controls(),schema:'private.report-viewer.v1',acceptanceClaim:false,status:'incomplete',stage:'seed',restored:false,
    pins:{app:APP,operator:pins.operator,buildId:pins.buildId,label:s.label,projectSha256:sha(s.p),workspaceSha256:sha(s.w),actorSha256:sha(s.actor),secondOwnerSha256:sha(s.second)},
    sourceSha256:sha(normalized(fs.readFileSync(__filename))),queueObservationsSha256:s.queue.sha256,
    protectedSha256:s.before,protectedTablesSha256:sha(s.names.join('\n')),visits:[],images:[],
    excludedTitles:[obs.synthetic.reportTitle,'Synthetic scoped '+s.label+' target report','Synthetic scoped '+s.label+' unrelated report',s.queue.result.synthetic.projectName],
    blind:['Private agent-run disposable fixture only. No hosted, human, nationwide or scientific acceptance.',
      'Read-only rendered UI and membership removal are exercised. No forbidden write is attempted, so server write authorization is not proved.',
      'Phone denial follows a real Open projects link and browser Back, then a fresh server reload. It cannot use a project link after the project is denied.',
      'Viewport crops need visual review. No full-document, dark theme, screen reader, concurrency or session recovery claim.',
      'Signatures cover all public workspace-keyed tables, workspaces, report children and selected Auth identity fields. They exclude Storage bytes and Auth internals.',
      'Detached view controls check an added editor and a lost rating. Flag controls check remaining observations.']};
  const state={switching:false,switches:0,posts:0,cookies:0,bad:0};
  const request=req=>{const u=new URL(req.url()),m=req.method();if(m==='POST' && u.href===ORIGIN+'/api/workspaces/active' && req.redirectChain().length===0) {state.posts++;if(!state.switching)state.bad++;} else if(!['GET','HEAD'].includes(m) && !Notices.record(req,report,[s.p,f?.p]))state.bad++;};
  const response=res=>{if(new RegExp('(?:^|[\\n,]\\s*)'+COOKIE+'=').test(res.headers()['set-cookie']||''))state.cookies++;};
  const save=()=>{const body=JSON.stringify(report)+'\n';need(Buffer.byteLength(body)<=48000,'bounded report');fs.writeFileSync(file,body);ctx.checkpoint('Viewer supplement checkpoint');};
  let f=null,failed=false;fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});page.on('request',request);page.on('response',response);
  try {
    await ctx.step('report-viewer-seed',async()=>{f=fixture(s);report.fixture={workspaceSha256:sha(f.w),projectSha256:sha(f.p),reportSha256:sha(f.r),ownerSha256:sha(s.second),viewerSha256:sha(s.actor),cycleSha256:sha(f.cycleId),linkSha256:sha(f.linkId),workspaces:1,projects:1,reports:1,cycles:1,links:1};report.fixtureImmutableSha256=f.immutable;
      await ctx.go('/projects');await page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(page,350);need((await active(page)).value===s.w,'seed retains A');save();});
    for(const width of [1440,390]) {report.stage='viewer-'+width;await ctx.step('report-viewer-'+width,async()=>{await viewer(ctx,s,f,report,state,width);save();});}
    // Preserve a real, rendered project link before removal. No inserted anchors.
    report.stage='revoke';await ctx.step('report-viewer-revoke',async()=>{
      await projectPage(ctx,s,f,state,1440);
      need(s.sql(f.proof())==='2|1|1|1|1','exact viewer before removal');
      s.sql(`begin; set local statement_timeout='20s'; set local lock_timeout='3s';
        do $g$ begin if (${s.protectedSql})<>${q(s.before)} or (${f.immutableSql})<>${q(f.immutable)} or
          (select count(*) from public.workspace_members where workspace_id=${q(f.w)})<>2 or
          (select count(*) from public.workspace_members where workspace_id=${q(f.w)} and user_id=${q(s.actor)} and role='viewer')<>1 then raise exception 'revocation scope'; end if; end $g$;
        delete from public.workspace_members where workspace_id=${q(f.w)} and user_id=${q(s.actor)} and role='viewer';
        do $g$ begin if (select count(*) from public.workspace_members where workspace_id=${q(f.w)})<>1 or
          (select count(*) from public.workspace_members where workspace_id=${q(f.w)} and user_id=${q(s.second)} and role='owner')<>1 or
          (${s.protectedSql})<>${q(s.before)} or (${f.immutableSql})<>${q(f.immutable)} then raise exception 'revocation preservation'; end if; end $g$; commit;`);
      need(s.sql(f.proof())==='1|1|0|1|1','only inserted viewer removed');report.removedMemberships=1;report.ownerRetained=true;save();
    });
    for(const width of [1440,390]) {report.stage='revoked-'+width;await ctx.step('report-viewer-revoked-'+width,async()=>{await deny(ctx,s,f,report,state,width,width===390);save();});}
   } catch (err) {
    failed=true;
    const frames=String(err.stack||'').match(/report-viewer\.cjs:\d+:\d+/g);
    report.failure={at:(frames||[]).slice(0,4),error:/^Viewer supplement: [A-Za-z0-9 -]{1,74}$/.test(err.message)?err.message:'Supplement stopped'};
  } finally {
    try {await page.setViewport({width:1440,height:1000});await ctx.go('/projects');await switchTo(ctx,s.w,ctx.inputs.organization,state);
      const end=await active(page);report.restored=end.value===s.w && end.label===ctx.inputs.organization;
      report.protectedPreserved=s.sql(s.protectedSql+';')===s.before;
      report.fixturePreserved=!!f && s.sql(f.immutableSql+';')===f.immutable && s.sql(f.proof())==='1|1|0|1|1';
      need(report.restored && report.protectedPreserved && report.fixturePreserved && state.bad===0,'final preservation');
      bound(ctx,pins,gate);await page.setViewport(viewport);
    } catch {failed=true;}
    page.off('request',request);page.off('response',response);
    Object.assign(report,{switches:state.switches,selectionPosts:state.posts,activeCookieWrites:state.cookies,unexpectedWrites:state.bad,status:failed?'failed':'observations-recorded'});
    if(!failed)report.stage='checked';save();obs.reportViewer={file:'pages/report-viewer.json',status:report.status,visits:report.visits.length,acceptanceClaim:false};
  }
  need(!failed,'failed; inspect bounded viewer evidence');return report;
}
module.exports={exercise};
