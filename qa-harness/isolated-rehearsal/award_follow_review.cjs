'use strict';
// Supplemental observer only. The lead compiles its call into the private runner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const APP = 'e82cb6b06b21c24ba787e6d7085f8f56ca0bbcb1';
const OPERATOR_REFERENCE = 'c7547483fd67be5028b27ff3e007a6215bc95e35';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const normalizedSha = value => sha(Buffer.from(value.toString('utf8').replace(/\r\n/g, '\n')));
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const APP_SOURCES = Object.freeze({
  '../openplan/src/components/grants/grants-reimbursement-triage-section.tsx': '169e1b0e60cb84f272a0e8f213fe5a7e3813fea41d2963512a7d8344b38a6615',
  '../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx': '809b05c4254b96e0c03914492d5c9593ac060cd46f0691b9747f10ddd69707fa',
  '../openplan/src/lib/invoicing/invoice-records.ts': '78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a',
  '../openplan/src/components/invoicing/invoice-funding-award-linker.tsx': '63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba',
});
const ANCHOR = "    return `${point}: ${said.join(', ')}`;";
const CALL = '    await checkAwardFollow({ point, page, go, state, probeId: ids.overCeilingDraftId, out, secrets, B, N, routes: screenRoutes(), axeSource: fs.readFileSync(AXE_SOURCE, "utf8"), expectedCommit: options.expectedCommit, role: options.role, mode: options.mode });';

// Adds a call after the normal money readings. It never replaces a scan or step.
function injectFollow(source) {
  assert.equal(source.split(ANCHOR).length, 2, 'follow unique reading anchor');
  assert.ok(!source.includes('await checkAwardFollow('), 'follow not already injected');
  const inserted = CALL + '\n';
  const joined = source.replace(ANCHOR, inserted + ANCHOR);
  assert.equal(joined.replace(inserted, ''), source, 'follow reversible injection');
  return joined;
}

// This complete closure is serialized by Puppeteer. It reads rendered nodes and
// changes only DOM children/attributes during synchronous, restored controls.
function observe(context) {
  const grants = context.surface === 'grants-awards';
  const norm = el => el.innerText.trim().replace(/\s+/g, ' ');
  const visible = el => Boolean(el?.isConnected && el.getClientRects().length &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('[inert],[aria-hidden="true"]'));
  const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const fail = code => { const error = new Error(code); error.guardCode = code; throw error; };
  const need = (ok, code) => { if (!ok) fail(code); };
  const one = (root, selector, code = 'structure') => {
    const rows = all(root, selector); need(rows.length === 1, code); return rows[0];
  };
  const byLabel = (root, selector, label) => {
    const rows = all(root, selector).filter(el => norm(el) === label);
    need(rows.length === 1, 'structure'); return rows[0];
  };
  const prohibited = root => {
    const rawText = norm(root);
    const text = rawText
      .replaceAll('A project match does not establish reimbursement eligibility.', '')
      .replaceAll('Reimbursement eligibility remains unassessed.', '');
    return {
      text: rawText,
      suggestion: /\bpossible\s+(?:award\s+)?(?:match|link)|\bsuggested award|\bexact award relink/i.test(text),
      eligibility: /\beligib(?:le|ility)\b/i.test(text),
      clearance: /\bqueue clear\b|\bno (?:active |reimbursement )?(?:invoices?|requests?|triage|follow-up) (?:items|records)|\ball (?:invoices|requests) (?:settled|paid|cleared)|\bnothing (?:left|to review)\b/i.test(text),
    };
  };
  const select = () => {
    let queue, title, copy, count, rows, summary = {};
    if (grants) {
      queue = one(document, '#grants-reimbursement-triage');
      title = one(queue, ':scope > .module-section-header h2');
      copy = one(queue, ':scope > .module-section-header .module-section-description');
      count = one(queue, ':scope > .module-section-header > [data-slot="badge"]');
      rows = all(queue, '[id^="invoice-record-"]');
      for (const card of all(queue, '.module-summary-card')) {
        const label = one(card, '.module-summary-label');
        const key = norm(label);
        need(!Object.hasOwn(summary, key), 'structure');
        summary[key] = { label, value: one(card, '.module-summary-value'), detail: one(card, '.module-summary-detail') };
      }
    } else {
      const heading = byLabel(document, 'h3', 'Register summary');
      const article = heading.closest('article'); need(article, 'structure');
      const lists = all(article, ':scope > div > ul');
      need(lists.length === 1, 'structure');
      queue = lists[0].parentElement;
      title = one(queue, ':scope > div > div > p:first-child');
      copy = one(queue, ':scope > div > div > p:nth-child(2)');
      count = one(queue, ':scope > div > [data-slot="badge"]');
      rows = all(lists[0], ':scope > li');
    }
    const history = grants ? [] : all(document, 'li[id^="invoice-record-"]');
    return { queue, title, copy, count, rows, summary, history };
  };
  const readRow = row => {
    const head = grants ? one(row, '.module-record-kicker') : one(row, ':scope > div:first-child');
    const number = grants ? one(row, 'h3') : one(head, 'p');
    const link = grants ? null : one(row, 'a[href*="#invoice-record-"]');
    let target = null;
    if (link) {
      const url = new URL(link.href);
      target = { origin: url.origin, path: url.pathname, id: url.hash.slice(1),
        focus: url.searchParams.get('focusInvoiceId'), linkage: url.searchParams.get('linkage'),
        project: url.searchParams.get('projectId') };
    }
    return { id: grants ? row.id : target.id, number: norm(number),
      badges: all(head, '[data-slot="badge"]').map(norm),
      chips: grants ? all(row, '.module-record-chip').map(norm) : [],
      scope: grants ? null : norm(one(row, ':scope > div:nth-child(2) > span:first-child')),
      target, claims: prohibited(row) };
  };
  const read = () => {
    const nodes = select();
    const active = nodes.rows.map(readRow);
    const history = nodes.history.map(row => ({ id: row.id,
      number: norm(one(row, ':scope > div:nth-child(2) > div:first-child > p:first-child')),
      status: norm(one(row, ':scope > div:first-child > [data-slot="badge"]:first-child')),
      scope: norm(one(row, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)')),
      savedAwardValue: one(row, 'select[aria-label="Funding award link"]').value,
      claims: prohibited(row), resubmits: all(row, 'span').map(norm).filter(t => /^Resubmits /.test(t)),
    }));
    const summary = Object.fromEntries(Object.entries(nodes.summary).map(([key, n]) =>
      [key, { value: norm(n.value), detail: norm(n.detail) }]));
    // Do not scan the Grants explanation as a claim. It explicitly describes
    // possible matches in general; this fixture has no project-specific match.
    return { title: norm(nodes.title), copy: norm(nodes.copy), countLabel: norm(nodes.count), queueText: norm(nodes.queue),
      active, history, summary, clearance: prohibited(nodes.queue).clearance };
  };
  const verify = f => {
    const open = context.point === 'open';
    const ids = [context.probeId, ...(open ? [context.requests[2].id] : [])].map(id => 'invoice-record-' + id).sort();
    need(f.title === (grants ? 'Reimbursements to review' : 'Invoices to review'), 'title');
    need(f.copy === (grants
      ? 'This list shows up to five invoice follow-ups, including unlinked drafts and possible award matches. Counts cover all invoices loaded for this page. Suggested matches still need a link. Drafts do not count as claims.'
      : 'Up to three follow-ups are shown. Paid and rejected invoices stay in the register.'), 'copy');
    need(f.countLabel === (grants ? (open ? '2 follow-ups shown' : '1 follow-up shown') : (open ? 'Top 2' : 'Top 1')), 'count');
    need(JSON.stringify(f.active.map(r => r.id).sort()) === JSON.stringify(ids), 'active-ids');
    need(f.active.every(r => r.number === (r.id === 'invoice-record-' + context.probeId ? 'PROBE-OVER-CEILING' : 'INV-2A')), 'active-numbers');
    const probe = f.active.find(r => r.id === 'invoice-record-' + context.probeId);
    if (grants) {
      need(probe.badges[0] === 'Draft', 'probe-state');
      need(probe.chips.includes('Project Not linked') && probe.chips.includes('Award Not linked'), 'probe-scope');
      if (open) {
        const active = f.active.find(r => r.id !== probe.id);
        need(active.badges[0] === 'Submitted' && active.badges.includes(context.awardTitle), 'active-state');
        need(active.chips.includes('Project ' + context.projectName) && active.chips.includes('Award ' + context.awardTitle), 'active-scope');
      }
      need(Object.keys(f.summary).length === 5 && f.summary['Award-linked invoices']?.value === '3' &&
        f.summary.Drafting?.value === '0' && f.summary['Awaiting review or payment']?.value === (open ? '1' : '0') &&
        f.summary['Possible award links']?.value === '0', 'summary-counts');
      need(f.summary['Award-linked invoices']?.detail === 'Invoices with a saved award link, including drafts.' &&
        f.summary.Overdue?.detail === 'Linked invoices past their due date.' &&
        f.summary['Awaiting review or payment']?.detail === 'Linked invoices in internal review, submitted or approved for payment.' &&
        f.summary.Drafting?.detail === 'Draft invoices linked to awards. These amounts remain unclaimed.' &&
        f.summary['Possible award links']?.detail === 'Invoices with one possible award on the same project. The link still needs confirmation.', 'summary-copy');
    } else {
      need(probe.badges[0] === 'Draft' && probe.badges.includes('Unlinked') && !probe.badges.includes('Award-linked') && !probe.badges.includes('Outstanding'), 'probe-state');
      need(probe.scope === 'Workspace-level record', 'probe-scope');
      need(f.active.every(r => r.target.origin === 'http://localhost:3590' && r.target.path === '/invoicing' &&
        r.target.focus === r.id.slice('invoice-record-'.length) && r.target.linkage === (r.id === probe.id ? 'unlinked' : 'linked') &&
        r.target.project === (r.id === probe.id ? null : context.projectId)), 'active-links');
      if (open) {
        const active = f.active.find(r => r.id !== probe.id);
        need(active.badges[0] === 'Submitted' && active.badges.includes('Award-linked') && active.badges.includes('Outstanding') && !active.badges.includes('Unlinked'), 'active-state');
        need(active.scope.startsWith('Project ' + context.projectName), 'active-scope');
      }
      const expected = [...context.requests.map(r => 'invoice-record-' + r.id), 'invoice-record-' + context.probeId].sort();
      need(JSON.stringify(f.history.map(r => r.id).sort()) === JSON.stringify(expected), 'history-ids');
      for (const row of f.history) {
        const index = context.requests.findIndex(r => row.id === 'invoice-record-' + r.id);
        need(row.number === (index < 0 ? 'PROBE-OVER-CEILING' : context.requests[index].number), 'history-numbers');
        need(row.status === (index < 0 ? 'Draft' : ['Paid', 'Rejected', open ? 'Submitted' : 'Paid'][index]), 'history-state');
        need(row.savedAwardValue === (index < 0 ? '' : context.awardId), 'history-linkage');
        need(row.scope === (index < 0 ? 'Workspace-level record' : 'Project ' + context.projectName) ||
          (index >= 0 && row.scope.startsWith('Project ' + context.projectName + ' · ')), 'history-scope');
        need(JSON.stringify(row.resubmits) === JSON.stringify(index === 2 ? ['Resubmits INV-2'] : []), 'history-resubmission');
      }
    }
    need([...f.active, ...f.history].every(r => !r.claims.suggestion), 'suggestion');
    need([...f.active, ...f.history].every(r => !r.claims.eligibility), 'eligibility');
    need(!f.clearance && [...f.active, ...f.history].every(r => !r.claims.clearance), 'clearance');
    return f;
  };
  const safeRead = () => { try { return { ok: true, facts: verify(read()) }; }
    catch (e) { return { ok: false, code: e.guardCode || 'unexpected' }; } };
  const baseline = safeRead();
  if (!baseline.ok) return { baseline, controls: [], restored: false };
  const nodes = select(), undo = [], controls = [], before = location.href;
  const text = (el, value) => { const children = [...el.childNodes]; undo.push(() => el.replaceChildren(...children)); el.replaceChildren(document.createTextNode(value)); };
  const attr = (el, name, value) => { const old = el.getAttribute(name); undo.push(() => old === null ? el.removeAttribute(name) : el.setAttribute(name, old)); el.setAttribute(name, value); };
  const add = (root, value) => { const el = document.createElement('p'); el.textContent = value; undo.push(() => el.remove()); root.append(el); };
  const hide = el => attr(el, 'style', (el.getAttribute('style') || '') + ';display:none!important');
  const control = (name, expected, action) => {
    let result;
    try { action(); result = safeRead(); } finally { while (undo.length) undo.pop()(); }
    const after = safeRead();
    const restored = location.href === before && JSON.stringify(after) === JSON.stringify(baseline);
    controls.push({ name, expected, observed: result.ok ? 'pass' : result.code, restored });
    need(restored, 'restoration'); need((result.ok ? 'pass' : result.code) === expected, 'sensitivity');
  };
  try {
    const probe = nodes.rows.find((row, i) => baseline.facts.active[i].number === 'PROBE-OVER-CEILING');
    const number = grants ? one(probe, 'h3') : one(probe, ':scope > div:first-child > p');
    control('whitespace', 'pass', () => text(nodes.title, '  ' + norm(nodes.title).replace(/ /g, '  ') + '  '));
    control('row-order', 'pass', () => { const positions = nodes.rows.map(el => [el, document.createComment('follow-position')]);
      for (const [el, marker] of positions) el.before(marker);
      undo.push(() => { for (const [el, marker] of positions) { marker.replaceWith(el); } });
      for (const [el] of positions.slice().reverse()) nodes.rows[0].parentElement.append(el);
    });
    control('title', 'title', () => text(nodes.title, 'Queue clear'));
    control('copy', 'copy', () => text(nodes.copy, 'All requests are eligible.'));
    control('count', 'count', () => text(nodes.count, '0'));
    control('hide-row', 'active-ids', () => hide(probe));
    control('settled-row', 'active-ids', () => {
      const clone = probe.cloneNode(true); undo.push(() => clone.remove());
      if (grants) clone.id = 'invoice-record-' + context.requests[0].id;
      else { const link = clone.querySelector('a[href*="#invoice-record-"]');
        const url = new URL(link.href); url.hash = 'invoice-record-' + context.requests[0].id; link.href = url.href; }
      probe.parentElement.append(clone);
    });
    control('number', 'active-numbers', () => text(number, 'INV-1'));
    if (grants) {
      control('probe-state', 'probe-state', () => text(one(probe, '.module-record-kicker > [data-slot="badge"]:first-child'), 'Paid'));
      control('probe-scope', 'probe-scope', () => text(byLabel(probe, '.module-record-chip', 'Award Not linked'), 'Award ' + context.awardTitle));
      control('summary-counts', 'summary-counts', () => text(nodes.summary['Award-linked invoices'].value, '4'));
      control('overdue-copy', 'summary-copy', () => text(nodes.summary.Overdue.detail, 'Paid invoices.'));
      control('awaiting-copy', 'summary-copy', () => text(nodes.summary['Awaiting review or payment'].detail, 'Unlinked invoices.'));
      control('summary-copy', 'summary-copy', () => text(nodes.summary.Drafting.detail, 'Drafts are claimed money.'));
    } else {
      control('probe-state', 'probe-state', () => text(byLabel(probe, '[data-slot="badge"]', 'Unlinked'), 'Award-linked'));
      control('probe-scope', 'probe-scope', () => text(one(probe, ':scope > div:nth-child(2) > span:first-child'), 'Project ' + context.projectName));
      control('draft-status', 'probe-state', () => text(byLabel(probe, '[data-slot="badge"]', 'Draft'), 'Paid'));
      control('active-links', 'active-links', () => { const link = one(probe, 'a[href*="#invoice-record-"]');
        const url = new URL(link.href); url.searchParams.set('linkage', 'linked'); attr(link, 'href', url.href); });
      const saved = nodes.history[0];
      control('history-ids', 'history-ids', () => hide(saved));
      control('history-numbers', 'history-numbers', () => text(one(saved, ':scope > div:nth-child(2) > div:first-child > p:first-child'), 'WRONG'));
      control('history-state', 'history-state', () => text(one(saved, ':scope > div:first-child > [data-slot="badge"]:first-child'), 'Unknown'));
      control('history-linkage', 'history-linkage', () => { const select = one(saved, 'select[aria-label="Funding award link"]'), value = select.value;
        undo.push(() => { select.value = value; }); select.value = value ? '' : context.awardId; });
      control('history-scope', 'history-scope', () => text(one(saved, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)'), 'Unknown project'));
      const resubmission = nodes.history.find(el => el.id === 'invoice-record-' + context.requests[2].id);
      control('history-resubmission', 'history-resubmission', () => text(byLabel(resubmission, 'span', 'Resubmits INV-2'), 'Resubmits INV-1'));
    }
    if (context.point === 'open') {
      const active = nodes.rows.find((row, i) => baseline.facts.active[i].number === 'INV-2A');
      if (!grants) control('submitted-status', 'active-state', () => text(byLabel(active, '[data-slot="badge"]', 'Submitted'), 'Draft'));
      control('active-state', 'active-state', () => text(grants ? one(active, '.module-record-kicker > [data-slot="badge"]:first-child') : byLabel(active, '[data-slot="badge"]', 'Outstanding'), 'Paid'));
      control('active-scope', 'active-scope', () => text(grants ? byLabel(active, '.module-record-chip', 'Project ' + context.projectName) : one(active, ':scope > div:nth-child(2) > span:first-child'), 'Wrong project'));
    }
    control('suggestion', 'suggestion', () => add(probe, 'Possible award match'));
    control('eligibility', 'eligibility', () => add(probe, 'Reimbursement eligibility confirmed.'));
    control('clearance', 'clearance', () => add(nodes.queue, 'Queue clear'));
    control('structure', 'structure', () => hide(nodes.title));
    return { baseline, controls, restored: true };
  } catch (e) { return { baseline, controls, restored: false, code: e.guardCode || 'unexpected-control' }; }
  finally { while (undo.length) undo.pop()(); }
}

async function inspect(options) {
  const { point, page, go, state, probeId, out, secrets, B, N, routes, axeSource,
    expectedCommit, role, mode, sourceSha256 } = options;
  assert.equal(expectedCommit, APP, 'follow app pin');
  assert.equal(mode, 'rehearsal', 'follow rehearsal only');
  assert.ok(['county', 'city', 'tribal-area'].includes(role), 'follow role');
  assert.ok(['open', 'closed'].includes(point), 'follow point');
  assert.equal(Boolean(state.closeOut), point === 'closed', 'follow closeout state');
  assert.ok(UUID.test(probeId) && UUID.test(state.award.awardId) && UUID.test(state.award.projectId), 'follow IDs');
  assert.deepEqual(state.requests.map(r => r.number), ['INV-1', 'INV-2', 'INV-2A'], 'follow requests');
  assert.deepEqual(state.requests.map(r => r.history.at(-1)?.status), ['paid', 'rejected', point === 'open' ? 'submitted' : 'paid'], 'follow states');
  assert.ok(state.requests.every(r => UUID.test(r.invoiceId)) && new Set([probeId, ...state.requests.map(r => r.invoiceId)]).size === 4, 'follow distinct IDs');
  assert.equal(new URL(page.url()).origin, 'http://localhost:3590', 'follow private origin');
  assert.ok(sourceSha256 && ['award-job-journey.js', 'award-job-navigation.js', 'journey-browser-lib.js'].every(name => /^[a-f0-9]{64}$/.test(sourceSha256[name])), 'follow frozen runner sources');
  for (const [file, hash] of Object.entries(APP_SOURCES)) {
    assert.ok(!Object.hasOwn(sourceSha256, file) || sourceSha256[file] === hash, 'follow source map conflict ' + file);
  }
  const sources = { ...sourceSha256, ...APP_SOURCES };
  for (const [file, hash] of Object.entries(sources)) {
    assert.equal(normalizedSha(fs.readFileSync(path.resolve(process.cwd(), file))), hash, 'follow source ' + file);
  }
  assert.equal(path.dirname(path.dirname(out)), path.join(__dirname, 'rehearsals'), 'follow output root');
  assert.equal(path.basename(out), role, 'follow output role');
  assert.match(path.basename(path.dirname(out)), /^[a-z0-9]+$/, 'follow output round');
  assert.equal(fs.realpathSync(out), out, 'follow output link');
  assert.equal(fs.realpathSync(path.join(out, 'pages')), path.join(out, 'pages'), 'follow pages link');
  const report = { schema: 'openplan.award_follow_review.v1', app: APP, operatorReference: OPERATOR_REFERENCE,
    role, point, acceptanceClaim: false, projectSuggestionExercised: false, complete: false,
    moduleSha256: sha(fs.readFileSync(__filename)), sourceSha256: sources,
    refs: { probeId, projectId: state.award.projectId, awardId: state.award.awardId,
      requests: state.requests.map(r => ({ id: r.invoiceId, number: r.number, status: r.history.at(-1).status })) },
    observations: [], rows: [], rules: [] };
  const screens = ['grants-awards', 'invoices-register'].map(surface => ({
    slug: 'follow-review-' + point + '-' + surface, ...routes[surface],
    async assertReady({ tab, navigation }) {
      assert.equal(tab, page, 'follow same page');
      assert.equal(navigation.via, 'visible existing link or tab', 'follow visible navigation');
      assert.equal(navigation.width, tab.viewport().width, 'follow navigation width');
      assert.equal(new URL(tab.url()).origin, 'http://localhost:3590', 'follow private route');
      const url = new URL(tab.url());
      assert.equal(url.pathname, surface === 'grants-awards' ? '/grants' : '/invoicing', 'follow route');
      if (surface === 'grants-awards') {
        assert.equal(url.searchParams.get('tab'), 'awards', 'follow awards tab');
        assert.equal(url.searchParams.get('focusProjectId'), state.award.projectId, 'follow focused award project');
      } else {
        for (const key of ['projectId', 'linkage', 'overdue', 'focusInvoiceId']) assert.ok(!url.searchParams.has(key) || ['all', ''].includes(url.searchParams.get(key)), 'follow full workspace register');
      }
      const theme = await tab.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      const observed = await tab.evaluate(observe, { point, surface, probeId, requests: report.refs.requests,
        awardId: state.award.awardId, projectId: state.award.projectId, projectName: state.projectName, awardTitle: state.award.title });
      report.observations.push({ surface, width: navigation.width, theme, navigation: { via: navigation.via, width: navigation.width }, ...observed });
      assert.ok(observed.baseline.ok && observed.restored && !observed.code, 'follow rendered controls');
    },
  }));
  try {
    report.rules = await N.scanAwardScreens({ page, go, screens, out, secrets, axeSource, rows: report.rows, B });
    assert.deepEqual(report.rules, [], 'follow scan rules');
    const wanted = ['grants-awards', 'invoices-register'].flatMap(s => [390, 1440].flatMap(w => ['light', 'dark'].map(t => [s, w, t].join('/')))).sort();
    assert.deepEqual(report.observations.map(r => [r.surface, r.width, r.theme].join('/')).sort(), wanted, 'follow observation matrix');
    assert.deepEqual(report.rows.map(r => [r.screen.replace('follow-review-' + point + '-', ''), r.width, r.mode].join('/')).sort(), wanted, 'follow scan matrix');
    assert.ok(report.rows.every(r => r.consoleErrors === 0 && r.horizontalScroll === false && r.paneUnrolled === true && r.axe.serious === 0 && r.axe.critical === 0), 'follow scan quality');
    report.complete = true;
  } finally {
    const bytes = JSON.stringify(report, null, 2) + '\n';
    assert.ok(Buffer.byteLength(bytes) <= 196608, 'follow bounded report');
    fs.writeFileSync(path.join(out, 'pages', 'award-follow-review-' + point + '.json'), bytes, { flag: 'wx', mode: 0o600 });
  }
  return report;
}

module.exports = { APP, APP_SOURCES, OPERATOR_REFERENCE, ANCHOR, CALL, injectFollow, observe, inspect };
