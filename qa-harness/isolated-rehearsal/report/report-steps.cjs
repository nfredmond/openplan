'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const S = require('./safeguards.cjs');
const C = require('./contrast-check.cjs');
const ORIGIN = 'http://localhost:3590';
const ensure = (value, label) => assert.ok(value, label);

// On a timeout the entire attempt ends. Never replay a possible save.
async function bounded(label, action, timeout = 30000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(action),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Time limit at ' + label)), timeout);
      }),
    ]);
  } finally { clearTimeout(timer); }
}

function sourceNavigation() {
  const nodes = document.querySelectorAll('nav[aria-label="Source code and license"]');
  const visible = el => !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getClientRects().length > 0;
  if (nodes.length !== 1 || !visible(nodes[0]) || nodes[0].hasAttribute('role'))
    throw Error('Missing or hidden source navigation');
  const links = [...nodes[0].querySelectorAll('a[href]')];
  if (links.length !== 2 || links.some(link => !visible(link) || link.tabIndex !== 0 || link.hasAttribute('role')))
    throw Error('Unavailable source links');
  const items = links.map(link => [link.innerText.trim(), link.href]);
  const base = 'https://github.com/nfredmond/openplan';
  if (items[0][0] !== 'Source repository' || items[0][1] !== base ||
      items[1][0] !== 'Apache-2.0 license text' || items[1][1] !== base + '/blob/main/LICENSE')
    throw Error('Wrong source links');
  return items;
}

function jurisdictionButton(label) {
  const matches = [...document.querySelectorAll('#project-jurisdiction button')].filter(el =>
    el.innerText.trim() === label && !el.matches(':disabled') &&
    !el.closest('[inert],[aria-hidden="true"]') &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    el.getClientRects().length);
  if (document.querySelector('dialog[open]') || matches.length !== 1) return null;
  return matches[0];
}

function buttonClear(el) {
  const box = el.getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  return !el.matches(':disabled') && box.width > 0 && box.height > 0 &&
    x >= 0 && x < innerWidth && y >= 0 && y < innerHeight && el.contains(document.elementFromPoint(x, y));
}

async function clickJurisdiction(page, label, checkpoint) {
  checkpoint('Find ' + label);
  const handle = await bounded('locating ' + label, () => page.waitForFunction(jurisdictionButton, { timeout: 20000 }, label));
  const button = handle.asElement();
  ensure(button, 'Missing jurisdiction control');
  checkpoint('Scroll ' + label);
  await bounded('positioning ' + label, () => button.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })));
  ensure(await bounded('hit test ' + label, () => button.evaluate(buttonClear)), 'Covered jurisdiction control');
  checkpoint('Click ' + label);
  await bounded('clicking ' + label, () => button.click());
  checkpoint('Clicked ' + label);
}

function validateSavedJurisdiction(body, projectId) {
  const saved = body?.project?.jurisdiction_context;
  ensure(body?.project?.id === projectId && saved?.version === 1 && saved?.state === 'unresolved' &&
    Array.isArray(saved.entries) && saved.entries.length === 0, 'Jurisdiction response does not match the selected project and requested state');
}

// The editor consumes only the success headers. Puppeteer can wait indefinitely
// for loadingFinished on its unread body. Observe a clone of that one real
// response without replaying the save or supplying any answer to the editor.
function observeJurisdictionSave(route) {
  if (location.origin !== 'http://localhost:3590' || !/^\/api\/projects\/[0-9a-f-]{36}$/.test(route))
    throw Error('Unexpected project observation scope');
  const target = location.origin + route;
  const original = window.fetch;
  let read = null, count = 0;
  function observed(input, init) {
    const result = original.apply(this, arguments);
    const method = init?.method || input?.method;
    if (method === 'PATCH' && new URL(input?.url || input, location.href).href === target) {
      count++;
      read = result.then(response => {
        if (response.url !== target || response.status !== 200 || response.redirected ||
            !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) return null;
        return response.clone().json();
      }).catch(() => null);
    }
    return result;
  }
  window.fetch = observed;
  return {
    async take() {
      const body = await read;
      if (count !== 1 || !body) throw Error('Missing or ambiguous project save response');
      return body;
    },
    restore() {
      if (window.fetch !== observed) throw Error('Unexpected change to project observation');
      window.fetch = original;
    },
  };
}

// Measure the production layout first. During the full-document reading allow
// the native sheet to exceed its desktop cap and prove its contents fit.
async function scanTarget(target, options, selector, diagnostics) {
  const { width } = options;
  const modal = selector === 'dialog[open]';
  if (modal) {
    await target.evaluate(() => {
      const nodes = document.querySelectorAll('dialog[open]');
      if (nodes.length !== 1 || nodes[0].dataset.testid !== 'guided-flow-report-creator' || !nodes[0].matches(':modal'))
        throw Error('Expected the report creator as the sole open modal');
      nodes[0].style.setProperty('max-height', 'none', 'important');
      nodes[0].style.setProperty('height', 'auto', 'important');
    });
  }
  const proxy = {
    viewport: () => target.viewport(),
    setViewport: (value) => target.setViewport(value),
    evaluate: async (...args) => {
      const value = await target.evaluate(...args);
      if (typeof value === 'number') diagnostics.push(await target.evaluate(remaining => ({
        remaining, height: innerHeight, root: document.documentElement.scrollHeight,
        scrollers: [...document.querySelectorAll('*')].filter(el =>
          el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY))
          .map(el => ({ tag: el.tagName, cls: String(el.className).slice(0, 75), client: el.clientHeight, total: el.scrollHeight }))
      }), value));
      return value;
    },
    screenshot: async capture => {
      const bounds = await target.evaluate(sel => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        const nested = [...el.querySelectorAll('*')].filter(n =>
          /(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1);
        return { top: rect.top, bottom: rect.bottom, height: innerHeight, width: innerWidth,
          visible: !!el.getClientRects().length, hiddenScrollers: nested.length,
          clippedDialog: el.matches('dialog') && el.scrollHeight > el.clientHeight + 1 };
      }, selector);
      diagnostics.push({ bounds });
      S.validateFullBounds(bounds, width);
      return target.screenshot(capture);
    },
  };
  return proxy;
}

async function visibleLink(page, predicate) {
  for (const link of await page.$$('a[href]')) {
    const info = await link.evaluate(el => ({ href: el.href, target: el.target, visible: el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' }));
    if (!info.visible || (info.target && info.target !== '_self') || !predicate(new URL(info.href))) continue;
    await link.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await link.click();
    return true;
  }
  return false;
}

// Follow real links. Use the phone's More control when its rail hides a module.
async function navigate({ page, route, ids, B, observations }) {
  const wanted = new URL(route, ORIGIN);
  assert.equal(wanted.origin, ORIGIN, 'Navigation must stay local');
  if (new URL(page.url()).pathname !== wanted.pathname) {
    if (wanted.pathname.startsWith('/projects/')) await navigate({ page, route: '/projects', ids, B, observations });
    if (wanted.pathname.startsWith('/reports/')) await navigate({ page, route: '/reports', ids, B, observations });
    const matches = url => url.origin === ORIGIN && url.pathname === wanted.pathname;
    let followed = await visibleLink(page, matches);
    if (!followed) {
      const more = await page.$('button.op-cart-rail__more');
      if (more && await more.evaluate(el => el.getClientRects().length > 0)) {
        await more.click();
        await page.waitForSelector('.op-cart-navsheet__panel', { visible: true });
        followed = await visibleLink(page, matches);
      }
    }
    ensure(followed, 'No visible existing link to ' + wanted.pathname);
    await page.waitForFunction(target => location.pathname === target, { timeout: 45000 }, wanted.pathname);
    await B.settle(page, 300);
  }
  const tab = wanted.searchParams.get('tab');
  if (tab && new URL(page.url()).searchParams.get('tab') !== tab) {
    const trigger = await page.waitForSelector(`a[data-page-tab="${tab}"]`, { visible: true });
    await trigger.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await trigger.click();
    await page.waitForFunction(key => new URL(location.href).searchParams.get('tab') === key && document.querySelector(`a[data-page-tab="${key}"][aria-current="page"]`), { timeout: 45000 }, tab);
    await B.settle(page, 300);
  }
  assert.equal(new URL(page.url()).pathname, wanted.pathname);
  observations.responses.push({ kind: 'navigation', path: wanted.pathname, tab, width: page.viewport().width, via: 'visible existing link or tab' });
}

function readDisclosure(surface, raw) {
  const text = raw.replace(/\s+/g, ' ');
  assert.ok(['landing', 'legal', 'help'].includes(surface));
  const phrases = surface === 'landing'
    ? ['A screening result can guide a closer look.', 'It cannot establish a forecast, an engineering design or a CEQA determination.',
       'Coverage varies by source and place.', 'Missing data do not mean that no crashes, trips or other events occurred.']
    : ['Nevada County screening run on 2026-03-24 had a maximum absolute percent error of 237.62%',
       'AequilibraE screening runtime', 'Caltrans 2023 priority counts (five-station subset)',
       'internal prototype only', 'This sample sets no error bound for another run.'];
  if (surface === 'legal') phrases.push('OpenPlan has not established nationwide accuracy for AequilibraE or ActivitySim.',
    'Agreement between the two models does not establish accuracy.');
  for (const phrase of phrases) assert.ok(text.includes(phrase), 'Missing visible limitation in ' + surface + ': ' + phrase);
  return phrases;
}

async function report(ctx) {
  const { page, B, ids, inputs, state, step, go, downloads, observations: O, out, axeSource, scrub } = ctx;
  const title = 'Synthetic report standing ' + path.basename(out);
  O.synthetic = { projectId: ids.projectId, workspaceId: ids.workspaceId, projectName: inputs.projectName, reportTitle: title, place: state.place, workspacePlace: ids.workspacePlace };
  O.harness = ctx.harness;
  O.originalInputsSha256 = ctx.loadedInputs.sha256;
  O.executor = { agent: 'GitHub Actions Puppeteer', model: 'no-model-scripted-rehearsal', role: 'planner', evidence: 'scripted loopback rehearsal' };
  let reportId;
  const reportRoute = () => '/reports/' + reportId;
  const finding = issue => O.findings.push({ issue });
  const contrastControlWidths = new Set();

  async function answer(route, method, action, status, observation = null) {
    const pending = page.waitForResponse(r => new URL(r.url()).origin === ORIGIN && new URL(r.url()).pathname === route && r.request().method() === method, { timeout: 90000 });
    // Attach rejection handling before an action can throw.
    const settled = pending.then(response => ({ response }), error => ({ error }));
    await bounded(method + ' UI action', action, 80000);
    ctx.checkpoint(method + ' awaiting response');
    const result = await bounded(method + ' headers', () => settled, 95000);
    if (result.error) throw Error('No UI response for ' + method + ' ' + route);
    const { response } = result;
    assert.equal(response.status(), status, 'Unexpected UI response for ' + route);
    ctx.checkpoint(method + ' response ' + response.status());
    const body = await bounded(method + ' response body', () => observation
      ? observation.evaluate(handle => handle.take()) : B.readJson(response));
    ctx.checkpoint(method + ' body read');
    ensure(body, 'UI response has no JSON');
    O.responses.push({ kind: 'ui-response', route, method, status: response.status() });
    return body;
  }

  async function screen(slug, target = page, selector = 'main') {
    for (const width of [1440, 390]) {
      await target.setViewport({ width, height: 900 });
      await target.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
      await B.settle(target, 300);
      const geometry = await target.evaluate(sel => {
        window.__reportLayout = [...document.querySelectorAll('*')].map(el => ({ el, style: el.getAttribute('style'), x: el.scrollLeft, y: el.scrollTop }));
        window.__reportWindowScroll = [scrollX, scrollY];
        const nodes = [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length);
        return { width: innerWidth, height: innerHeight, horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          appliedMode: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          subjects: nodes.map(el => { const r = el.getBoundingClientRect(); return { tag: el.tagName, left: r.left, right: r.right, top: r.top, bottom: r.bottom, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }; }) };
      }, selector);
      await target.screenshot({ path: path.join(out, 'screens', `${slug}-${width}-normal.png`), fullPage: false });
      let result;
      const scan = [];
      try {
        // At 1440 px the rail expands with the viewport until roughly 1360 px.
        // Start the expanded reading above that break, after saving actual geometry.
        const height = width === 1440 ? 1500 : 900;
        if (height !== 900) {
          await target.setViewport({ width, height });
          await B.settle(target, 300);
        }
        const measured = await scanTarget(target, { width }, selector, scan);
        result = await B.readWholeScreen(measured, { width, height, axeSource, tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], screenshotPath: path.join(out, 'screens', `${slug}-${width}-unrolled.png`), restoreLayout: true, captureViewport: true });
      } finally {
        fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-bounds.json`), JSON.stringify(scan, null, 2), { flag: 'wx' });
        if (target.viewport().height !== 900) {
          await target.setViewport({ width, height: 900 });
          await B.settle(target, 300);
        }
        // Restore scroll as well as every pre-existing inline style.
        await target.evaluate(() => {
          for (const { el, style, x, y } of window.__reportLayout || []) {
            if (!el.isConnected) continue;
            if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style);
            el.scrollLeft = x; el.scrollTop = y;
          }
          if (window.__reportWindowScroll) scrollTo(...window.__reportWindowScroll);
        });
      }
      const restored = await target.evaluate(() => {
        const rows = (window.__reportLayout || []).filter(row => row.el.isConnected);
        const value = { width: innerWidth, height: innerHeight, horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          stylesRestored: rows.every(({ el, style }) => el.getAttribute('style') === style),
          scrollRestored: rows.every(({ el, x, y }) => Math.abs(el.scrollLeft-x) <= 1 && Math.abs(el.scrollTop-y) <= 1) && Math.abs(scrollX-window.__reportWindowScroll[0]) <= 1 && Math.abs(scrollY-window.__reportWindowScroll[1]) <= 1 };
        delete window.__reportLayout; delete window.__reportWindowScroll;
        return value;
      });
      S.validateGeometry(geometry, restored);
      if (slug.startsWith('disclosure-')) {
        const surface = slug.slice('disclosure-'.length);
        const content = await target.$eval(selector, el => el.innerText);
        const phrases = readDisclosure(surface, content);
        if (surface === 'landing') {
          const links = await target.evaluate(sourceNavigation);
          O.comparisons.push({ kind: 'source-navigation', width, links });
        }
        O.comparisons.push({ kind: 'disclosure', surface, width, phrases });
      }
      const violations = result.results.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, failureSummary: n.failureSummary })) }));
      const row = { screen: slug, width, geometryBeforeUnroll: geometry, restored, unrolledForAxe: true, axeEngine: result.results.testEngine, violations, incompleteRules: result.results.incomplete.map(r => r.id) };
      O.screens.push(row);
      fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-axe.json`), scrub(JSON.stringify(result.results, null, 2)), { flag: 'wx' });
      // Axe keeps its original classification. Measure the known incomplete
      // text independently, in the restored 900 px panel, without saving pixels.
      let supplemental;
      try {
        supplemental = await C.collect({ page: target, results: result.results, screen: slug, width, controlWidths: contrastControlWidths });
      } catch (error) {
        if (error.contrastEvidence) supplemental = error.contrastEvidence;
        else supplemental = { screen: slug, width, status: 'missing', missing: ['supplemental-operation-failed'] };
        // The failed measurement is durable before an unsafe restoration stops.
        fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-contrast.json`), JSON.stringify(supplemental, null, 2), { flag: 'wx' });
        (O.contrast ??= []).push(supplemental);
        finding('Supplemental contrast measurement requires review at ' + slug + ' ' + width);
        if (/could not restore the document/.test(error.message)) throw error;
      }
      if (supplemental && !(O.contrast || []).includes(supplemental)) {
        fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-contrast.json`), JSON.stringify(supplemental, null, 2), { flag: 'wx' });
        (O.contrast ??= []).push(supplemental);
        if (supplemental.status !== 'pass') finding('Supplemental contrast measurement requires review at ' + slug + ' ' + width);
      }
      if (slug === 'disclosure-landing' && [...result.results.violations, ...result.results.incomplete].some(rule => rule.id === 'aria-prohibited-attr'))
        finding('Check the source navigation label at ' + width);
      if (geometry.horizontalScroll) finding(slug + ' has horizontal overflow at ' + width);
      if (!geometry.subjects.length) finding(slug + ' has no visible subject at ' + width);
      if (geometry.subjects.some(s => s.left < -1 || s.right > width+1 || s.scrollWidth > s.clientWidth+1)) finding(slug + ' subject clips or overflows at ' + width);
      if (violations.some(v => ['serious', 'critical'].includes(v.impact))) finding(slug + ' has serious or critical axe findings at ' + width);
      if (geometry.appliedMode !== 'light') finding(slug + ' did not apply light mode');
    }
    await target.setViewport({ width: 1440, height: 1000 });
  }

  // Read the smallest actual report/project card, excluding registry filters.
  async function linkedText(surface) {
    return page.evaluate(({ surface, reportId, projectId, title }) => {
      if (surface === 'detail') return document.querySelector('#packet-release-review')?.innerText || '';
      const links = [...document.querySelectorAll('a[href]')].filter(el => el.getClientRects().length);
      const relevant = links.filter(el => {
        const url = new URL(el.href);
        return url.origin === location.origin && (surface === 'projects' ? url.pathname === '/projects/' + projectId : url.pathname === '/reports/' + reportId);
      });
      if (surface === 'my-work' && relevant.length === 0) return '';
      for (const link of relevant) {
        let node = link;
        for (let level = 0; node && level < 7 && !['MAIN', 'BODY'].includes(node.tagName); level++, node = node.parentElement) {
          const text = node.innerText;
          if ((surface === 'projects' || text.includes(title)) && /Packet current|Refresh recommended|(?:Source|Comparison) evidence unassessed|run release review on the current packet\.|open this report and regenerate the packet\.|review the unassessed source evidence\./.test(text)) return text;
        }
      }
      return relevant.map(el => el.innerText).join('\n');
    }, { surface, reportId, projectId: ids.projectId, title });
  }

  async function compare(phase, expected) {
    for (const [surface, route] of [['detail', reportRoute() + '?tab=packet'], ['reports', '/reports'], ['project', `/projects/${ids.projectId}?tab=overview`], ['projects', '/projects'], ['my-work', '/my-work']]) {
      await go(route);
      await B.settle(page, 500);
      const text = await linkedText(surface);
      let standing = null;
      try { standing = S.validateStanding({ surface, text, expected, title }); }
      catch (error) { finding(phase + ' ' + surface + ': ' + error.message); }
      O.comparisons.push({ phase, surface, expected, standing, text: scrub(text) });
      if (phase === 'changed' || ['detail', 'reports'].includes(surface)) await screen(phase + '-' + surface);
    }
    for (const [surface, route] of [['grants', '/grants'], ['operations', '/dashboard']]) {
      await go(route);
      // Grants and Dashboard may omit a report without any tracked opportunity.
      // Retain the actual content and report links, never infer parity from absence.
      const text = await page.$eval('main', el => el.innerText);
      const scoped = await linkedText(surface);
      const reportListed = scoped.includes(title);
      const comparable = reportListed && /Packet current|Refresh recommended|(?:Source|Comparison) evidence unassessed|run release review on the current packet\.|open this report and regenerate the packet\.|review the unassessed source evidence\./.test(scoped);
      let standing = null;
      if (comparable) {
        try { standing = S.validateStanding({ surface: 'projects', text: scoped, expected, title }); }
        catch (error) { finding(phase + ' ' + surface + ': ' + error.message); }
      }
      O.comparisons.push({ phase, surface, expected: comparable ? expected : 'observational', reportListed, standing, text: scrub(scoped || text), limitation: comparable ? null : reportListed ? 'Report link exists without a comparable packet standing. Manual comparison remains.' : 'No report-specific row on this synthetic workspace screen. No parity claim.' });
      if (phase === 'changed') await screen(phase + '-' + surface);
    }
  }

  async function generate(label) {
    await go(reportRoute() + '?tab=packet');
    await page.select('select[aria-label="Packet format"]', 'html');
    const body = await answer('/api/reports/' + reportId + '/generate', 'POST', async () => {
      const buttons = await page.$$('#report-controls button');
      let found = false;
      for (const button of buttons) {
        const text = await button.evaluate(el => el.innerText.trim());
        if (!/^(?:Re)?[Gg]enerate HTML packet$/.test(text)) continue;
        ensure(!await button.evaluate(el => el.disabled), 'HTML generation is disabled');
        await button.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await button.click(); found = true; break;
      }
      ensure(found, 'No visible HTML generation control');
    }, 200);
    ensure(/^[a-f0-9-]{36}$/.test(body.artifactId), 'Generation returned no artifact identity');
    O.synthetic.artifactIds = [...(O.synthetic.artifactIds || []), body.artifactId];
    O.responses.push({ kind: 'generation', phase: label, artifactId: body.artifactId, warnings: Array.isArray(body.warnings) ? body.warnings.length : null });
    await page.waitForSelector('iframe[title="Latest report artifact preview"]', { visible: true, timeout: 90000 });
    await B.settle(page, 500);
  }

  async function artifact(label, destination = O.artifacts) {
    await go(reportRoute() + '?tab=packet');
    const before = new Set(fs.readdirSync(downloads));
    const linkPath = await page.evaluate(id => [...document.querySelectorAll('a[href]')].filter(el => el.getClientRects().length && !el.target)
      .map(el => new URL(el.href)).find(url => url.origin === location.origin && new RegExp('^/api/reports/' + id + '/artifacts/[^/]+/download$').test(url.pathname))?.pathname || null, reportId);
    ensure(linkPath, 'No native same-tab artifact download link');
    assert.equal(linkPath.split('/')[5], O.synthetic.artifactIds.at(-1), 'Download link does not identify this generation');
    const responsePromise = page.waitForResponse(r => (new URL(r.url()).origin === ORIGIN && new URL(r.url()).pathname === linkPath && r.status() === 200)
      || (new URL(r.url()).origin === 'http://127.0.0.1:58591' && S.browserAllowed(r.url(), 'GET', O.synthetic) && new URL(r.url()).pathname.endsWith('/' + linkPath.split('/')[5] + '.html') && r.status() === 200), { timeout: 45000 }).then(r => ({ response: r }), error => ({ error }));
    ensure(await visibleLink(page, url => url.origin === ORIGIN && url.pathname === linkPath), 'Actual download link disappeared');
    const result = await responsePromise;
    ensure(result.response && result.response.status() === 200, 'Actual HTML download did not return 200');
    const receipt = S.downloadReceipt(result.response, linkPath, O.synthetic);
    O.responses.push({ kind: 'download', phase: label, ...receipt });
    const downloaded = await B.waitForDownload(downloads, before);
    ensure(path.dirname(path.resolve(downloaded)) === path.resolve(downloads) && downloaded.endsWith('.html'), 'Unexpected downloaded artifact path or type');
    assert.equal(path.basename(downloaded), receipt.name, 'Browser saved another attachment');
    const raw = fs.readFileSync(downloaded);
    const html = raw.toString('utf8');
    ensure(Buffer.from(html).equals(raw), 'Download is not valid UTF-8');
    const facts = S.validateHtml(html, { title, projectName: inputs.projectName });
    const target = path.join(downloads, label + '.html');
    fs.renameSync(downloaded, target);
    const isolated = await ctx.browser.createBrowserContext();
    const rendered = await isolated.newPage();
    try {
      // Render the actual downloaded bytes in a separate document, with script
      // execution disabled. No product response is mocked or replaced.
      await rendered.setOfflineMode(true);
      await rendered.setJavaScriptEnabled(false);
      await rendered.setContent(html, { waitUntil: 'domcontentloaded', timeout: 30000 });
      const text = await rendered.$eval('body', el => el.innerText);
      ensure(text.includes(title) && text.includes(inputs.projectName) && text.includes(inputs.projectSummary), 'Rendered download lost report or project content');
      ensure(/evidence|provenance|caveat/i.test(text), 'Rendered download lacks evidence context');
      destination.push({ phase: label, artifactId: linkPath.split('/')[5], file: path.relative(out, target), sha256: crypto.createHash('sha256').update(html).digest('hex'), ...facts, rendered: true });
      fs.writeFileSync(path.join(out, 'pages', label + '-artifact-text.txt'), scrub(text), { flag: 'wx' });
      // Keep the attachment offline in an empty context. Only enable the
      // scanner's timers after the script-free DOM and text have been read.
      const safe = await rendered.evaluate(() => {
        if (location.href !== 'about:blank' || document.scripts.length ||
            document.querySelector('iframe,object,embed,form,link,meta[http-equiv],base,template')) return false;
        return [...document.querySelectorAll('*')].every(el =>
          [...el.attributes].every(a => !/^on/i.test(a.name) &&
            (!/^(?:href|xlink:href|src|srcdoc)$/i.test(a.name) || (el.tagName === 'A' && a.name === 'href' && !/^javascript:/i.test(el.protocol)))));
      });
      ensure(safe, 'Unsafe attachment DOM');
      await rendered.setJavaScriptEnabled(true);
      ensure(await rendered.$eval('body', el => el.innerText) === text, 'Inspection altered the downloaded text');
      destination.at(-1).offlineScan = true;
      await screen(label + '-actual-html', rendered, 'body');
    } finally { await isolated.close(); }
  }

  if (ctx.checkSample) await step('public-and-help-limitations', async () => {
    // The new context gets the same request, console and dialog guards, without the owner's session.
    const guest = await ctx.browser.createBrowserContext();
    try {
      const tab = await guest.newPage();
      const response = await tab.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded' });
      assert.equal(response.status(), 200);
      assert.equal(tab.url(), ORIGIN + '/');
      await tab.waitForSelector('footer a[href="/legal"]', { visible: true });
      await screen('disclosure-landing', tab, '#main-content');
      const legal = await tab.$('footer a[href="/legal"]');
      await legal.evaluate(el => el.scrollIntoView({ block: 'center' }));
      await legal.click();
      await tab.waitForFunction(() => location.pathname === '/legal' && document.querySelector('#main-content')?.innerText.includes('Nevada County'));
      assert.equal(tab.url(), ORIGIN + '/legal');
      await screen('disclosure-legal', tab, '#main-content');
    } finally { await guest.close(); }
    await go('/dashboard');
    await go('/help');
    const article = await page.waitForSelector('#screening-grade', { visible: true });
    await article.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await screen('disclosure-help', page, '#screening-grade');
  });
  await step('report-guided-create', async () => {
    await go('/reports');
    await page.click('[data-testid="report-creator-open"]');
    await page.waitForSelector('#report-creator-projectId', { visible: true });
    assert.deepEqual(await page.select('#report-creator-projectId', ids.projectId), [ids.projectId]);
    await B.clickText(page, 'dialog[open] button', 'Next', { exact: true });
    await page.waitForSelector('#report-creator-reportType', { visible: true });
    await page.select('#report-creator-reportType', 'project_status');
    await B.typeInto(await page.$('#report-creator-title'), title);
    await B.typeInto(await page.$('#report-creator-summary'), 'Private synthetic packet. No model, safety or funding conclusion is established.');
    await B.clickText(page, 'dialog[open] button', 'Next', { exact: true });
    await page.waitForSelector('#report-creator-modelingCountyRunId', { visible: true });
    await page.select('#report-creator-modelingCountyRunId', '');
    await screen('guided-evidence', page, 'dialog[open]');
    const body = await answer('/api/reports', 'POST', () => B.clickText(page, 'dialog[open] button', 'Create report', { exact: true }), 201);
    ensure(/^[a-f0-9-]{36}$/.test(body.reportId), 'Create report did not return its identifier');
    reportId = body.reportId; O.synthetic.reportId = reportId;
    await page.waitForFunction(id => location.pathname === '/reports/' + id, { timeout: 45000 }, reportId);
  });
  await step('generate-initial-html', () => generate('initial'));
  await step('download-and-render-initial-html', () => artifact('initial'));
  await step('initial-status-comparison', () => compare('initial', 'current'));
  await step('change-source-through-project-controls', async () => {
    await go(`/projects/${ids.projectId}?tab=overview`);
    await clickJurisdiction(page, 'Edit jurisdiction context', ctx.checkpoint);
    await page.waitForSelector('#project-jurisdiction fieldset:not(:disabled)', { visible: true, timeout: 20000 });
    const route = '/api/projects/' + ids.projectId;
    const observer = await bounded('project observer', () => page.evaluateHandle(observeJurisdictionSave, route));
    try {
      const changed = await answer(route, 'PATCH',
        () => clickJurisdiction(page, 'Clear to unresolved', ctx.checkpoint), 200, observer);
      validateSavedJurisdiction(changed, ids.projectId);
    } finally {
      await bounded('release observer', () => observer.evaluate(handle => handle.restore()));
      await observer.dispose();
    }
    ctx.checkpoint('Jurisdiction response verified');
    await page.waitForFunction(() => document.querySelector('#project-jurisdiction')?.innerText.includes('Jurisdiction explicitly unresolved.'), { timeout: 45000 });
    await screen('project-source-now-unresolved', page, '#project-jurisdiction');
  });
  await step('changed-source-status-comparison', () => compare('changed', 'stale'));
  await step('regenerate-from-unresolved-source', () => generate('regenerated'));
  await step('download-and-render-regenerated-html', () => artifact('regenerated'));
  await step('regenerated-status-comparison', () => compare('regenerated', 'current'));
  ensure(O.artifacts.length === 2 && O.artifacts[0].artifactId !== O.artifacts[1].artifactId, 'Regeneration did not retain distinct artifact history');
  ensure(O.artifacts[0].sha256 !== O.artifacts[1].sha256, 'Changed-source packet bytes did not change');
  await step('phone-visible-navigation', async () => {
    await page.setViewport({ width: 390, height: 900 });
    await go('/reports');
    await go(reportRoute() + '?tab=packet');
    await go('/my-work');
    await page.setViewport({ width: 1440, height: 1000 });
  });
  if (ctx.review) await require('./review-history.cjs').exercise(ctx,generate,artifact);
  O.limitations.push('Jurisdiction is cleared only on the newly created synthetic project. It remains unresolved. No real legal applicability or adoption decision is made.', 'Light appearance only. Axe, geometry and rendered text do not establish complete accessibility, screen-reader use or visual quality.', 'Supplemental contrast samples plain text at centered real-panel positions only. It preserves axe incomplete classifications. Unsupported compositing, missing targets or unstable pixels remain missing; it does not cover screen readers, other themes or every scroll position. Occlusion uses a 3 px grid within each non-space character range; sub-grid covers can be missed. Background minima include each whole character rectangle, conservatively including whitespace. No screenshot bytes are retained by the supplement.', 'My Work lists stale reports, not current or unassessed reports. Absence there is tested as queue behavior, not evidence readiness.', 'Grants and Operations are observations where no report-specific row exists. No missing row establishes parity.', 'Browser and Node boundaries do not govern application-server egress. The lead owns the isolated service configuration.');
}

module.exports = { navigate, report, visibleLink, bounded, buttonClear, jurisdictionButton, validateSavedJurisdiction, clickJurisdiction, observeJurisdictionSave, readDisclosure, sourceNavigation };
