import { createHash } from 'node:crypto';
import { standaloneRequest } from './transport-adapter.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const fields = value => (value ?? '').split(',').map(v => v.trim());
const equal = (left,right) => JSON.stringify(left) === JSON.stringify(right);
const retryHeaders = headers => headers.has('x-retry-count') || headers.has('retry-after');
const negativeStages = ['disabled','unrelated','permission'];

/** Statusless failures must never disappear from an HTTP-status-only filter. */
export function assertCompletedTraces(traces) {
  if (traces.some(entry => entry.failure || !Number.isInteger(entry.status) ||
      !['ok','declared_jurisdiction','declared_refusal'].includes(entry.outcome))) {
    throw new Error('Unaccepted transport outcome, including statusless failure');
  }
}

function missingColumn(entry, name) {
  const body = entry.response;
  return entry.status === 400 && body &&
    ((body.code === '42703' && body.message === `column projects.${name} does not exist`) ||
     (body.code === 'PGRST204' && body.message === `Could not find the '${name}' column of 'projects' in the schema cache`));
}

/** Classify only the declared project read, field, predicate, phase and control. */
export function scopedReadError(entry, scope) {
  if (entry.method !== 'GET' || entry.path !== '/rest/v1/projects') return null;
  const query = new URLSearchParams(entry.query);
  if (!equal([...query.keys()].sort(),['id','select']) || query.get('id') !== `eq.${scope.projectId}`) return null;
  const projection = fields(query.get('select'));
  const wide = fields(scope.projection);
  const narrow = wide.filter(value => value !== 'jurisdiction_context');
  if (entry.phase === 'route' && scope.stage === 'permission' && equal(projection,narrow) &&
      entry.status === 403 && entry.response?.code === '42501' &&
      entry.response?.message === 'permission denied for table projects') return 'refusal';
  if (entry.phase === 'route' && scope.stage === 'unrelated' &&
      equal(projection,wide.map(v => v === 'jurisdiction_context' ? 'native_transport_unknown_column' : v)) &&
      missingColumn(entry,'native_transport_unknown_column')) return 'refusal';
  if (equal(projection,wide) && missingColumn(entry,'jurisdiction_context') &&
      ((entry.phase === 'inspection' && scope.stage === 'baseline') ||
       (entry.phase === 'route' && ['baseline','harmless','restored','disabled'].includes(scope.stage)))) {
    return scope.stage === 'disabled' ? 'refusal' : 'jurisdiction';
  }
  return null;
}

/** Observe real responses, stop replay, and fence writes and sink/results after failure. */
export function createTransportObserver({supabaseUrl,nativeFetch,journal,getPhase,stage,projectId,projection}) {
  const scope = {stage,projectId,projection};
  const traces = [];
  const declaredKeys = new Set();
  const failedRequests = new Set();
  const pendingFallbacks = new Set();
  let blocked = null;
  let terminalRefusal = false;
  let attempts = 0;
  const abort = reason => Object.assign(new Error(reason),{name:'AbortError'});
  function latch(reason) { blocked = reason; }
  function unexpected() {
    if (blocked) throw abort('Transport failure fence: '+blocked);
    assertCompletedTraces(traces);
  }
  function assertCanWrite() {
    unexpected();
    if (terminalRefusal || pendingFallbacks.size) throw abort('Write/sink refused after declared refusal or incomplete fallback');
  }
  function assertAccepted() {
    assertCanWrite();
    if (negativeStages.includes(stage)) throw abort('Negative control cannot accept a success result');
  }
  function assertRefusal() {
    unexpected();
    if (!terminalRefusal || !negativeStages.includes(stage) || pendingFallbacks.size)
      throw abort('Expected scoped refusal was not observed');
  }
  async function observedFetch(input,init) {
    attempts += 1;
    let entry;
    try {
      if (blocked) throw abort('Earlier transport failure; no further external dispatch');
      const request = new Request(input,init);
      if (retryHeaders(request.headers)) throw abort('Unsupported retry request header');
      const url = new URL(request.url);
      const wireRequest = standaloneRequest(request,supabaseUrl);
      const phase = getPhase();
      const signature = `${phase}:${request.method}:${url.pathname}:${url.search}`;
      if (failedRequests.has(signature)) throw abort('Failed request replay refused');
      const mutating = !['GET','HEAD','OPTIONS'].includes(request.method);
      if (mutating) assertCanWrite();
      entry = {sequence:traces.length+1,phase,method:request.method,path:url.pathname,
        wirePath:new URL(wireRequest.url).pathname,query:url.search,
        requestSha256:sha(await request.clone().text()),outcome:'inflight'};
      traces.push(entry);
      journal({event:mutating ? 'x-intent' : 'read-intent',...entry});
      const response = await nativeFetch(wireRequest,{signal:AbortSignal.timeout(15000),redirect:'error'});
      entry.status = response.status;
      const raw = await response.clone().text();
      entry.responseSha256 = sha(raw);
      try { entry.response = raw ? JSON.parse(raw) : null; } catch { entry.response = raw; }
      if (retryHeaders(response.headers)) throw abort('Unsupported retry response header');
      if (!response.ok) {
        failedRequests.add(signature);
        const declared = scopedReadError(entry,scope);
        const key = `${phase}:${declared}`;
        if (!declared || declaredKeys.has(key)) throw abort('Unexpected HTTP failure or repeated declared error');
        declaredKeys.add(key);
        if (declared === 'refusal') terminalRefusal = true;
        else pendingFallbacks.add(phase);
        entry.outcome = declared === 'refusal' ? 'declared_refusal' : 'declared_jurisdiction';
      } else {
        entry.outcome = 'ok';
        const query = new URLSearchParams(entry.query);
        if (entry.method === 'GET' && entry.path === '/rest/v1/projects' &&
            equal([...query.keys()].sort(),['id','select']) && query.get('id') === `eq.${projectId}` &&
            equal(fields(query.get('select')),fields(projection).filter(v => v !== 'jurisdiction_context'))) {
          pendingFallbacks.delete(phase);
        }
      }
      journal({event:'returned',...entry});
      // Another concurrent read may have failed while this response was pending.
      if (blocked) throw abort('Concurrent transport failure fenced this response');
      return response;
    } catch (error) {
      latch(error instanceof Error ? error.name : 'unknown');
      if (entry) {
        entry.failure = error instanceof Error ? error.name : 'unknown';
        entry.outcome = 'failure';
        journal({event:'failed-no-replay',...entry});
      } else journal({event:'refused-before-dispatch',failure:blocked,attempt:attempts});
      throw error;
    }
  }
  return {fetch:observedFetch,traces,assertCanWrite,assertAccepted,assertRefusal,
    assertNoUnexpectedFailure:unexpected,
    state:() => ({blocked,terminalRefusal,attempts,pendingFallbacks:[...pendingFallbacks]})};
}
