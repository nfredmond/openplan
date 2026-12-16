'use strict';
// Temporary supplemental observer for awards462. No product harness file is written.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createRequire } = require('node:module');
const { compileFunction } = require('node:vm');
const Follow = require('./award_follow_review.cjs');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const normalized = bytes => Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
const SOURCES = Object.freeze({
  'award-job-journey.js': '7cf1701db3c72ffdf7ce879c90ae804c0183f5fed6d107541e74f01fe38af8e1',
  'award-job-navigation.js': '73f31641a801c1961d5777cd307d1a27024098128f68bee5169d3351c4c5138f',
  'journey-browser-lib.js': 'aa5462d5aa3e5049f4c7337361908eb8e16e1174fb6a6a3ac4aa8e2d6ad7067a',
  '../openplan/src/components/grants/grants-page-intro-header.tsx': '896840ed4f0987521cb0b44de80676981be6d6e47c4f7cae7d66ac2582123c91',
  '../openplan/src/components/grants/grants-awards-reimbursement-section.tsx': '6acb25693966abd72cc99b33885d6c2a536af8edc18d5dd8df76b86dff8232ba',
  '../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx': '0b6ee82f934a264f2455eed3874dded836a30e245a1b49208f91d64bb236f108',
});
const ANCHOR = '      const rules = await N.scanAwardScreens({ page, go, screens, out, secrets, axeSource, rows: state.screens, B });';
const REPLACEMENT = '      const rules = await grantScreenScan({ page, go, screens, out, secrets, axeSource, rows: state.screens, B, N, state, expectedCommit: options.expectedCommit, role: options.role, mode: options.mode });';
const ORIGIN = 'http://localhost:3590';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// The lead supplies a newly frozen application pin. The prior build lacks this copy.
function preflight(filename) {
  assert.equal(process.env.CHECK_GRANT_SCREEN, 'awards462', 'guard scope');
  assert.ok(process.env.CHECK_FOLLOW !== '1' && process.env.CHECK_RAIL !== '1', 'guard independent scan');
  const pin = process.env.OPENPLAN_GRANT_SCREEN_PIN;
  assert.match(pin || '', /^[0-9a-f]{40}$/, 'guard pin');
  assert.notEqual(pin, 'f6217c15f2a88664f822a0f33d9b65fa750d92c8', 'freeze the revised copy first');
  const args = process.argv.slice(2);
  const value = flag => {
    assert.equal(args.filter(arg => arg === flag).length, 1, 'guard CLI flag');
    return args[args.indexOf(flag) + 1];
  };
  assert.equal(value('--mode'), 'rehearsal', 'guard mode');
  assert.equal(value('--base-url'), ORIGIN, 'guard origin');
  assert.equal(value('--expected-commit'), pin, 'guard CLI pin');
  const role = value('--role');
  assert.ok(['county', 'city', 'tribal-area'].includes(role), 'guard role');
  const out = value('--out');
  const root = path.join(__dirname, 'rehearsals');
  assert.ok(path.isAbsolute(out) && path.resolve(out) === out && out.startsWith(root + path.sep), 'guard output scope');
  assert.equal(path.basename(out), role, 'guard output role');
  assert.match(path.basename(path.dirname(out)), /^[a-z0-9]+$/, 'guard round');
  assert.equal(path.dirname(path.dirname(out)), root, 'guard output depth');
  assert.equal(fs.realpathSync(out), out, 'guard output link');
  assert.equal(filename, path.join(process.cwd(), 'award-job-journey.js'), 'guard entry');
  for (const [name, expected] of Object.entries(SOURCES)) {
    assert.equal(sha(normalized(fs.readFileSync(path.resolve(path.dirname(filename), name)))), expected, 'guard source identity');
  }
  return { pin, role, out };
}

// Runs wholly in the current page. Controls touch only DOM text/style, then restore
// the same nodes/attributes before another reading or the existing screenshot.
function observe(context) {
  const norm = el => el.innerText.trim().replace(/\s+/g, ' ');
  const fail = code => { const error = new Error(code); error.guardCode = code; throw error; };
  const need = (ok, code) => { if (!ok) fail(code); };
  const one = (root, selector, code) => {
    const found = [...root.querySelectorAll(selector)];
    need(found.length === 1, code);
    return found[0];
  };
  const ready = el => el.isConnected && el.getClientRects().length > 0 &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('[inert],[aria-hidden="true"]');
  const round = value => Math.round(value * 100) / 100;
  const box = r => [r.left, r.top, r.width, r.height].map(round);
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1.5 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1.5;
  const select = () => {
    if (context.screen === 'grants-awards') {
      const dl = one(document, 'dl[aria-label="Grant figures"]', 'grant-figure-structure');
      const figures = [...dl.querySelectorAll(':scope > .figure-row-item')];
      need(figures.length === 4, 'grant-figure-structure');
      const section = one(document, '#grants-awards-reimbursement', 'grant-section');
      const card = [...section.querySelectorAll('.module-summary-card')].filter(el =>
        el.querySelector('.module-summary-label')?.innerText.trim() === 'Award records');
      need(card.length === 1, 'grant-record-structure');
      return {
        label: one(figures[3], 'dt', 'grant-figure-structure'),
        opportunities: one(figures[3], 'dd[data-figure]', 'grant-figure-structure'),
        recorded: one(figures[3], 'dd.figure-row-note', 'grant-figure-structure'),
        projects: one(section, ':scope > .module-section-header > [data-slot="badge"]', 'grant-project-structure'),
        records: one(card[0], '.module-summary-value', 'grant-record-structure'), section,
      };
    }
    const result = {};
    for (let i = 0; i < context.requests.length; i += 1) {
      const request = context.requests[i];
      const row = one(document, `li#invoice-record-${request.id}`, 'request-row-' + i);
      const head = one(row, ':scope > div:first-child', 'request-structure-' + i);
      const badges = [...head.querySelectorAll(':scope > [data-slot="badge"]')];
      need(badges.length >= 3, 'request-structure-' + i);
      result['status' + i] = badges[0];
      result['basis' + i] = badges[1];
      result['documents' + i] = badges[2];
      result['number' + i] = one(row, ':scope > div:nth-child(2) > div:first-child > p:first-child', 'request-structure-' + i);
    }
    return result;
  };
  // Text ranges expose wrapping and hidden glyph bounds. Ordinary vertical
  // scrolling is allowed. Expanded targets must also be in view and hit-testable.
  // Record only geometry, approved target names and bounded CSS, never raw page text.
  let locationCheck = null;
  const layout = (el, key) => {
    locationCheck = { target: key, at: 'visible' };
    need(ready(el), 'layout-hidden');
    const r = el.getBoundingClientRect();
    need(r.width > 0 && r.height > 0, 'layout-hidden');
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const rects = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      rects.push(...[...range.getClientRects()].filter(p => p.width > 0 && p.height > 0));
    }
    need(rects.length > 0 && rects.length <= 48, 'layout-range');
    let glyph;
    // A DOM range spans font ascent and descent. For the two one-digit figures
    // compare actual vertical ink against both the value box and its ancestors.
    // Keep the original width and preserve the unadjusted range in the report.
    if (key === 'opportunities' || key === 'records') {
      const css = getComputedStyle(el);
      const digits = norm(el);
      need(rects.length === 1 && el.childElementCount === 0 && /^[01]$/.test(digits), 'number-structure');
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.font = css.fontStyle + ' ' + css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily;
      ctx.textBaseline = 'alphabetic';
      const m = ctx.measureText(digits), original = rects[0];
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down,
        actualBoundingBoxAscent: asc, actualBoundingBoxDescent: desc } = m;
      glyph = { range: box(original), up, down, asc, desc, font: parseFloat(css.fontSize) };
      locationCheck.glyph = glyph;
      need([up, down, asc, desc, glyph.font].every(Number.isFinite) && up > 0 && down >= 0 &&
        Math.abs(up + down - original.height) <= 1 && asc + desc >= glyph.font * 0.4, 'number-metrics');
      const top = original.top + up - asc;
      const bottom = original.bottom - down + desc;
      rects[0] = new DOMRect(original.left, top, original.width, bottom - top);
      glyph.ink = box(rects[0]);
      need(glyph.ink[3] > 0 && top >= r.top && bottom <= r.bottom, 'layout-clipped');
    }
    for (const text of rects) {
      const style = getComputedStyle(el);
      locationCheck = { target: key, at: 'self', outer: box(r), text: box(text),
        font: style.fontSize, line: style.lineHeight, ox: style.overflowX, oy: style.overflowY };
      need(text.left >= r.left - 1.5 && text.right <= r.right + 1.5 &&
        text.top >= r.top - 1.5 && text.bottom <= r.bottom + 1.5, 'layout-clipped');
      need(text.left >= -1.5 && text.right <= innerWidth + 1.5, 'layout-width');
      for (let parent = el.parentElement; parent; parent = parent.parentElement) {
        const css = getComputedStyle(parent), p = parent.getBoundingClientRect();
        const left = p.left + parent.clientLeft, top = p.top + parent.clientTop;
        Object.assign(locationCheck, { at: 'ancestor', parent: parent.tagName.slice(0, 10),
          bounds: box(p), inner: [round(left), round(top), parent.clientWidth, parent.clientHeight],
          scroll: [parent.scrollWidth, parent.scrollHeight], parentX: css.overflowX, parentY: css.overflowY });
        if (/^(hidden|clip|auto|scroll)$/.test(css.overflowX)) {
          need(text.left >= left - 1.5 && text.right <= left + parent.clientWidth + 1.5, 'layout-clipped');
        }
        if (/^(hidden|clip)$/.test(css.overflowY) ||
            (context.phase === 'expanded' && /^(auto|scroll)$/.test(css.overflowY))) {
          // Ordinary app panes are viewport-height shells whose content scrolls.
          const scrollingShell = context.phase === 'ordinary' &&
            parent.querySelector('main') && parent.scrollHeight <= parent.clientHeight + 1;
          if (!scrollingShell) need(text.top >= top - 1.5 && text.bottom <= top + parent.clientHeight + 1.5, 'layout-clipped');
        }
      }
    }
    locationCheck = { target: key, at: 'sibling', outer: box(r) };
    for (const sibling of el.parentElement.children) {
      if (sibling !== el && ready(sibling)) need(!overlaps(r, sibling.getBoundingClientRect()), 'layout-overlap');
    }
    if (context.phase === 'expanded') {
      for (const text of rects) {
        locationCheck = { target: key, at: 'viewport', outer: box(r), text: box(text), height: innerHeight };
        need(text.top >= -1.5 && text.bottom <= innerHeight + 1.5, 'layout-height');
        const hit = document.elementFromPoint((text.left + text.right) / 2, (text.top + text.bottom) / 2);
        need(Boolean(hit && (el.contains(hit) || hit.contains(el))), 'layout-occluded');
      }
    }
    return { target: key, rect: box(r), ...(glyph ? {glyph} : {}), lines: new Set(rects.map(p => Math.round(p.top))).size };
  };
  const read = () => {
    need(location.origin === 'http://localhost:3590', 'page-origin');
    need(innerWidth === context.width && ['light', 'dark'].includes(context.theme) &&
      (document.documentElement.classList.contains('dark') ? 'dark' : 'light') === context.theme, 'page-viewport-theme');
    need(document.fonts.status === 'loaded', 'page-fonts');
    const url = new URL(location.href);
    need(url.pathname === (context.screen === 'grants-awards' ? '/grants' : '/invoicing'), 'page-route');
    const nodes = select();
    if (context.screen === 'grants-awards') {
      need(url.searchParams.get('tab') === 'awards' && url.searchParams.get('focusProjectId') === context.projectId, 'page-route');
      need(norm(nodes.label) === 'Opportunities with award status or notice', 'opportunity-label');
      need(norm(nodes.opportunities) === '0', 'opportunity-count');
      need(norm(nodes.recorded) === '1 recorded award', 'recorded-count');
      need(norm(nodes.projects) === '1 project', 'project-count');
      need(norm(nodes.records) === '1', 'award-record-count');
      const stacks = [...nodes.section.querySelectorAll('[id^="award-stack-"]')];
      need(stacks.length === 1 && stacks[0].id === 'award-stack-' + context.projectId, 'project-reference');
      const conditions = [...stacks[0].querySelectorAll('a[href]')].filter(el => {
        const link = new URL(el.href);
        return link.origin === location.origin && link.pathname === '/grants/award-conditions' &&
          link.searchParams.get('awardId') === context.awardId;
      });
      need(conditions.length === 1 && ready(conditions[0]), 'award-reference');
    } else {
      need(!url.searchParams.has('direction') || url.searchParams.get('direction') === 'reimbursement', 'page-route');
      for (let i = 0; i < context.requests.length; i += 1) {
        need(norm(nodes['number' + i]) === context.requests[i].number, 'request-reference-' + i);
        need(norm(nodes['status' + i]) === context.requests[i].status, 'request-status-' + i);
        need(norm(nodes['basis' + i]) === 'Time and materials', 'request-basis-' + i);
        need(norm(nodes['documents' + i]) === 'Supporting documents: pending', 'request-documents-' + i);
      }
    }
    const facts = context.screen === 'grants-awards'
      ? { opportunityLabel: norm(nodes.label), opportunitiesWithStatusOrNotice: Number(norm(nodes.opportunities)),
        recordedAwardNote: norm(nodes.recorded), projectLabel: norm(nodes.projects), awardRecords: Number(norm(nodes.records)),
        projectReferenceMatched: true, awardReferenceMatched: true }
      : { requests: context.requests.map((request, i) => ({ number: norm(nodes['number' + i]),
        invoiceStatus: norm(nodes['status' + i]), supportingDocuments: norm(nodes['documents' + i]),
        billingBasis: norm(nodes['basis' + i]), requestReferenceMatched: true })) };
    return { facts, geometry: Object.entries(nodes).filter(([key]) => key !== 'section').map(([key, el]) => layout(el, key)) };
  };
  const safeRead = () => {
    try { return { ok: true, ...read() }; }
    catch (error) { return { ok: false, code: error.guardCode || 'unexpected-probe' }; }
  };
  const baseline = safeRead();
  if (!baseline.ok) return { baseline, controls: [], restored: false, locationCheck };
  const nodes = select(), controls = [];
  const locationBefore = location.href;
  const undo = [];
  const text = (el, value) => {
    const children = [...el.childNodes];
    undo.push(() => el.replaceChildren(...children));
    el.replaceChildren(document.createTextNode(value));
  };
  const style = (el, values) => {
    const before = el.getAttribute('style');
    undo.push(() => before === null ? el.removeAttribute('style') : el.setAttribute('style', before));
    for (const [key, value] of Object.entries(values)) el.style.setProperty(key, value, 'important');
  };
  const control = (name, expected, change) => {
    let observed;
    try { change(); observed = safeRead(); }
    finally { while (undo.length) undo.pop()(); }
    const restored = safeRead();
    const same = restored.ok && location.href === locationBefore && JSON.stringify(restored) === JSON.stringify(baseline);
    controls.push({ name, expected: expected || 'pass', observed: observed?.ok ? 'pass' : observed?.code || 'control-error', restored: same });
    need(same, 'control-restoration');
    need(expected ? !observed.ok && observed.code === expected : observed.ok, 'control-detection');
  };
  try {
    control('harmless-whitespace', null, () => {
      for (const [key, el] of Object.entries(nodes)) if (key !== 'section') text(el, '  ' + norm(el).replace(/ /g, '  ') + '  ');
    });
    control('harmless-outline', null, () => style(nodes.label || nodes.documents0, { outline: '0px solid transparent' }));
    if (context.screen === 'grants-awards') {
      for (const [key, value, reason] of [
        ['label', 'Awarded', 'opportunity-label'], ['opportunities', '1', 'opportunity-count'],
        ['recorded', '0 recorded awards', 'recorded-count'], ['projects', '1 stacks', 'project-count'],
        ['records', '0', 'award-record-count'],
      ]) control('wrong-' + key, reason, () => text(nodes[key], value));
      control('wrong-project-reference', 'project-reference', () => {
        const el = nodes.section.querySelector('[id^="award-stack-"]'), id = el.id;
        undo.push(() => { el.id = id; }); el.id = 'award-stack-00000000-0000-0000-0000-000000000000';
      });
    } else {
      for (let i = 0; i < context.requests.length; i += 1) {
        control('wrong-request-' + i, 'request-reference-' + i, () => text(nodes['number' + i], context.requests[(i + 1) % 3].number));
        control('wrong-status-' + i, 'request-status-' + i, () => text(nodes['status' + i], i === 1 ? 'Paid' : 'Rejected'));
        control('wrong-documents-' + i, 'request-documents-' + i, () => text(nodes['documents' + i], 'Pending'));
        control('wrong-document-state-' + i, 'request-documents-' + i, () => text(nodes['documents' + i], 'Supporting documents: complete'));
        control('wrong-basis-' + i, 'request-basis-' + i, () => text(nodes['basis' + i], 'Time And Materials'));
      }
    }
    if (nodes.opportunities) {
      control('harmless-digit-decoration', null, () => style(nodes.opportunities, { 'text-decoration': 'none' }));
      for (const name of ['opportunities', 'records']) {
        control('clipped-' + name, 'layout-clipped', () => style(nodes[name], {
          'line-height': '2px', height: '2px', 'min-height': '0px', overflow: 'hidden',
        }));
      }
    }
    const target = nodes.label || nodes.documents0;
    control('clipped-label', 'layout-clipped', () => style(target, {
      display: 'block', width: '1px', 'max-width': '1px', height: '1px', 'min-height': '0px',
      overflow: 'hidden', 'white-space': 'nowrap', padding: '0px',
    }));
    const peer = nodes.opportunities || nodes.status0;
    control('overlapping-label', 'layout-overlap', () => {
      const a = target.getBoundingClientRect(), b = peer.getBoundingClientRect();
      style(peer, { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` });
    });
    return { baseline, controls, restored: true };
  } catch (error) {
    return { baseline, controls, restored: false, code: error.guardCode || 'unexpected-control' };
  } finally { while (undo.length) undo.pop()(); }
}

// Pass a private B object into the original scan. The wrapper observes the settled
// ordinary view and the original expanded-view callback. It never calls go itself.
async function scanAwardScreens(options) {
  const { page, N, B, state, expectedCommit, role, mode, out } = options;
  const config = preflight(path.join(process.cwd(), 'award-job-journey.js'));
  assert.equal(expectedCommit, config.pin, 'guard journey pin');
  assert.equal(role, config.role, 'guard journey role');
  assert.equal(out, config.out, 'guard journey output');
  assert.equal(fs.realpathSync(path.join(out, 'pages')), path.join(out, 'pages'), 'guard pages link');
  assert.equal(mode, 'rehearsal', 'guard journey mode');
  assert.ok(state.closeOut && state.requests.length === 3, 'guard closed fixture');
  assert.match(state.award.projectId, UUID, 'guard project ID');
  assert.match(state.award.awardId, UUID, 'guard award ID');
  assert.deepEqual(state.requests.map(r => r.number), ['INV-1', 'INV-2', 'INV-2A'], 'guard request fixtures');
  assert.deepEqual(state.requests.map(r => r.history.at(-1)?.status), ['paid', 'rejected', 'paid'], 'guard request states');
  assert.ok(state.requests.every(r => UUID.test(r.invoiceId)) && new Set(state.requests.map(r => r.invoiceId)).size === 3, 'guard request IDs');
  const requests = state.requests.map((r, i) => ({ id: r.invoiceId, number: r.number, status: ['Paid', 'Rejected', 'Paid'][i] }));
  const report = { schema: 'openplan.grant_screen_guard.v1', scope: 'awards462', acceptanceClaim: false,
    app: config.pin, role, moduleSha256: sha(fs.readFileSync(__filename)), sourceSha256: SOURCES,
    projectIdSha256: sha(state.award.projectId), awardIdSha256: sha(state.award.awardId),
    requestReferences: requests.map(r => ({ number: r.number, invoiceIdSha256: sha(r.id), status: r.status })),
    observations: [], complete: false };
  let completed = false;
  const wrappedB = Object.assign(Object.create(B), {
    async readWholeScreen(tab, opts) {
      assert.equal(tab, page, 'guard same page');
      const name = path.basename(opts.screenshotPath, '.png');
      const matched = /^(grants-awards|invoices-register)-(390|1440)-(light|dark)$/.exec(name);
      if (!matched) return B.readWholeScreen(tab, opts);
      const [, screen, widthString, theme] = matched;
      const width = Number(widthString);
      assert.equal(opts.width, width, 'guard scan width');
      assert.equal(page.viewport().width, width, 'guard page width');
      assert.equal(page.viewport().height, 900, 'guard ordinary height');
      assert.equal(opts.restoreLayout, true, 'guard layout restoration');
      assert.equal(typeof opts.beforeScreenshot, 'function', 'guard expanded hook');
      const inspect = async phase => {
        const result = await page.evaluate(observe, { screen, width, theme, phase, requests,
          projectId: state.award.projectId, awardId: state.award.awardId });
        report.observations.push({ screen, width, theme, phase, ...result });
        // No control runs after a failed baseline. Keep the original captures for diagnosis.
        if (result.baseline.ok) assert.ok(result.restored && !result.code, 'guard control did not restore');
      };
      await inspect('ordinary');
      return B.readWholeScreen(tab, { ...opts, beforeScreenshot: async () => {
        await opts.beforeScreenshot();
        await inspect('expanded');
      } });
    },
  });
  try {
    const rules = await N.scanAwardScreens({ ...options, B: wrappedB });
    const keys = report.observations.map(r => [r.screen, r.width, r.theme, r.phase].join('/')).sort();
    const required = ['grants-awards', 'invoices-register'].flatMap(s => [390, 1440].flatMap(w =>
      ['light', 'dark'].flatMap(t => ['ordinary', 'expanded'].map(p => [s, w, t, p].join('/'))))).sort();
    assert.deepEqual(keys, required, 'guard complete observation matrix');
    assert.ok(report.observations.every(frame => frame.baseline.ok && frame.restored && !frame.code),
      'guard rendered assertion/control');
    completed = true;
    return rules;
  } finally {
    report.complete = completed;
    const body = JSON.stringify(report) + '\n';
    assert.ok(Buffer.byteLength(body) <= 98304, 'guard bounded report');
    fs.writeFileSync(path.join(out, 'pages', 'grant-screen-guard.json'), body, { flag: 'wx', mode: 0o600 });
  }
}

// Keep only the outcome of the synthetic place lookup, never the request or returned labels.
function placeOutcome(body, query, kind) {
  const items = Array.isArray(body?.items) ? body.items : [];
  return { answered: Array.isArray(body?.items), total: items.length,
    requestedKindUnavailable: Array.isArray(body?.unavailableKinds) && body.unavailableKinds.includes(kind),
    unavailable: body?.searchUnavailable === true,
    matching: items.filter(item => item.kind === kind && item.label === query).length };
}

const PLACE_ANCHOR = "        if (body) observed.places.push({ query: url.searchParams.get('q'), body });";
const PLACE_EXTRA = PLACE_ANCHOR + "\n        if (url.searchParams.get('q') === options.placeQuery) writePlaceOutcome(body);";
const CLICK_ANCHOR = '      await search.type(options.placeQuery);';
const CLICK_EXTRA = CLICK_ANCHOR + "\n      observePlaceField(page, S);";
const DIAG = [];
function placeNote(info) {
  const { out } = preflight(path.join(process.cwd(), 'award-job-journey.js'));
  assert.ok(DIAG.length < 40);
  const n = DIAG.push(info);
  fs.writeFileSync(path.join(out, 'pages', 'place-check-' + n + '.json'), JSON.stringify(info), { flag: 'wx', mode: 0o600 });
}
function writePlaceOutcome(body) {
  const { role } = preflight(path.join(process.cwd(), 'award-job-journey.js'));
  const params = process.argv.slice(2);
  const read = key => params[params.indexOf('--' + key) + 1];
  placeNote({ role, ...placeOutcome(body, read('place-query'), read('place-kind')) });
}
function observePlaceField(page, scope) {
  const params = process.argv.slice(2);
  const query = params[params.indexOf('--place-query') + 1];
  const handle = setTimeout(async () => {
    try {
      const item = await page.evaluate((s, q) => {
        const section = document.querySelector(s);
        const input = section?.querySelector('input[aria-label="Search for a place"]');
        if (location.pathname !== '/workspace' || !input) return null;
        const buttons = [...section.querySelectorAll('ul li button')];
        return { fieldComplete: input.value === q, visibleChoices: buttons.filter(el => el.checkVisibility()).length,
          visibleMatch: buttons.filter(el => el.querySelector('span.font-medium')?.innerText.trim() === q).length,
          limited: /unavailable|try again|could not|taking longer/i.test(section.innerText) };
      }, scope, query);
      if (item) placeNote(item);
    } catch { /* The tab can be gone by this time. This observation grants no pass. */ }
  }, 50000);
  handle.unref();
}

// Compile the reviewed journey in memory with reversible insertions.
function compileJourney(source, filename) {
  assert.equal(sha(normalized(Buffer.from(source))), SOURCES['award-job-journey.js'], 'guard journey source');
  assert.equal(source.split(ANCHOR).length, 2, 'guard unique scan anchor');
  assert.equal(source.split(PLACE_ANCHOR).length, 2);
  assert.equal(source.split(CLICK_ANCHOR).length, 2);
  const joined = Follow.injectFollow(source.replace(ANCHOR, REPLACEMENT).replace(PLACE_ANCHOR, PLACE_EXTRA).replace(CLICK_ANCHOR, CLICK_EXTRA));
  assert.equal(joined.replace(Follow.CALL + '\n', '').replace(REPLACEMENT, ANCHOR).replace(PLACE_EXTRA, PLACE_ANCHOR).replace(CLICK_EXTRA, CLICK_ANCHOR), source, 'guard injection restoration');
  return compileFunction(joined.replace(/^#![^\n]*/, ''), ['require', 'module', 'grantScreenScan', 'writePlaceOutcome', 'observePlaceField', 'checkAwardFollow'], { filename });
}

module.exports = { observe, scanAwardScreens, compileJourney, SOURCES, placeOutcome };
if (require.main === module) {
  const filename = path.resolve('award-job-journey.js');
  preflight(filename);
  const local = createRequire(filename);
  assert.equal(local.main, module, 'guard main module');
  compileJourney(fs.readFileSync(filename, 'utf8'), filename)(local, module, scanAwardScreens, writePlaceOutcome, observePlaceField,
    opts => Follow.inspect({ ...opts, sourceSha256: SOURCES }));
}
