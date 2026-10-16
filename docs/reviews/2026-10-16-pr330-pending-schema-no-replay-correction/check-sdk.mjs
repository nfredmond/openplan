import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import * as actualObserver from '../2026-10-16-pr330-pending-schema-native-transport/transport-observer.mjs';
import { NoReplaySupabaseClient } from '../2026-10-16-pr330-pending-schema-native-transport/sdk-client.mjs';
import { SupabaseClient } from '/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules/@supabase/supabase-js/dist/index.mjs';
import { PostgrestClient } from '/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules/@supabase/postgrest-js/dist/index.mjs';

// Exact reusable subjects, genuine installed SDK, in-memory transport only.
globalThis.fetch = () => { throw new Error('Network forbidden in pure SDK controls'); };
const root = '/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-harness-20261016-r2';
const checkRoot = process.env.NATIVE_CHECK_OUTPUT;
assert(checkRoot?.startsWith(root+'/checks/'),'private check output must be configured before SDK controls');
const packet = new URL('../2026-10-16-pr330-pending-schema-native-transport/',import.meta.url);
const manifest = JSON.parse(readFileSync(path.join(root,'manifest.json'),'utf8'));
const fixture = JSON.parse(readFileSync(path.join(root,'fixture.json'),'utf8'));
const projection = manifest.projection;
const narrow = projection.split(',').map(v => v.trim()).filter(v => v !== 'jurisdiction_context').join(', ');
const unknown = projection.replace('jurisdiction_context','native_transport_unknown_column');
const base = 'http://127.0.0.1:31999';
const observations = [];
const sha = value => createHash('sha256').update(value).digest('hex');
const missing = name => ({status:400,body:{code:'42703',message:`column projects.${name} does not exist`}});
const unavailable = {status:503,body:{code:'PGRST002',message:'Synthetic unavailable control'}};
const save = (name,value) => writeFileSync(path.join(checkRoot,name),JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});

function scenario(label,{outcomes=[{status:200,body:[]}],stage='baseline',phase='route',headers={}}={},
                  Observer=actualObserver,Client=NoReplaySupabaseClient) {
  const calls = [],events = [];
  let sinks = 0;
  const observer = Observer.createTransportObserver({supabaseUrl:base,stage,projectId:fixture.project,projection,
    getPhase:() => phase,journal:event => events.push(event),nativeFetch:async request => {
      calls.push({method:request.method,path:new URL(request.url).pathname,query:new URL(request.url).search,
        retry:request.headers.get('x-retry-count')});
      const outcome = outcomes[Math.min(calls.length-1,outcomes.length-1)];
      if (outcome === 'reject') throw new TypeError('Synthetic rejected read');
      return new Response(JSON.stringify(outcome.body),{status:outcome.status,
        headers:{'content-type':'application/json',...outcome.headers}});
    }});
  const client = new Client(base,'synthetic-pure-control',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{headers:{Authorization:'Bearer synthetic-pure-control',...headers},fetch:observer.fetch},
  });
  assert(client instanceof SupabaseClient,'client stays a genuine SupabaseClient');
  assert(client.rest instanceof PostgrestClient,'queries stay a genuine PostgrestClient');
  const writeSink = () => { observer.assertCanWrite(); sinks += 1; };
  const record = () => {
    const value = {label,externalDispatches:calls.length,state:observer.state(),traces:observer.traces,
      calls,events,sinks};
    observations.push(value);
    return value;
  };
  return {client,observer,calls,writeSink,record,get sinks() { return sinks; }};
}

const read = s => s.client.from('project_issues').select('id').eq('project_id',fixture.project);
async function noLaterWrite(s) {
  const count = s.calls.length;
  const result = await s.client.from('report_artifacts').insert({id:'synthetic-never-written'});
  assert(result.error,'later native write must return an error');
  assert.equal(s.calls.length,count,'later native write must not dispatch');
  assert.throws(s.writeSink,undefined,'failure must fence the synthetic sink');
  assert.equal(s.sinks,0,'failure must leave sink empty');
  assert.throws(s.observer.assertAccepted,undefined,'failure must refuse an accepted result');
}

async function networkFailure(Observer=actualObserver,Client=NoReplaySupabaseClient) {
  const s = scenario('rejected-read',{outcomes:['reject',{status:200,body:[]}]},Observer,Client);
  const result = await read(s);
  const value = s.record();
  assert(result.error,'rejected read must remain an error');
  assert.equal(s.calls.length,1,'rejected read must externally dispatch once');
  assert.equal(s.observer.state().attempts,1,'SDK must invoke the observer once; secondary refusal is not SDK retry disablement');
  assert(s.observer.state().blocked,'network failure must latch');
  assert.equal(value.traces[0].status,undefined);
  assert.equal(value.traces[0].failure,'TypeError');
  assert.throws(() => Observer.assertCompletedTraces(value.traces),/statusless/);
  await noLaterWrite(s);
  return value;
}

async function suite(Observer=actualObserver,Client=NoReplaySupabaseClient) {
  assert.throws(() => Observer.assertCompletedTraces([{failure:'TypeError',outcome:'failure'}]),
    /statusless/,'statusless trace must fail acceptance');
  const baseline = scenario('baseline',{},Observer,Client);
  assert.equal((await read(baseline)).error,null);
  baseline.observer.assertAccepted();
  assert.equal(baseline.calls.length,1);
  baseline.record();
  await networkFailure(Observer,Client);
  for (const [label,outcome] of [['named-503',unavailable],
      ['503-retry-after',{...unavailable,headers:{'retry-after':'0'}}]]) {
    const s = scenario(label,{outcomes:[outcome,{status:200,body:[]}]},Observer,Client);
    assert((await read(s)).error,'503 must remain an error');
    assert.equal(s.calls.length,1,'503 must externally dispatch once');
    assert(s.observer.state().blocked,'503 must latch');
    assert.equal(s.observer.traces[0].status,503);
    await noLaterWrite(s);
    s.record();
  }
  const req = scenario('unsupported-request-retry-header',{headers:{'x-retry-count':'1'}},Observer,Client);
  assert((await read(req)).error,'retry request header must refuse');
  assert.equal(req.calls.length,0,'retry request header must refuse before dispatch');
  await noLaterWrite(req);
  req.record();
  for (const header of ['retry-after','x-retry-count']) {
    const res = scenario('unsupported-response-'+header,{outcomes:[{status:200,body:[],headers:{[header]:'1'}}]},Observer,Client);
    assert((await read(res)).error,'retry response header must refuse');
    assert.equal(res.calls.length,1);
    await noLaterWrite(res);
    res.record();
  }
  const fallback = scenario('explicit-jurisdiction-fallback',{
    outcomes:[missing('jurisdiction_context'),{status:200,body:[]},{status:200,body:[]}]},Observer,Client);
  assert((await fallback.client.from('projects').select(projection).eq('id',fixture.project)).error);
  assert.throws(fallback.writeSink,undefined,'incomplete fallback must fence sink');
  assert.equal((await fallback.client.from('projects').select(narrow).eq('id',fixture.project)).error,null);
  fallback.observer.assertAccepted();
  assert.equal((await fallback.client.from('report_artifacts').insert({id:'synthetic'})).error,null);
  fallback.writeSink();
  fallback.observer.assertAccepted();
  assert.equal(fallback.calls.length,3);
  fallback.record();
  const cacheError = scenario('exact-cache-column-error',{outcomes:[{status:400,body:{code:'PGRST204',
    message:"Could not find the 'jurisdiction_context' column of 'projects' in the schema cache"}},
    {status:200,body:[]}]},Observer,Client);
  assert((await cacheError.client.from('projects').select(projection).eq('id',fixture.project)).error);
  assert.equal((await cacheError.client.from('projects').select(narrow).eq('id',fixture.project)).error,null);
  cacheError.observer.assertAccepted();
  cacheError.record();
  const narrowedFailure = scenario('failed-narrowed-read',{outcomes:[missing('jurisdiction_context'),'reject']},Observer,Client);
  assert((await narrowedFailure.client.from('projects').select(projection).eq('id',fixture.project)).error);
  assert((await narrowedFailure.client.from('projects').select(narrow).eq('id',fixture.project)).error);
  assert.equal(narrowedFailure.calls.length,2,'failed narrowed read must not replay');
  await noLaterWrite(narrowedFailure);
  narrowedFailure.record();
  for (const stage of ['disabled','unrelated','permission']) {
    const outcome = stage === 'permission' ? {status:403,body:{code:'42501',message:'permission denied for table projects'}}
      : missing(stage === 'unrelated' ? 'native_transport_unknown_column' : 'jurisdiction_context');
    const selected = stage === 'permission' ? narrow : stage === 'unrelated' ? unknown : projection;
    const s = scenario('declared-'+stage,{stage,outcomes:[outcome]},Observer,Client);
    assert((await s.client.from('projects').select(selected).eq('id',fixture.project)).error);
    s.observer.assertRefusal();
    // Read-only inspection is permitted for named controls; writes and success are not.
    assert.throws(s.writeSink,undefined,'declared refusal must fence sink');
    assert.throws(s.observer.assertAccepted);
    await noLaterWrite(s);
    s.record();
  }
  const mismatches = [
    {label:'wrong-project',id:'another-synthetic-project'},
    {label:'wrong-projection',columns:projection+', summary'},
    {label:'wrong-phase',phase:'other'},
    {label:'wrong-stage',stage:'permission'},
    {label:'wrong-predicate',extra:true},
    {label:'wrong-field',outcome:missing('summary')},
    {label:'wrong-code',outcome:{status:400,body:{code:'PGRST200',message:'column projects.jurisdiction_context does not exist'}}},
    {label:'wrong-response-header',outcome:{...missing('jurisdiction_context'),headers:{'retry-after':'0'}}},
  ];
  for (const item of mismatches) {
    const s = scenario(item.label,{phase:item.phase,stage:item.stage,outcomes:[item.outcome ?? missing('jurisdiction_context')]},Observer,Client);
    let query = s.client.from('projects').select(item.columns ?? projection).eq('id',item.id ?? fixture.project);
    if (item.extra) query = query.eq('workspace_id',fixture.workspace);
    assert((await query).error);
    assert.throws(s.observer.assertNoUnexpectedFailure,undefined,item.label+' must be unexpected');
    await noLaterWrite(s);
    s.record();
  }
  const replay = scenario('declared-error-replay',{outcomes:[missing('jurisdiction_context'),{status:200,body:[]}]},Observer,Client);
  assert((await replay.client.from('projects').select(projection).eq('id',fixture.project)).error);
  assert((await replay.client.from('projects').select(projection).eq('id',fixture.project)).error);
  assert.equal(replay.calls.length,1,'declared error permits the narrowed read, not replay');
  await noLaterWrite(replay);
  replay.record();
}

await suite();
const sources = Object.fromEntries(['sdk-client.mjs','transport-observer.mjs','transport-adapter.mjs']
  .map(name => [name,readFileSync(new URL(name,packet),'utf8')]));
const controls = [];
async function variant(name,target,change,expectedFailure) {
  const dir = path.join(checkRoot,name);
  mkdirSync(dir,{mode:0o700});
  for (const [file,source] of Object.entries(sources)) writeFileSync(path.join(dir,file),source,{mode:0o600,flag:'wx'});
  const filename = path.join(dir,target);
  const modified = change(sources[target]);
  assert.notEqual(modified,sources[target]);
  writeFileSync(path.join(dir,'retained-variant.txt'),modified,{mode:0o600,flag:'wx'});
  writeFileSync(filename,modified);
  const before = observations.length;
  try {
    const module = await import(pathToFileURL(filename).href+'?variant');
    const Observer = target === 'transport-observer.mjs' ? module : actualObserver;
    const Client = target === 'sdk-client.mjs' ? module.NoReplaySupabaseClient : NoReplaySupabaseClient;
    if (expectedFailure) {
      await assert.rejects(suite(Observer,Client),error => error.name === 'AssertionError' &&
        error.message.includes(expectedFailure),'mutation must fail its named assertion, not import/setup');
      controls.push({name,verdict:'NAMED_ASSERTION_FAILED',assertion:expectedFailure,
        observations:observations.slice(before),secondaryObserverRefusal:name === 'sdk-retry-enabled'});
    } else {
      await suite(Observer,Client);
      controls.push({name,verdict:'SURVIVED'});
    }
  } finally {
    writeFileSync(filename,sources[target]);
    assert.equal(readFileSync(filename,'utf8'),sources[target]);
    const restored = await import(pathToFileURL(filename).href+'?restored');
    await suite(target === 'transport-observer.mjs' ? restored : actualObserver,
      target === 'sdk-client.mjs' ? restored.NoReplaySupabaseClient : NoReplaySupabaseClient);
    for (const [file,source] of Object.entries(sources)) assert.equal(readFileSync(new URL(file,packet),'utf8'),source);
  }
}
await variant('harmless-observer','transport-observer.mjs',s => '// Harmless comment.\n'+s);
await variant('harmless-sdk','sdk-client.mjs',s => '// Harmless comment.\n'+s);
await variant('sdk-retry-enabled','sdk-client.mjs',s => s.replace('retry:false','retry:true'),'SDK must invoke the observer once');
await variant('network-latch-disabled','transport-observer.mjs',s => s.replace('function latch(reason) { blocked = reason; }',
  'function latch(reason) { /* fault: latch removed */ }'),'network failure must latch');
await variant('statusless-filter-disabled','transport-observer.mjs',s => s.replace(
  "traces.some(entry => entry.failure || !Number.isInteger(entry.status) ||\n      !['ok','declared_jurisdiction','declared_refusal'].includes(entry.outcome))",'false'),
  'statusless trace must fail acceptance');
await variant('request-retry-header-disabled','transport-observer.mjs',s => s.replace('if (retryHeaders(request.headers))','if (false)'),
  'retry request header must refuse');
await variant('response-retry-header-disabled','transport-observer.mjs',s => s.replace('if (retryHeaders(response.headers))','if (false)'),
  'retry response header must refuse');
await variant('project-scope-disabled','transport-observer.mjs',s => s.replace(" || query.get('id') !== `eq.${scope.projectId}`",''),
  'wrong-project must be unexpected');
await variant('sink-fence-disabled','transport-observer.mjs',s => s.replace(
  "    unexpected();\n    if (terminalRefusal || pendingFallbacks.size) throw abort('Write/sink refused after declared refusal or incomplete fallback');",''),
  'failure must fence the synthetic sink');
const report = {scope:'no-network real SDK and exact reusable observer/client modules',networkCalls:0,
  runtimeExecuted:false,controls,observations,sourcePins:Object.fromEntries(Object.entries(sources).map(([k,v])=>[k,sha(v)])),
  blinds:['actual PostgREST/SQL','route import/execution','native fallback kill','native ACL restoration','Auth/Storage/browser/hosted']};
save('sdk-controls.json',report);
process.stdout.write(JSON.stringify({output:'sdk-controls.json',sha256:sha(JSON.stringify(report,null,2)+'\n'),
  controls:controls.length,networkCalls:0,runtimeExecuted:false})+'\n');
