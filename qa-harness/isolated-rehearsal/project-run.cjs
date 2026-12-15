'use strict';
// Supplemental Linux exercise only. Keep the original browser journey, register
// and place observations. The separate baseline still exercises projectless history.
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {compileFunction}=require('node:vm'), {createRequire}=require('node:module');
const {createHash}=require('node:crypto');
const Project=require('./project-suggestion.cjs');
const input=name=>fs.readFileSync(name,'utf8').replace(/\r\n/g,'\n');
const sha=s=>createHash('sha256').update(s).digest('hex');
const filename=path.resolve('award-job-journey.js');
const guardPath=path.join(__dirname,'grant-screen-guard.cjs'), guardSource=input(guardPath);
const hexdigest=/^[a-f0-9]{40}$/;
assert.equal(sha(guardSource),Project.OPERATOR_SOURCES['grant-screen-guard.cjs']);
const delimiter='// Compile the reviewed journey in memory with reversible insertions.';
assert.equal(guardSource.split(delimiter).length,2);
const isolated=guardSource.split(delimiter)[0]+
 '\nreturn { preflight, ANCHOR, REPLACEMENT, PLACE_ANCHOR, PLACE_EXTRA, CLICK_ANCHOR, CLICK_EXTRA, scanAwardScreens, writePlaceOutcome, observePlaceField };';
const g=compileFunction(isolated,['require','__filename','__dirname'],{filename:guardPath})(createRequire(guardPath),guardPath,__dirname);
function compose(source) {
 const supplemental=Project.inject(source,Project.SOURCES);
 const changes=[[g.ANCHOR,g.REPLACEMENT],[g.PLACE_ANCHOR,g.PLACE_EXTRA],[g.CLICK_ANCHOR,g.CLICK_EXTRA]];
 let full=supplemental;
 for(const [from,to] of changes){
  assert.equal(full.split(from).length,2);
  full=full.replace(from,to);
 }
 let clean=full;
 for(const [from,to] of changes.reverse())clean=clean.replace(to,from);
 assert.equal(clean,supplemental);
 for(const insert of Object.values(Project.CALLS)){
  assert.equal(clean.split(insert).length,2);
  clean=clean.replace('\n'+insert,'');
 }
 assert.equal(clean,source);
 return compileFunction(full.replace(/^#![^\n]*/,''),['require','module','grantScreenScan','writePlaceOutcome','observePlaceField','checkProjectSuggestion'],{filename});
}

function attachStale(pins) {
 const Stale=require('./award-stale.cjs'),net=require('node:net');
 assert.equal(process.env.STALE_SCOPE,'award-stale462');
 assert.match(process.env.STALE_SOCKET||'',/^\/tmp\/private-grant-[a-z0-9_]+\/check\.sock$/);
 assert.ok(fs.lstatSync(process.env.STALE_SOCKET).isSocket());
 const machine=Object.freeze({database:'supabase_db_award1212',migrationCount:462,migrationLatest:'20261215000300',
   runId:process.env.GITHUB_RUN_ID,attempt:process.env.GITHUB_RUN_ATTEMPT,buildId:process.env.STALE_BUILD});
 const specifics=Object.freeze({...pins,scope:'award-stale462',mode:'rehearsal',acceptanceClaim:false,
   appRoot:path.resolve(process.cwd(),'..'),machine,moduleSha256:process.env.STALE_MODULE,verifierSha256:process.env.STALE_VERIFIER});
 const {workspaceId,projectId,awardId,probeId,requestIds}=specifics;
 const dbCheckpoint=label=>new Promise((resolve,reject)=>{
   const client=net.createConnection(process.env.STALE_SOCKET),parts=[];
   const fail=()=>{client.destroy();reject(new Error('stale checkpoint refused'));};
   client.setTimeout(55000,fail);
   client.on('error',fail);
   let length=0;
   client.on('connect',()=>client.write(JSON.stringify({label,role:specifics.role,ids:{workspaceId,projectId,awardId,probeId,requestIds}})+'\n'));
   client.on('data',bytes=>{length+=bytes.length;if(length>524289)fail();else parts.push(bytes);});
   client.on('end',()=>{
    try {
     const value=Buffer.concat(parts).toString('utf8');
     assert.ok(value.endsWith('\n') && value.split('\n').length===2);
     resolve(JSON.parse(value));
    } catch { fail(); }
   });
 });
 const awardStale=Stale.create({pins:specifics,Project,dbCheckpoint});
 const sourcePath=path.join(__dirname,'project-suggestion.cjs'),source=input(sourcePath);
 const injected=Stale.inject(source);
 const altered={exports:{}};
 compileFunction(injected,['require','module','__filename','__dirname','awardStale'],{filename:sourcePath})(
  createRequire(sourcePath),altered,sourcePath,__dirname,awardStale);
 assert.deepEqual(altered.exports.SOURCES,Project.SOURCES);
 assert.deepEqual(altered.exports.OPERATOR_SOURCES,Project.OPERATOR_SOURCES);
 return Object.freeze({inspect:altered.exports.inspect,abort:awardStale.abort,verify:out=>{
  const report=JSON.parse(input(path.join(out,'pages/award-stale.json')));
  assert.equal(report.complete,true);
  const result=Stale.controls({source,pins:specifics,prepared:report.frames[0].facts,traffic:report.traffic});
  fs.writeFileSync(path.join(out,'pages/award-stale-controls.json'),JSON.stringify(result)+'\n',{flag:'wx',mode:0o600});
 }});
}

const original=input(filename);
const compiled=compose(original);
function validatePins(p){
 assert.equal(p.origin,'http://localhost:3590','exact loopback');
 assert.match(p.app,hexdigest);
 assert.match(p.operator,hexdigest);
 assert.equal(p.app,p.ciAppSha,'app pin');
 assert.equal(p.app,require('./award_follow_review.cjs').APP,'observer pin');
 assert.deepEqual(p.sources, Project.SOURCES,'frozen sources');
 assert.deepEqual(p.operatorSources, Project.OPERATOR_SOURCES,'frozen operator');
}
if(process.argv.length===3 && process.argv[2]==='--check'){
 // Compiling leaves all application and browser code unexecuted.
 assert.throws(()=>compose(original.replace(Project.ANCHORS.open,'')));
 assert.throws(()=>compose(original.replace(Project.ANCHORS.closed,Project.ANCHORS.open)));
 assert.throws(()=>compose(original+' '));
 const windows=original.replaceAll('\n','\r\n');
 assert.notEqual(windows,original);
 assert.equal(Project.inject(windows).replaceAll('\r\n','\n'),Project.inject(original));
 const good={app:process.env.OPENPLAN_GRANT_SCREEN_PIN,ciAppSha:process.env.PROJECT_CI_APP,
  operator:process.env.PROJECT_OPERATOR,origin:Project.ORIGIN,sources:Project.SOURCES,operatorSources:Project.OPERATOR_SOURCES};
 validatePins(good);
 const args=['node','check.cjs','--mode','rehearsal','--base-url',Project.ORIGIN,'--role','county',
  '--place-kind','county','--place-query','County','--inputs','local.json','--expected-commit',good.app,
  '--executor-agent','test','--executor-model','none','--out','folder','--confirm-timeout-minutes','8',
  '--email','owner','--confirm-link-file','a','--member-email','member','--member-confirm-link-file','b',
  '--second-email','second','--second-confirm-link-file','c'];
 Project.checkCommand(args);
 Project.checkCommand(['/opt/hostedtoolcache/node/bin/node',...args.slice(1)]);
 for(const [from,to] of [['--role','--hosted'],['rehearsal','proof'],['rehearsal','local'],
   [Project.ORIGIN,'https://example.invalid'],['--out','--mode'],['local.json','--base-url']]) {
  assert.throws(()=>Project.checkCommand(args.map(s=>s===from?to:s)),{name:'AssertionError'});
 }
 assert.throws(()=>Project.checkCommand([...args,'--hosted']),{name:'AssertionError'});

 const csp={'document-uri':Project.ORIGIN+'/invoicing?test=123','effective-directive':'script-src','blocked-uri':'eval',disposition:'report'};
 const report=(body={},details={})=>Project.policyReport({url:()=>Project.ORIGIN+'/api/csp-report',
   method:()=>'POST',redirectChain:()=>[],resourceType:()=>'other',headers:()=>({'content-type':'application/csp-report'}),
   postData:()=>JSON.stringify({'csp-report':{...csp,...body}}),...details});
 const receipt={surface:'invoices',disposition:'report',directive:'script-src',blocked:'eval'};
 assert.deepEqual(report(),receipt);
 assert.deepEqual(report({'script-sample':'sample'}, {resourceType:()=>'cspviolationreport'}),receipt);
 assert.deepEqual(report({'document-uri':Project.ORIGIN+'/grants'}),{...receipt,surface:'grants'});
 for (const fields of [{disposition:'enforce'},{disposition:null},{'effective-directive':'img-src'},
     {'blocked-uri':'other'},{'document-uri':Project.ORIGIN+'/settings'},{'document-uri':'https://example.invalid/invoicing'}]) {
   assert.equal(report(fields),null);
 }
 for (const invalid of [{url:()=>Project.ORIGIN+'/api/csp-report?q=x'},{url:()=>'http://localhost:3591/api/csp-report'},
      {url:()=>Project.ORIGIN+'/api/invoicing/invoices'},{method:()=>'PATCH'},{redirectChain:()=>[1]},
      {resourceType:()=>'fetch'},{headers:()=>({'content-type':'application/json'})},
      {headers:()=>({'content-type':'application/csp-report','next-action':'x'})},{postData:()=>undefined},
      {postData:()=>'{'},{postData:()=>JSON.stringify({'csp-report':csp,action:1})}]) assert.equal(report({},invalid),null);
 validatePins({...good,other:1});
 for (const values of [{app:'0'.repeat(40)},{ciAppSha:good.app.slice(0,12)},{operator:'invalid'},
  {app:'0'.repeat(40),ciAppSha:'0'.repeat(40)}, {origin:'https://example.invalid'}, {sources:{}}, {operatorSources:{}}]) {
  assert.throws(()=>validatePins({...good,...values}),{name:'AssertionError'});
 }
 if(process.env.STALE_SCOPE) {
  assert.equal(process.env.STALE_SCOPE,'award-stale462');
  const Stale=require('./award-stale.cjs'), file=path.join(__dirname,'project-suggestion.cjs'), src=input(file);
  const injected=Stale.inject(src);
  assert.equal(injected,Stale.inject(src.replaceAll('\n','\r\n')));
  assert.throws(()=>Stale.inject(src+' '),/stale injection source/);
  compileFunction(injected,['require','module','__filename','__dirname','awardStale'],{filename:file});
 }
 console.log('Verified project draft injections and source refusals');
} else {
 Project.checkCommand(process.argv);
 const {pin,role,out}=g.preflight(filename);
 assert.equal(process.env.CHECK_PROJECT_SUGGESTION,'1');
 assert.equal(process.platform,'linux');
 assert.equal(pin,process.env.PROJECT_CI_APP);
 assert.match(process.env.PROJECT_OPERATOR||'',hexdigest);
 const options=Object.freeze({app:pin,ciAppSha:process.env.PROJECT_CI_APP,
  operator:process.env.PROJECT_OPERATOR,origin:Project.ORIGIN,role,operatorRoot:__dirname,
  outputRoot:path.join(__dirname,'rehearsals'),sources:Project.SOURCES,operatorSources:Project.OPERATOR_SOURCES});
 validatePins(options);
 let pins,stale;
 const check=async o=>{
  assert.equal(o.out,out);
  if(!pins){
   assert.equal(o.point,'open');
   const {state,ids,page,B}=o;
   let subject;
   try {
    const session=B.sessionTokenFromCookies(await page.cookies());
    subject=JSON.parse(Buffer.from(session.split('.')[1],'base64url').toString('utf8')).sub;
   }catch{throw new Error('No local session identity');}
   assert.ok(subject);
   pins=Object.freeze({...options,ownerSubject:subject,ownerEmail:o.options.email,
    workspaceId:ids.workspaceId,workspaceName:state.workspaceName,projectId:ids.projectId,
    projectName:state.projectName,awardId:state.award.awardId,awardTitle:state.award.title,
    probeId:ids.overCeilingDraftId,requestIds:Object.freeze(state.requests.map(r=>r.invoiceId)),probeAmountCents:25000000});
  }
  let ok=false;
  try {
   if(process.env.STALE_SCOPE && !stale) stale=attachStale(pins);
   await (stale||Project).inspect({...o,pins});
   if(stale && o.point==='closed') stale.verify(o.out);
   ok=true;
  }
  catch(e) {
   const line=(e.stack||'').match(/project-suggestion\.cjs:(\d+):/);
   const reason=(e.message||'').split('\n')[0];
   const code=/^suggestion [a-zA-Z0-9 -]{1,70}$/.test(reason)?reason:'supplement stopped';
   fs.writeFileSync(path.join(out,'pages','project-stop-'+o.point+'.json'),JSON.stringify({point:o.point,line:line?Number(line[1]):0,code}),{flag:'wx',mode:0o600});
   if(process.env.STALE_SCOPE) {
    const frames=(e.stack||'').match(/(?:award-stale|project-run)\.cjs:\d+:\d+/g)||[];
    const kind=['AssertionError','ProtocolError','TimeoutError','TypeError','Error','ReferenceError','TargetCloseError'].includes(e.name)?e.name:'other';
    const operation=['Runtime.callFunctionOn','Page.captureScreenshot','Runtime.evaluate','Input.dispatchMouseEvent','Page.bringToFront','DOM.scrollIntoViewIfNeeded','Network.getResponseBody'].find(x=>(e.message||'').includes(x))||'other';
    const cl=(e.message||'').split('\n')[0];
    const why=/^stale [a-zA-Z0-9 -]{1,70}$/.test(cl)?cl:'stale step stopped';
    fs.writeFileSync(path.join(out,'pages','stale-stop-'+o.point+'.json'),JSON.stringify({point:o.point,frames:frames.slice(0,6),why,kind,operation}),{flag:'wx',mode:0o600});
   }
   throw new Error('Supplement stopped at '+o.point);
  } finally {
   if (stale && (!ok || o.point==='closed')) await stale.abort();
  }
 };
 const local=createRequire(filename);
 assert.equal(local.main,module);
 compiled(local,module,g.scanAwardScreens,g.writePlaceOutcome,g.observePlaceField,check);
}
