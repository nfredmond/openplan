'use strict';
const assert = require('node:assert/strict');
const H = require('./claim-backup-step.cjs');

// Synthetic fixtures only. This module never starts a browser, reads files or calls a service.
const ids = {
  workspaceId: '11111111-1111-4111-8111-111111111111',
  measureId: '22222222-2222-4222-8222-222222222222',
  claimId: '33333333-3333-4333-8333-333333333333',
  documentId: '44444444-4444-4444-8444-444444444444',
  linkId: '55555555-5555-4555-8555-555555555555',
};
const old = '2026-12-15T12:00:00.123456+00:00', now = '2026-12-15T12:00:01.123457+00:00';
const context = { ...ids, origin: 'http://localhost:3590',
  measurePath: '/programs/66666666-6666-4666-8666-666666666666/measure',
  claim: { id: ids.claimId, reference: 'PRIOR-SYNTHETIC', updatedAt: old },
  recipientName: 'Synthetic Example Municipality', documentTitle: 'Synthetic backup exercise',
  documentBody: 'Synthetic backup only. No agency, work, expense or disbursement is represented.' };
const e = { ...H.scopeOf(context), documentId: ids.documentId, linkId: ids.linkId };
const clone = value => JSON.parse(JSON.stringify(value));

function rendered() {
  return { measureId: e.measureId, id: e.claimId, updatedAt: now, status: 'draft',
    reference: e.reference, recipientName: e.recipientName, documentCount: 1,
    documents: [{ id: e.linkId, kbDocumentId: e.documentId, title: e.documentTitle, documentRole: 'other' }] };
}
function props() {
  const c = rendered();
  return { measureId: c.measureId, currencyCode: 'USD', canWrite: true,
    claim: { ...c, claimReference: c.reference } };
}
function documentFor(value = props(), split = false) {
  const wire = '9:' + JSON.stringify(['$', '$L8', null, value]) + '\n';
  const parts = split ? [wire.slice(0, 57), wire.slice(57, 119), wire.slice(119)] : [wire];
  return '<!doctype html><html><script>self.__next_f.push([0])</script>' +
    parts.map(text => '<script>self.__next_f.push(' + JSON.stringify([1, text]) + ')</script>').join('') + '</html>';
}
function exchange(kind) {
  const base = { redirects: 0 };
  if (kind === 'paste') return { ...base, url: e.origin + '/api/knowledge-base/documents/paste', method: 'POST', status: 201,
    sent: { workspaceId: e.workspaceId, title: e.documentTitle, text: e.documentBody, docKind: 'other' },
    body: { document: { id: e.documentId, workspace_id: e.workspaceId, title: e.documentTitle,
      status: 'ready', source_kind: 'pasted_text', content_type: 'text/plain', storage_ref: null, project_id: null,
      doc_kind: 'other', extraction_source: 'pasted', original_filename: null, extraction_error: null,
      byte_size: Buffer.byteLength(e.documentBody, 'utf8'),
      chunk_count: 1, char_count: 86 } } };
  const path = e.origin + `/api/measures/${e.measureId}/claims/${e.claimId}`;
  if (kind === 'attach') return { ...base, url: path + '/documents', method: 'POST', status: 201,
    sent: { kbDocumentId: e.documentId, documentRole: 'other' },
    body: { claimDocument: { id: e.linkId, workspace_id: e.workspaceId, claim_id: e.claimId,
      kb_document_id: e.documentId, document_role: 'other' } } };
  if (kind === 'detach') return { ...base, url: path + '/documents', method: 'DELETE', status: 200,
    sent: { claimDocumentId: e.linkId }, body: { ok: true, claimDocumentId: e.linkId } };
  return { ...base, url: path, method: 'PATCH', status: 409,
    sent: { status: 'submitted', expectedUpdatedAt: old }, body: { error: H.STALE } };
}
function dom(status = 'Draft', count = 1) {
  return { label: `Claim ${e.reference} for ${e.recipientName}`, badges: [status],
    text: count ? '1 backup document attached' : 'No backup attached',
    backup: count ? '1 backup document attached' : 'No backup attached',
    documents: count ? [{ title: e.documentTitle, role: 'Other backup' }] : [], alerts: [],
    buttons: status === 'Draft' ? ['Submit claim', 'Attach backup', 'Discard draft', ...(count ? ['Detach'] : [])] : ['Start review', 'Withdraw claim'],
    locked: status !== 'Draft', editFields: 0 };
}

// Each validator has a baseline, an independent harmless mutation, and reason-specific failures.
// Additional failures cover scope, count and error substitutions without mirroring implementation.
function runControls() {
  const results = [];
  const pass = (name, fn) => { fn(); results.push({ name, outcome: 'accepted' }); };
  const fail = (name, fn, message) => {
    assert.throws(fn, error => typeof error?.message === 'string' && error.message.includes(message), name);
    results.push({ name, outcome: 'refused', reason: message });
  };
  pass('scope baseline', () => H.scopeOf(context));
  pass('scope harmless extra metadata', () => H.scopeOf({ ...context, ignoredLabel: 'Synthetic control' }));
  pass('scope hosted exact origin', () => H.scopeOf({ ...context, origin: 'https://synthetic.example.test' }));
  fail('scope wrong path', () => H.scopeOf({ ...context, measurePath: '/dashboard' }), 'scope: measure path');
  fail('scope nonorigin', () => H.scopeOf({ ...context, origin: context.origin + '/extra' }), 'scope: exact origin required');
  fail('scope unsynthetic body', () => H.scopeOf({ ...context, documentBody: 'Unmarked text' }), 'scope: synthetic text required');

  for (const kind of ['paste', 'attach', 'detach', 'stale']) {
    pass(kind + ' baseline', () => H.validateExchange(exchange(kind), e, kind));
    pass(kind + ' harmless transport metadata', () => H.validateExchange({ ...exchange(kind), elapsedMs: 12 }, e, kind));
    fail(kind + ' wrong endpoint origin', () => H.validateExchange({ ...exchange(kind), url: exchange(kind).url.replace(e.origin, 'https://foreign.example.test') }, e, kind), 'exchange: endpoint or status');
    fail(kind + ' redirected', () => H.validateExchange({ ...exchange(kind), redirects: 1 }, e, kind), 'exchange: endpoint or status');
  }
  fail('paste foreign workspace', () => { const x = exchange('paste'); x.body.document.workspace_id = e.measureId; H.validateExchange(x, e, 'paste'); }, 'paste: saved identity');
  fail('paste stored source', () => { const x = exchange('paste'); x.body.document.source_kind = 'uploaded_pdf'; H.validateExchange(x, e, 'paste'); }, 'paste: saved identity');
  fail('paste wrong byte size', () => { const x = exchange('paste'); x.body.document.byte_size = 1; H.validateExchange(x, e, 'paste'); }, 'paste: byte size');
  fail('paste unexpected project write', () => { const x = exchange('paste'); x.sent.projectId = e.measureId; H.validateExchange(x, e, 'paste'); }, 'paste: unexpected fields');
  fail('attach wrong claim', () => { const x = exchange('attach'); x.body.claimDocument.claim_id = e.measureId; H.validateExchange(x, e, 'attach'); }, 'attach: saved identity');
  fail('attach wrong document', () => { const x = exchange('attach'); x.sent.kbDocumentId = e.measureId; H.validateExchange(x, e, 'attach'); }, 'attach: request identity');
  fail('detach wrong link', () => { const x = exchange('detach'); x.body.claimDocumentId = e.documentId; H.validateExchange(x, e, 'detach'); }, 'detach: saved identity');
  fail('stale generic conflict', () => { const x = exchange('stale'); x.body.error = 'Backup is fixed after submission.'; H.validateExchange(x, e, 'stale'); }, 'stale: specific refusal');
  fail('stale current version', () => { const x = exchange('stale'); x.sent.expectedUpdatedAt = now; H.validateExchange(x, e, 'stale'); }, 'stale: original version');
  fail('stale money write', () => { const x = exchange('stale'); x.sent.amount = 0; H.validateExchange(x, e, 'stale'); }, 'stale: original version');

  pass('parser baseline', () => assert.deepEqual(H.parseRenderedClaim(documentFor(), e), rendered()));
  pass('parser harmless split and unrelated script', () => assert.deepEqual(H.parseRenderedClaim(documentFor(props(), true) + '<script>window.example=1</script>', e), rendered()));
  pass('parser harmless brace and escaped quote in unrelated field', () => { const p = props(); p.claim.description = 'Synthetic {quote " and \\ text}'; assert.deepEqual(H.parseRenderedClaim(documentFor(p), e), rendered()); });
  fail('parser wrong fund', () => { const p = props(); p.measureId = e.workspaceId; H.parseRenderedClaim(documentFor(p), e); }, 'parser: missing or duplicate scoped claim props');
  fail('parser duplicate claim', () => H.parseRenderedClaim(documentFor() + documentFor(), e), 'parser: missing or duplicate scoped claim props');
  fail('parser wrong recipient', () => { const p = props(); p.claim.recipientName = 'Synthetic Different Municipality'; H.parseRenderedClaim(documentFor(p), e); }, 'parser: claim identity');
  fail('parser script expression is never executed', () => H.parseRenderedClaim('<script>self.__next_f.push([1,(globalThis.unwanted=true)])</script>', e), 'parser: invalid JSON');
  fail('parser truncated JSON', () => H.parseRenderedClaim('<script>self.__next_f.push([1,"unfinished")</script>', e), 'parser: truncated JSON');
  fail('parser no Flight', () => H.parseRenderedClaim('<html><p>Synthetic empty document</p></html>', e), 'parser: no document Flight data');

  pass('rendered baseline', () => H.validateRenderedClaim(rendered(), e, 'draft', 1, old));
  pass('rendered harmless extra field', () => H.validateRenderedClaim({ ...rendered(), extra: 'Synthetic' }, e, 'draft', 1, old));
  pass('rendered empty backup baseline', () => H.validateRenderedClaim({ ...rendered(), documentCount: 0, documents: [] }, e, 'draft', 0, old));
  fail('rendered unchanged version', () => H.validateRenderedClaim(rendered(), e, 'draft', 1, now), 'rendered: version did not advance');
  pass('rendered one microsecond advance', () => H.validateRenderedClaim({ ...rendered(), updatedAt: '2026-12-15T12:00:00.123457+00:00' }, e, 'draft', 1, old));
  fail('rendered older version', () => H.validateRenderedClaim({ ...rendered(), updatedAt: '2026-12-15T11:59:59.123456+00:00' }, e, 'draft', 1, old), 'rendered: version did not advance');
  fail('rendered unknown backup count', () => H.validateRenderedClaim({ ...rendered(), documentCount: null }, e, 'draft', 1, old), 'rendered: claim identity or count');
  fail('rendered wrong link', () => { const c = rendered(); c.documents[0].id = e.documentId; H.validateRenderedClaim(c, e, 'draft', 1, old); }, 'rendered: link identity');
  fail('rendered duplicate document', () => { const c = rendered(); c.documents.push(clone(c.documents[0])); H.validateRenderedClaim(c, e, 'draft', 1, old); }, 'rendered: link count');

  for (const status of ['Draft', 'Submitted']) {
    pass('dom ' + status + ' baseline', () => H.validateDom(dom(status), e, status, 1));
    pass('dom ' + status + ' harmless unrelated text', () => H.validateDom({ ...dom(status), text: dom(status).text + ' Synthetic note.' }, e, status, 1));
  }
  pass('dom empty draft baseline', () => H.validateDom(dom('Draft', 0), e, 'Draft', 0));
  fail('dom wrong document title', () => H.validateDom({ ...dom(), documents: [{ title: 'Synthetic other', role: 'Other backup' }] }, e, 'Draft', 1), 'dom: document identity');
  fail('dom unavailable is not empty', () => H.validateDom({ ...dom('Draft', 0), text: 'Backup records unavailable' }, e, 'Draft', 0), 'dom: unavailable backup');
  fail('dom missing detach', () => H.validateDom({ ...dom(), buttons: ['Attach backup'] }, e, 'Draft', 1), 'dom: draft detach control');
  fail('dom submitted editable', () => H.validateDom({ ...dom('Submitted'), buttons: ['Detach'] }, e, 'Submitted', 1), 'dom: editable backup controls');
  fail('dom hidden editable field', () => H.validateDom({ ...dom('Submitted'), editFields: 1 }, e, 'Submitted', 1), 'dom: backup fields remain');
  fail('dom wrong badge', () => H.validateDom({ ...dom('Submitted'), badges: ['Draft'] }, e, 'Submitted', 1), 'dom: saved status');
  fail('dom unsupported count', () => H.validateDom(dom(), e, 'Draft', 2), 'dom: status or count');
  return { suite: 'synthetic offline claim backup controls', runtimeClaim: false, cases: results.length, results };
}

module.exports = { runControls, exchange, context, ids };
if (require.main === module) process.stdout.write(JSON.stringify(runControls(), null, 2) + '\n');
