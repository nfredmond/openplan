'use strict';
const assert = require('node:assert/strict');
const G = require('./backup-guard.cjs');
const H = require('./claim-backup-step.cjs');
const { exchange, context, ids } = require('./claim-backup-controls.cjs');
const secondLink = '99999999-9999-4999-8999-999999999999';
const otherClaim = '88888888-8888-4888-8888-888888888888';
const origin = context.origin;
const at = n => '2026-12-15T12:00:00.12345' + n + '+00:00';

function fixture() {
  const route = '/api/measures/' + ids.measureId + '/claims/' + ids.claimId;
  const common = { ...ids, linkId:secondLink, documentCount:1 };
  const draft = { ...common, originalLinkId:ids.linkId, title:'Synthetic backup SYNTHETIC', initialVersion:at(0),
    attachedVersion:at(1), detachedVersion:at(2), version:at(3),
    actions:['paste','attach','detach','attach','stale'], detachedAndReattached:true, documentStatus:'ready',
    stale:{ status:409, reason:'stale-version', expectedUpdatedAt:at(0), error:H.STALE, alert:true,draftAfter:at(3) } };
  const locked = (status,n) => ({...common,status,version:at(n),backupEditable:false,reloaded:true});
  return { synthetic:{workspaceId:ids.workspaceId,measureId:ids.measureId,
    claims:[{id:ids.claimId,amount:100,reference:context.claim.reference,documentCount:1,backupTitle:draft.title,updatedAt:at(7)},
      {id:otherClaim,amount:50,documentCount:0}]},
    backup:{draft,submitted:locked('submitted',4),paid:locked('paid',7)},
    httpErrors:[{step:G.step,origin,route,status:409,method:'PATCH',primary:true}],
    console:[{step:G.step,kind:'error',origin,primary:true,route,message:'Failed to load resource: the server responded with a status of 409 (Conflict)'}],
    responses:[3,4,5,6].map(n=>({kind:'visible-control',method:'PATCH',status:200,route,expectedUpdatedAt:at(n)})),
    screens:['pasted-backup','stale-draft-refusal','submitted-backup','paid-backup','draft-before-backup'].flatMap(screen=>[1440,390].map(width=>({screen,width}))),
    steps:[G.step,'submitted-backup-reload-locked','paid-backup-reload-locked'].map(step=>({step,status:'passed'})) };
}
function runControls() {
  const names = [];
  function test(name, fn) { fn(); names.push(name); }
  const first={}, second={}, e={...H.scopeOf(context)};
  const finish=G.begin(first,second,e);
  const request=(x, extras={})=>({url:()=>x.url,method:()=>x.method,postData:()=>JSON.stringify(x.sent),redirectChain:()=>[],...extras});
  test('refuse wrong tab activation',()=>assert.throws(()=>G.arm(first,e,'/api/knowledge-base/documents/paste','POST'),/wrong page/));
  test('refuse incomplete actions',()=>assert.throws(finish,/incomplete write sequence/));
  test('refuse second session',()=>assert.throws(()=>G.begin(first,{},e),/page ownership/));
  test('allow outside boundary to restrict foreign request',()=>assert.equal(G.decide(first,request({url:'https://example.test',method:'POST'}),origin),null));
  test('refuse unarmed paste',()=>assert.equal(G.decide(second,request(exchange('paste')),origin),false));
  const csp = request({url:origin+'/api/csp-report',method:'POST'},
    { headers:()=>({'content-type':'application/csp-report'}), resourceType:()=> 'cspviolationreport' });
  test('permit native policy report through site filter',()=>assert.equal(G.decide(first,csp,origin),null));
  test('permit harmless MIME capitalization',()=>assert.equal(G.decide(second,{...csp,headers:()=>({'content-type':'application/CSP-Report'})},origin),null));
  for (const [what,over] of [
    ['fetch',{resourceType:()=>'fetch'}],['redirect',{redirectChain:()=>[{}]}],['query',{url:()=>csp.url()+'?extra=1'}],
    ['json',{headers:()=>({'content-type':'application/json'})}],['method',{method:()=>'PUT'}],
  ]) test('refuse unrelated policy report '+what,()=>assert.equal(G.decide(first,{...csp,...over},origin),false));
  test('refuse other origin for policy reports',()=>assert.equal(G.policyReport(csp,'https://example.test'),false));
  for (const [index,kind] of ['paste','attach','detach','attach','stale'].entries()) {
    const x = exchange(kind), page = kind === 'stale' ? first:second;
    if (index === 3) x.body.claimDocument.id = secondLink;
    const label = index+' '+kind+' ', path=new URL(x.url).pathname;
    test(label+'refuse wrong draft',()=>assert.throws(()=>G.arm(page,{...e,claimId:otherClaim},path,x.method),/draft scope/));
    test(label+'refuse wrong link',()=>assert.throws(()=>G.arm(page,{...e,linkId:otherClaim},path,x.method),/wrong action/));
    const confirm=G.arm(page,e,path,x.method);
    test(label+'refuse wrong page',()=>assert.equal(G.decide(page===first?second:first,request(x),origin),false));
    for (const [name,extra] of [
      ['query',{url:()=>x.url+'?query=1'}],['unexpected path',{url:()=>origin+'/api/knowledge-base/documents/delete'}],
      ['method',{method:()=>x.method==='POST'?'DELETE':'POST'}],['redirect',{redirectChain:()=>[{}]}],
      ['extra field',{postData:()=>JSON.stringify({...x.sent,extra:true})}],['wrong value',{postData:()=>JSON.stringify({...x.sent,[Object.keys(x.sent)[0]]:otherClaim})}],
      ['truncated',{postData:()=>'{'}],
    ]) test(label+'refuse '+name,()=>assert.equal(G.decide(page,request(x,extra),origin),false));
    const req=request(x,{postData:()=>JSON.stringify(Object.fromEntries(Object.entries(x.sent).reverse()))});
    test(label+'accept reordered properties',()=>assert.equal(G.decide(page,req,origin),true));
    test(label+'refuse replay',()=>assert.equal(G.decide(page,request(x),origin),false));
    test(label+'refuse different response source',()=>assert.throws(()=>confirm(request(x),x),/unobserved write/));
    confirm(req,x);
    if (kind==='paste') e.documentId=ids.documentId;
    if (kind==='attach') e.linkId=x.body.claimDocument.id;
  }
  test('refuse extra action',()=>assert.throws(()=>G.arm(first,e,new URL(exchange('stale').url).pathname,'PATCH'),/extra write/));
  test('covered entire attachment exchange',()=>assert.deepEqual(finish(),['paste','attach','detach','attach','stale']));
  test('refuse additional link',()=>assert.equal(G.decide(first,request(exchange('attach')),origin),false));
  test('accept correlated conflict',()=>G.validate(fixture(),origin));
  test('accept absent Chrome resource message',()=>G.validate({...fixture(),console:[]},origin));
  test('accept unrelated warning',()=>G.validate({...fixture(),console:[{kind:'warning'}]},origin));
  for (const [name,change,why] of [
    ['wrong origin',o=>o.httpErrors[0].origin='https://example.test',/unexpected response/],
    ['extra conflict',o=>o.httpErrors.push(o.httpErrors[0]),/unexpected response/],
    ['other method',o=>o.httpErrors[0].method='POST',/unexpected response/],
    ['wrong page',o=>o.httpErrors[0].primary=false,/unexpected response/],
    ['other console error',o=>o.console[0].message='another 409',/unexpected console/],
    ['wrong console path',o=>o.console[0].route+='/documents',/unexpected console/],
    ['extra page error',o=>o.console.push({kind:'pageerror'}),/unexpected console/],
    ['duplicate',o=>o.console.push(o.console[0]),/unexpected console/],
    ['other workspace',o=>o.backup.draft.workspaceId=otherClaim,/document scope/],
    ['missing alert',o=>o.backup.draft.stale.alert=false,/stale evidence/],
    ['generic refusal',o=>o.backup.draft.stale.error='conflict',/stale evidence/],
    ['wrong version',o=>o.backup.draft.stale.expectedUpdatedAt=at(2),/stale evidence/],
    ['no version change',o=>o.backup.draft.attachedVersion=at(0),/version order/],
    ['missing link',o=>delete o.backup.submitted.linkId,/locked link/],
    ['changed link',o=>o.backup.paid.linkId=ids.linkId,/locked link/],
    ['still editable',o=>o.backup.submitted.backupEditable=true,/locked link/],
    ['omitted action',o=>o.backup.draft.actions.pop(),/document scope/],
    ['wrong claim',o=>o.synthetic.claims.reverse(),/claim scope/],
    ['missing width',o=>o.screens.pop(),/proof: screen/],
    ['fresh request stale',o=>o.responses[0].expectedUpdatedAt=at(0),/fresh decision/],
    ['missing status',o=>o.steps.pop(),/missing backup step/],
  ]) test('refuse '+name,()=>{const o=fixture();change(o);assert.throws(()=>G.validate(o,origin),why);});
  return names;
}
module.exports={fixture,runControls};
if (require.main === module) process.stdout.write(JSON.stringify(process.argv[2]==='fixture'?fixture():runControls())+'\n');
