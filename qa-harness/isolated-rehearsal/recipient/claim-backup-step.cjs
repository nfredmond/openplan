'use strict';
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');

const STALE = 'The claim changed. Refresh the page and review the current request before continuing.';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const VERSION = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

// Freeze the expected synthetic scope before any browser action. No origin is inferred.
function scopeOf(ctx) {
  let u;
  try { u = new URL(ctx.origin); } catch { throw new Error('scope: invalid origin'); }
  assert.ok(u.origin === ctx.origin, 'scope: exact origin required');
  assert.ok(!u.username && !u.password && !u.search && !u.hash, 'scope: origin credentials or suffix');
  assert.ok(u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)), 'scope: transport');
  for (const id of [ctx.workspaceId, ctx.measureId, ctx.claim?.id]) assert.match(id || '', UUID, 'scope: UUID');
  assert.match(ctx.measurePath || '', /^\/programs\/[a-f0-9-]{36}\/measure$/i, 'scope: measure path');
  assert.match(ctx.measurePath.split('/')[2], UUID, 'scope: program UUID');
  assert.match(ctx.claim.updatedAt || '', VERSION, 'scope: initial version');
  assert.ok(typeof ctx.claim.reference === 'string' && ctx.claim.reference.length > 0 && ctx.claim.reference.length <= 120, 'scope: reference');
  for (const value of [ctx.recipientName, ctx.documentTitle, ctx.documentBody]) {
    assert.ok(typeof value === 'string' && /^Synthetic\b/i.test(value), 'scope: synthetic text required');
  }
  assert.ok(ctx.documentTitle === ctx.documentTitle.trim() && ctx.documentTitle.length <= 200 && ctx.documentBody.length <= 8000, 'scope: text bounds');
  return Object.freeze({ origin: ctx.origin, workspaceId: ctx.workspaceId, measureId: ctx.measureId,
    claimId: ctx.claim.id, reference: ctx.claim.reference, initialVersion: ctx.claim.updatedAt,
    recipientName: ctx.recipientName, documentTitle: ctx.documentTitle, documentBody: ctx.documentBody,
    measurePath: ctx.measurePath });
}

// Validate only responses to observed UI requests. A generic 409 is not stale proof.
function validateExchange(x, e, kind) {
  const linkPath = `/api/measures/${e.measureId}/claims/${e.claimId}/documents`;
  const routes = { paste: ['/api/knowledge-base/documents/paste', 'POST', 201],
    attach: [linkPath, 'POST', 201], detach: [linkPath, 'DELETE', 200],
    stale: [`/api/measures/${e.measureId}/claims/${e.claimId}`, 'PATCH', 409] };
  assert.ok(Object.hasOwn(routes, kind), 'exchange: kind');
  const [pathname, method, status] = routes[kind];
  let url;
  try { url = new URL(x.url); } catch { throw new Error('exchange: endpoint or status'); }
  assert.ok(url.origin === e.origin && url.pathname === pathname && !url.search && !url.hash &&
    !url.username && !url.password && x.method === method && x.status === status && x.redirects === 0,
    'exchange: endpoint or status');
  const sent = x.sent, body = x.body;
  if (kind === 'paste') {
    assert.ok(isDeepStrictEqual(Object.keys(sent).sort(), ['docKind', 'text', 'title', 'workspaceId']), 'paste: unexpected fields');
    assert.ok(isDeepStrictEqual([sent.workspaceId, sent.title, sent.text, sent.docKind],
      [e.workspaceId, e.documentTitle, e.documentBody, 'other']), 'paste: request identity');
    const d = body.document;
    assert.match(d?.id || '', UUID, 'paste: document UUID');
    assert.ok(isDeepStrictEqual([d.workspace_id, d.title, d.status, d.source_kind, d.content_type, d.storage_ref, d.project_id],
      [e.workspaceId, e.documentTitle, 'ready', 'pasted_text', 'text/plain', null, null]), 'paste: saved identity');
    assert.ok(isDeepStrictEqual([d.doc_kind, d.extraction_source, d.original_filename, d.extraction_error],
      ['other', 'pasted', null, null]), 'paste: source identity');
    assert.equal(d.byte_size, Buffer.byteLength(e.documentBody, 'utf8'), 'paste: byte size');
    assert.ok(d.chunk_count > 0 && d.char_count > 0, 'paste: indexing');
    return d.id;
  }
  if (kind === 'attach') {
    assert.ok(isDeepStrictEqual(sent, { kbDocumentId: e.documentId, documentRole: 'other' }), 'attach: request identity');
    const d = body.claimDocument;
    assert.match(d?.id || '', UUID, 'attach: link UUID');
    assert.ok(isDeepStrictEqual([d.workspace_id, d.claim_id, d.kb_document_id, d.document_role],
      [e.workspaceId, e.claimId, e.documentId, 'other']), 'attach: saved identity');
    return d.id;
  }
  if (kind === 'detach') {
    assert.ok(isDeepStrictEqual(sent, { claimDocumentId: e.linkId }), 'detach: request identity');
    assert.ok(isDeepStrictEqual(body, { ok: true, claimDocumentId: e.linkId }), 'detach: saved identity');
    return e.linkId;
  }
  assert.ok(isDeepStrictEqual(sent, { status: 'submitted', expectedUpdatedAt: e.initialVersion }), 'stale: original version');
  assert.ok(isDeepStrictEqual(body, { error: STALE }), 'stale: specific refusal');
  return true;
}

// Parse a JSON object or array without executing script or interpreting Flight references.
function jsonAt(text, start) {
  assert.ok(text[start] === '{' || text[start] === '[', 'parser: JSON start');
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (--depth === 0) {
        let value;
        try { value = JSON.parse(text.slice(start, i + 1)); }
        catch { throw new Error('parser: invalid JSON'); }
        return { value, end: i + 1 };
      }
    }
  }
  throw new Error('parser: truncated JSON');
}

// Read only the exact fund's serialized client claim props from a real reload document.
// Full document bytes remain transient. Fail closed if Next changes this wire shape.
function parseRenderedClaim(html, e) {
  assert.ok(typeof html === 'string' && html.length > 0 && html.length <= 12 * 1024 * 1024, 'parser: document bounds');
  const chunks = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    const script = match[1], marker = 'self.__next_f.push(';
    let cursor = 0, at;
    while ((at = script.indexOf(marker, cursor)) !== -1) {
      const parsed = jsonAt(script, at + marker.length);
      assert.equal(script[parsed.end], ')', 'parser: push terminator');
      assert.ok(Array.isArray(parsed.value), 'parser: push array');
      if (parsed.value[0] === 1) {
        assert.ok(parsed.value.length === 2 && typeof parsed.value[1] === 'string', 'parser: Flight chunk');
        chunks.push(parsed.value[1]);
      }
      cursor = parsed.end + 1;
    }
  }
  assert.ok(chunks.length > 0, 'parser: no document Flight data');
  const wire = chunks.join(''), candidates = [];
  for (const match of wire.matchAll(/"measureId"\s*:/g)) {
    const start = wire.lastIndexOf('{', match.index);
    if (start < 0) continue;
    let props;
    try { props = jsonAt(wire, start).value; } catch { continue; }
    if (props.measureId === e.measureId && props.claim?.id === e.claimId) candidates.push(props);
  }
  assert.equal(candidates.length, 1, 'parser: missing or duplicate scoped claim props');
  const p = candidates[0], c = p.claim;
  assert.ok(c.claimReference === e.reference && c.recipientName === e.recipientName, 'parser: claim identity');
  assert.match(c.updatedAt || '', VERSION, 'parser: saved version');
  assert.ok(Array.isArray(c.documents), 'parser: document list');
  return { measureId: p.measureId, id: c.id, updatedAt: c.updatedAt, status: c.status,
    reference: c.claimReference, recipientName: c.recipientName, documentCount: c.documentCount,
    documents: c.documents.map(d => ({ id: d.id, kbDocumentId: d.kbDocumentId, title: d.title, documentRole: d.documentRole })) };
}

// Check the reloaded claim, link and version independently of visible words.
function validateRenderedClaim(c, e, status, count, previousVersion) {
  assert.ok(isDeepStrictEqual([c.measureId, c.id, c.reference, c.recipientName, c.status, c.documentCount],
    [e.measureId, e.claimId, e.reference, e.recipientName, status, count]), 'rendered: claim identity or count');
  assert.match(c.updatedAt || '', VERSION, 'rendered: version');
  if (previousVersion !== undefined) {
    assert.ok(VERSION.test(previousVersion) && Number.isFinite(Date.parse(previousVersion)) && Number.isFinite(Date.parse(c.updatedAt)), 'rendered: version');
    const micros = value => BigInt(Date.parse(value)) * 1000n + BigInt((value.match(/\.(\d+)/)?.[1] || '').padEnd(6, '0').slice(3));
    assert.ok(micros(c.updatedAt) > micros(previousVersion), 'rendered: version did not advance');
  }
  assert.equal(c.documents.length, count, 'rendered: link count');
  if (count === 1) assert.ok(isDeepStrictEqual(c.documents[0],
    { id: e.linkId, kbDocumentId: e.documentId, title: e.documentTitle, documentRole: 'other' }), 'rendered: link identity');
  assert.ok(count === 0 || count === 1, 'rendered: fixture count');
  return true;
}

// DOM snapshots are restricted to the uniquely named claim and its visible controls.
function validateDom(s, e, status, count) {
  assert.ok(['Draft', 'Submitted', 'Under review', 'Approved', 'Paid'].includes(status) && [0, 1].includes(count), 'dom: status or count');
  assert.ok(s.label === `Claim ${e.reference} for ${e.recipientName}`, 'dom: claim identity');
  assert.deepEqual(s.badges, [status], 'dom: saved status');
  assert.ok(!s.text.includes('Backup records unavailable'), 'dom: unavailable backup');
  assert.equal(s.backup, count === 1 ? '1 backup document attached' : 'No backup attached', 'dom: backup count');
  assert.ok(isDeepStrictEqual(s.documents, count === 1 ? [{ title: e.documentTitle, role: 'Other backup' }] : []), 'dom: document identity');
  assert.ok(Array.isArray(s.alerts) && s.alerts.length === 0, 'dom: unresolved error');
  if (status === 'Draft') {
    assert.equal(s.buttons.filter(b => b === 'Attach backup').length, 1, 'dom: draft attach control');
    assert.equal(s.buttons.filter(b => b === 'Detach').length, count, 'dom: draft detach control');
  } else {
    assert.equal(s.locked, true, 'dom: fixed-backup explanation');
    assert.equal(s.editFields, 0, 'dom: backup fields remain');
    assert.ok(!s.buttons.some(b => /^(?:Attach backup|Attach|Detach|Discard draft)$/.test(b)), 'dom: editable backup controls');
  }
  return true;
}

function samePage(page, e, pathname) {
  const u = new URL(page.url());
  assert.ok(u.origin === e.origin && u.pathname === pathname && !u.username && !u.password && !u.search && !u.hash,
    'browser: page escaped expected scope');
}

async function card(page, e) {
  samePage(page, e, e.measurePath);
  const handle = await page.evaluateHandle(label => {
    const hits = [...document.querySelectorAll('main article')].filter(el => el.getAttribute('aria-label') === label);
    if (hits.length !== 1 || !hits[0].checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
        !hits[0].getClientRects().length || hits[0].closest('[hidden],[inert],[aria-hidden="true"]')) throw Error('browser: named claim absent');
    return hits[0];
  }, `Claim ${e.reference} for ${e.recipientName}`);
  assert.ok(handle.asElement(), 'browser: claim element');
  return handle.asElement();
}

async function snapshot(page, e) {
  const el = await card(page, e);
  try {
    return await el.evaluate(node => {
      const visible = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !!el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]');
      const text = node.innerText.replace(/\s+/g, ' ').trim();
      const backup = [...node.querySelectorAll('div')].filter(el => visible(el) && /^(?:No backup attached|\d+ backup documents? attached)$/.test(el.innerText.trim())).map(el => el.innerText.trim());
      if (backup.length !== 1) throw Error('browser: backup count absent or duplicated');
      return { label: node.getAttribute('aria-label'), text, backup: backup[0],
        badges: [...node.querySelectorAll('[data-slot="badge"][data-tone]')].filter(visible).map(el => el.innerText.trim()),
        documents: [...node.querySelectorAll(':scope ul > li')].filter(visible).map(el => {
          const wrapper = el.querySelector(':scope > span');
          return { title: [...(wrapper?.childNodes || [])].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('').trim(),
            role: wrapper?.querySelector(':scope > span')?.innerText.trim() };
        }),
        buttons: [...node.querySelectorAll('button')].filter(visible).map(el => el.innerText.trim()),
        alerts: [...node.querySelectorAll('[role="alert"]')].filter(visible).map(el => el.innerText.trim()),
        locked: text.includes('Backup is fixed after submission.'),
        editFields: node.querySelectorAll('input,select,textarea,[contenteditable="true"]').length };
    });
  } finally { await el.dispose(); }
}

// Native click after checking visibility and hit testing. Never call DOM .click().
async function clickNamed(root, name) {
  const h = await root.evaluateHandle((node, wanted) => {
    const hits = [...node.querySelectorAll('button,[role="tab"]')].filter(el => el.innerText.trim() === wanted &&
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getClientRects().length && !el.disabled && !el.closest('[hidden],[inert],[aria-hidden="true"]'));
    if (hits.length !== 1) throw Error('browser: unique enabled control absent');
    hits[0].scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    return hits[0];
  }, name);
  try {
    const el = h.asElement();
    assert.ok(el, 'browser: button element');
    assert.equal(await el.evaluate(node => {
      const r = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    }), true, 'browser: control obscured');
    await el.click();
  } finally { await h.dispose(); }
}

async function clickCard(page, e, name, region = false) {
  const el = await card(page, e);
  let area;
  try {
    area = region ? await el.$(`[id="claim-confirmation-${e.claimId}"][role="region"]`) : el;
    assert.ok(area, 'browser: claim confirmation absent');
    await clickNamed(area, name);
  } finally { if (region && area) await area.dispose(); await el.dispose(); }
}

async function observed(page, e, path, method, action) {
  samePage(page, e, path === '/api/knowledge-base/documents/paste' ? '/knowledge-base' : e.measurePath);
  const pending = page.waitForResponse(response => {
    const u = new URL(response.url());
    return u.origin === e.origin && u.pathname === path && response.request().method() === method;
  }, { timeout: 30000 }).then(response => ({ response }), () => ({ missing: true }));
  const confirm = require('./backup-guard.cjs').arm(page, e, path, method);
  await action();
  const { response } = await pending;
  assert.ok(response, 'browser: UI response missing');
  const req = response.request();
  // Body is read only for the exact UI endpoint. No headers or raw bodies are returned.
  let sent, body;
  try { sent = JSON.parse(req.postData() || '{}'); body = await response.json(); }
  catch { throw new Error('browser: UI response is not valid JSON'); }
  const exchange = { url: response.url(), method: req.method(), status: response.status(),
    redirects: req.redirectChain().length, sent, body };
  confirm(req, exchange);
  return exchange;
}

async function reloadClaim(page, e) {
  samePage(page, e, e.measurePath);
  const response = await page.reload({ waitUntil: 'domcontentloaded' });
  samePage(page, e, e.measurePath);
  assert.ok(response && response.status() === 200 && response.request().method() === 'GET' &&
    response.request().redirectChain().length === 0 && response.request().isNavigationRequest(), 'browser: reload document failed');
  assert.match(response.headers()['content-type'] || '', /^text\/html(?:;|$)/i, 'browser: reload MIME');
  const saved = parseRenderedClaim(await response.text(), e);
  await page.waitForSelector(`main article:has([id="claim-saved-${e.claimId}"])`, { visible: true });
  return saved;
}

async function waitClaim(page, e, status, count) {
  await page.waitForFunction((label, wanted, n) => {
    const hits = [...document.querySelectorAll('main article')].filter(el => el.getAttribute('aria-label') === label);
    if (hits.length !== 1) return false;
    const node = hits[0], text = node.innerText;
    return node.querySelector('[data-slot="badge"][data-tone]')?.innerText.trim() === wanted &&
      text.includes(n ? '1 backup document attached' : 'No backup attached') && !node.querySelector('[role="alert"]');
  }, { timeout: 20000 }, `Claim ${e.reference} for ${e.recipientName}`, status, count);
  validateDom(await snapshot(page, e), e, status, count);
}

async function selectExact(page, e, selector, value, text) {
  const el = await card(page, e);
  const field = await el.$(selector);
  try {
    assert.ok(field, 'browser: claim select absent');
    assert.equal(await field.evaluate((node, v, t) => {
      const options = [...node.options].filter(option => option.value === v && option.text.trim() === t);
      return options.length === 1 && !options[0].disabled && node.checkVisibility() && !node.disabled;
    }, value, text), true, 'browser: option identity');
    await field.select(value);
    assert.equal(await field.evaluate(node => node.value), value, 'browser: selected value');
  } finally { if (field) await field.dispose(); await el.dispose(); }
}

async function attach(page, e) {
  await clickCard(page, e, 'Attach backup');
  await selectExact(page, e, `#attach-doc-${e.claimId}`, e.documentId, e.documentTitle);
  await selectExact(page, e, `#attach-role-${e.claimId}`, 'other', 'Other backup');
  const x = await observed(page, e, `/api/measures/${e.measureId}/claims/${e.claimId}/documents`, 'POST', () => clickCard(page, e, 'Attach'));
  const next = { ...e, linkId: validateExchange(x, e, 'attach') };
  await waitClaim(page, next, 'Draft', 1);
  return next;
}

// Insert after the existing paid draft is created. Only the second page is closed here.
async function attachDraftBackup(ctx) {
  let e = scopeOf(ctx);
  assert.ok(ctx.page && typeof ctx.openGuardedTab === 'function' && typeof ctx.go === 'function', 'browser: lead-owned guard contract');
  await waitClaim(ctx.page, e, 'Draft', 0);
  const second = await ctx.openGuardedTab();
  assert.ok(second && second !== ctx.page, 'browser: distinct guarded page required');
  try {
    assert.ok(second.browserContext() === ctx.page.browserContext(), 'browser: second page escaped isolated context');
    assert.ok(second.url() === 'about:blank', 'browser: guarded page must start blank');
    const finish = require('./backup-guard.cjs').begin(ctx.page,second,e);
    await second.setViewport({width:1440,height:1000});
    const seed = await second.goto(e.origin + '/dashboard', { waitUntil: 'domcontentloaded' });
    samePage(second, e, '/dashboard');
    assert.ok(seed && seed.status() === 200 && seed.request().redirectChain().length === 0, 'browser: dashboard seed failed');
    await ctx.B.settle(second);
    await ctx.go('/knowledge-base', second);
    samePage(second, e, '/knowledge-base');
    const roots = await second.$$('main section.module-page');
    assert.equal(roots.length, 1, 'browser: Knowledge Base absent or duplicated');
    const root = roots[0];
    try {
      const empty = await root.evaluate(node => {
        const listing = node.querySelector('[data-testid="kb-list-caption"]')?.closest('.module-section-surface');
        return listing?.querySelector('h2')?.innerText.trim() === 'Your documents' &&
          listing.innerText.includes('No documents yet.') && listing.querySelectorAll('li.module-record-row').length === 0;
      });
      assert.equal(empty, true, 'browser: expected fresh empty synthetic document list');
      await clickNamed(root, 'Paste text');
      const title = await root.evaluateHandle(node => {
        const hits = [...node.querySelectorAll('label')].filter(el => el.innerText.replace(/\s+/g, ' ').trim() === 'Title (required)');
        if (hits.length !== 1) throw Error('browser: paste title label');
        return hits[0].querySelector('input');
      });
      const text = await root.$('textarea[aria-label="Paste text"]');
      const kind = await root.evaluateHandle(node => {
        const hits = [...node.querySelectorAll('label')].filter(el => el.innerText.replace(/\s+/g, ' ').trim().startsWith('Document type'));
        if (hits.length !== 1) throw Error('browser: document type label');
        return hits[0].querySelector('select');
      });
      try {
        assert.ok(title.asElement() && text && kind.asElement(), 'browser: paste controls absent');
        assert.ok((await Promise.all([title.evaluate(el => el.value), text.evaluate(el => el.value)])).every(value => value === ''), 'browser: unexpected paste contents');
        await title.asElement().type(e.documentTitle);
        await text.type(e.documentBody);
        await kind.asElement().select('other');
        assert.ok(isDeepStrictEqual(await Promise.all([title.evaluate(el => el.value), text.evaluate(el => el.value)]), [e.documentTitle, e.documentBody]), 'browser: paste text mismatch');
        const x = await observed(second, e, '/api/knowledge-base/documents/paste', 'POST', () => clickNamed(root, 'Save text'));
        e = { ...e, documentId: validateExchange(x, e, 'paste') };
      } finally { await title.dispose(); if (text) await text.dispose(); await kind.dispose(); }
      await second.waitForFunction(titleText => {
        const node = document.querySelector('main section.module-page');
        const listing = node?.querySelector('[data-testid="kb-list-caption"]')?.closest('.module-section-surface');
        const rows = [...(listing?.querySelectorAll('li.module-record-row') || [])];
        return rows.length === 1 && rows[0].innerText.includes('ready') && rows[0].innerText.includes('Pasted text') &&
          rows[0].querySelector('.module-record-title')?.innerText === titleText &&
          !rows[0].querySelector('a[aria-label^="Download "]') && node.innerText.includes('Saved "' + titleText + '".');
      }, { timeout: 15000 }, e.documentTitle);
    } finally { await root.dispose(); }
    const documentReload = await second.reload({ waitUntil: 'domcontentloaded' });
    samePage(second, e, '/knowledge-base');
    assert.ok(documentReload && documentReload.status() === 200 && documentReload.request().redirectChain().length === 0,
      'browser: Knowledge Base reload failed');
    await second.waitForFunction(titleText => {
      const node = document.querySelector('main section.module-page');
      const listing = node?.querySelector('[data-testid="kb-list-caption"]')?.closest('.module-section-surface');
      const rows = [...(listing?.querySelectorAll('li.module-record-row') || [])];
      return listing?.querySelector('h2')?.innerText.trim() === 'Your documents' && rows.length === 1 &&
        rows[0].querySelector('.module-record-title')?.innerText === titleText && rows[0].innerText.includes('ready') &&
        rows[0].innerText.includes('Pasted text') && !rows[0].querySelector('a[aria-label^="Download "]');
    }, { timeout: 15000 }, e.documentTitle);
    await ctx.screen('pasted-backup', second);
    await ctx.go(e.measurePath, second);
    samePage(second, e, e.measurePath);
    const baseline = await reloadClaim(second, e);
    validateRenderedClaim(baseline, e, 'draft', 0);
    assert.equal(baseline.updatedAt, e.initialVersion, 'browser: initial draft version changed before attachment');
    e = await attach(second, e);
    const first = await reloadClaim(second, e);
    validateRenderedClaim(first, e, 'draft', 1, baseline.updatedAt);
    await waitClaim(second, e, 'Draft', 1);
    const oldLinkId = e.linkId;
    const detached = await observed(second, e, `/api/measures/${e.measureId}/claims/${e.claimId}/documents`, 'DELETE', () => clickCard(second, e, 'Detach'));
    validateExchange(detached, e, 'detach');
    await waitClaim(second, e, 'Draft', 0);
    const without = await reloadClaim(second, e);
    validateRenderedClaim(without, e, 'draft', 0, first.updatedAt);
    // Reappearance of the exact document option proves detachment did not delete it.
    e = await attach(second, e);
    assert.notEqual(e.linkId, oldLinkId, 'browser: reattachment did not create a new link');
    const final = await reloadClaim(second, e);
    validateRenderedClaim(final, e, 'draft', 1, without.updatedAt);
    await waitClaim(second, e, 'Draft', 1);
    // The original page has received no reload, navigation or write during attachment.
    await waitClaim(ctx.page, e, 'Draft', 0);
    await ctx.page.bringToFront();
    await clickCard(ctx.page, e, 'Submit claim');
    await ctx.page.waitForSelector(`#claim-confirmation-${e.claimId}[role="region"]`, { visible: true });
    const refusal = await observed(ctx.page, e, `/api/measures/${e.measureId}/claims/${e.claimId}`, 'PATCH', () => clickCard(ctx.page, e, 'Confirm submission', true));
    validateExchange(refusal, e, 'stale');
    await ctx.page.waitForFunction((label, message) => {
      const node = [...document.querySelectorAll('main article')].find(el => el.getAttribute('aria-label') === label);
      const alerts = [...(node?.querySelectorAll('[role="alert"]') || [])];
      return alerts.length === 1 && alerts[0].innerText.trim() === message && alerts[0].checkVisibility();
    }, { timeout: 15000 }, `Claim ${e.reference} for ${e.recipientName}`, STALE);
    await ctx.screen('stale-draft-refusal');
    const reloaded = await reloadClaim(ctx.page, e);
    validateRenderedClaim(reloaded, e, 'draft', 1);
    assert.equal(reloaded.updatedAt, final.updatedAt, 'browser: stale submission changed the saved draft');
    await waitClaim(ctx.page, e, 'Draft', 1);
    ctx.claim.updatedAt = reloaded.updatedAt;
    return { workspaceId: e.workspaceId, measureId: e.measureId, claimId: e.claimId,
      documentId: e.documentId, linkId: e.linkId, title: e.documentTitle, documentStatus: 'ready',
      actions: finish(), originalLinkId:oldLinkId, attachedVersion:first.updatedAt, detachedVersion:without.updatedAt,
      documentCount: 1, version: reloaded.updatedAt, initialVersion: e.initialVersion,
      stale: { status: 409, reason: 'stale-version', expectedUpdatedAt: refusal.sent.expectedUpdatedAt,
        error:refusal.body.error, alert:true, draftAfter:reloaded.updatedAt },
      detachedAndReattached: true, runtimeEvidence: 'observed UI only; lead owns acceptance' };
  } finally { await second.close(); }
}

// Call immediately after the existing visible submission, and optionally after payment.
async function verifySubmittedBackup(ctx, proof, status = 'submitted') {
  const base = scopeOf(ctx);
  assert.ok(isDeepStrictEqual([proof.workspaceId, proof.measureId, proof.claimId, proof.title, proof.documentCount, proof.documentStatus],
    [base.workspaceId, base.measureId, base.claimId, base.documentTitle, 1, 'ready']), 'browser: proof scope');
  assert.match(proof.documentId || '', UUID, 'browser: proof document');
  assert.match(proof.linkId || '', UUID, 'browser: proof link');
  const labels = { submitted: 'Submitted', under_review: 'Under review', approved: 'Approved', paid: 'Paid' };
  assert.ok(Object.hasOwn(labels, status), 'browser: submitted status required');
  const e = { ...base, documentId: proof.documentId, linkId: proof.linkId };
  const saved = await reloadClaim(ctx.page, e);
  validateRenderedClaim(saved, e, status, 1, proof.version);
  assert.equal(saved.updatedAt, ctx.claim.updatedAt, 'browser: submitted version differs from visible transition response');
  await waitClaim(ctx.page, e, labels[status], 1);
  return { workspaceId: e.workspaceId, measureId: e.measureId, claimId: e.claimId, documentId: e.documentId,
    linkId: e.linkId, documentCount: 1, status, version: saved.updatedAt, backupEditable: false, reloaded: true };
}

module.exports = { attachDraftBackup, verifySubmittedBackup, scopeOf, validateExchange,
  parseRenderedClaim, validateRenderedClaim, validateDom, STALE };
