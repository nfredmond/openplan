'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { compileFunction } = require('node:vm');
const assert = require('node:assert/strict');
const sha = data => require('node:crypto').createHash('sha256').update(data).digest('hex');
const expected = '9942b8b43916007d0c8dd3ca9928834720b6805a8485b3b1c1c4682b0161284d';
const pin = '1e6da9d9506180823fb7e9740f82200c8f68a573';

function inspectRows(surface) {
  const visible = el => Boolean(el?.getClientRects().length && el.checkVisibility({ visibilityProperty: true }));
  const all = (node, selector) => [...node.querySelectorAll(selector)].filter(visible);
  const text = node => node.innerText.trim().replace(/\s+/g, ' ');
  const identity = (row, heading) => {
    const label = all(row, heading)[0];
    return { number: label && text(label), id: row.id };
  };
  if (surface === 'grants-awards') {
    const panels = all(document, '#grants-reimbursement-triage');
    if (panels.length !== 1) throw Error('One visible Grants follow-through panel required');
    const panel = panels[0];
    return { active: all(panel, '[id^="invoice-record-"]').map(row => identity(row, 'h3')),
      empty: text(panel).includes('No reimbursement triage items right now'),
      clear: /Queue clear/i.test(text(panel)), count: (text(panel).match(/\b(\d+) active follow-ups?\b/i) || [])[1] || null };
  }
  const titles = all(document, 'p').filter(el => text(el) === 'Priority cleanup queue');
  if (titles.length > 1) throw Error('Multiple register queues');
  const sections = titles.length ? all(titles[0].parentElement.parentElement.parentElement, ':scope > ul') : [];
  if (sections.length !== titles.length) throw Error('Unreadable register queue');
  const active = sections.flatMap(section => all(section, ':scope > li').map(row => {
    const link = all(row, 'a[href*="#invoice-record-"]')[0];
    return { number: text(all(row, 'p')[0]), id: link?.hash.slice(1) };
  }));
  const history = all(document, 'li[id^="invoice-record-"]').map(row => {
    const numbers = all(row, 'p').map(text).filter(t => /^(?:INV-\d+[A-Z]?|PROBE-OVER-CEILING)$/.test(t));
    if (numbers.length !== 1) throw Error('Ambiguous invoice number');
    return { number: numbers[0], id: row.id };
  });
  return { active, history, empty: titles.length === 0 };
}

function verify(point, surface, requests, observed, probeId) {
  assert.ok(['open', 'closed'].includes(point) && ['grants-awards', 'invoices-register'].includes(surface));
  const open = point === 'open';
  const rows = requests.map(r => ({ number: r.number, id: 'invoice-record-' + r.invoiceId }));
  assert.deepEqual(rows.map(r => r.number), ['INV-1', 'INV-2', 'INV-2A']);
  // The refused attempt to link this draft did not delete it. Both lists cover the workspace.
  const probe = { number: 'PROBE-OVER-CEILING', id: 'invoice-record-' + probeId };
  rows.push(probe);
  assert.equal(new Set(rows.map(r => r.id)).size, 4);
  assert.ok(rows.every(r => /^invoice-record-[a-f0-9-]{36}$/.test(r.id)));
  assert.deepEqual(requests.map(r => r.history.at(-1)?.status), ['paid', 'rejected', open ? 'submitted' : 'paid']);
  const byNumber = (a, b) => a.number.localeCompare(b.number);
  assert.deepEqual(observed.active.slice().sort(byNumber), open ? [rows[2], probe] : [probe], 'Wrong requests in active list');
  assert.equal(observed.empty, false, 'Empty state differs from the active list');
  if (surface === 'grants-awards') {
    assert.equal(observed.clear, false, 'Grants clearance differs');
    assert.equal(observed.count, open ? '2' : '1', 'Grants count differs');
  } else {
    assert.deepEqual(observed.history.slice().sort(byNumber), rows.slice().sort(byNumber), 'Invoice history differs');
  }
}

// Exercise both queues through the same visible navigation as the ordinary county rehearsal.
async function inspect({ point, page, go, state, probeId, out, secrets, B, N, routes, axeSource }) {
  const observed = [], rows = [];
  const screens = ['grants-awards', 'invoices-register'].map(surface => ({
    slug: 'follow-' + point + '-' + surface, ...routes[surface],
    async assertReady({ tab, navigation }) {
      assert.equal(navigation.via, 'visible existing link or tab');
      assert.equal(navigation.width, tab.viewport().width);
      const mode = await tab.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      const result = await tab.evaluate(inspectRows, surface);
      observed.push({ surface, width: navigation.width, mode, ...result });
      verify(point, surface, state.requests, result, probeId);
    },
  }));
  let rules, ok = false;
  try {
    rules = await N.scanAwardScreens({ page, go, screens, out, secrets, axeSource, rows, B });
    assert.equal(rules.length, 0);
    assert.ok(rows.every(r => r.consoleErrors === 0 && !r.horizontalScroll && r.paneUnrolled));
    const pairs = screens.flatMap(s => [1440, 390].flatMap(w => ['light', 'dark'].map(m => [s.slug, w, m].join('/')))).sort();
    assert.deepEqual(rows.map(r => [r.screen, r.width, r.mode].join('/')).sort(), pairs);
    assert.deepEqual(observed.map(r => ['follow-' + point + '-' + r.surface, r.width, r.mode].join('/')).sort(), pairs);
    ok = true;
  } finally {
    const summary = { point, observed, rows, rules, ok, claim: false, source: expected, app: pin, operator: sha(fs.readFileSync(__filename)) };
    fs.writeFileSync(path.join(out, 'pages', 'follow-' + point + '.json'), JSON.stringify(summary), { flag: 'wx' });
  }
}

function compileJourney(source, filename) {
  assert.equal(sha(source), expected, 'Unexpected award journey');
  const anchor = "    return `${point}: ${said.join(', ')}`;";
  assert.equal(source.split(anchor).length, 2, 'Unique reading anchor');
  const line = '    await checkFollowThrough({ point, page, go, state, probeId: ids.overCeilingDraftId, out, secrets, B, N, routes: screenRoutes(), axeSource: fs.readFileSync(AXE_SOURCE, "utf8") });';
  const joined = source.replace(anchor, line + '\n' + anchor);
  assert.equal(joined.replace(line + '\n', ''), source);
  return compileFunction(joined.replace(/^#![^\n]*/, ''), ['require', 'module', 'checkFollowThrough'], { filename });
}

if (require.main === module) {
  const file = path.resolve('award-job-journey.js');
  const argv = process.argv.slice(2);
  for (const [flag, value] of Object.entries({ '--expected-commit': pin, '--mode': 'rehearsal', '--role': 'county', '--base-url': 'http://localhost:3590' })) {
    assert.equal(argv.filter(t => t === flag).length, 1);
    assert.equal(argv[argv.indexOf(flag) + 1], value);
  }
  const local = createRequire(file);
  assert.equal(local.main, module);
  compileJourney(fs.readFileSync(file, 'utf8'), file)(local, module, inspect);
}
module.exports = { verify, compileJourney, inspectRows, inspect };
