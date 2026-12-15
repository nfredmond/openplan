'use strict';
const assert = require('node:assert/strict');
const { isDeepStrictEqual: same } = require('node:util');
const H = require('./claim-backup-step.cjs');

const pages = new WeakMap();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const sequence = ['paste','attach','detach','attach','stale'];
const step = 'draft-backup-create-link-cycle-stale-refusal';
const documentPath = '/api/knowledge-base/documents/paste';
const pathFor = e => '/api/measures/' + e.measureId + '/claims/' + e.claimId;
const version = v => {
  assert.match(v || '', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/, 'proof version');
  return BigInt(Date.parse(v))*1000n + BigInt((v.match(/\.(\d+)/)?.[1] || '').padEnd(6,'0').slice(3));
};

// Bind both pages to the same immutable draft. Each native click gets a single use.
function begin(first, second, e) {
  assert.ok(first && second && first !== second && !pages.has(first) && !pages.has(second), 'guard: page ownership');
  const session = { first, second, e:Object.freeze({...e}), log:[] };
  for (const page of [first,second]) pages.set(page, session);
  return () => {
    assert.ok(!session.armed && same(session.log,sequence), 'guard: incomplete write sequence');
    pages.delete(first);
    pages.delete(second);
    return session.log.slice();
  };
}

function arm(page, e, path, method) {
  const s = pages.get(page);
  assert.ok(s && !s.armed && Object.keys(s.e).every(k => e[k] === s.e[k]), 'guard: draft scope');
  const kind = sequence[s.log.length], claim = pathFor(s.e);
  assert.ok(kind && (kind === 'stale' ? s.first : s.second) === page, 'guard: wrong page or extra write');
  const rules = {
    paste: [documentPath,'POST',{workspaceId:e.workspaceId,title:e.documentTitle,text:e.documentBody,docKind:'other'}],
    attach:[claim+'/documents','POST',{kbDocumentId:s.documentId,documentRole:'other'}],
    detach:[claim+'/documents','DELETE',{claimDocumentId:s.linkId}],
    stale:[claim,'PATCH',{status:'submitted',expectedUpdatedAt:e.initialVersion}],
  };
  const [route,verb,payload] = rules[kind];
  assert.ok(path === route && method === verb && e.documentId === s.documentId && e.linkId === s.linkId, 'guard: wrong action or attachment');
  const a = s.armed = { page, url:e.origin+route, method, payload };
  return (request, exchange) => {
    assert.ok(a.request && a.request === request && s.armed === a, 'guard: unobserved write');
    const id = H.validateExchange(exchange,e,kind);
    if (kind === 'paste') s.documentId = id;
    if (kind === 'attach') s.linkId = id;
    s.log.push(kind);
    s.armed = null;
  };
}

// The caller also enforces the site and authentication boundary on all pages.
// Only a matched, armed exchange can extend its normal permission set.
function policyReport(request,origin) {
  try {
    const mime = request.headers()['content-type']?.toLowerCase();
    return request.url() === origin + '/api/csp-report' && request.method() === 'POST' &&
      mime === 'application/csp-report' && request.redirectChain().length === 0 &&
      ['cspviolationreport','other'].includes(request.resourceType());
  } catch { return false; }
}
function decide(page, request, origin) {
  try {
    const url = new URL(request.url()), method = request.method();
    if (url.origin !== origin) return null;
    if (url.username || url.password || url.hash) return false;
    if (url.pathname === '/api/csp-report') return policyReport(request,origin) ? null : false;
    const s = pages.get(page);
    if (!s) {
      if (/^\/api\/knowledge-base(?:\/|$)/.test(url.pathname) || /^\/api\/measures\/[^/]+\/claims\/[^/]+\/documents(?:\/|$)/.test(url.pathname)) return false;
      return null;
    }
    if (method === 'GET' || method === 'HEAD') {
      if (url.pathname.startsWith('/api/knowledge-base') || url.pathname.startsWith('/api/measures/')) return false;
      return null;
    }
    const a = s.armed;
    if (!a || a.request || a.page !== page || method !== a.method || url.href !== a.url || request.redirectChain().length !== 0) return false;
    const raw = request.postData();
    const body = JSON.parse(raw);
    if (JSON.stringify(body) !== raw || !same(body,a.payload)) return false;
    a.request = request;
    return true;
  } catch { return false; }
}

function validate(O, origin) {
  const { draft:d, submitted, paid } = O.backup;
  const { claims, workspaceId, measureId } = O.synthetic;
  const [first, denied] = claims;
  assert.ok(claims.length === 2 && first.amount === 100 && denied.amount === 50 && first.id !== denied.id &&
    denied.documentCount === 0 && first.documentCount === 1 && first.backupTitle === d.title &&
    d.title === 'Synthetic backup '+first.reference.slice(6) && first.reference.startsWith('PRIOR-'), 'proof: claim scope');
  const keys = { workspaceId, measureId, claimId:first.id, documentId:d.documentId, linkId:d.linkId, documentCount:1 };
  for (const id of [workspaceId,measureId,first.id,denied.id,d.documentId,d.linkId,d.originalLinkId]) assert.match(id, uuid, 'proof: UUID');
  assert.ok(d.linkId !== d.originalLinkId && d.detachedAndReattached === true && d.documentStatus === 'ready' &&
    same(d.actions,sequence) && Object.entries(keys).every(([k,v]) => d[k] === v), 'proof: document scope');
  assert.deepEqual(d.stale,{ status:409, reason:'stale-version', expectedUpdatedAt:d.initialVersion, error:H.STALE,
    alert:true, draftAfter:d.version },'proof: stale evidence');
  const values = [d.initialVersion,d.attachedVersion,d.detachedVersion,d.version,submitted.version,paid.version].map(version);
  assert.ok(values.every((v,i) => !i || v > values[i-1]) && paid.version === first.updatedAt, 'proof: version order');
  for (const [status,entry] of [['submitted',submitted],['paid',paid]])
    assert.deepEqual(entry,{ ...keys, status, version:entry.version, backupEditable:false, reloaded:true }, 'proof: locked link');
  const route = pathFor(d);
  const success = O.responses.filter(r => r.kind === 'visible-control' && r.route === route && r.method === 'PATCH');
  assert.ok(success.length === 4 && success.every(r => r.status === 200) &&
    success[0].expectedUpdatedAt === d.version && success[1].expectedUpdatedAt === submitted.version, 'proof: fresh decision');
  assert.deepEqual(O.httpErrors,[{ step, origin, route, status:409, method:'PATCH', primary:true }], 'proof: unexpected response');
  const errors = O.console.filter(r => ['error','pageerror'].includes(r.kind));
  assert.ok(errors.length <= 1 && errors.every(r => r.step === step && r.kind === 'error' && r.primary === true && r.route === route &&
    r.origin === origin && /^Failed to load resource: the server responded with a status of 409 \((?:Conflict)?\)$/.test(r.message)), 'proof: unexpected console error');
  for (const name of [step,'submitted-backup-reload-locked','paid-backup-reload-locked'])
    assert.equal(O.steps.filter(r=>r.step === name && r.status === 'passed').length,1,'proof: missing backup step');
  for (const name of ['stale-draft-refusal','submitted-backup','paid-backup','draft-before-backup','pasted-backup'])
    for (const width of [1440,390]) assert.equal(O.screens.filter(r=>r.width===width && r.screen===name).length,1,'proof: screen');
}
module.exports = { begin, arm, decide, policyReport, validate, step };
