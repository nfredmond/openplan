'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const S = require('./safeguards.cjs');
const ORIGIN = 'http://localhost:3590';
const ensure = (value, label) => assert.ok(value, label);

// Read the product's live native dialog before any program fields are used.
async function requireProgramDialog(page) {
  await page.waitForFunction(() => {
    const dialog = document.querySelector('dialog[open][data-testid="guided-flow-create-program"]');
    return dialog?.matches(':modal');
  }, { timeout: 20000 });
  const state = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('dialog[open]')];
    const dialog = nodes[0];
    return { count: nodes.length, tag: dialog?.tagName, modal: dialog?.matches(':modal'), testId: dialog?.dataset.testid };
  });
  S.validateProgramDialog(state);
}

// Measure normal geometry before unrolling the native sheet for full reading.
async function scanTarget(target, options, selector, diagnostics) {
  const { width } = options;
  const modal = selector === 'dialog[open]';
  if (modal) {
    await requireProgramDialog(target);
    await target.evaluate(() => {
      const nodes = document.querySelectorAll('dialog[open]');
      if (nodes.length !== 1 || !nodes[0].matches(':modal'))
        throw Error('Expected the program creator as the sole open modal');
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
    if (wanted.pathname.startsWith('/programs/')) {
      const parts = wanted.pathname.split('/').filter(Boolean);
      await navigate({ page, route: parts.length > 2 ? '/programs/' + parts[1] : '/programs', ids, B, observations });
    }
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


function createScreen({page, B, observations: O, out, axeSource, scrub}) {
  const finding = issue => O.findings.push({ issue });
  async function screen(label, target = page, selector = 'main') {
    // Rule codes and claim references contain underscores and capitals.
    assert.match(label, /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
    const slug = label.toLowerCase().replaceAll('_', '-');
    for (const width of [1440, 390]) {
      await target.setViewport({ width, height: 900 });
      await target.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
      await B.settle(target, 300);
      let reviewVisible;
      if (label.startsWith('decision-')) {
        const regions = await target.$$('article [role="region"][id^="claim-confirmation-"]');
        assert.equal(regions.length,1,'Expected one active confirmation');
        await regions[0].evaluate(el => el.scrollIntoView({ block:'center', inline:'nearest', behavior:'instant' }));
        await B.settle(target,180);
        reviewVisible = await regions[0].evaluate(el => {
          const visible = node => {
            if (!node || !el.contains(node) || !node.checkVisibility({visibilityProperty:true,opacityProperty:true})) return false;
            const r = node.getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth &&
              node.contains(document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2));
          };
          const buttons = [...el.querySelectorAll('button')];
          return visible(document.getElementById(el.getAttribute('aria-labelledby'))) &&
            visible(document.getElementById(el.getAttribute('aria-describedby'))) && buttons.length === 2 && buttons.every(visible);
        });
        assert.ok(reviewVisible,'Confirmation summary or buttons obscured');
      }
      const geometry = await target.evaluate(sel => {
        window.__recipientLayout = [...document.querySelectorAll('*')].map(el => ({ el, style: el.getAttribute('style'), x: el.scrollLeft, y: el.scrollTop }));
        window.__recipientWindowScroll = [scrollX, scrollY];
        const nodes = [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length);
        return { width: innerWidth, height: innerHeight, horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          appliedMode: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          subjects: nodes.map(el => { const r = el.getBoundingClientRect(); return { tag: el.tagName, left: r.left, right: r.right, top: r.top, bottom: r.bottom, clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }; }) };
      }, selector);
      await target.screenshot({ path: path.join(out, 'screens', `${slug}-${width}-normal.png`), fullPage: false });
      let result;
      const scan = [];
      try {
        const measured = await scanTarget(target, { width }, selector, scan);
        result = await B.readWholeScreen(measured, { width, height: 900, axeSource, tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], screenshotPath: path.join(out, 'screens', `${slug}-${width}-unrolled.png`), restoreLayout: true, captureViewport: true });
      } finally {
        fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-bounds.json`), JSON.stringify(scan, null, 2), { flag: 'wx' });
        // Restore scroll as well as every pre-existing inline style.
        await target.evaluate(() => {
          for (const { el, style, x, y } of window.__recipientLayout || []) {
            if (!el.isConnected) continue;
            if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style);
            el.scrollLeft = x; el.scrollTop = y;
          }
          if (window.__recipientWindowScroll) scrollTo(...window.__recipientWindowScroll);
        });
      }
      const restored = await target.evaluate(() => {
        const rows = (window.__recipientLayout || []).filter(row => row.el.isConnected);
        const value = { width: innerWidth, height: innerHeight, horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
          stylesRestored: rows.every(({ el, style }) => el.getAttribute('style') === style),
          scrollRestored: rows.every(({ el, x, y }) => Math.abs(el.scrollLeft-x) <= 1 && Math.abs(el.scrollTop-y) <= 1) && Math.abs(scrollX-window.__recipientWindowScroll[0]) <= 1 && Math.abs(scrollY-window.__recipientWindowScroll[1]) <= 1 };
        delete window.__recipientLayout; delete window.__recipientWindowScroll;
        return value;
      });
      S.validateGeometry(geometry, restored);
      const violations = result.results.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.map(n => ({ target: n.target, failureSummary: n.failureSummary })) }));
      const row = { screen: slug, width, reviewVisible, geometryBeforeUnroll: geometry, restored, unrolledForAxe: true, axeEngine: result.results.testEngine, violations, incompleteRules: result.results.incomplete.map(r => r.id) };
      O.screens.push(row);
      fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-axe.json`), scrub(JSON.stringify(result.results, null, 2)), { flag: 'wx' });
      if (geometry.horizontalScroll) finding(slug + ' has horizontal overflow at ' + width);
      if (!geometry.subjects.length) finding(slug + ' has no visible subject at ' + width);
      if (geometry.subjects.some(s => s.left < -1 || s.right > width+1 || s.scrollWidth > s.clientWidth+1)) finding(slug + ' subject clips or overflows at ' + width);
      if (violations.some(v => ['serious', 'critical'].includes(v.impact))) finding(slug + ' has serious or critical axe findings at ' + width);
      if (geometry.appliedMode !== 'light') finding(slug + ' did not apply light mode');
    }
    await target.setViewport({ width: 1440, height: 1000 });
  }


  return screen;
}
module.exports = { navigate, createScreen, requireProgramDialog };
