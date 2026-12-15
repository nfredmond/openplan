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
 let pins;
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
  try { await Project.inspect({...o,pins}); }
  catch(e) {
   const line=(e.stack||'').match(/project-suggestion\.cjs:(\d+):/);
   const reason=(e.message||'').split('\n')[0];
   const code=/^suggestion [a-zA-Z0-9 -]{1,70}$/.test(reason)?reason:'supplement stopped';
   fs.writeFileSync(path.join(out,'pages','project-stop-'+o.point+'.json'),JSON.stringify({point:o.point,line:line?Number(line[1]):0,code}),{flag:'wx',mode:0o600});
   throw new Error('Supplement stopped at '+o.point);
  }
 };
 const local=createRequire(filename);
 assert.equal(local.main,module);
 compiled(local,module,g.scanAwardScreens,g.writePlaceOutcome,g.observePlaceField,check);
}
