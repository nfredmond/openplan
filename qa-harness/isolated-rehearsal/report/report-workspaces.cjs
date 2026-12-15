"use strict";
// Isolated synthetic workspaces on the exact reviewed build. No hosted input.
const fs = require('node:fs');
const Notices = require('./report-notices.cjs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const APP = require('./review-pin.cjs');
const BASE = '8def48e4138cc85aec8f3f2bdb1e364908e81497';
const ORIGIN = 'http://localhost:3590';
const COOKIE = 'openplan_active_workspace';
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const need = (ok, code) => { if (!ok) throw Error('Workspace supplement: ' + code); };
const q = value => "'" + String(value).replaceAll("'", "''") + "'";
const normal = bytes => Buffer.from(bytes.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8');
function run(cmd, args, cwd, input) {
  try { return execFileSync(cmd, args, { cwd, input, encoding: 'utf8', timeout: 45000,
    stdio: ['pipe', 'pipe', 'pipe'] }).trim(); }
  catch { throw Error('Workspace supplement: local command refused or failed'); }
}

// Hash in PostgreSQL. No original rows, Auth addresses or credentials leave SQL.
function originalSql(p, w, actor) {
  const rows = (table, where, order) => `(select coalesce(jsonb_agg(to_jsonb(t) order by ${order}), '[]'::jsonb) from ${table} t where ${where})`;
  const reports = `select id from public.reports where workspace_id=${q(w)}`;
  const parts = [
    ['workspace', rows('public.workspaces', `id=${q(w)}`, 'id')],
    ['members', rows('public.workspace_members', `workspace_id=${q(w)}`, 'user_id')],
    ['project', rows('public.projects', `id=${q(p)}`, 'id')],
    ['decisions', rows('public.stage_gate_decisions', `workspace_id=${q(w)}`, 'id')],
    ['reports', rows('public.reports', `workspace_id=${q(w)}`, 'id')],
    ...['report_artifacts', 'report_sections', 'report_runs'].map(t => [t, rows('public.'+t, `report_id in (${reports})`, 'id')]),
    ['actor', `(select jsonb_build_object('id',id,'email',email,'confirmed',email_confirmed_at,'created',created_at,'updated',updated_at) from auth.users where id=${q(actor)})`]
  ];
  return 'select encode(sha256(convert_to(jsonb_build_object(' + parts.map(([k,v]) => q(k)+','+v).join(',') + ")::text,'UTF8')),'hex')";
}
function bound(ctx, pins, gate) {
  const { observations: obs, ids, inputs, out } = ctx, env = obs.environment;
  const label = path.basename(out), root = path.resolve(__dirname, '../..');
  const operator = path.join(root, 'operator');
  need(Object.isFrozen(pins) && pins.app===APP && pins.operator===process.env.REVIEW_OPERATOR &&
    /^[a-f0-9]{40}$/.test(pins.operator) && pins.operator!==APP && process.platform==='linux' &&
    process.env.CI==='true' && process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_OS==='Linux' && process.env.REVIEW_SCOPE==='overview461' && process.env.REVIEW_APP===APP &&
    /^ci[1-9][0-9]+a1$/.test(label) && process.env.REVIEW_LABEL===label, 'pins');
  need(env.commit===APP && env.buildId===pins.buildId && /^[A-Za-z0-9_-]{1,150}$/.test(pins.buildId) &&
    env.buildTree===path.join(root,'application') && env.appOrigin===ORIGIN &&
    env.stackApiOrigin==='http://127.0.0.1:58591' && env.mailpitOrigin==='http://127.0.0.1:58594' &&
    env.stackProjectId==='award1212' && env.actualMigrationCount===461 &&
    env.actualMigrationLatest==='20261215000200' && env.productionMode==='next-start', 'environment');
  need(path.resolve(__dirname)===path.join(root,'checks','report') &&
    path.resolve(out)===path.join(__dirname,'runs',label) &&
    pins.projectId===ids.projectId && pins.workspaceId===ids.workspaceId &&
    ids.projectId===obs.synthetic.projectId && ids.workspaceId===obs.synthetic.workspaceId &&
    UUID.test(ids.projectId) && UUID.test(ids.workspaceId) && UUID.test(obs.synthetic.reportId) &&
    new Set([ids.projectId,ids.workspaceId,obs.synthetic.reportId]).size===3 &&
    inputs.projectName==='Synthetic report standing '+label+' demonstration project' &&
    inputs.organization==='Reports '+label+' synthetic demonstration workspace' &&
    obs.synthetic.reportTitle==='Synthetic report standing '+label &&
    pins.heading==='Project review' && pins.holdText==='Traffic count source needs review.', 'synthetic scope');
  for (const [repo, commit] of [[env.buildTree,APP],[operator,pins.operator]]) {
    need(run('git',['rev-parse','HEAD'],repo)===commit && !run('git',['status','--porcelain'],repo), 'clean committed source');
  }
  run('git',['merge-base','--is-ancestor',BASE,pins.operator],operator);
  need(fs.readFileSync(path.join(env.buildTree,'openplan/.next/BUILD_ID'),'utf8').trim()===pins.buildId, 'build');
  for (const f of ['report-browser.cjs','report-steps.cjs','safeguards.cjs','review-pin.cjs','review-nav.cjs','review-history.cjs','report-workspaces.cjs']) {
    const file=path.join(__dirname,f), bytes=fs.readFileSync(file);
    need(sha(bytes)===obs.sourcePins[file] && sha(bytes)===sha(fs.readFileSync(path.join(operator,'qa-harness/isolated-rehearsal/report',f))), 'operator bytes');
  }
  const history=JSON.parse(fs.readFileSync(path.join(out,'pages/review-history.json'),'utf8'));
  need(history.complete===true && history.stage==='checked' && history.acceptanceClaim===false &&
    history.db?.count===201 && history.db?.verifiedOwner===true &&
    history.db.gate===gate.second && history.db.priorGate===gate.first &&
    /^[a-f0-9]{64}$/.test(history.db.actorSha256) && /^[a-f0-9]{64}$/.test(history.db.holdSha256) &&
    Object.entries(pins).every(([k,v])=>history.pins[k]===v), 'completed original history');
  need(['ca_stage_gates_v0_1','us_federal_aid_stage_gates_v0_1'].includes(gate.template) &&
    /^[A-Za-z0-9_-]{1,100}$/.test(gate.second), 'gate');
  need(new URL(ctx.page.url()).origin===ORIGIN && typeof ctx.step==='function' && typeof ctx.go==='function' &&
    typeof ctx.checkpoint==='function' && typeof ctx.B?.settle==='function' && typeof ctx.B?.readJson==='function', 'existing local interface');
  need(!process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT &&
    run('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],root)==='unix:///var/run/docker.sock', 'local docker context');
  const bridge='measure-job-'+label.slice(2).replace('a','-');
  const meta=run('docker',['inspect','supabase_db_award1212','--format','{{.State.Running}}|{{index .Config.Labels "com.supabase.cli.project"}}|{{json .NetworkSettings.Networks}}'],root).split('|');
  need(meta[0]==='true' && meta[1]==='award1212' && Object.hasOwn(JSON.parse(meta[2]),bridge) &&
    run('docker',['network','inspect',bridge,'--format','{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}'],root)==='127.0.0.1', 'loopback docker');
  const sql = text => run('docker',['exec','-i','supabase_db_award1212','psql','-XAtq','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],root,text);
  need(sql('select count(*),max(version) from supabase_migrations.schema_migrations;')==='461|20261215000200', 'migrations');
  const p=ids.projectId, w=ids.workspaceId, r=obs.synthetic.reportId;
  const identity=`select d.decided_by from public.stage_gate_decisions d
    join public.projects p on p.id=d.project_id and p.workspace_id=d.workspace_id
    join public.workspaces w on w.id=d.workspace_id
    join public.workspace_members m on m.workspace_id=w.id and m.user_id=d.decided_by
    join auth.users u on u.id=m.user_id
    join public.reports r on r.project_id=p.id and r.workspace_id=w.id and r.created_by=u.id
    where p.id=${q(p)} and w.id=${q(w)} and r.id=${q(r)} and m.role='owner'
    and p.created_by=u.id and p.name=${q(inputs.projectName)} and w.name=${q(inputs.organization)}
    and r.title=${q(obs.synthetic.reportTitle)} and u.email_confirmed_at is not null
    and u.email ~ '^report-[a-f0-9]{24}@openplan[.]test$'
    and d.template_id=${q(gate.template)} and w.stage_gate_template_id=d.template_id
    and d.gate_id=${q(gate.second)} and d.decision='HOLD' and d.rationale=${q(pins.holdText)}
    and encode(sha256(convert_to(d.id::text,'UTF8')),'hex')=${q(history.db.holdSha256)}
    and encode(sha256(convert_to(u.id::text,'UTF8')),'hex')=${q(history.db.actorSha256)}
    and (select count(*) from public.projects where workspace_id=w.id)=1
    and (select count(*) from public.reports where workspace_id=w.id)=1
    and (select count(*) from public.stage_gate_decisions where workspace_id=w.id and project_id=p.id)=201
    and (select count(*) from public.workspace_members where workspace_id=w.id)=1`;
  const actor=sql(identity+';');
  need(UUID.test(actor) && sha(actor)===history.db.actorSha256 && sql(identity+' and true;')===actor &&
    sql(identity.replace("m.role='owner'","m.role='viewer'")+';')==='', 'exact original owner and controls');
  return {sql,root,label,p,w,r,actor,identity,original:originalSql(p,w,actor),actorSha256:sha(actor),
    sourceSha256:sha(normal(fs.readFileSync(__filename)))};
}
function fixture(s) {
  const [w,p,u,r,t]=Array.from({length:5},()=>crypto.randomUUID());
  need(new Set([s.p,s.w,s.r,s.actor,w,p,u,r,t]).size===9, 'fresh identifiers');
  const name='Reports '+s.label+' cross-workspace fixture', slug='report-workspaces-'+s.label;
  const target='Synthetic scoped '+s.label+' target', unrelated='Synthetic scoped '+s.label+' unrelated';
  const before=s.sql(s.original+';'); need(/^[a-f0-9]{64}$/.test(before),'original signature');
  need(s.sql('select count(*) from public.workspaces where slug='+q(slug)+' or name='+q(name)+';')==='0','fresh fixture');
  const guard=`if (${s.original})<>${q(before)} or (select count(*) from (${s.identity}) actor)<>1 then raise exception 'fixture identity'; end if;`;
  // Administrative fixture only. No Auth writes, credentials, services or RLS impersonation.
  s.sql(`begin; set local statement_timeout='20s'; set local lock_timeout='3s';
    do $guard$ begin ${guard} end $guard$;
    insert into public.workspaces(id,name,slug,created_at) select ${q(w)},${q(name)},${q(slug)},created_at-interval '1 second' from public.workspaces where id=${q(s.w)};
    insert into public.workspace_members(workspace_id,user_id,role) values (${q(w)},${q(s.actor)},'owner');
    insert into public.projects(id,workspace_id,name,summary,created_by) values
      (${q(p)},${q(w)},${q(target)},'Disposable SQL fixture. No agency, funding or scientific claim.',${q(s.actor)}),
      (${q(u)},${q(w)},${q(unrelated)},'Disposable exclusion fixture. No agency, funding or scientific claim.',${q(s.actor)});
    insert into public.reports(id,workspace_id,project_id,title,report_type,created_by,metadata_json) values
      (${q(r)},${q(w)},${q(p)},${q(target+' report')},'project_status',${q(s.actor)},jsonb_build_object('syntheticReportWorkspaces',${q(s.label)})),
      (${q(t)},${q(w)},${q(u)},${q(unrelated+' report')},'project_status',${q(s.actor)},jsonb_build_object('syntheticReportWorkspaces',${q(s.label)}));
    do $guard$ begin ${guard} end $guard$; commit;`);
  need(s.sql(s.original+';')===before,'original preserved after seed');
  const proof=`select (select count(*) from public.workspace_members where workspace_id=${q(w)}),
    (select count(*) from public.workspace_members where workspace_id=${q(w)} and user_id=${q(s.actor)} and role='owner'),
    (select count(*) from public.projects where workspace_id=${q(w)}),
    (select count(*) from public.reports where workspace_id=${q(w)}),
    (select count(*) from public.reports where workspace_id=${q(w)} and created_by=${q(s.actor)} and status='draft'
      and ((id=${q(r)} and project_id=${q(p)}) or (id=${q(t)} and project_id=${q(u)})));`;
  need(s.sql(proof)==='1|1|2|2|2','fixture role and pairs');
  return {w,p,u,r,t,name,slug,target,unrelated,before,proof};
}
async function active(page) {
  // Retain only this noncredential cookie. Never persist or change Auth cookies.
  const cookie=(await page.cookies(ORIGIN)).find(c=>c.name===COOKIE);
  const label=await page.$eval('.op-cart-ws-name',el=>el.innerText.trim());
  return {value:cookie?.value??null,label};
}
async function switchTo(ctx, s, id, name, state) {
  const {page,B}=ctx;
  const before=await active(page);
  if (before.label===name && (before.value===id || before.value===null)) return;
  const trigger=await page.waitForSelector('.op-cart-ws-name button[aria-expanded="false"]',{visible:true});
  await trigger.click();
  const list=await page.waitForSelector('ul[aria-label="Switch workspace"]',{visible:true});
  const choices=await list.$$('button'); let chosen=null;
  for (const el of choices) if (await el.evaluate((n,w)=>n.innerText.trim()===w,name)) { need(!chosen,'unique switch'); chosen=el; }
  need(chosen,'visible fixture switch');
  const route=page.url(), beforePosts=state.selectionPosts, beforeCookies=state.cookieWrites;
  state.switching=true;
  try {
    const response=page.waitForResponse(r=>r.url()===ORIGIN+'/api/workspaces/active' && r.request().method()==='POST',{timeout:30000}).then(r=>r,()=>null);
    await chosen.click(); const received=await response;
    need(received?.status()===200,'visible selection response');
    const payload=JSON.parse(received.request().postData());
    need(Object.keys(payload).join(',')==='workspaceId' && payload.workspaceId===id &&
      (await B.readJson(received))?.workspaceId===id,'selection payload');
    await B.settle(page,500);
    await page.waitForFunction(n=>document.querySelector('.op-cart-ws-name')?.innerText.trim()===n,{timeout:15000},name);
    const after=await active(page);
    need(after.value===id && after.label===name && page.url()===route,'selection and retained project page');
    need(state.selectionPosts===beforePosts+1 && state.cookieWrites===beforeCookies+1, 'one explicit selection write');
    state.switches++;
  } finally {state.switching=false;}
}
async function screen(ctx, report, row, phase, selector) {
  const {page,out}=ctx, subject=await page.$(selector); need(subject,'image subject');
  const safe=await subject.evaluate(el=>!/@|\b[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\b|\beyJ[A-Za-z0-9_-]+\./i.test(el.innerText));
  need(safe,'image contains private identifier or address');
  const box=await subject.boundingBox(), view=page.viewport();
  need(box,'image rectangle');
  const header=selector==='main'?await page.$('.op-cart-hdr'):null;
  const headerBox=header?await header.boundingBox():null;
  const x=Math.max(0,Math.ceil(box.x)), y=Math.max(0,Math.ceil(box.y),Math.ceil(headerBox?headerBox.y+headerBox.height:0));
  const width=Math.floor(Math.min(box.x+box.width,view.width)-x), height=Math.floor(Math.min(box.y+box.height,view.height)-y);
  need(width>=100 && height>=80,'visible image crop');
  const file=`screens/report-workspaces-${row.case}-${row.width}-${phase}.png`, target=path.join(out,file);
  need(!fs.existsSync(target),'fresh image');
  const bytes=await page.screenshot({path:target,clip:{x,y,width,height},captureBeyondViewport:false});
  need(bytes.length<=4*1024*1024,'bounded image');
  report.images.push({file,width,height,viewportWidth:row.width,case:row.case,phase,sha256:sha(bytes)});
}
function checkVisit(v) {
  for (const key of ['projectLink','scope','onlyTarget','unrelatedAbsent','ownerCreator','selectedProject','onlyProjectOption','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite','noOverflow','fullName','described','nameFits','nameControls']) need(v[key]===true,'visit '+key);
}
function visitControls(v) {
  checkVisit({...v,harmless:'ignored annotation'});
  let n=1;
  for (const key of ['projectLink','scope','onlyTarget','unrelatedAbsent','ownerCreator','selectedProject','onlyProjectOption','cookieStable','shellStable','noSelectionWrite','noUnexpectedWrite','noOverflow','fullName','described','nameFits','nameControls']) {
    let reason=''; try {checkVisit({...v,[key]:false});} catch(e){reason=e.message;}
    need(reason==='Workspace supplement: visit '+key,'visit control '+key); n++;
  }
  return n;
}
async function visit(ctx,s,f,report,state,kind,width) {
  const {page,go,B}=ctx;
  need(s.sql(f.proof)==='1|1|2|2|2','fixture role before visit');
  const original=kind==='original', p=original?s.p:f.p, r=original?s.r:f.r;
  const targetW=original?s.w:f.w, activeW=original?f.w:s.w;
  const targetName=original?ctx.inputs.organization:f.name, activeName=original?f.name:ctx.inputs.organization;
  await page.setViewport({width:1440,height:1000});
  await switchTo(ctx,s,targetW,targetName,state);
  await go('/projects');
  await go('/projects/'+p+'?tab=overview');
  await switchTo(ctx,s,activeW,activeName,state);
  await page.setViewport({width,height:width===390?900:1000}); await B.settle(page,350);
  const before=await active(page), startCookie=state.cookieWrites, startSelect=state.selectionPosts, startBad=state.unexpectedWrites;
  need(before.value===activeW && before.label===activeName && activeW!==targetW,'different active workspace');
  const route='/reports?projectId='+p;
  const links=await page.$$('nav[aria-label="Related work"] a[href="'+route+'"]');
  need(links.length===1,'unique project Reports link');
  const link=links[0];
  await link.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  const row={case:kind,width,projectLink:await link.evaluate(el=>el.innerText.trim()==='Reports for this project' && el.checkVisibility({visibilityProperty:true,opacityProperty:true}))};
  need(row.projectLink,'visible project link');
  await screen(ctx,report,row,'project','main');
  await link.focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(r=>location.pathname+location.search===r && !!document.querySelector('main h1'),{timeout:30000},route);
  await B.settle(page,400);
  const seen=await page.$eval('main',(el,{r,p,targetName,excluded})=>{
    const hrefs=[...el.querySelectorAll('a[href]')].map(a=>new URL(a.href)).filter(u=>u.origin===location.origin && /^\/reports\/[a-f0-9-]{36}$/.test(u.pathname));
    const unique=[...new Set(hrefs.map(u=>u.pathname.slice(9)))];
    const cards=[...el.querySelectorAll('a.module-record-row')].filter(a=>a.querySelector('h3.module-record-title'));
    return {scope:el.innerText.includes('Project reports in '+targetName+'. Your active workspace stays the same.') && el.querySelector('h1')?.innerText.trim()==='Reports',
      onlyTarget:unique.length===1 && unique[0]===r && cards.length===1 && new URL(cards[0].href).searchParams.get('projectId')===p,
      unrelatedAbsent:excluded.every(t=>!el.innerText.includes(t)),ownerCreator:el.querySelectorAll('[data-testid="report-creator-open"]').length===1,
      noOverflow:document.documentElement.scrollWidth<=innerWidth+1};
  },{r,p,targetName,excluded:original?[f.target+' report',f.unrelated+' report']:[ctx.observations.synthetic.reportTitle,f.unrelated+' report']});
  Object.assign(row,seen);
  for (const [key, value] of Object.entries(seen)) need(value === true,'registry '+key);
  await screen(ctx,report,row,'registry','main');
  const open=await page.$('[data-testid="report-creator-open"]');
  await open.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'})); await open.click();
  const field=await page.waitForSelector('#report-creator-projectId',{visible:true});
  const selected=await field.evaluate((el,id)=>({selectedProject:el.value===id,onlyProjectOption:el.options.length===1 && el.options[0].value===id}),p);
  Object.assign(row,selected);
  row.noOverflow=row.noOverflow && await field.evaluate(el=>{const b=el.getBoundingClientRect();return b.width>0 && b.height>0 && b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight && document.documentElement.scrollWidth<=innerWidth+1;});
  need(row.noOverflow,'creator geometry');
  need(row.selectedProject && row.onlyProjectOption,'scoped creator');

  await B.settle(page,250);
  const nameRead=await field.evaluate((el,expected)=>{
    const id='report-creator-selected-project';
    const text=document.getElementById(id);
    const bold=text?.querySelector('strong');
    if (!text || !bold) return {found:false};
    const dialog=el.closest('dialog[open]');
    const base=dialog.outerHTML,focus=document.activeElement;
    const measure=()=>{
      const rect=text.getBoundingClientRect(), box=dialog.getBoundingClientRect();
      const r=document.createRange();
      r.selectNodeContents(bold);
      const spans=[...r.getClientRects()].filter(x=>x.width>0);
      const inside=spans.length>0 && spans.every(x=>{
        const hit=document.elementFromPoint((x.left+x.right)/2,(x.top+x.bottom)/2);
        return x.left>=Math.max(0,box.left,rect.left)-1 && x.right<=Math.min(innerWidth,box.right,rect.right)+1 &&
          x.top>=Math.max(0,box.top,rect.top)-1 && x.bottom<=Math.min(innerHeight,box.bottom,rect.bottom)+1 &&
          !!hit && text.contains(hit);
      });
      return {
        fullName:document.querySelectorAll('#'+id).length===1 && el.selectedOptions[0]?.textContent.trim()===expected &&
          bold.textContent===expected && text.textContent.trim()==='This report and its history stay with '+expected+'.',
        described:(el.getAttribute('aria-describedby')||'').split(/\s+/).includes(id),
        nameFits:inside && text.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
          text.scrollWidth<=text.clientWidth+1 && text.scrollHeight<=text.clientHeight+1 &&
          rect.top>=el.getBoundingClientRect().bottom-1,
        fragments:spans.length,
      };
    };
    const start=measure(), marker=text.getAttribute('style'), label=el.getAttribute('aria-describedby');
    const node=bold.firstChild;
    if (!node || node.nodeType!==Node.TEXT_NODE || !label) return {found:false};
    const original=node.data;
    let harmless,partial,untagged,clip;
    try {
      text.style.setProperty('outline-offset','3px','important');
      harmless=JSON.stringify(measure())===JSON.stringify(start);
      node.data=original.slice(0,-4);
      partial=!measure().fullName;
      node.data=original;
      el.setAttribute('aria-describedby','wrong-project-name');
      untagged=!measure().described;
      el.setAttribute('aria-describedby',label);
      text.style.setProperty('height','3px','important');
      text.style.setProperty('overflow','hidden','important');
      clip=!measure().nameFits;
    } finally {
      node.data=original;
      el.setAttribute('aria-describedby',label);
      // Synchronize the CSSOM before restoring a possibly absent attribute.
      text.getAttribute('style');
      if (marker===null) text.removeAttribute('style'); else text.setAttribute('style',marker);
    }
    return {...start,harmless,partial,untagged,clip,restored:focus===document.activeElement &&
      el.getAttribute('aria-describedby')===label && text.getAttribute('style')===marker &&
      original===node.data && base===dialog.outerHTML && JSON.stringify(start)===JSON.stringify(measure())};
  },original?ctx.inputs.projectName:f.target);
  row.nameRead=nameRead;
  row.fullName=nameRead.fullName===true;
  row.described=nameRead.described===true;
  row.nameFits=nameRead.nameFits===true;
  row.nameControls=['harmless','partial','untagged','clip','restored'].every(k=>nameRead[k]===true);
  report.lastNameRead=nameRead;
  need(row.fullName && row.described && row.nameFits && row.nameControls,'project name visible and described');

  await screen(ctx,report,row,'creator','dialog[open]');
  await page.keyboard.press('Escape'); await page.waitForSelector('dialog[open]',{hidden:true});
  await B.settle(page,250);
  const after=await active(page);
  Object.assign(row,{cookieStable:before.value===after.value,shellStable:before.label===after.label,
    noSelectionWrite:state.cookieWrites===startCookie && state.selectionPosts===startSelect,
    noUnexpectedWrite:state.unexpectedWrites===startBad && state.unexpectedWrites===0});
  checkVisit(row); row.controls=visitControls(row); report.visits.push(row);
  need(s.sql(s.original+';')===f.before,'original remains unchanged');
}
async function exercise(ctx,pins,gate) {
  const {page,step,out,checkpoint,observations:obs}=ctx;
  const s=bound(ctx,pins,gate), file=path.join(out,'pages/report-workspaces.json');
  need(!fs.existsSync(file),'fresh report');
  const report={policyReports:[],noticeControls:Notices.controls(),schema:'private.report-workspaces.v1',acceptanceClaim:false,status:'incomplete',
    pins:{app:pins.app,operator:pins.operator,buildId:pins.buildId,projectSha256:sha(s.p),workspaceSha256:sha(s.w),actorSha256:s.actorSha256,label:s.label},
    sourceSha256:s.sourceSha256,visits:[],images:[],restored:false,
    skipped:['viewer-in-target-owner-in-active','revoked-membership'],
    blind:['Owner roles only; no viewer, revoked, missing-project, failed-read or write-authorization evidence.',
      'Cropped viewport images require lead visual review; no full-page, dark-theme, screen-reader, concurrency, hosted or scientific acceptance.',
      'Existing browser guard and isolated service configuration remain authoritative; this supplement observes unexpected writes but does not replace interception.',
      'Original signature covers workspace, membership, project, workspace decisions/reports and report children, plus selected Auth identity fields; not the entire database or Auth session internals.',
      'Runtime mutations change recorded flags only. They do not inject DOM faults or prove that the selectors and measurements detect every rendered defect.']};
  const state={switching:false,switches:0,cookieWrites:0,selectionPosts:0,unexpectedWrites:0};
  const request=req=>{
    const u=new URL(req.url()), method=req.method();
    if (method==='POST' && u.href===ORIGIN+'/api/workspaces/active' && req.redirectChain().length===0) {
      state.selectionPosts++; if (!state.switching) state.unexpectedWrites++;
    } else if (!['GET','HEAD'].includes(method) && !Notices.record(req,report,[s.p,f?.p])) state.unexpectedWrites++;
  };
  const response=res=>{
    const h=res.headers()['set-cookie']||'';
    if (new RegExp('(?:^|[\\n,]\\s*)'+COOKIE+'=').test(h)) state.cookieWrites++;
  };
  const save=()=>{need(Buffer.byteLength(JSON.stringify(report))<=48000,'bounded report');
    fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');checkpoint('Workspace supplement checkpoint');};
  const initial=await active(page), viewport=page.viewport();
  need(initial.label===ctx.inputs.organization && (initial.value===null || initial.value===s.w),'original active selection');
  report.initialExplicitSelection=initial.value===s.w;
  let f=null,failed=false;
  report.stage='seed';
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  page.on('request',request); page.on('response',response);
  try {
    await step('report-workspaces-seed',async()=>{
      f=fixture(s);
      report.originalSha256=f.before;
      report.fixture={workspaceSha256:sha(f.w),projectSha256:sha(f.p),unrelatedProjectSha256:sha(f.u),reportSha256:sha(f.r),unrelatedReportSha256:sha(f.t),workspaces:1,projects:2,reports:2,role:'owner'};
      save();
      // SQL cannot invalidate a cached Next layout. Reload this guarded local page
      // so the newly seeded membership appears in the real workspace selector.
      await ctx.go('/projects');
      await page.reload({waitUntil:'domcontentloaded',timeout:45000});
      await ctx.B.settle(page,350);
      need((await active(page)).label===ctx.inputs.organization,'seed preserves default workspace');
    });
    for (const kind of ['original','fixture']) for (const width of [1440,390]) {
      report.stage=kind+'-'+width;
      await step('report-workspaces-'+kind+'-'+width,async()=>{await visit(ctx,s,f,report,state,kind,width);save();});
    }
    need(report.visits.length===4 && report.images.length===12 && state.unexpectedWrites===0,'completed matrix');
  } catch (err) {
    failed=true;
    const frames=String(err.stack || '').match(/report-workspaces\.cjs:\d+:\d+/g);
    report.failure={at:(frames||[]).slice(0,4),error:/^Workspace supplement: [A-Za-z0-9 -]{1,74}$/.test(err.message) ? err.message : 'Supplement stopped'};
  } finally {
    try {
      if (f) {await page.setViewport({width:1440,height:1000}); await switchTo(ctx,s,s.w,ctx.inputs.organization,state);}
      const end=await active(page);
      report.restored=end.label===initial.label && end.value===s.w;
      report.originalPreserved=!!f && s.sql(s.original+';')===f.before;
      await page.setViewport(viewport);
      // Recheck process, source and Docker pins without any additional fixture writes.
      bound(ctx,pins,gate);
      need(report.restored && report.originalPreserved && state.unexpectedWrites===0,'restoration and custody');
    } catch {failed=true;}
    page.off('request',request);page.off('response',response);
    report.switches=state.switches;report.selectionPosts=state.selectionPosts;report.activeCookieWrites=state.cookieWrites;report.unexpectedWrites=state.unexpectedWrites;
    report.status=failed?'failed':'observations-recorded';if(!failed)report.stage='checked';save();
    obs.reportWorkspaces={file:'pages/report-workspaces.json',status:report.status,visits:report.visits.length,acceptanceClaim:false};
  }
  need(!failed,'failed; inspect bounded workspace evidence');
  return report;
}
module.exports={exercise};
