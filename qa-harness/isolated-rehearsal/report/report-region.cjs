'use strict';
// Optional last step after report-viewer, in the same disposable synthetic CI stack.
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
const need = (value, reason) => {if (!value) throw Error('Regional supplement: '+reason);};
const normalized = bytes => bytes.toString('utf8').replace(/\r\n?/g,'\n');
function run(command,args,cwd,input) {
  try {return execFileSync(command,args,{cwd,input,encoding:'utf8',timeout:45000,stdio:['pipe','pipe','pipe']}).trim();}
  catch {throw Error('Regional supplement: bounded local command failed');}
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
  need(APP==='f133a32f5eabed17820bdad202d07b480af1aab9','reviewed application pin');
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
  for (const name of ['report-browser.cjs','report-steps.cjs','safeguards.cjs','review-pin.cjs','review-nav.cjs','review-history.cjs','report-workspaces.cjs','report-viewer.cjs','report-viewer.py','report-region.cjs','report-region.py']) {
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

const FLAGS=['realNavigation','counts','cycleIdentity','otherCycleExcluded','singleReport','queueLink','actionLink','recordLink','roleExplanations','noPluralClaims','noFalseCurrent','textFits','domControls','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite'];
function flags(v) {for(const k of FLAGS) need(v[k]===true,'visit '+k);}
function controls(v) {
  flags({...v,annotation:'harmless'});
  for(const k of FLAGS) {let reason='';try{flags({...v,[k]:false});}catch(e){reason=e.message;}
    need(reason==='Regional supplement: visit '+k,'targeted flag control');}
  return FLAGS.length+1;
}
function prior(s,ctx,pins,seeded=false) {
  const file=path.join(ctx.out,'pages/report-viewer.json'), v=json(file,48000);
  need(v.schema==='private.report-viewer.v1' && v.status==='observations-recorded' && v.stage==='checked' && v.acceptanceClaim===false &&
    v.pins.app===APP && v.pins.operator===pins.operator && v.pins.buildId===pins.buildId && v.pins.label===s.label &&
    v.pins.projectSha256===sha(s.p) && v.pins.workspaceSha256===sha(s.w) && v.pins.actorSha256===sha(s.actor) &&
    v.pins.secondOwnerSha256===sha(s.second) && v.restored===true && v.protectedPreserved===true && v.fixturePreserved===true &&
    v.ownerRetained===true && v.removedMemberships===1 && v.unexpectedWrites===0 &&
    v.switches===6 && v.selectionPosts===6 && v.activeCookieWrites===6 && v.protectedSha256===s.before &&
    JSON.stringify(v.visits.map(x=>[x.case,x.width]))==='[["viewer",1440],["viewer",390],["revoked",1440],["revoked",390]]' &&
    v.visits.every(x=>Object.entries(x).filter(([k,val])=>typeof val==='boolean').every(([k,val])=>val===true)),'viewer prerequisite');
  const c=s.sql(`select id from public.workspaces where slug=${q('report-viewer-'+s.label)} and name=${q('Reports '+s.label+' viewer fixture')};`);
  need(UUID.test(c) && sha(c)===v.fixture.workspaceSha256 && s.sql(`select count(*),count(*) filter(where user_id=${q(s.second)} and role='owner') from public.workspace_members where workspace_id=${q(c)};`)==='1|1','retained C');
  const existing=[s.w,s.b,s.queue.workspace,c];
  need(new Set(existing).size===4,'separate existing workspaces');
  if(!seeded) need(s.sql('select id from public.workspaces order by id;')===[...existing].sort().join('\n') && s.sql("select count(*),count(*) filter(where workspace_id="+q(c)+" and title="+q('Transit district regional plan '+s.label)+") from public.rtp_cycles;")==='1|1' &&
    s.sql("select count(*),count(*) filter(where workspace_id="+q(c)+" and portfolio_role='illustrative') from public.project_rtp_cycle_links;")==='1|1','exact synthetic workspace catalog');
  const protectedSql=snapshot(s.names,existing,[s.actor,s.second]), before=s.sql(protectedSql+';');
  need(HEX.test(before),'all existing workspace signature');
  return {file,sha256:sha(fs.readFileSync(file)),protectedSql,before,existing};
}
function seed(s,prior) {
  const [w,p,r,c,l,e,ec]=Array.from({length:7},()=>crypto.randomUUID());
  need(new Set([w,p,r,c,l,e,ec,...prior.existing,s.actor,s.second,s.p,s.r,s.queue.project]).size===16,'fresh fixture IDs');
  const name='Reports '+s.label+' regional fixture', foreignName='Reports '+s.label+' regional exclusion fixture';
  const project='Synthetic regional '+s.label+' project', title=project+' report';
  const cycle='Synthetic regional '+s.label+' linked cycle', excluded='Synthetic regional '+s.label+' other workspace cycle';
  const guard=`if (${prior.protectedSql})<>${q(prior.before)} or (${s.protectedSql})<>${q(s.before)} then raise exception 'existing synthetic records changed'; end if;`;
  s.sql(`begin; set local statement_timeout='20s'; set local lock_timeout='3s'; do $g$ begin ${guard} end $g$;
    insert into public.workspaces(id,name,slug,created_at) select ${q(w)},${q(name)},${q('report-region-'+s.label)},created_at-interval '3 seconds' from public.workspaces where id=${q(s.w)};
    insert into public.workspaces(id,name,slug,created_at) select ${q(e)},${q(foreignName)},${q('report-region-excluded-'+s.label)},created_at-interval '4 seconds' from public.workspaces where id=${q(s.w)};
    insert into public.workspace_members(workspace_id,user_id,role) values (${q(w)},${q(s.actor)},'owner'),(${q(e)},${q(s.actor)},'owner');
    insert into public.projects(id,workspace_id,name,summary,created_by) values (${q(p)},${q(w)},${q(project)},'Disposable regional fixture. No agency, funding or scientific claim.',${q(s.actor)});
    insert into public.reports(id,workspace_id,project_id,title,report_type,created_by,metadata_json) values
      (${q(r)},${q(w)},${q(p)},${q(title)},'project_status',${q(s.actor)},jsonb_build_object('syntheticReportRegion',${q(s.label)}));
    insert into public.rtp_cycles(id,workspace_id,title,status,geography_label,horizon_start_year,horizon_end_year,created_by) values
      (${q(c)},${q(w)},${q(cycle)},'draft','Synthetic regional geography',2030,2050,${q(s.actor)}),
      (${q(ec)},${q(e)},${q(excluded)},'draft','Synthetic exclusion geography',2031,2051,${q(s.actor)});
    insert into public.project_rtp_cycle_links(id,workspace_id,project_id,rtp_cycle_id,portfolio_role,priority_rationale,created_by) values
      (${q(l)},${q(w)},${q(p)},${q(c)},'candidate','Synthetic candidate for regional review.',${q(s.actor)});
    do $g$ begin ${guard} end $g$; commit;`);
  const immutableSql=snapshot(s.names,[w,e],[s.actor,s.second]), immutable=s.sql(immutableSql+';');
  need(HEX.test(immutable) && s.sql(prior.protectedSql+';')===prior.before,'seed preservation');
  return {w,p,r,c,l,e,ec,name,foreignName,project,title,cycle,excluded,immutableSql,immutable};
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
}
async function keyText(ctx,selector) {
  const items=await ctx.page.$$(selector);need(items.length>0 && items.length<=100,'bounded key text list');let ok=true;
  for(const el of items) {await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    ok=(await el.evaluate(fits)) && ok;}
  return {ok,count:items.length};
}
async function screen(ctx,report,width,phase,selector) {
  const el=await ctx.page.$(selector);need(el,'screen target');await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  const main=await ctx.page.$('main');need(await main.evaluate(n=>!/@|\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b|\beyJ[A-Za-z0-9_-]+\./i.test(n.innerText)),'image privacy');
  const box=await main.boundingBox(),view=ctx.page.viewport(),head=await ctx.page.$('.op-cart-hdr'),hb=head?await head.boundingBox():null;
  const x=Math.max(0,Math.ceil(box.x)),y=Math.max(0,Math.ceil(box.y),Math.ceil(hb?hb.y+hb.height:0));
  const w=Math.floor(Math.min(view.width,box.x+box.width)-x),h=Math.floor(Math.min(view.height,box.y+box.height)-y);
  need(w>=100 && h>=80,'bounded visible crop');const file=`screens/report-region-${width}-${phase}.png`,target=path.join(ctx.out,file);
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
// A first-packet queue entry, an action and a titled record each reach the same report.
async function openReport(ctx,s,f,report,width,kind) {
  const {page,B}=ctx;
  const project='/projects/'+f.p, target='/reports/'+f.r+'#report-controls';
  const selector='#project-reporting a[href="'+target+'"]',label='report-'+kind;
  const links=await page.$$(selector);
  need(links.length===3,'three report destinations');
  const matches=[];
  for(const el of links)if(await el.evaluate((n,expected)=>{
    function belongs(a) {
      const title=a.querySelector('h4');
      if(a.getAttribute('href')!==expected.target)return false;
      if(expected.kind==='title')return a.id==='project-report-'+expected.id && title?.textContent.trim()===expected.title;
      if(a.id || title)return false;
      if(expected.kind==='action')return a.textContent.trim()==='Open report';
      const p=[...a.querySelectorAll('p')].map(n=>n.textContent.trim());
      return expected.kind==='queue' && p.length===3 && p[0]===expected.title && p[1]==='First action: generate '+expected.title &&
        p[2]==='No generated packet is attached to this report yet.' && a.querySelector('.module-record-chip')?.textContent.trim()==='No packet';
    }
    if(!belongs(n))return false;
    const good=n.cloneNode(true),bad=n.cloneNode(true);good.setAttribute('data-note','same');
    bad.setAttribute('href','/reports');
    const wrong=n.cloneNode(true);
    (wrong.querySelector('h4,p')||wrong).textContent='Another report';
    return belongs(good) && !belongs(bad) && !belongs(wrong);
  },{kind,id:f.r,title:f.title,target}))matches.push(el);
  need(matches.length===1,'report navigation identity');
  const el=matches[0];
  await el.evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
  await el.focus();
  need(await el.evaluate(n=>{
    const t=n.querySelector('h4')||n,b=t.getBoundingClientRect();
    return document.activeElement===n && n.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
      b.width>0 && b.height>0 && b.top>=0 && b.bottom<=innerHeight && b.left>=0 && b.right<=innerWidth &&
      n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
  }),'report keyboard link');
  await page.keyboard.press('Enter');
  await page.waitForFunction(route=>location.pathname+location.search+location.hash===route,{timeout:30000},target);
  await page.waitForSelector('main #report-controls #detail-title',{visible:true,timeout:30000});
  await B.settle(page,350);
  const correct=await page.$eval('main',(n,title)=>{
    const headings=n.querySelectorAll('h1.module-intro-title'),fields=n.querySelectorAll('#report-controls #detail-title');
    return headings.length===1 && headings[0].textContent.trim()===title && fields.length===1 &&
      fields[0].value===title && n.querySelectorAll('#report-controls').length===1 &&
      document.documentElement.scrollWidth<=innerWidth+1;
  },f.title);
  need(correct && (await keyText(ctx,'main h1.module-intro-title,main #report-controls h2')).ok,'readable report destination');
  const during=await active(page);
  need(during.value===s.w && during.label===ctx.inputs.organization,'active workspace during report');
  await screen(ctx,report,width,label,'main h1.module-intro-title');
  await page.goBack({waitUntil:'domcontentloaded',timeout:45000});
  await page.waitForFunction(route=>location.pathname+location.search===route,{timeout:30000},project);
  await page.waitForSelector('#project-report-'+f.r+' h4',{visible:true,timeout:30000});await B.settle(page,350);
  const end=await active(page);
  return end.value===s.w && end.label===ctx.inputs.organization && (await page.$$(selector)).length===3 &&
    await page.$eval('#project-report-'+f.r+' h4',(n,title)=>n.textContent.trim()===title,f.title);
}
async function visit(ctx,s,f,report,state,width) {
  const {page}=ctx;await page.setViewport({width,height:width===390?900:1000});
  if(new URL(page.url()).pathname!=='/projects') await ctx.go('/projects');
  await switchTo(ctx,f.w,f.name,state);
  await page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(page,350);
  need((await active(page)).value===f.w,'regional registry workspace');
  await realLink(ctx,'a.module-record-row[href="/projects/'+f.p+'"]','/projects/'+f.p,f.project);
  await switchTo(ctx,s.w,ctx.inputs.organization,state);
  await page.setViewport({width,height:width===390?900:1000});await ctx.B.settle(page,350);
  const start={posts:state.posts,cookies:state.cookies},current=await active(page);
  need(current.value===s.w && current.label===ctx.inputs.organization,'A selected on D project');
  const row={width,realNavigation:true};report.visits.push(row);
  Object.assign(row,await page.$eval('main',(main,{f})=>{
    const region=[...main.querySelectorAll('article')].find(n=>n.querySelector('h2')?.textContent.trim()==='This project in the regional plan');
    const reporting=main.querySelector('#project-reporting'),norm=n=>n?.textContent.replace(/\s+/g,' ').trim();
    const value=(root,label)=>[...root.querySelectorAll('.module-summary-card')].filter(n=>norm(n.querySelector('.module-summary-label'))===label).map(n=>norm(n.querySelector('.module-summary-value')));
    const eq=(root,label,n)=>JSON.stringify(value(root,label))===JSON.stringify([String(n)]);
    if(!region || !reporting) return {counts:false,cycleIdentity:false,otherCycleExcluded:false,singleReport:false,noPluralClaims:false,noFalseCurrent:false};
    region.setAttribute('data-private-region-probe','true');
    const cards=region.querySelectorAll('.module-record-list > .module-record-row'),card=cards[0];
    const t=norm(reporting),description=norm(reporting.querySelector('.module-section-description'))||'';
    const records=reporting.querySelectorAll('a[id^="project-report-"]');
    const claims=[...reporting.querySelectorAll('h2,h3,h4,p')].map(norm);
    return {counts:eq(region,'Linked cycles',1) && eq(region,'Candidate',1) && eq(region,'Constrained',0) && eq(region,'Illustrative',0) && eq(main,'RTP cycles',1),
      roleExplanations:norm(region).includes('Each count covers regional transportation plan cycles for this project.') &&
        [ 'All cycles that include this project.', 'Cycles that include this project in the fiscally constrained plan.',
          'Cycles that list this project for possible future funding.', 'Cycles that list this project for consideration.'
        ].every(t=>[...region.querySelectorAll('.module-summary-detail')].filter(n=>norm(n)===t).length===1),
      cycleIdentity:cards.length===1 && norm(card.querySelector('h3'))===f.cycle && norm(card).includes('Candidate') && norm(card).includes('Synthetic regional geography') && norm(card).includes('2030–2050') && norm(card).includes('Synthetic candidate for regional review.'),
      otherCycleExcluded:!main.textContent.includes(f.excluded) && ![...main.querySelectorAll('#project-rtp-cycle option')].some(o=>o.value===f.ec || o.textContent.includes(f.excluded)) && main.querySelector('#project-rtp-cycle')?.options.length===1 && main.querySelector('#project-rtp-cycle')?.disabled===true,
      singleReport:eq(reporting,'Report records',1) && records.length===1 && records[0].id==='project-report-'+f.r && records[0].querySelector('h4')?.textContent.trim()===f.title && t.includes('Showing the most recent report') && /(?:one|1|single|only|this) report/i.test(description),
      noPluralClaims:!claims.some(t=>/\breports\b|\bpackets\b/i.test(t)) && !/up to four|other reports|Showing [2-9]/i.test(t),
      noFalseCurrent:!/\bcurrent\b/i.test(t) && t.includes('No packet') && t.includes('No generated packet is attached to this report yet.')};
  },{f:{cycle:f.cycle,excluded:f.excluded,ec:f.ec,r:f.r,title:f.title}}));
  const regional='[data-private-region-probe="true"]';
  const rt=await keyText(ctx,regional+' > .module-section-header h2,'+regional+' > .module-section-header p,'+regional+' > .module-summary-grid p,'+regional+' .module-record-list > .module-record-row > .module-record-head h3,'+regional+' .module-record-list > .module-record-row > .module-record-head p,'+regional+' .module-record-list > .module-record-row > .module-record-head .module-record-kicker,'+regional+' .module-record-list > .module-record-row > .module-record-meta');
  const rp=await keyText(ctx,'#project-reporting h2,#project-reporting h3,#project-reporting h4,#project-reporting p,#project-reporting .module-summary-card');
  row.textFits=rt.ok && rp.ok;row.keyTexts=rt.count+rp.count;
  row.domControls=await domControls(ctx,regional+' .module-record-row h3',f.cycle);
  for(const [phase,selector] of [['regional-heading',regional+' h2'],['regional-counts',regional+' .module-summary-grid'],['linked-cycle',regional+' .module-record-row h3'],['report-heading','#project-reporting h2'],['report-next','#project-reporting h3'],['report-record','#project-reporting a[id^="project-report-"] h4']])
    await screen(ctx,report,width,phase,selector);
  await page.$eval(regional,n=>n.removeAttribute('data-private-region-probe'));
  row.queueLink=await openReport(ctx,s,f,report,width,'queue');
  row.actionLink=await openReport(ctx,s,f,report,width,'action');
  row.recordLink=await openReport(ctx,s,f,report,width,'title');
  const end=await active(page);Object.assign(row,{cookieStable:end.value===s.w,shellStable:end.label===ctx.inputs.organization,
    noSelectionWrite:state.posts===start.posts && state.cookies===start.cookies,noUnexpectedWrite:state.bad===0});
  flags(row);row.controls=controls(row);
}
async function exercise(ctx,pins,gate) {
  const s=bound(ctx,pins,gate),p=prior(s,ctx,pins),{page,out,observations:obs}=ctx,file=path.join(out,'pages/report-region.json');
  need(new URL(page.url()).pathname==='/projects','viewer final real registry');
  const initial=await active(page),viewport=page.viewport();need(initial.value===s.w && initial.label===ctx.inputs.organization && !fs.existsSync(file),'A handoff');
  const report={schema:'private.report-region.v1',acceptanceClaim:false,status:'incomplete',stage:'seed',
    pins:{app:APP,operator:pins.operator,buildId:pins.buildId,label:s.label,projectSha256:sha(s.p),workspaceSha256:sha(s.w),actorSha256:sha(s.actor)},
    sourceSha256:sha(normalized(fs.readFileSync(__filename))),viewerSha256:p.sha256,existingSha256:p.before,
    fixtureChoice:'fresh-D-and-E-preserves-viewer-B-signature',visits:[],images:[],policyReports:[],noticeControls:Notices.controls(),restored:false,preserved:false,
    blind:['Synthetic Linux owner read path only. No hosted, human, scientific, or nationwide acceptance.',
      'Existing viewer and owner assertions remain unchanged. Fresh D/E fixtures avoid changing their B signature.',
      'No failed-read, pending-schema, truncated-server-response, viewer write or live RLS authorization injection.',
      'Character midpoint checks and bounded crops require lead visual review. No contrast or screen reader claim.',
      'Workspace signatures exclude Storage bytes, non-workspace-keyed unrelated tables and Auth session internals.']};
  const state={switching:false,switches:0,posts:0,cookies:0,bad:0,console:0,http:0,failed:0};let f=null,failed=false;
  const request=req=>{try{const u=new URL(req.url()),m=req.method();if(m==='POST' && u.href===ORIGIN+'/api/workspaces/active' && req.redirectChain().length===0){state.posts++;if(!state.switching)state.bad++;}
    else if(!['GET','HEAD'].includes(m) && !Notices.record(req,report,[s.p,f?.p]))state.bad++;}catch{state.bad++;}};
  const response=res=>{if(new RegExp('(?:^|[\\n,]\\s*)'+COOKIE+'=').test(res.headers()['set-cookie']||''))state.cookies++;if(res.status()>=400)state.http++;};
  const consoleMessage=msg=>{if(['error','warning','warn'].includes(msg.type()))state.console++;},pageError=()=>{state.console++;};
  const requestFailed=()=>{state.failed++;};
  const listeners=[['request',request],['response',response],['console',consoleMessage],['pageerror',pageError],['requestfailed',requestFailed]];
  const save=()=>{need(Buffer.byteLength(JSON.stringify(report))<=48000,'bounded JSON');fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');ctx.checkpoint('Regional supplement checkpoint');};
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});for(const [event,fn] of listeners)page.on(event,fn);
  try {
    await ctx.step('report-region-seed',async()=>{f=seed(s,p);report.fixture={...Object.fromEntries(['w','p','r','c','l','e','ec'].map(k=>[k+'Sha256',sha(f[k])])),immutableSha256:f.immutable};
      await page.reload({waitUntil:'domcontentloaded',timeout:45000});await ctx.B.settle(page,350);need((await active(page)).value===s.w,'seed retains A');save();});
    for(const width of [1440,390]) {report.stage='visit-'+width;await ctx.step('report-region-'+width,async()=>{await visit(ctx,s,f,report,state,width);save();});}
    need(report.visits.length===2 && report.images.length===18,'completed matrix');
  } catch(err) {failed=true;report.failure={reason:/^Regional supplement: [A-Za-z0-9 -]{1,100}$/.test(err.message)?err.message:'Regional supplement stopped',frames:(String(err.stack||'').match(/report-region\.cjs:\d+:\d+/g)||[]).slice(0,4)};}
  finally {
    try {await page.setViewport({width:1440,height:1000});await switchTo(ctx,s.w,ctx.inputs.organization,state);
      const end=await active(page);report.restored=end.value===s.w && end.label===ctx.inputs.organization;
      report.preserved=s.sql(p.protectedSql+';')===p.before && s.sql(s.protectedSql+';')===s.before && !!f && s.sql(f.immutableSql+';')===f.immutable;
      bound(ctx,pins,gate);prior(s,ctx,pins,true);await page.setViewport(viewport);
      need(report.restored && report.preserved && state.bad===0 && state.console===0 && state.http===0 && state.failed===0,'final custody and browser findings');
    }catch{failed=true;}
    for(const [event,fn] of listeners)page.off(event,fn);
    Object.assign(report,{switches:state.switches,selectionPosts:state.posts,activeCookieWrites:state.cookies,unexpectedWrites:state.bad,consoleErrors:state.console,httpErrors:state.http,requestFailures:state.failed,status:failed?'failed':'observations-recorded'});
    if(!failed)report.stage='checked';save();obs.reportRegion={file:'pages/report-region.json',status:report.status,visits:report.visits.length,acceptanceClaim:false};
  }
  need(!failed,'failed inspect bounded regional evidence');return report;
}
module.exports={exercise,keyText};
