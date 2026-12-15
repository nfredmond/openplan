'use strict';
// Record native, report-only browser notices separately from workspace writes.
// Never store a header, raw body, URL, cookie or account name.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const ORIGIN = 'http://localhost:3590';
function policyReport(request, projects) {
  try {
    if (request.url() !== ORIGIN + '/api/csp-report' || request.method() !== 'POST' ||
        request.redirectChain().length !== 0 || !['other', 'cspviolationreport'].includes(request.resourceType())) return null;
    const headers = request.headers();
    if (headers['content-type']?.toLowerCase() !== 'application/csp-report' || 'next-action' in headers || 'rsc' in headers) return null;
    const data = request.postData();
    if (typeof data !== 'string' || Buffer.byteLength(data) > 16384) return null;
    const parsed = JSON.parse(data), body = parsed['csp-report'];
    if (Object.keys(parsed).length !== 1 || body?.disposition !== 'report' ||
        body['effective-directive'] !== 'script-src' || body['blocked-uri'] !== 'eval') return null;
    const doc = new URL(body['document-uri']);
    if (doc.origin !== ORIGIN || doc.username || doc.password) return null;
    const query = [...doc.searchParams.keys()];
    const match = doc.pathname === '/projects' && query.length === 0 ? 'list' :
      projects.some(id => id && doc.pathname === '/projects/' + id) &&
        (!query.length || (query.length === 1 && doc.searchParams.get('tab')==='overview')) ? 'project' :
      doc.pathname === '/reports' && query.length === 1 && projects.filter(Boolean).includes(doc.searchParams.get('projectId')) ? 'reports' : null;
    return match && { surface:match, disposition:'report', directive:'script-src', blocked:'eval' };
  } catch { return null; }
}
function record(req, report, projects) {
  const notice = policyReport(req, projects);
  if (notice && report.policyReports.length < 48) {
    report.policyReports.push(notice);
    return true;
  }
  // Only classify a refused request. Keep the failure even if a reason is unknown.
  const u=new URL(req.url());
  report.refused ??= [];
  if (report.refused.length<6) report.refused.push({
    local:u.origin===ORIGIN, policy:u.pathname==='/api/csp-report', query:Boolean(u.search),
    method:['POST','PATCH','PUT','DELETE','OPTIONS'].includes(req.method())?req.method():'other',
    pathHash:crypto.createHash('sha256').update(u.pathname).digest('hex'), kind:req.resourceType(),
    nativeMime:req.headers()['content-type']==='application/csp-report', action:'next-action' in req.headers()
  });
  return false;
}
function controls() {
  const id='11111111-1111-1111-1111-111111111111', doc=ORIGIN+'/projects/'+id+'?tab=overview';
  const body={'document-uri':doc,disposition:'report','blocked-uri':'eval','effective-directive':'script-src'};
  const text=(change,extra={})=>JSON.stringify({'csp-report':{...body,...change},...extra});
  const base={url:()=>ORIGIN+'/api/csp-report',method:()=>'POST',redirectChain:()=>[],headers:()=>({'content-type':'application/csp-report'}),resourceType:()=>'cspviolationreport',postData:()=>text({})};
  const good=[{}, {postData:()=>text({'line-number':1})}, {resourceType:()=>'other'}, {postData:()=>text({'document-uri':ORIGIN+'/reports?projectId='+id})}, {postData:()=>text({'document-uri':ORIGIN+'/projects'})}];
  const bad=[{url:()=>ORIGIN+'/api/workspaces/active'},{url:()=>base.url()+'?a=1'},{method:()=>'PATCH'},{redirectChain:()=>[1]},
    {headers:()=>({'content-type':'application/json'})},{headers:()=>({...base.headers(),rsc:'1'})},{headers:()=>({...base.headers(),'next-action':'x'})},
    {resourceType:()=>'fetch'},{postData:()=>text({},{other:1})},{postData:()=>text({x:'x'.repeat(16384)})},{postData:()=>undefined},
    ...[{disposition:'enforce'},{'blocked-uri':'inline'},{'effective-directive':'img-src'},
      {'document-uri':'https://example.invalid/projects'},
      ...[doc+'x',doc+'&test=true',ORIGIN+'/projects/other',ORIGIN+'/reports?projectId=bad',ORIGIN+'/invoicing'].map(v=>({'document-uri':v}))].map(v=>({postData:()=>text(v)}))];
  for (const change of good) assert.ok(policyReport({...base,...change},[id]));
  for (const change of bad) assert.equal(policyReport({...base,...change},[id]),null);
  const report={policyReports:[]};
  for (let i=0;i<48;i++) assert.ok(record(base,report,[id]));
  assert.equal(record(base,report,[id]),false);
  assert.equal(report.refused.length,1);
  return {allowed:good.length,rejected:bad.length+1};
}
module.exports={ record, controls };
if (require.main===module) console.log(JSON.stringify(controls()));
