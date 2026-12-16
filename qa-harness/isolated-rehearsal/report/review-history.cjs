'use strict';
// Run inside a fresh, manually dispatched Linux job against its new project only.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const { inspect } = require('./review-nav.cjs');
const APP = require('./review-pin.cjs');
const ORIGIN = 'http://localhost:3590';
const SQL = 'supabase_db_award1212';
const HEX = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const NOTE = 'Traffic count source needs review.';
const GATES = [
  ['ca_stage_gates_v0_1', 'G01_INITIATION_AUTHORIZATION', 'G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS', 'ca_stage_gates_v0.1'],
  ['us_federal_aid_stage_gates_v0_1', 'programming-eligibility', 'agreement-pe-authorization', 'us_federal_aid_stage_gates_v0.1'],
];
function need(ok, msg) { if (!ok) throw Error('Project review check failed at ' + msg); }
function hash(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function run(cmd,args,dir,input) {
  try {
    return execFileSync(cmd,args,{cwd:dir,timeout:45000,stdio:['pipe','pipe','pipe'],input,encoding:'utf8'}).trim();
  } catch { throw Error('Isolated project review command failed'); }
}
function local(ctx) {
  const {ids, inputs, observations: obs, out} = ctx;
  const env = obs.environment;
  const op = process.env.REVIEW_OPERATOR, label = path.basename(out);
  need(process.env.CI==='true' && process.platform==='linux' && process.env.REVIEW_SCOPE==='overview461' &&
       HEX.test(op) && op!==APP && HEX.test(APP) && process.env.REVIEW_APP===APP &&
       env.commit===APP && env.actualMigrationCount===461 && env.actualMigrationLatest==='20261215000200' &&
       env.stackProjectId==='award1212' && env.appOrigin===ORIGIN && env.stackApiOrigin==='http://127.0.0.1:58591' &&
       env.productionMode==='next-start' && !!env.buildId, 'isolated run');
  const root=path.resolve(__dirname,'../..');
  const operator=path.join(root,'operator');
  need(env.buildTree===path.join(root,'application') && path.resolve(__dirname)===path.join(root,'checks','report') &&
       path.resolve(out)===path.join(__dirname,'runs',label) && /^ci[1-9][0-9]+a1$/.test(label) && label===process.env.REVIEW_LABEL &&
       inputs.projectName==='Synthetic report standing '+label+' demonstration project' &&
       ids.projectId===obs.synthetic.projectId && ids.workspaceId===obs.synthetic.workspaceId &&
       UUID.test(ids.projectId) && UUID.test(ids.workspaceId) && ids.projectId!==ids.workspaceId, 'synthetic project');
  for (const [repo,pin] of [[env.buildTree,APP],[operator,op]]) {
    need(run('git',['rev-parse','HEAD'],repo)===pin && !run('git',['status','--porcelain'],repo),'committed source');
  }
  need(fs.readFileSync(path.join(env.buildTree,'openplan/.next/BUILD_ID'),'utf8').trim()===env.buildId,'running build');
  for (const file of ['report-browser.cjs','report-steps.cjs','review-pin.cjs','review-nav.cjs','review-history.cjs']) {
    const stamp=hash(fs.readFileSync(path.join(__dirname,file)));
    need(hash(fs.readFileSync(path.join(operator,'qa-harness/isolated-rehearsal/report',file)))===stamp &&
         obs.sourcePins[path.join(__dirname,file)]===stamp,'operator files');
  }
  const bridge='measure-job-'+label.slice(2).replace('a','-');
  const meta=run('docker',['inspect',SQL,'--format','{{.State.Running}}|{{index .Config.Labels "com.supabase.cli.project"}}|{{json .NetworkSettings.Networks}}'],root).split('|');
  const network=run('docker',['network','inspect',bridge,'--format','{{index .Options "com.docker.network.bridge.host_binding_ipv4"}}'],root);
  need(meta[0]==='true' && meta[1]==='award1212' && Object.hasOwn(JSON.parse(meta[2]),bridge) && network==='127.0.0.1','loopback database');
  const command = statement => run('docker',['exec','-i',SQL,'psql','-XAtq','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1'],root,statement);
  const migration = command("select count(*), max(version) from supabase_migrations.schema_migrations;");
  need(migration==='461|20261215000200','installed database');
  return {command, pins:Object.freeze({app:APP, operator:op, buildId:env.buildId, projectId:ids.projectId,
    workspaceId:ids.workspaceId, heading:'Project review', holdText:NOTE})};
}
function activeGate(ctx, index) {
  const [template,first,second,name]=GATES[index];
  const data=JSON.parse(fs.readFileSync(path.join(ctx.observations.environment.buildTree,'openplan/src/lib/stage-gates/templates',name+'.json'),'utf8'));
  need(data.template_id===template && data.gate_order[0]===first && data.gate_order[1]===second,'gate vocabulary');
  const label=data.gates.find(g=>g.gate_id===second).name;
  return {template,first,second,label,count:data.gates.length};
}
// Every variable in the SQL is a fixed literal, a canonical UUID or the exact job label.
function fixture(ctx, gate, d) {
  const {command,pins}=local(ctx);
  const {workspaceId:w,projectId:p}=pins;
  const {id:h,decided_by:a}=d;
  need(UUID.test(a) && UUID.test(h) && d.workspace_id===w && d.project_id===p && d.template_id===gate.template &&
       d.decision==='HOLD' && d.rationale===NOTE && Array.isArray(d.missing_artifacts) && !d.missing_artifacts.length &&
       d.gate_id===gate.second && d.run_id===null && d.county_run_id===null && d.model_run_id===null &&
       d.metadata?.gateName===gate.label && d.metadata?.source==='api.stage_gates.decisions','saved decision and actor');
  const only="workspace_id='"+w+"' and project_id='"+p+"'";
  const tag=process.env.REVIEW_LABEL;
  const marked="metadata->>'syntheticReview'='"+tag+"'";
  const identity=[
    "select count(*) from public.stage_gate_decisions d",
    "join public.projects p on p.id=d.project_id and p.workspace_id=d.workspace_id",
    "join public.workspaces w on w.id=d.workspace_id",
    "join public.workspace_members m on m.workspace_id=d.workspace_id and m.user_id=d.decided_by",
    "join auth.users u on u.id=m.user_id and u.email_confirmed_at is not null",
    "where d.id='"+h+"' and d.workspace_id='"+w+"' and d.project_id='"+p+"' and d.decided_by='"+a+"'",
    "and m.role='owner' and u.email like 'report-%@openplan.test' and p.name='"+ctx.inputs.projectName+"'",
    "and d.template_id='"+gate.template+"' and w.stage_gate_template_id=d.template_id",
    "and d.decision='HOLD' and d.gate_id='"+gate.second+"' and d.rationale='"+NOTE+"' and d.missing_artifacts='[]'::jsonb",
    "and d.metadata->>'source'='api.stage_gates.decisions'",
    "and (select count(*) from public.projects where name='"+ctx.inputs.projectName+"')=1"
  ].join(' ');
  const all=' from public.stage_gate_decisions where '+only;
  const start="select count(*)"+all;
  const checks=identity+";\n"+start+";";
  need(command(checks)==='1\n1','unique saved owner hold');
  need(command(identity+" and true;")==='1' && command(identity.replace("d.decision='HOLD'","d.decision='PASS'")+";")==='0','before controls');
  const pass = "Synthetic later review. No project authorization.";
  const statements=[
    "begin; set local statement_timeout='20s'; set local lock_timeout='3s';",
    "do $guard$ begin if ("+identity+")<>1 or ("+start+")<>1 then raise exception 'unexpected fixture'; end if; end $guard$;",
    "set local role authenticated; set local request.jwt.claim.sub='"+a+"';",
    "set local request.jwt.claims='"+JSON.stringify({sub:a,role:"authenticated"})+"';",
    "do $actor$ begin if auth.uid() is distinct from '"+a+"'::uuid or current_user<>'authenticated' then raise exception 'actor mismatch'; end if; end $actor$;",
    "insert into public.stage_gate_decisions (workspace_id,project_id,template_id,gate_id,decision,rationale,decided_by,decided_at,metadata)",
    "select d.workspace_id,d.project_id,d.template_id,'"+gate.first+"','PASS','"+pass+"',auth.uid(),",
    "d.decided_at + n*interval '1 microsecond',jsonb_build_object('syntheticReview','"+tag+"','ordinal',n)",
    "from public.stage_gate_decisions d cross join generate_series(1,200) n where d.id='"+h+"' and "+only+";",
    "do $proof$ begin if ("+start+")<>201 or ("+start+" and "+marked+" and decision='PASS' and gate_id='"+gate.first+"')<>200",
    "or (select id"+all+" order by decided_at desc,id desc offset 200 limit 1) is distinct from '"+h+"'::uuid then raise exception 'unexpected history'; end if; end $proof$;",
    "commit;"
  ];
  need(command(statements.join('\n'))==='','synthetic 200-row write');
  const exact=[
    "select count(*), count(distinct decided_at), count(*) filter (where decision='PASS' and gate_id='"+gate.first+"' and "+marked+"),",
    "count(*) filter (where id='"+h+"' and decision='HOLD' and gate_id='"+gate.second+"'),",
    "count(distinct decided_by),bool_and(decided_by='"+a+"'),(array_agg(id order by decided_at desc,id desc))[201]='"+h+"',",
    "extract(microseconds from max(decided_at)-min(decided_at))::integer"+all+";"
  ].join(' ');
  const result=command(exact);
  need(result==='201|201|200|1|1|t|t|200' && command(identity+";")==='1' && command(exact.replace('[201]','[200]'))==='201|201|200|1|1|t|f|200','history order and control');
  return {savedStatus:201, gate:gate.second, priorGate:gate.first, count:201, passRows:200, distinctTimes:201,
    holdOrdinal:201, spanMicroseconds:200, verifiedOwner:true, actorSha256:hash(a), holdSha256:hash(h), guardControls:3};
}

async function record(ctx, gate) {
  const {page, B, observations: obs, ids}=ctx;
  const root='#project-review-gate-'+gate.second;
  const route='/api/stage-gates/decisions';
  await page.waitForSelector(root,{visible:true,timeout:30000});
  await B.clickText(page,root+' button','Record decision',{exact:true});
  await page.waitForSelector(root+' form',{visible:true});
  await page.click(root+' input[type="radio"][value="HOLD"]');
  await B.typeInto(await page.$(root+' form textarea'),NOTE);
  const pending=page.waitForResponse(r=>r.url()===ORIGIN+route && r.request().method()==='POST',{timeout:60000})
    .then(r=>r,()=>null);
  await B.clickText(page,root+' button[type="submit"]','Save decision',{exact:true});
  const response=await pending;
  need(response?.status()===201,'manual decision status');
  const body=JSON.parse(response.request().postData());
  need(Object.keys(body).sort().join(',')==='decision,gateId,missingArtifacts,projectId,rationale,workspaceId' &&
       body.workspaceId===ids.workspaceId && body.projectId===ids.projectId && body.gateId===gate.second &&
       body.decision==='HOLD' && body.rationale===NOTE && Array.isArray(body.missingArtifacts) && !body.missingArtifacts.length,
       'manual decision request');
  const saved=await B.readJson(response);
  need(saved?.decision && !saved.recovered,'new saved hold');
  obs.responses.push({kind:'ui-response',route,method:'POST',status:201});
  await page.waitForFunction((selector,expected)=>document.querySelector(selector+' .module-record-summary')?.textContent===expected,
    {timeout:30000},root,NOTE);
  return saved.decision;
}
async function image(ctx,name,report) {
  const {page,out}=ctx, {width,height}=page.viewport();
  const file='screens/review-history-'+name+'-'+width+'.png';
  const target=path.join(out,file);
  need(!fs.existsSync(target),'new image');
  const bytes=await page.screenshot({path:target,fullPage:false});
  report.images.push({file,width,height,sha256:hash(bytes)});
}
async function follow(ctx,gate,report) {
  const {page,go,B,ids,inputs}=ctx;
  for (const width of [1440,390]) {
    await page.setViewport({width,height:width===390?900:1000});
    const begin=Date.now();
    await go('/my-work');
    const href='/projects/'+ids.projectId+'#project-governance';
    const filter='a.module-record-title[href="'+href+'"]';
    await page.waitForSelector(filter,{visible:true,timeout:25000});
    const found=await page.$$(filter);
    need(found.length===1,'one current hold link');
    const link=found[0];
    const row=await link.evaluate(el=>{
      const box=el.closest('.module-record-row');
      box.scrollIntoView({block:'center',behavior:'instant'});
      return {title:el.innerText,detail:box?.innerText,clear:document.documentElement.scrollWidth<=innerWidth+1,
              count:[...el.closest('article').querySelectorAll('.module-record-row')].length};
    });
    need(row.title===inputs.projectName && row.count===1 && row.detail.includes('Gate on hold') &&
         row.detail.includes(NOTE) && row.detail.includes(gate.label) && !row.detail.includes(gate.second) && row.clear,'queue identity');
    const queueMs=Date.now()-begin;
    await image(ctx,'my-work',report);
    const opened=Date.now();
    await link.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(url=>location.href===url && document.querySelector('#project-governance'),
      {timeout:45000},ORIGIN+href);
    await B.settle(page,550);
    const landing=await page.evaluate((gate,text)=>{
      const board=document.querySelector('#project-governance'), title=board.querySelector('h2'), box=title.getBoundingClientRect();
      const gateEl=id=>document.getElementById('project-review-gate-'+id);
      return {
        visible:box.top>=0 && box.bottom<innerHeight && title.contains(document.elementFromPoint(box.left+8,box.top+box.height/2)),
        top:box.top,
        dates:[...board.querySelectorAll('dl dd')].map(el=>el.innerText.trim()),
        first:gateEl(gate.first)?.innerText.includes('Pass') && !gateEl(gate.first)?.innerText.includes(text),
        second:gateEl(gate.second)?.innerText.includes('Hold') && gateEl(gate.second)?.innerText.includes(text),
        visibleReasons:[...board.querySelectorAll('.module-record-summary')].filter(el=>el.innerText.trim()===text).length,
        overflow:document.documentElement.scrollWidth>innerWidth+1
      };
    },gate,NOTE);
    report.visits.push({width,queueMs,projectMs:Date.now()-opened,...landing});
    await image(ctx,'review',report);
    need(landing.visible && !landing.overflow && landing.dates.join(',')==='1,1,'+(gate.count-2) &&
         landing.first && landing.second && landing.visibleReasons===1,'hold landing and totals');
    const reportPath='/reports?projectId='+ids.projectId;
    const entry=await page.$('nav[aria-label="Related work"] a[href="'+reportPath+'"]');
    need(entry && await entry.evaluate(el=>el.innerText.trim()==='Reports for this project' && !!el.getClientRects().length),'related Reports');
    await entry.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await entry.click();
    await page.waitForFunction(route=>location.pathname+location.search===route,{timeout:30000},reportPath);
    await B.settle(page,350);
    const open=await page.waitForSelector('[data-testid="report-creator-open"]',{visible:true});
    await open.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await open.click();
    const field=await page.waitForSelector('#report-creator-projectId',{visible:true,timeout:20000});
    need(await field.evaluate((el,id)=>el.value===id,ids.projectId),'selected report project');
    report.visits.at(-1).selected=true;
    await image(ctx,'selected',report);
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]',{hidden:true,timeout:12000});
  }
  await page.setViewport({width:1440,height:1000});
}

async function exercise(ctx,create,artifact) {
  const {page,step,checkpoint,out,go,ids,observations:obs}=ctx;
  const history={schema:'private.review-history.v1',acceptanceClaim:false,visits:[],images:[],artifacts:[],complete:false};
  const file=path.join(out,'pages','review-history.json');
  const note=stage=>{
    history.stage=stage;
    fs.writeFileSync(file,JSON.stringify(history,null,2),{flag:stage==='start'?'wx':'w'});
    checkpoint('Review '+stage);
  };
  note('start');
  const {pins}=local(ctx);
  history.pins=pins;
  obs.limitations.push('For project review only, an identified owner saves one hold. A separate authenticated SQL fixture adds 200 later synthetic passes under that owner in the disposable stack. This does not demonstrate 200 manual reviews or concurrency.');
  let gate;
  await step('review-save-and-seed',async()=>{
    note('enter-project');
    await go('/projects/'+ids.projectId+'?tab=overview');
    const visible=await page.evaluate(ids=>ids.map(id=>Boolean(document.querySelector('#project-review-gate-'+id)?.getClientRects().length)),GATES.map(row=>row[2]));
    need(visible.filter(Boolean).length===1,'bound gate');
    gate=activeGate(ctx,visible.indexOf(true));
    note('manual-record');
    const saved=await record(ctx,gate);
    note('manual-saved');
    history.db=fixture(ctx,gate,saved);
    note('verified-history');
  });
  await step('review-follow-hold',async()=>{
    try { await follow(ctx,gate,history); } finally { note('follow-observations'); }
  });
  note('verify-overview');
  await inspect({...ctx,reviewPins:pins});
  await step('review-print-hold',async()=>{
    note('new-report');
    await create('held-review');
    note('download-report');
    await artifact('held-review',history.artifacts);
    const copy=history.artifacts[0];
    const bytes=fs.readFileSync(path.join(out,'downloads/held-review.html'));
    const text=fs.readFileSync(path.join(out,'pages/held-review-artifact-text.txt'),'utf8').replace(/\s+/g,' ');
    need(history.artifacts.length===1 && obs.artifacts.length===2 &&
         !obs.artifacts.some(a=>a.artifactId===copy.artifactId || a.sha256===copy.sha256) &&
         hash(bytes)===copy.sha256 && copy.offlineScan && copy.rendered &&
         text.includes('1 pass • 1 hold • '+(gate.count-2)+' not started') &&
         text.includes(gate.label) && text.includes(NOTE) && !text.includes('No formal HOLD decision is recorded'),
         'retained printed hold');
    history.complete=true;
    note('checked');
  });
  await require('./report-workspaces.cjs').exercise(ctx,pins,gate);
  await require('./report-viewer.cjs').exercise(ctx,pins,gate);
  await require('./report-region.cjs').exercise(ctx,pins,gate);
  ctx.reserveContinuation(async () => {
    await require('./report-crash.cjs').exercise(ctx,pins,gate);
    await ctx.step('health-crash-end', () => ctx.B.readHealth());
  });
}
module.exports={exercise};
