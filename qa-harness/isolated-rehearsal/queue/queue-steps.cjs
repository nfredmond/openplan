'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const S = require('./queue-guards.cjs');
const { navigate } = require('../report/report-steps.cjs');
const ORIGIN = 'http://localhost:3590';
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

// Chromium returns empty innerText for a closed details subtree. Track the
// hidden identity separately and require rendered labels after expansion.
function queueReceipts(nodes) {
  return nodes.map(el => {
    const link = el.querySelector('a');
    const visible = link.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      && link.getClientRects().length > 0 && !link.closest('[inert],[aria-hidden="true"]');
    return { title: (visible ? link.innerText : link.textContent).trim(),
      href: link.getAttribute('href'), visible, text: el.innerText };
  });
}

// Wait for actual layout, including the heading and the rail edge. A frame
// with the right window width can still hide part of the project name.
function settledQueueLayout(width, topRequired) {
  if (innerWidth !== width) return false;
  const nodes = ['.op-cart-rail', '.op-cart-hdr', '.op-cart-surface', 'main', 'main h1, .op-cart-surface__hd h1']
    .map(selector => document.querySelector(selector));
  if (nodes.some(n => !n || !n.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      || n.getAnimations().some(a => a.pending || a.playState === 'running'))) return false;
  const [rail, header, surface, main, title] = nodes.map(el => el.getBoundingClientRect());
  const left = width === 390 ? 0 : rail.right;
  if (width !== 390 && !(left > 0 && left < width)) return false;
  if ([header, surface, main, title].some(r => !(r.width > 0 && r.left >= left - 1 && r.left < width))) return false;
  if (topRequired && title.top < header.bottom - 1) return false;
  return { width, left, header: header.left, surface: surface.left, main: main.left, title: title.left,
    top: title.top, belowHeader: title.top >= header.bottom - 1 };
}

async function waitForLayout(page, width, topRequired) {
  const result = await page.waitForFunction(settledQueueLayout, { timeout: 6000, polling: 'raf' }, width, topRequired);
  try { return await result.jsonValue(); } finally { await result.dispose(); }
}

// Keep the application intact for geometry and axe. The wide account panel
// shows the local owner's address. Only a masked image may reach disk.
async function saveScreen(page, options, recipient, secrets, sharp) {
  const inspect = async () => S.accountMask(await page.evaluate(() => {
    const labels = [...document.querySelectorAll('.op-cart-account__email')]
      .filter(el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getClientRects().length);
    return { text: document.body.innerText, width: innerWidth, height: innerHeight, scale: devicePixelRatio,
      labels: labels.map(el => ({ text: el.innerText, ...el.getBoundingClientRect().toJSON() })) };
  }), recipient, secrets);
  const before = await inspect();
  const bytes = Buffer.from(await page.screenshot({ fullPage: options.fullPage, type: 'png' }));
  const after = await inspect();
  assert.deepEqual(after, before, 'Account position changed during capture');
  const output = await maskPixels(bytes, before, sharp);
  fs.writeFileSync(options.path, output, { flag: 'wx' });
}

async function maskPixels(bytes, view, sharp) {
  const picture = sharp(bytes);
  const info = await picture.metadata();
  assert.ok(info.width === view.width && info.height === view.height, 'Screenshot dimensions changed');
  if (!view.mask) return bytes;
  const { left, top, width, height } = view.mask;
  const input = { create: { width, height, channels: 3, background: '#777777' } };
  return picture.composite([{ input, left, top }]).png().toBuffer();
}

async function queue(ctx) {
  const { page, B, ids, inputs, step, go, observations: O, out, axeSource, scrub } = ctx;
  const label = path.basename(out);
  const sharp = require(require.resolve('sharp', { paths: [path.resolve(__dirname, '../../application/openplan')] }));
  const save = options => saveScreen(page, options, O.scope.recipient, ctx.secrets, sharp);
  const titles = Array.from({ length: 7 }, (_, i) => `Synthetic ${label} issue ${i + 1}: verify a missing field`);
  const opportunityTitle = `Synthetic ${label} opportunity for navigation only`;
  const invoiceNumber = `SYN-${label}-DRAFT`;
  const due = offset => new Date(Date.now() + offset * 86400000).toISOString();
  O.queueWidths = [];
  const dueOn = due(7).slice(0, 10);
  O.setupFindings = ctx.setupFindings;
  O.executor = { agent: 'GitHub Actions Puppeteer', model: 'no-model-scripted-rehearsal', role: 'synthetic planner owner' };
  O.harness = ctx.harness;
  O.inputFixtureSha256 = ctx.loadedInputs.sha256;
  O.synthetic = { projectId: ids.projectId, projectName: inputs.projectName, issueCount: 0 };
  O.limitations.push('Geography stays unresolved. No place lookup, catalog import or Grants.gov refresh is requested.',
    'The signed-in address in the wide account panel is masked in the saved pixels only. The page and accessibility checks use the original layout.',
    'Seven unassigned issues exercise Whole workspace. Assigned-to-me filtering and per-source read caps are not exercised.',
    'One synthetic draft invoice is not an award or a grant. No claim, payment, relink, award conversion or closeout is performed.',
    'Application read-error and partial-read disclosures are not induced. Existing unit evidence must remain separate.',
    'The current proof protocol is separate. This add-on cannot promote its observations into proof.',
    'The reused setup retains any award-definition path gaps in setupFindings. No award status path is exercised here.',
    'Automated full-document bounds, screenshots and axe require visual review. No screen-reader evidence.');

  async function read(route) {
    const response = await B.appRequest(page, route);
    assert.equal(response.status, 200, 'Scoped owner read failed');
    return JSON.parse(response.text);
  }
  // Exact payload interception is enabled only while this serial request runs.
  async function create(route, body) {
    O.scope.write = { route, body };
    try {
      const response = await B.appRequest(page, route, { method: 'POST', body });
      assert.equal(response.status, 201, 'Synthetic setup write refused');
      O.responses.push({ kind: 'synthetic-setup', route, status: response.status });
      return JSON.parse(response.text);
    } finally { O.scope.write = null; }
  }

  async function screen(name, selector = 'main') {
    const width = page.viewport().width;
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await B.settle(page, 300);
    const before = await page.evaluate(selector => {
      window.__queueLayout = [...document.querySelectorAll('*')].map(el => ({ el, style: el.getAttribute('style'), x: el.scrollLeft, y: el.scrollTop }));
      window.__queueScroll = [scrollX, scrollY];
      const subject = document.querySelector(selector);
      if (!subject?.getClientRects().length) throw Error('No screen subject');
      const r = subject.getBoundingClientRect();
      return { width: innerWidth, height: innerHeight, horizontalScroll: document.documentElement.scrollWidth > innerWidth + 1,
        dark: document.documentElement.classList.contains('dark'), left: r.left, right: r.right, client: subject.clientWidth, scroll: subject.scrollWidth };
    }, selector);
    const slug = `${name}-${width}`;
    const arrival = await waitForLayout(page, width, false);
    if (name === 'queue-collapsed' && !arrival.belowHeader) {
      // Retain the arrival before returning to the top of the Dashboard.
      await save({ path: path.join(out, 'screens', slug + '-arrival.png'), fullPage: false });
      await page.mouse.move(Math.round(width / 2), 500);
      await page.mouse.wheel({ deltaY: -12000 });
    }
    const regular = await waitForLayout(page, width, name === 'queue-collapsed');
    await save({ path: path.join(out, 'screens', slug + '-normal.png'), fullPage: false });
    let reading, fullAxe, bounds, paint, expanded, captured;
    const proxy = {
      viewport: () => page.viewport(), setViewport: value => page.setViewport(value), evaluate: (...args) => page.evaluate(...args),
      screenshot: async options => {
        bounds = await page.evaluate(selector => {
          const subject = document.querySelector(selector), r = subject?.getBoundingClientRect();
          return { width: innerWidth, height: innerHeight, visible: !!subject?.getClientRects().length,
            top: r?.top, bottom: r?.bottom,
            hiddenScrollers: [...subject.querySelectorAll('*')].filter(el => el.getClientRects().length && /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length,
            clippedDialog: false };
        }, selector);
        S.validateFullBounds(bounds, width);
        // The reusable scanner requests violations only. Retain full results,
        // including incomplete rules, while its unrolled document is intact.
        fullAxe = await page.evaluate(tags => window.axe.run(document, { runOnly: { type: 'tag', values: tags } }), tags);
        // Retain computed paint separately for manual review of short labels and
        // SVG text. It does not alter axe's incomplete rules or the verdict.
        paint = await page.evaluate(targets => {
          const canvas = document.createElement('canvas');
          canvas.height = canvas.width = 1;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          function rgba(value) {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = value;
            ctx.fillRect(0, 0, 1, 1);
            return Array.from(ctx.getImageData(0, 0, 1, 1).data);
          }
          return [...new Set(targets)].map(selector => {
            let el;
            try { el = document.querySelector(selector); } catch { return null; }
            if (!el) return null;
            const s = getComputedStyle(el);
            const layers = [];
            for (let p = el; p; p = p.parentElement) {
              const style = getComputedStyle(p);
              layers.push({ color: rgba(style.backgroundColor), image: style.backgroundImage !== 'none', opacity: style.opacity });
            }
            return { selector, count: document.querySelectorAll(selector).length,
              color: rgba(el.tagName === 'text' ? s.fill : s.color), layers, decoration: s.textDecorationLine };
          });
        }, [...fullAxe.incomplete, ...fullAxe.violations].flatMap(item => item.nodes.map(n => n.target[0]))
          .concat(['.op-cart-account', 'a[href*="jurisdiction-readiness?download"]', '#grants-funding-need-editor .font-medium.text-xs',
            'li[data-emphasis="true"] span[aria-hidden="true"]']));
        expanded = await waitForLayout(page, width, true);
        // Keep framing controls for the same expanded viewport on either side of capture.
        if (width === 1440) {
          await save({ path: path.join(out, 'screens', slug + '-window-before.png'), fullPage: false });
        }
        await save(options);
        if (width === 1440) {
          await save({ path: path.join(out, 'screens', slug + '-window-after.png'), fullPage: false });
        }
        captured = await page.evaluate(settledQueueLayout, width, true);
        assert.deepEqual(captured, expanded, 'Layout shifted during capture');
      },
    };
    try {
      reading = await B.readWholeScreen(proxy, { width, height: 900, axeSource, tags,
        screenshotPath: path.join(out, 'screens', slug + '-full.png'), restoreLayout: true, captureViewport: true });
    } finally {
      await page.evaluate(() => {
        for (const { el, style, x, y } of window.__queueLayout || []) {
          if (!el.isConnected) continue;
          if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style);
          el.scrollLeft = x; el.scrollTop = y;
        }
        if (window.__queueScroll) scrollTo(...window.__queueScroll);
      });
    }
    const restored = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
      horizontalScroll: document.documentElement.scrollWidth > innerWidth + 1,
      stylesRestored: window.__queueLayout.every(({ el, style }) => !el.isConnected || el.getAttribute('style') === style),
      scrollRestored: window.__queueLayout.every(({ el, x, y }) => !el.isConnected || Math.abs(el.scrollLeft-x) <= 1 && Math.abs(el.scrollTop-y) <= 1)
        && Math.abs(scrollX-window.__queueScroll[0]) <= 1 && Math.abs(scrollY-window.__queueScroll[1]) <= 1 }));
    S.validateGeometry(before, restored);
    const violations = fullAxe.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => n.target) }));
    const incompleteRules = fullAxe.incomplete.map(v => v.id);
    const geometryOK = !before.horizontalScroll && !before.dark && before.left >= -1 && before.right <= width + 1 && before.scroll <= before.client + 1;
    const row = { screen: name, width, before, restored, bounds, violations, incompleteRules, paint,
      arrival, regular, expanded, captured,
      complete: geometryOK && !!reading && !!bounds };
    O.screens.push(row);
    fs.writeFileSync(path.join(out, 'pages', slug + '-axe.json'), JSON.stringify(S.scrubTree(fullAxe, scrub), null, 2), { flag: 'wx' });
    fs.writeFileSync(path.join(out, 'pages', slug + '-geometry.json'), JSON.stringify(row, null, 2), { flag: 'wx' });
    const text = await page.$eval(selector, el => el.innerText);
    fs.writeFileSync(path.join(out, 'pages', slug + '-text.txt'), scrub(text), { flag: 'wx' });
    if (!row.complete || violations.length || incompleteRules.length) O.findings.push({ issue: 'Screen requires review', screen: name, width });
  }

  async function rows() {
    return page.$$eval('section[aria-labelledby="dashboard-needs-you"] li.dashboard-needs-item', queueReceipts);
  }
  async function fromKeyboard(name, route) {
    const width = page.viewport().width;
    const reached = want => {
      const el = document.activeElement;
      const matched = want
        ? el?.matches('a[href]') && el.href === new URL(want, location.origin).href
        : el?.matches('section[aria-labelledby="dashboard-needs-you"] details > summary');
      if (!matched) return null;
      const visible = [...el.getClientRects()].some(rect => {
        const x = (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2;
        const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2;
        return el.contains(document.elementFromPoint(x, y));
      });
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      // Native Tab may scroll just the link into view, leaving the outline
      // behind a toolbar or clipped by the scrollport. Inspect its outer ink.
      const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p), box = p.getBoundingClientRect();
        if (cs.overflowX !== 'visible') {
          clip.left = Math.max(clip.left, box.left + p.clientLeft);
          clip.right = Math.min(clip.right, box.left + p.clientLeft + p.clientWidth);
        }
        if (cs.overflowY !== 'visible') {
          clip.top = Math.max(clip.top, box.top + p.clientTop);
          clip.bottom = Math.min(clip.bottom, box.top + p.clientTop + p.clientHeight);
        }
      }
      const thickness = parseFloat(style.outlineWidth), offset = parseFloat(style.outlineOffset);
      const ink = thickness + offset, mid = offset + thickness / 2;
      const box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      const gaps = { left: box.left - clip.left - ink, top: box.top - clip.top - ink,
        right: clip.right - box.right - ink, bottom: clip.bottom - box.bottom - ink };
      const panel = el.closest('.dashboard-panel');
      const hits = (x, y, ox, oy) => {
        const target = document.elementFromPoint(ox, oy);
        return el.contains(document.elementFromPoint(x, y)) && !!target &&
          (panel?.contains(target) || target.contains(panel)) &&
          !target.closest('.op-cart-rail,.op-cart-hdr');
      };
      const clear = [0.15, 0.5, 0.85].every(t => {
        const x = rect.left + rect.width * t, y = rect.top + rect.height * t;
        return hits(x, rect.top + 1, x, rect.top - mid) &&
          hits(x, rect.bottom - 1, x, rect.bottom + mid) &&
          hits(rect.left + 1, y, rect.left - mid, y) &&
          hits(rect.right - 1, y, rect.right + mid, y);
      });
      return { visible, focus: el.matches(':focus-visible'), order: el.tabIndex,
        outline: style.outlineStyle, tag: el.tagName, ring: { thickness, offset, box, clip, gaps, clear,
          color: style.outlineColor, panel: Boolean(panel), width: innerWidth, height: innerHeight } };
    };
    for (let tabs = 1; tabs <= 120; tabs++) {
      await page.keyboard.press('Tab');
      if (!await page.evaluate(reached, route)) continue;
      await B.sleep(300);
      const match = await page.evaluate(reached, route);
      assert.ok(match?.visible && match.focus && match.order >= 0, 'Obscured or lost keyboard focus: ' + name);
      const image = 'key-' + name + '-' + width + '.png';
      await save({ path: path.join(out, 'screens', image), fullPage: false });
      assert.deepEqual(await page.evaluate(reached, route), match, 'Keyboard focus changed');
      await page.keyboard.press('Enter');
      O.responses.push({ kind: 'keyboard-activation', name, width, tabs, key: 'Enter', image, ...match });
      return;
    }
    throw Error('Tab sequence did not reach ' + name);
  }
  async function openOverflow() {
    const handle = await page.$('section[aria-labelledby="dashboard-needs-you"] details');
    assert.ok(handle, 'Known seventh issue requires overflow');
    if (!await handle.evaluate(el => el.open)) {
      const again = O.responses.some(r => r.kind === 'keyboard-activation' && r.width === page.viewport().width && r.name === 'overflow');
      if (again) { const summary = await handle.$('summary'); await summary.click(); }
      else await fromKeyboard('overflow', null);
      assert.ok(await handle.evaluate(el => el.open), 'More work remained hidden');
    }
  }
  async function exactLink(route, finalTab) {
    const name = route.startsWith('/grants?focusProjectId=') ? 'project'
      : route.startsWith('/grants?focusOpportunityId=') ? 'opportunity'
      : route.startsWith('/projects/') ? 'invoice' : 'work';
    await fromKeyboard(name, route);
    const wanted = new URL(route, ORIGIN);
    if (finalTab) wanted.searchParams.set('tab', finalTab);
    await page.waitForFunction(({ path, query, hash }) => location.pathname === path && location.search === query && location.hash === hash,
      { timeout: 45000 }, { path: wanted.pathname, query: wanted.search, hash: wanted.hash });
    await B.settle(page, 350);
  }
  async function grantDestination(route, tab, text, disclosure) {
    await exactLink(route);
    const wanted = new URL(route, ORIGIN);
    const actual = await page.evaluate(({ id, tab, text, disclosure }) => {
      const el = document.getElementById(id);
      return { path: location.pathname, query: location.search, hash: location.hash,
        selected: !!document.querySelector(`a[data-page-tab="${tab}"][aria-current="page"]`),
        visible: !!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
        identity: !!el?.innerText.includes(text), disclosure: disclosure ? !!el?.innerText.replace(/\s+/g, ' ').includes(disclosure) : true };
    }, { id: wanted.hash.slice(1), tab, text, disclosure });
    const expected = { path: wanted.pathname, query: wanted.search, hash: wanted.hash };
    O.responses.push({ kind: 'scoped-grant-destination', width: page.viewport().width, ...actual, expected });
    S.validateTarget(actual, expected);
    assert.equal(actual.disclosure, true, 'Funding uncertainty disclosure missing');
    await screen(tab === 'gaps' ? 'grant-project-target' : 'grant-opportunity-target');
  }

  await step('queue-setup', async () => {
    const owner = await read('/api/workspaces/current');
    assert.equal(owner.role, 'owner');
    assert.equal(owner.name, inputs.organization);
    ids.workspaceId = owner.workspaceId; O.synthetic.workspaceId = owner.workspaceId;
    const projects = await read('/api/projects');
    const saved = projects.projects.find(p => p.id === ids.projectId);
    assert.equal(saved?.workspace_id, owner.workspaceId); assert.equal(saved?.name, inputs.projectName);
    for (const title of titles) {
      const created = await create(`/api/projects/${ids.projectId}/records`, { recordType: 'issue', title, severity: 'medium', status: 'open', description: 'Synthetic local queue receipt. No agency or real assignment.' });
      assert.equal(created.recordType, 'issue'); assert.equal(created.record?.title, title); assert.equal(created.record?.status, 'open');
      assert.match(created.record?.id, /^[a-f0-9-]{36}$/);
      O.synthetic.issueCount++;
    }
    const opportunity = await create('/api/funding-opportunities', { projectId: ids.projectId, title: opportunityTitle, status: 'open', decisionState: 'monitor', decisionDueAt: due(-3), closesAt: due(20), summary: 'Synthetic local navigation record. No funding claim or external application.' });
    ids.opportunityId = opportunity.opportunityId;
    assert.equal(opportunity.opportunity.project_id, ids.projectId); assert.equal(opportunity.opportunity.workspace_id, ids.workspaceId);
    const invoice = await create('/api/invoicing/invoices', { workspaceId: ids.workspaceId, projectId: ids.projectId, invoiceNumber,
      amount: '123.45', status: 'draft', dueDate: dueOn, retentionPercent: '0', supportingDocsStatus: 'pending',
      notes: 'Synthetic draft for label and route distinction. Never submit or pay.' });
    assert.equal(invoice.invoice.due_date, dueOn);
    ids.invoiceId = invoice.invoice.id;
    assert.equal(invoice.invoice.workspace_id, ids.workspaceId); assert.equal(invoice.invoice.project_id, ids.projectId);
    assert.equal(invoice.invoice.status, 'draft'); assert.equal(invoice.invoice.funding_award_id, null);
    O.synthetic.opportunityId = ids.opportunityId; O.synthetic.invoiceId = ids.invoiceId;
  });

  for (const width of [1440, 390]) await step(width === 1440 ? 'queue-desktop' : 'queue-phone', async () => {
    await page.setViewport({ width, height: 900 });
    // The browser dates differ by at least one day. The agency day is checked independently.
    const zone = width === 1440 ? 'Etc/GMT+12' : 'Etc/GMT-14';
    await page.emulateTimezone(zone);
    await go('/dashboard');
    const currentScope = await page.$eval('nav[aria-label="Whose work to show"] [aria-current="page"]', el => el.innerText);
    assert.equal(currentScope, 'Whole workspace');
    const collapsed = await rows();
    O.responses.push({ kind: 'queue-receipts', phase: 'collapsed', width, rows: collapsed });
    S.validateQueue(collapsed, titles, false, ids.projectId);
    assert.ok(!(await page.$eval('main', el => el.innerText)).includes('Nothing is waiting on anyone here.'), 'Known queue work appeared empty');
    await screen('queue-collapsed');
    await openOverflow();
    const expanded = await rows();
    O.responses.push({ kind: 'queue-receipts', phase: 'expanded', width, rows: expanded });
    S.validateQueue(expanded, titles, true, ids.projectId);
    await screen('queue-expanded');
    await grantDestination(`/grants?focusProjectId=${ids.projectId}#grants-funding-need-editor`, 'gaps', inputs.projectName,
      'still needs a recorded funding-need anchor before funding gaps and award coverage can be calculated.');
    await go('/dashboard'); await openOverflow();
    await grantDestination(`/grants?focusOpportunityId=${ids.opportunityId}#funding-opportunity-${ids.opportunityId}`, 'opportunities', opportunityTitle);
    await go('/dashboard');
    const invoiceRow = await page.$$eval('li.dashboard-rail-item', (nodes, number) => nodes.filter(el => el.innerText.includes('Invoice ' + number)).map(el => ({ text: el.innerText, href: el.querySelector('a')?.getAttribute('href') })), invoiceNumber);
    O.responses.push({ kind: 'invoice-link-observed', width, rows: invoiceRow });
    assert.equal(invoiceRow.length, 1); assert.ok(invoiceRow[0].text.includes('Invoice window'));
    assert.ok(!invoiceRow[0].text.includes('Grant decision'));
    const invoiceRoute = `/projects/${ids.projectId}#project-invoice-${ids.invoiceId}`;
    assert.equal(invoiceRow[0].href, invoiceRoute);
    const calendar = await page.evaluate(number => {
      const lines = [...document.querySelectorAll('li.dashboard-rail-item')].filter(el => el.innerText.includes('Invoice ' + number));
      const label = lines[0]?.querySelector('.dashboard-rail-meta > span:last-child');
      const when = new Date();
      return { browserDay: [when.getFullYear(), when.getMonth() + 1, when.getDate()].map(v => String(v).padStart(2, '0')).join('-'),
        utcDay: when.toISOString().slice(0, 10), offset: when.getTimezoneOffset(), relative: label?.innerText,
        visible: !!label?.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
        overdue: lines[0]?.getAttribute('data-overdue') === 'true' };
    }, invoiceNumber);
    O.responses.push({ kind: 'deadline', width, zone, dueOn, ...calendar });
    await exactLink(invoiceRoute, 'funding');
    assert.ok(await page.$('a[data-page-tab="funding"][aria-current="page"]'), 'Invoice anchor opened wrong project tab');
    const invoiceTarget = await page.$eval(`#project-invoice-${ids.invoiceId}`, el => ({ text: el.innerText, visible: el.checkVisibility({ visibilityProperty: true }) }));
    assert.ok(invoiceTarget.visible && invoiceTarget.text.includes(invoiceNumber) && /draft/i.test(invoiceTarget.text));
    O.responses.push({ kind: 'invoice-destination', width, invoiceId: ids.invoiceId, draft: true, awardLinked: false, ...invoiceRow[0] });
    await screen('invoice-target');
    await go('/dashboard');
    await exactLink('/my-work?scope=all_projects');
    const workText = await page.$eval('main', el => el.innerText);
    for (const title of titles) assert.ok(workText.includes(title), 'My Work dropped known issue');
    await screen('my-work');
    O.queueWidths.push(width);
  });
}
module.exports = { navigate, queue, queueReceipts, maskPixels, saveScreen, settledQueueLayout };
