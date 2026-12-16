'use strict';
// QA-only Linux supplement. There is deliberately no command-line entry point.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const REFERENCE_APP = 'dae12200933ef9f558ed4f7c01968db2ba9f6723';
const REFERENCE_OPERATOR = '420f78854efeae7faca4732f8b48ece7076090e7';
const ORIGIN = 'http://localhost:3590';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const hashFile = file => sha(fs.readFileSync(file).toString('utf8').replace(/\r\n/g, '\n'));
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SOURCES = Object.freeze({
  'award-job-journey.js': '7cf1701db3c72ffdf7ce879c90ae804c0183f5fed6d107541e74f01fe38af8e1',
  'award-job-navigation.js': '73f31641a801c1961d5777cd307d1a27024098128f68bee5169d3351c4c5138f',
  'journey-browser-lib.js': 'aa5462d5aa3e5049f4c7337361908eb8e16e1174fb6a6a3ac4aa8e2d6ad7067a',
  '../openplan/src/components/invoicing/invoice-funding-award-linker.tsx': '63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba',
  '../openplan/src/components/invoicing/invoice-register-amounts.tsx': 'ea180e32c31eb614ee10c678160f10243a319f199fa1d5710474cba78c44f680',
  '../openplan/src/components/grants/grants-reimbursement-triage-section.tsx': '169e1b0e60cb84f272a0e8f213fe5a7e3813fea41d2963512a7d8344b38a6615',
  '../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx': '809b05c4254b96e0c03914492d5c9593ac060cd46f0691b9747f10ddd69707fa',
  '../openplan/src/lib/invoicing/invoice-records.ts': '78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a',
  '../openplan/src/lib/invoicing/triage-links.ts': '12393a45a62d67a2740ec1e8ee7177aa04867f54d0d6b21a7a9a5208a47a3d99',
  '../openplan/src/lib/grants/page-helpers.ts': 'f52eca5ae8152b832cc97b1f67c028fe134496e99d0744fd1e0c8bc8a04377ad',
  '../openplan/src/app/api/invoicing/invoices/[invoiceId]/route.ts': '3c645fe765981845fc928e2022e00e055e0d6431c708d205ee5a15f55537f263',
});
const OPERATOR_SOURCES = Object.freeze({
  'grant-screen-guard.cjs': '8eba7e829a73ae1121570517516e4c3737fcce70de30b5a0019bb59e5684ed8c',
  'award_follow_review.cjs': 'c7a224520a631e2225107c12b47f1eb2e56a0c721f7e5ed6a7d11e013ef77b97',
  'award_follow_review.py': '1518e23b13fbfcbd0fc2b0ac19d17f31878e866f733cb0a3a27620ea0472e31e',
});
const ANCHORS = Object.freeze(Object.fromEntries(['open', 'closed'].map(point =>
  [point, `    await step('download-${point}-worksheet', () => downloadWorksheet('worksheet-${point}'));`])));
const CALLS = Object.freeze(Object.fromEntries(['open', 'closed'].map(point => [point,
  `    await checkProjectSuggestion({ point: '${point}', page, go, state, ids, steps, out, B, N, options, secrets, axeSource: fs.readFileSync(AXE_SOURCE, 'utf8') });`])));
const sessions = new WeakMap();

// Apply FIRST to the exact original source. The lead composes other reversible
// insertions afterwards. Neither the original steps nor their bodies are replaced.
function inject(source, sources = SOURCES) {
  assert.equal(sha(source.replace(/\r\n/g, '\n')), sources['award-job-journey.js'], 'suggestion original source');
  let joined = source;
  for (const point of ['open', 'closed']) {
    assert.equal(joined.split(ANCHORS[point]).length, 2, 'suggestion unique checkpoint');
    joined = joined.replace(ANCHORS[point], ANCHORS[point] + '\n' + CALLS[point]);
  }
  let restored = joined;
  for (const call of Object.values(CALLS)) restored = restored.replace('\n' + call, '');
  assert.equal(restored, source, 'suggestion reversible injection');
  assert.ok(!joined.includes('checkAwardFollow'), 'suggestion separate baseline run');
  return joined;
}

function cents(value) {
  assert.match(String(value), /^\d+(?:\.\d{1,2})?$/, 'suggestion numeric money');
  return Math.round(Number(value) * 100);
}

// Local read-only custody checks. No forge lookup, service or network operation.
function verifyCheckout(root, expected, files) {
  try {
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), expected);
    execFileSync('git', ['--literal-pathspecs', 'ls-files', '--error-unmatch', '--', ...files], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('git', ['--literal-pathspecs', 'diff', '--quiet', 'HEAD', '--', ...files], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { throw new Error('suggestion frozen checkout mismatch'); }
}

function verifyMap(actual, reference, root) {
  assert.ok(Object.isFrozen(actual), 'suggestion immutable source pins');
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(reference).sort(), 'suggestion complete source pins');
  for (const [file, digest] of Object.entries(actual)) {
    assert.match(digest, /^[0-9a-f]{64}$/, 'suggestion source digest');
    assert.equal(hashFile(path.resolve(root, file)), digest, 'suggestion frozen source');
  }
}

// Called before every interactive operation, not just once when attaching.
async function identity(o, p) {
  assert.equal(new URL(o.page.url()).origin, ORIGIN, 'suggestion live origin');
  const cookies = await o.page.cookies();
  const token = o.B.sessionTokenFromCookies(cookies);
  assert.ok(token && token.split('.').length === 3, 'suggestion owner session');
  let claims;
  try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); }
  catch { throw new Error('suggestion malformed owner session'); }
  assert.ok(claims.sub === p.ownerSubject, 'suggestion owner subject');
  assert.ok(claims.email === p.ownerEmail, 'suggestion owner account');
  assert.ok(claims.role === 'authenticated', 'suggestion authenticated role');
  assert.ok(Number.isFinite(claims.exp) && claims.exp > Date.now() / 1000, 'suggestion session expiry');
  let issuer;
  try { issuer = new URL(claims.iss); } catch { throw new Error('suggestion malformed auth issuer'); }
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(issuer.hostname), 'suggestion local auth issuer');
  const active = cookies.filter(c => c.name === 'openplan_active_workspace');
  assert.ok(active.length <= 1 && (!active.length || active[0].value === p.workspaceId), 'suggestion active workspace');
  assert.ok(await o.page.$eval('.op-cart-ws-name', el => el.innerText.trim().replace(/\s+/g, ' ')) ===
    p.workspaceName, 'suggestion rendered workspace');
}

function checkCommand(argv) {
  // GitHub places Node under /opt/hostedtoolcache. Check the application arguments only.
  const args = argv.slice(2);
  const keys = ['mode', 'base-url', 'role', 'place-kind', 'place-query', 'inputs', 'expected-commit',
    'executor-agent', 'executor-model', 'out', 'confirm-timeout-minutes', 'email', 'confirm-link-file',
    'member-email', 'member-confirm-link-file', 'second-email', 'second-confirm-link-file'];
  assert.equal(args.length, 2 * keys.length, 'suggestion exact flags');
  assert.ok(keys.every((key, i) => args[i * 2] === '--' + key && args[i * 2 + 1] && !args[i * 2 + 1].startsWith('--')), 'suggestion exact flags');
  assert.equal(args[1], 'rehearsal', 'suggestion rehearsal only');
  assert.equal(args[3], ORIGIN, 'suggestion loopback only');
}

function preflight(o) {
  const { pins: p, options, state, ids, steps, point, out } = o;
  assert.equal(process.platform, 'linux', 'suggestion Linux only');
  assert.equal(options.mode, 'rehearsal', 'suggestion rehearsal only');
  assert.equal(options.baseUrl, ORIGIN, 'suggestion CLI origin');
  for (const key of ['app', 'operator', 'ciAppSha']) assert.match(p[key] || '', /^[0-9a-f]{40}$/, 'suggestion exact commit pin');
  assert.equal(options.expectedCommit, p.app, 'suggestion build pin');
  assert.equal(p.ciAppSha, p.app, 'suggestion independently verified GitHub CI source');
  checkCommand(process.argv);
  assert.ok(!Object.keys(options).some(k => /hosted/i.test(k)), 'suggestion no hosted configuration');
  assert.ok(['county', 'city', 'tribal-area'].includes(options.role), 'suggestion role');
  assert.ok(['open', 'closed'].includes(point), 'suggestion point');
  assert.equal(p.origin, ORIGIN);
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.requestIds), 'suggestion immutable pins');
  assert.ok(Number.isSafeInteger(p.probeAmountCents) && p.probeAmountCents > 0, 'suggestion pinned draft amount');
  assert.equal(p.role, options.role); assert.equal(state.role, p.role);
  for (const key of ['ownerSubject', 'workspaceId', 'projectId', 'awardId', 'probeId']) assert.match(p[key] || '', UUID, 'suggestion pin ' + key);
  assert.ok(/^[^\s@]+@[^\s@]+$/.test(p.ownerEmail || ''), 'suggestion owner email pin');
  assert.equal(state.workspaceName, p.workspaceName); assert.equal(state.projectName, p.projectName);
  assert.equal(state.award.projectId, p.projectId); assert.equal(state.award.awardId, p.awardId);
  assert.equal(state.award.title, p.awardTitle); assert.equal(ids.workspaceId, p.workspaceId);
  assert.equal(ids.projectId, p.projectId); assert.equal(ids.overCeilingDraftId, p.probeId);
  assert.deepEqual(state.requests.map(r => r.invoiceId), p.requestIds, 'suggestion expected request IDs');
  assert.equal(new Set([...p.requestIds, p.probeId]).size, 4);
  assert.ok(p.requestIds.every(id => UUID.test(id)));
  assert.deepEqual(state.requests.map(r => r.number), ['INV-1', 'INV-2', 'INV-2A']);
  assert.deepEqual(state.requests.map(r => r.history.at(-1).status), ['paid', 'rejected', point === 'open' ? 'submitted' : 'paid']);
  assert.equal(Boolean(state.closeOut), point === 'closed');
  assert.deepEqual(steps.slice(-2).map(s => [s.step, s.status]),
    [[`read-${point}-screens`, 'passed'], [`download-${point}-worksheet`, 'passed']], 'suggestion after original evidence');
  assert.ok(state.health.some(h => h.point === 'start' && h.commit === p.app.slice(0, 12) && h.status === 'ok' && h.migrationsExpected === 462 && h.migrationsLatest === '20261215000300'), 'suggestion identified running build');
  assert.ok(path.isAbsolute(p.operatorRoot) && fs.realpathSync(p.operatorRoot) === p.operatorRoot);
  verifyMap(p.operatorSources, OPERATOR_SOURCES, p.operatorRoot);
  verifyMap(p.sources, SOURCES, process.cwd());
  verifyCheckout(process.cwd(), p.app, Object.keys(p.sources));
  const sourceRoot = path.resolve(p.operatorRoot, '../operator/qa-harness/isolated-rehearsal');
  assert.equal(fs.realpathSync(sourceRoot), sourceRoot, 'suggestion operator checkout');
  const files = [...Object.keys(p.operatorSources), 'project-suggestion.cjs', 'project-suggestion.py', 'project-run.cjs', 'run.py', 'award.cjs'];
  verifyCheckout(sourceRoot, p.operator, files);
  for (const name of files) assert.equal(hashFile(path.join(p.operatorRoot, name)), hashFile(path.join(sourceRoot, name)), 'suggestion operator copy');
  assert.equal(fs.realpathSync(__filename), path.join(p.operatorRoot, 'project-suggestion.cjs'), 'suggestion module from frozen operator');
  assert.equal(fs.realpathSync(p.outputRoot), p.outputRoot);
  assert.equal(path.dirname(path.dirname(out)), p.outputRoot, 'suggestion output root');
  assert.equal(path.basename(out), p.role); assert.match(path.basename(path.dirname(out)), /^[a-z0-9]+$/);
  assert.equal(fs.realpathSync(out), out); assert.equal(fs.realpathSync(path.join(out, 'pages')), path.join(out, 'pages'));
}

// Entire closure executes synchronously in the rendered page. It serializes only
// scoped product fields to the caller, not account text, console text or messages.
function readDom(c) {
  const norm = el => el.innerText.trim().replace(/\s+/g, ' ');
  const visible = el => Boolean(el?.isConnected && el.getClientRects().length &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('[inert],[aria-hidden="true"]'));
  const need = (ok, code) => { if (!ok) { const e = new Error(code); e.guardCode = code; throw e; } };
  const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const one = (root, selector) => { const found = all(root, selector); need(found.length === 1, 'structure'); return found[0]; };
  const grants = c.surface === 'grants-awards';
  const row = () => one(document, (grants ? '#grants-reimbursement-triage ' : 'li') + '#invoice-record-' + c.probeId);
  const texts = root => all(root, 'p');
  const money = text => { need(/^\$[\d,]+(?:\.\d{2})?$/.test(text), 'money-format'); return Math.round(Number(text.replace(/[$,]/g, '')) * 100); };
  const read = () => {
    need(location.origin === 'http://localhost:3590' && location.pathname === (grants ? '/grants' : '/invoicing'), 'route');
    const r = row();
    const select = one(r, 'select[aria-label="Funding award link"]');
    const linker = select.parentElement.parentElement;
    const save = all(linker, 'button').filter(el => norm(el) === 'Save funding link');
    need(save.length === 1, 'structure');
    const suggested = all(linker, 'button').filter(el => norm(el) === 'Use suggested award');
    const ps = texts(linker);
    const suggestion = ps.filter(el => /^Suggested award(?: selected)?:/.test(norm(el)));
    const saved = ps.filter(el => /^Saved award:/.test(norm(el)));
    const scope = grants ? all(r, '.module-record-chip').filter(el => /^Project /.test(norm(el)))
      : all(r, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)');
    need(scope.length === 1 && saved.length <= 1 && suggestion.length <= 1, 'structure');
    const head = one(r, grants ? '.module-record-kicker' : ':scope > div:first-child');
    const badge = all(head, '[data-slot="badge"]');
    const summary = {};
    if (grants) for (const card of all(document, '#grants-reimbursement-triage .module-summary-card')) {
      summary[norm(one(card, '.module-summary-label'))] = norm(one(card, '.module-summary-value'));
    }
    const f = {
      number: norm(one(r, grants ? 'h3' : ':scope > div:nth-child(2) > div:first-child > p:first-child')),
      status: norm(badge[0]), scope: norm(scope[0]), selected: select.value,
      saved: saved.length ? norm(saved[0]) : null, suggestion: suggestion.length ? norm(suggestion[0]) : null,
      possibleBadge: badge.filter(el => norm(el) === 'Possible award link').length,
      useSuggested: suggested.length, saveDisabled: save[0].disabled,
      assignmentNotice: ps.some(el => norm(el) === 'Saving this link will also assign this invoice to the award’s project.'),
      caveat: ps.find(el => norm(el).startsWith('Choose an award, review its conditions,')) ? norm(ps.find(el => norm(el).startsWith('Choose an award, review its conditions,'))) : null,
      reviewNone: ps.some(el => norm(el) === 'No award conditions are recorded. Reimbursement eligibility remains unassessed.'),
      reviewDetails: all(linker, 'details').length,
      reviewed: all(linker, 'input[type="checkbox"]').filter(el => el.checked).length,
      options: [...select.options].map(el => ({ value: el.value, label: el.textContent.trim(), disabled: el.disabled })),
      summary, other: [], totals: {},
    };
    let queueRows, queueProbe, queueReason;
    if (grants) {
      queueRows = all(document, '#grants-reimbursement-triage [id^="invoice-record-"]');
      f.queueIds = queueRows.map(el => el.id.slice('invoice-record-'.length));
      queueProbe = r;
      queueReason = one(r, '.module-record-summary');
      const u = new URL(one(r, 'a[href*="#invoice-record-"]').href);
      f.queueTarget = { origin: u.origin, path: u.pathname, invoiceId: u.searchParams.get('focusInvoiceId'),
        workspaceId: u.searchParams.get('workspaceId'), projectId: u.searchParams.get('projectId'), linkage: u.searchParams.get('linkage') };
      const chips = all(r, '.module-record-chip').filter(el => /^Possible award match /.test(norm(el)));
      f.matchChip = chips.length === 1 ? norm(chips[0]) : null;
      need(chips.length <= 1, 'queue-structure');
    } else {
      const headings = all(document, 'h3').filter(el => norm(el) === 'Register summary');
      need(headings.length === 1, 'queue-structure');
      const list = one(headings[0].closest('article'), ':scope > div > ul');
      queueRows = all(list, ':scope > li');
      const links = queueRows.map(el => one(el, 'a[href*="#invoice-record-"]'));
      f.queueIds = links.map(el => new URL(el.href).hash.slice('#invoice-record-'.length));
      queueProbe = queueRows[f.queueIds.indexOf(c.probeId)];
      need(queueProbe, 'queue-structure');
      queueReason = one(queueProbe, ':scope > p');
      const link = links[f.queueIds.indexOf(c.probeId)], u = new URL(link.href);
      f.queueTarget = { origin: u.origin, path: u.pathname, invoiceId: u.searchParams.get('focusInvoiceId'),
        workspaceId: u.searchParams.get('workspaceId'), projectId: u.searchParams.get('projectId'), linkage: u.searchParams.get('linkage') };
    }
    need(f.queueTarget.origin === location.origin && f.queueTarget.path === '/invoicing' &&
      f.queueTarget.invoiceId === c.probeId && f.queueTarget.workspaceId === c.workspaceId &&
      f.queueTarget.projectId === (c.project ? c.projectId : null) &&
      f.queueTarget.linkage === (c.linked ? 'linked' : 'unlinked'), 'queue-target');
    f.queueBadge = all(queueProbe, '[data-slot="badge"]').filter(el => norm(el) === 'Possible award link').length;
    f.queueReason = norm(queueReason);
    const expectedQueueIds = [c.probeId, ...(c.closed ? [] : [c.requestIds[2]])].sort();
    need(JSON.stringify(f.queueIds.slice().sort()) === JSON.stringify(expectedQueueIds), 'queue-ids');
    need(f.queueBadge === (c.suggested ? 1 : 0), 'queue-suggestion');
    const reason = c.suggested
      ? `Review a possible award link: ${c.awardTitle} is the only award recorded on this project and has an open spending status. This invoice is the only active unlinked invoice on the project.`
      : c.linked ? 'Award-linked invoice awaiting further review.' : 'Unlinked invoice still needs award attachment.';
    need(f.queueReason === reason, 'queue-reason');
    if (grants) need(f.matchChip === (c.suggested ? `Possible award match ${c.awardTitle} (not linked)` : null), 'queue-match');
    if (!grants) {
      const amounts = one(r, ':scope > div:nth-child(2) > div:nth-child(2)');
      f.netCents = money(norm(one(amounts, ':scope > p:first-child')));
      f.amountCents = money(norm(one(amounts, ':scope > p:nth-child(2)')).replace(/^Gross /, ''));
      for (const id of c.requestIds) {
        const other = one(document, 'li#invoice-record-' + id);
        const otherSelect = one(other, 'select[aria-label="Funding award link"]');
        f.other.push({ id, selected: otherSelect.value,
          number: norm(one(other, ':scope > div:nth-child(2) > div:first-child > p:first-child')),
          status: norm(one(other, ':scope > div:first-child > [data-slot="badge"]:first-child')),
          scope: norm(one(other, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)')),
          saved: texts(otherSelect.parentElement.parentElement).filter(el => /^Saved award:/.test(norm(el))).map(norm),
        });
      }
      need(all(document, 'li[id^="invoice-record-"]').length === 4, 'register-count');
      for (const name of ['Net requested', 'Paid', 'Outstanding', 'Net requested against awards', 'Net requested without an award']) {
        const label = all(document, 'p').filter(el => norm(el) === name);
        need(label.length === 1, 'totals-structure');
        const value = one(label[0].parentElement, ':scope > p:nth-child(2)');
        f.totals[name] = money(norm(value));
      }
    }
    need(f.number === 'PROBE-OVER-CEILING', 'number');
    need(f.status === 'Draft', 'status');
    need(f.scope === (c.project ? 'Project ' + c.projectName : 'Workspace-level record'), 'project');
    need(f.selected === c.selected, 'selection');
    need(f.saved === (c.linked ? 'Saved award: ' + c.awardTitle + '.' : null), 'saved');
    need(f.caveat === 'Choose an award, review its conditions, then save the link. A project match does not establish reimbursement eligibility.', 'eligibility');
    need(f.possibleBadge === (c.suggested ? 1 : 0) && f.useSuggested === (c.suggested ? 1 : 0), 'suggestion-presence');
    const expectedCopy = c.suggested ? (c.selected
      ? `Suggested award selected: ${c.awardTitle}. Review its conditions and save to attach this invoice.`
      : `Suggested award: ${c.awardTitle}. Review its conditions before linking this invoice.`) : null;
    need(f.suggestion === expectedCopy, 'suggestion-copy');
    if (c.saveDisabled !== null) need(f.saveDisabled === c.saveDisabled, 'save-state');
    need(f.assignmentNotice === c.assignment, 'assignment');
    const target = f.options.filter(opt => opt.value === c.awardId);
    need(target.length === 1 && target[0].label === c.awardTitle + (c.closed ? ' (closed)' : '') && target[0].disabled === c.closed, 'award-option');
    if (grants) need(f.summary['Possible award links'] === (c.suggested ? '1' : '0') &&
      f.summary['Award-linked invoices'] === '3' && f.summary.Drafting === '0', 'summary');
    else {
      need(f.netCents === c.probeAmountCents && f.amountCents === c.probeAmountCents, 'draft-amount');
      need(f.other.every((r, i) => r.id === c.requestIds[i] && r.number === ['INV-1', 'INV-2', 'INV-2A'][i] &&
        r.selected === c.awardId && r.saved.length === 1 && r.saved[0] === 'Saved award: ' + c.awardTitle + (c.closed ? ' (closed)' : '') + '.' &&
        r.status === ['Paid', 'Rejected', c.closed ? 'Paid' : 'Submitted'][i] &&
        (r.scope === 'Project ' + c.projectName || r.scope.startsWith('Project ' + c.projectName + ' · '))), 'other-links');
      need(JSON.stringify(f.totals) === JSON.stringify(c.totals), 'totals');
    }
    return f;
  };
  const safe = () => { try { return { ok: true, facts: read() }; } catch (e) { return { ok: false, code: e.guardCode || 'unexpected-dom' }; } };
  const baseline = safe();
  if (!baseline.ok || !c.controls) return { baseline, controls: [], restored: baseline.ok };
  const undo = [], controls = [];
  const text = (el, value) => { const before = [...el.childNodes]; undo.push(() => el.replaceChildren(...before)); el.replaceChildren(document.createTextNode(value)); };
  const r = row(), select = one(r, 'select[aria-label="Funding award link"]');
  const linker = select.parentElement.parentElement;
  const control = (name, expected, change) => {
    let observed;
    try { change(); observed = safe(); } finally { while (undo.length) undo.pop()(); }
    const restored = JSON.stringify(safe()) === JSON.stringify(baseline);
    controls.push({ name, expected, observed: observed.ok ? 'pass' : observed.code, restored });
    need(restored, 'control-restoration'); need(controls.at(-1).observed === expected, 'control-detection');
  };
  try {
    const number = one(r, grants ? 'h3' : ':scope > div:nth-child(2) > div:first-child > p:first-child');
    control('whitespace', 'pass', () => text(number, '  PROBE-OVER-CEILING  '));
    control('wrong-number', 'number', () => text(number, 'INV-1'));
    control('wrong-status', 'status', () => text(one(r, grants ? '.module-record-kicker > [data-slot="badge"]:first-child' : ':scope > div:first-child > [data-slot="badge"]:first-child'), 'Paid'));
    control('wrong-project', 'project', () => text(grants ? all(r, '.module-record-chip').find(el => /^Project /.test(norm(el))) : one(r, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)'), 'Project Wrong'));
    control('wrong-option', 'award-option', () => { const opt = [...select.options].find(el => el.value === c.awardId); text(opt, 'Wrong award'); });
    control('wrong-selection', 'selection', () => { const before = select.value; undo.push(() => { select.value = before; }); select.value = c.selected ? '' : c.awardId; });
    control('false-saved', 'saved', () => { const el = document.createElement('p'); el.textContent = 'Saved award: Wrong.'; linker.append(el); undo.push(() => el.remove()); });
    control('wrong-suggestion', 'suggestion-copy', () => {
      const existing = texts(linker).find(el => /^Suggested award(?: selected)?:/.test(norm(el)));
      if (existing) text(existing, 'Suggested award: Wrong.');
      else { const el = document.createElement('p'); el.textContent = 'Suggested award: Wrong.'; linker.append(el); undo.push(() => el.remove()); }
    });
    control('missing-caveat', 'eligibility', () => text(texts(linker).find(el => norm(el).startsWith('Choose an award, review its conditions,')), 'All costs eligible.'));
    control('wrong-queue-reason', 'queue-reason', () => {
      if (grants) text(one(r, '.module-record-summary'), 'Wrong reason.');
      else {
        const heading = all(document, 'h3').find(el => norm(el) === 'Register summary');
        const rows = all(one(heading.closest('article'), ':scope > div > ul'), ':scope > li');
        const target = rows.find(el => new URL(one(el, 'a[href*="#invoice-record-"]').href).hash === '#invoice-record-' + c.probeId);
        text(one(target, ':scope > p'), 'Wrong reason.');
      }
    });
    if (!grants) control('wrong-total', 'totals', () => {
      const label = all(document, 'p').find(el => norm(el) === 'Net requested'); text(one(label.parentElement, ':scope > p:nth-child(2)'), '$0.01');
    });
    return { baseline, controls, restored: true };
  } catch (e) { return { baseline, controls, restored: false, code: e.guardCode || 'unexpected-control' }; }
  finally { while (undo.length) undo.pop()(); }
}

// Only whitelisted, bounded product facts leave memory. Hash free text fields.
function redact(result) {
  if (!result.baseline.ok) return result;
  const f = result.baseline.facts;
  const digest = value => value === null ? null : sha(value);
  const clean = { ...f, scope: digest(f.scope), saved: digest(f.saved), suggestion: digest(f.suggestion), caveat: digest(f.caveat),
    selected: digest(f.selected || null), queueReason: sha(f.queueReason), queueIds: f.queueIds.map(sha),
    ...(f.matchChip !== undefined ? { matchChip: digest(f.matchChip) } : {}),
    ...(f.queueTarget ? { queueTarget: { ...f.queueTarget, invoiceId: digest(f.queueTarget.invoiceId), workspaceId: digest(f.queueTarget.workspaceId), projectId: digest(f.queueTarget.projectId) } } : {}),
    options: f.options.map(opt => ({ value: digest(opt.value || null), label: digest(opt.label), disabled: opt.disabled })),
    other: f.other.map(r => ({ ...r, id: sha(r.id), selected: digest(r.selected || null), scope: sha(r.scope), saved: r.saved.map(sha) })) };
  return { ...result, baseline: { ok: true, facts: clean } };
}

// Chromium can report eval against the stricter report-only script policy.
// Never log document addresses, script samples or the request body.
function policyReport(request) {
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
    if (doc.origin !== ORIGIN || doc.username || doc.password || !['/invoicing', '/grants'].includes(doc.pathname)) return null;
    return { surface: doc.pathname === '/invoicing' ? 'invoices' : 'grants', disposition: 'report', directive: 'script-src', blocked: 'eval' };
  } catch { return null; }
}

async function inspect(o) {
  preflight(o);
  const { page, go, state, ids, steps, out, B, N, pins: p, point } = o;
  const initialSize = page.viewport();
  assert.equal(initialSize.width, 1440);
  assert.equal(initialSize.height, 1000);
  const funding = '/projects/' + p.projectId + '?tab=funding';
  const start = new URL(page.url());
  assert.equal(start.origin, ORIGIN);
  assert.equal(start.pathname, '/projects/' + p.projectId);
  assert.equal(start.searchParams.get('tab'), 'funding');
  const before = JSON.stringify({ state, ids, steps });
  const pHash = sha(JSON.stringify(p));
  let session = sessions.get(page);
  if (point === 'open') { assert.ok(!session, 'suggestion one open checkpoint'); session = { pHash, closed: false, completed: false }; sessions.set(page, session); }
  else assert.ok(session?.completed && !session.closed && session.pHash === pHash, 'suggestion same pinned run');
  await identity(o, p);
  const net = state.requests.map(r => cents(r.gross) - cents(r.retention));
  const claimed = net[0] + net[2];
  const totals = { 'Net requested': claimed, Paid: point === 'closed' ? claimed : net[0],
    Outstanding: point === 'closed' ? 0 : net[2], 'Net requested against awards': claimed, 'Net requested without an award': 0 };
  const report = { schema: 'openplan.project_suggestion.v1', app: p.app, operator: p.operator, ciAppSha: p.ciAppSha, origin: ORIGIN,
    role: p.role, point, mode: 'rehearsal', acceptanceClaim: false, projectSuggestionExercised: point === 'open', complete: false,
    moduleSha256: hashFile(__filename), sources: p.sources, operatorSources: p.operatorSources,
    refs: Object.fromEntries(['ownerSubject', 'ownerEmail', 'workspaceId', 'projectId', 'awardId', 'probeId'].map(k => [k, sha(p[k])])),
    requestIds: p.requestIds.map(sha), originalCheckpoints: steps.slice(-2).map(s => s.step),
    observations: [], navigation: [], writes: [], rows: [], rules: [], consoleErrors: 0, unexpectedWriteCount: 0, policyReports: [],
    staleConflict: 'separate-task', originalStateUnchanged: false };
  let authorized = null;
  const pendingWrites = [];
  const onRequest = request => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      const u = new URL(request.url());
      const policy = policyReport(request);
      if (policy && report.policyReports.length < 32) {
        report.policyReports.push(policy);
        return;
      }
      const expected = authorized && request.url() === ORIGIN + '/api/invoicing/invoices/' + p.probeId &&
        request.method() === 'PATCH' && request.redirectChain().length === 0;
      if (!expected) {
        report.unexpectedWriteCount += 1;
        if (request.url() === ORIGIN + '/api/csp-report') {
          const refused = { nativeMime: request.headers()['content-type'] === 'application/csp-report', body: 'absent' };
          try {
            const raw = JSON.parse(request.postData())['csp-report'];
            refused.body = raw ? 'present' : 'other';
            refused.disposition = ['report','enforce'].includes(raw?.disposition) ? raw.disposition : 'other';
            refused.script = raw?.['effective-directive'] === 'script-src';
            refused.eval = raw?.['blocked-uri'] === 'eval';
            const path = new URL(raw?.['document-uri']);
            refused.local = path.origin === ORIGIN;
            refused.surface = ['/grants','/invoicing'].includes(path.pathname) ? path.pathname : 'other';
          } catch { /* Leave missing or unreadable details unclassified. */ }
          report.refusedPolicy = refused;
        }
        // Keep the refusal. Only classify fixed public route names and hash other paths.
        report.unexpectedKinds ??= [];
        if (report.unexpectedKinds.length < 4) report.unexpectedKinds.push({
          stage: report.observations.at(-1)?.stage || 'before',
          method: ['POST','PUT','DELETE','PATCH'].includes(request.method()) ? request.method() : 'other',
          local: u.origin === ORIGIN, sameInvoice: u.pathname === '/api/invoicing/invoices/' + p.probeId,
          route: ['/invoicing','/grants','/api/client-errors','/api/assistant/context','/auth/v1/token','/api/assistant','/api/assistant/threads'].includes(u.pathname) ? u.pathname : 'other',
          pathHash: sha(u.pathname), kind: request.resourceType(), hasQuery: Boolean(u.search),
          hasAction: Boolean(request.headers()['next-action']), rsc: Boolean(request.headers().rsc)
        });
      }
      else { pendingWrites.push(request); authorized = null; }
    }
  };
  const onConsole = msg => { if (msg.type() === 'error') report.consoleErrors += 1; };
  const onError = () => { report.consoleErrors += 1; };
  page.on('request', onRequest); page.on('console', onConsole); page.on('pageerror', onError);
  const context = (surface, stage, overrides = {}) => ({ surface, stage, probeId: p.probeId, requestIds: p.requestIds,
    awardId: p.awardId, projectId: p.projectId, workspaceId: p.workspaceId, projectName: p.projectName, awardTitle: p.awardTitle, probeAmountCents: p.probeAmountCents, totals,
    closed: point === 'closed', project: true, linked: false, selected: '', suggested: point === 'open',
    assignment: false, saveDisabled: true, controls: false, ...overrides });
  const snapshot = async (surface, stage, overrides = {}) => {
    const result = await page.evaluate(readDom, context(surface, stage, overrides));
    report.observations.push({ surface, stage, width: page.viewport().width,
      theme: await page.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light'), ...redact(result) });
    assert.ok(result.baseline.ok && result.restored && !result.code, 'suggestion DOM ' + (result.baseline.code || result.code || stage));
    assert.equal(report.unexpectedWriteCount, 0, 'suggestion no other writes');
    return result.baseline.facts;
  };
  const rowSelector = '#invoice-record-' + p.probeId;
  const control = async (selector, label) => {
    await identity(o, p);
    const matches = [];
    for (const el of await page.$$(rowSelector + ' ' + selector)) if (await el.evaluate((node, wanted) =>
      node.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !node.disabled &&
      (!wanted || node.innerText.trim().replace(/\s+/g, ' ') === wanted), label)) matches.push(el);
    assert.equal(matches.length, 1, 'suggestion unique enabled control');
    const el = matches[0];
    await el.evaluate(node => node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
    const hit = await el.evaluate(node => { const r = node.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      return x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && node.contains(document.elementFromPoint(x, y)); });
    assert.ok(hit, 'suggestion uncovered control');
    return el;
  };
  const selectValue = async value => { const el = await control('select[aria-label="Funding award link"]'); await el.select(value); };
  const click = async label => { const el = await control('button', label); await el.click(); };
  const reload = async () => {
    await identity(o, p); await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector(rowSelector + ' select[aria-label="Funding award link"]', { visible: true });
    await identity(o, p);
  };
  const settledTerms = () => page.waitForFunction(sel => {
    const s = document.querySelector(sel + ' select[aria-label="Funding award link"]');
    if (!s) return false;
    const root = s.parentElement.parentElement;
    return ![...root.querySelectorAll('p')].some(el => el.innerText.trim() === 'Loading award conditions.') &&
      (root.querySelector('details') || root.innerText.includes('No award conditions are recorded. Reimbursement eligibility remains unassessed.'));
  }, { timeout: 30000 }, rowSelector);
  const save = async target => {
    await identity(o, p);
    assert.equal(pendingWrites.length, report.writes.length, 'suggestion no extra patch');
    authorized = target ? 'link' : 'unlink';
    const responsePromise = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url() === ORIGIN + '/api/invoicing/invoices/' + p.probeId, { timeout: 30000 })
      .then(response => response, () => null);
    await click('Save funding link');
    const response = await responsePromise;
    assert.ok(response, 'suggestion clicked patch response timeout');
    assert.equal(response.status(), 200, 'suggestion draft patch success');
    assert.equal(pendingWrites.length, report.writes.length + 1, 'suggestion exactly one patch');
    assert.equal(response.request(), pendingWrites.at(-1), 'suggestion response belongs to click');
    let sent, body;
    try { sent = JSON.parse(response.request().postData()); body = await response.json(); }
    catch { throw new Error('suggestion patch payload unreadable'); }
    assert.deepEqual(Object.keys(sent).sort(), ['fundingAwardId', 'reviewedLink', 'workspaceId'], 'suggestion draft-only payload');
    assert.equal(sent.workspaceId, p.workspaceId); assert.equal(sent.fundingAwardId, target);
    assert.deepEqual(sent.reviewedLink, { projectId: target ? null : p.projectId, fundingAwardId: target ? null : p.awardId, awardProjectId: target ? p.projectId : null }, 'suggestion reviewed previous link');
    const inv = body.invoice;
    assert.ok(inv && inv.id === p.probeId && inv.workspace_id === p.workspaceId && inv.project_id === p.projectId &&
      inv.funding_award_id === target && inv.status === 'draft' && inv.invoice_number === 'PROBE-OVER-CEILING', 'suggestion returned identity and project');
    assert.equal(cents(inv.amount), p.probeAmountCents, 'suggestion returned gross unchanged');
    assert.equal(cents(inv.net_amount), p.probeAmountCents, 'suggestion returned net unchanged');
    report.writes.push({ action: target ? 'link' : 'unlink', status: 200,
      invoiceId: sha(inv.id), workspaceId: sha(inv.workspace_id), projectId: sha(inv.project_id), awardId: target ? sha(target) : null,
      invoiceStatus: inv.status, number: inv.invoice_number, amountCents: cents(inv.amount), netCents: cents(inv.net_amount),
      payloadFields: Object.keys(sent).sort(), reviewedProjectId: sent.reviewedLink.projectId ? sha(sent.reviewedLink.projectId) : null,
      reviewedAwardId: sent.reviewedLink.fundingAwardId ? sha(sent.reviewedLink.fundingAwardId) : null,
      reviewedAwardProjectId: sent.reviewedLink.awardProjectId ? sha(sent.reviewedLink.awardProjectId) : null });
    await page.waitForFunction(id => {
      const u = new URL(location.href);
      return u.searchParams.get('focusInvoiceId') === id && u.searchParams.get('relinkedInvoiceId') === id &&
        u.hash === '#invoice-record-' + id;
    }, { timeout: 15000 }, p.probeId);
    await B.settle(page, 300);
    await reload();
    await B.settle(page, 300);
  };
  try {
    if (point === 'open') {
      await page.setViewport({ width: 1440, height: 900 });
      await go('/invoicing');
      await snapshot('invoices-register', 'initial', { project: false, suggested: false });
      await selectValue(p.awardId); await settledTerms();
      const selected = await snapshot('invoices-register', 'manual-selected', { project: false, suggested: false, selected: p.awardId, assignment: true, saveDisabled: null });
      // This fixture has no handoff. A newly managed fixture needs a separately
      // reviewed payload and source pin; do not invent a binding write here.
      assert.ok(selected.reviewNone && selected.reviewDetails === 0 && selected.reviewed === 0, 'suggestion unmanaged fixture boundary');
      await snapshot('invoices-register', 'manual-reviewed', { project: false, suggested: false, selected: p.awardId, assignment: true, saveDisabled: false });
      await save(p.awardId);
      await snapshot('invoices-register', 'linked-reloaded', { linked: true, suggested: false, selected: p.awardId });
      await selectValue('');
      await snapshot('invoices-register', 'unlink-selected', { linked: true, suggested: false, saveDisabled: false });
      await save(null);
      // Clear focus through the existing direction link; a focused row otherwise
      // auto-selects a suggestion on refresh. Do not rewrite the address.
      await identity(o, p);
      const href = ORIGIN + '/invoicing';
      assert.ok(await N.clickAwardLink(page, url => url === href), 'suggestion full register link');
      await page.waitForFunction(url => location.href === url, { timeout: 30000 }, href);
      await B.settle(page, 300);
      await go('/invoicing');
      await reload();
      await B.settle(page, 300);
      await snapshot('invoices-register', 'unlinked-reloaded');
    }
    const screens = ['grants-awards', 'invoices-register'].map(surface => ({
      slug: 'project-suggestion-' + point + '-' + surface,
      route: surface === 'grants-awards' ? `/grants?tab=awards&focusProjectId=${p.projectId}` : '/invoicing',
      async assertReady({ tab, navigation }) {
        assert.equal(tab, page); assert.equal(navigation.via, 'visible existing link or tab');
        await identity(o, p);
        report.navigation.push({ surface, width: navigation.width, theme: await page.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light'), via: navigation.via });
        const url = new URL(page.url());
        if (surface === 'grants-awards') {
          assert.equal(url.searchParams.get('tab'), 'awards'); assert.equal(url.searchParams.get('focusProjectId'), p.projectId);
        }
        for (const key of ['focusInvoiceId', 'relinkedInvoiceId', 'projectId', 'linkage', 'overdue']) assert.ok(!url.searchParams.has(key), 'suggestion neutral scope');
        await snapshot(surface, 'neutral', { controls: true });
        if (point === 'open') {
          await click('Use suggested award'); await settledTerms();
          const f = await snapshot(surface, 'suggested-selected', { selected: p.awardId, saveDisabled: false });
          assert.ok(f.reviewNone && !f.reviewDetails, 'suggestion review caveat');
          await selectValue('');
          await snapshot(surface, 'selection-cleared');
          await reload();
          await snapshot(surface, 'no-write-reloaded');
        }
      },
    }));
    report.rules = await N.scanAwardScreens({ page, go, screens, out, secrets: o.secrets, axeSource: o.axeSource, rows: report.rows, B });
    assert.deepEqual(report.rules, []);
    assert.equal(report.rows.length, 8, 'suggestion full size and theme matrix');
    assert.ok(report.rows.every(r => r.consoleErrors === 0 && r.horizontalScroll === false && r.paneUnrolled === true && r.axe.serious === 0 && r.axe.critical === 0), 'suggestion screen quality');
    // The last scan is at 390px. Its viewport reset can precede the
    // desktop rail finishing its slide. Wait for the visible layout and
    // return by the same project and Funding links used for the download.
    await page.setViewport(initialSize);
    await B.settle(page, 300);
    await page.waitForFunction((width, height) => {
      if (innerWidth !== width || innerHeight !== height) return false;
      const nodes = ['.op-cart-rail', '.op-cart-hdr', '.op-cart-surface', 'main'].map(s => document.querySelector(s));
      if (nodes.some(el => !el || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
        el.getAnimations().some(a => a.pending || a.playState === 'running'))) return false;
      const [rail, ...content] = nodes.map(el => el.getBoundingClientRect());
      return rail.right > 0 && rail.right < width && content.every(r => r.width > 0 && r.left >= rail.right - 1 && r.left < width);
    }, { timeout: 10000, polling: 'raf' }, initialSize.width, initialSize.height);
    const back = await go(funding);
    assert.equal(back.tab, 'funding');
    assert.equal(back.projectId, p.projectId);
    assert.equal(back.via, 'visible existing link or tab');
    assert.deepEqual(page.viewport(), initialSize);
    await identity(o, p);
    report.resume = { via: back.via, tab: back.tab, project: sha(back.projectId), width: back.width, height: page.viewport().height };
    assert.equal(report.writes.length, point === 'open' ? 2 : 0, 'suggestion bounded write count');
    assert.equal(report.consoleErrors, 0, 'suggestion clean console');
    assert.equal(report.unexpectedWriteCount, 0, 'suggestion no other writes');
    assert.equal(JSON.stringify({ state, ids, steps }), before, 'suggestion original observations untouched');
    report.originalStateUnchanged = true; report.complete = true;
    if (point === 'open') session.completed = true; else session.closed = true;
  } finally {
    page.off('request', onRequest); page.off('console', onConsole); page.off('pageerror', onError);
    const body = JSON.stringify(report) + '\n';
    assert.ok(Buffer.byteLength(body) <= 262144, 'suggestion bounded report');
    fs.writeFileSync(path.join(out, 'pages', 'project-suggestion-' + point + '.json'), body, { flag: 'wx', mode: 0o600 });
  }
  return report;
}

module.exports = { REFERENCE_APP, REFERENCE_OPERATOR, ORIGIN, SOURCES, OPERATOR_SOURCES, ANCHORS, CALLS, checkCommand, inject, readDom, policyReport, inspect };
