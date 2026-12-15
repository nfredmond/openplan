"use strict";
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const NAV = 'nav[aria-label="On this overview"]';
const LINKS = Object.freeze([
  ['project-governance', 'Review decisions'],
  ['project-reporting', 'Reports'],
  ['project-spine-crosslinks', 'Linked work'],
  ['project-spine-readiness', 'Changes since the last packet'],
  ['project-identity', 'Project details'],
]);
const ORIGIN = 'http://localhost:3590';

// This probe returns booleans and geometry, never page text or markup.
function visualProbe({ id, holdText, heading, kind = 'section', selector }) {
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim();
  const root = document.getElementById(id);
  const visible = el => !!el && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
    [...(function* () { for (let p = el; p; p = p.parentElement) yield p; })()]
      .every(p => Number(getComputedStyle(p).opacity) > 0) && el.getClientRects().length > 0;
  const box = el => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const clearAt = (el, x, y) => {
    const hit = document.elementFromPoint(x, y);
    return !!hit && (hit === el || el.contains(hit));
  };
  const glyphs = el => {
    const rows = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (text.parentElement.closest('.sr-only,[aria-hidden="true"]')) continue;
      for (let i = 0; i < text.length; i++) {
        if (!text.data[i].trim()) continue;
        const range = document.createRange();
        range.setStart(text, i); range.setEnd(text, i + 1);
        for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) rows.push(r);
      }
    }
    return rows;
  };
  const textState = el => {
    if (!visible(el)) return { visible: false, fits: false, clear: false, characters: 0 };
    const rects = glyphs(el);
    let fits = rects.length > 0, clear = fits;
    for (const r of rects) {
      if (r.left < -1 || r.right > innerWidth + 1 || r.top < 0 || r.bottom > innerHeight) fits = false;
      for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
        const css = getComputedStyle(p), pr = p.getBoundingClientRect();
        if (/(hidden|clip|scroll|auto)/.test(css.overflowX) &&
            (r.left < pr.left + p.clientLeft - 1 || r.right > pr.left + p.clientLeft + p.clientWidth + 1)) fits = false;
        if (/(hidden|clip|scroll|auto)/.test(css.overflowY) &&
            (r.top < pr.top + p.clientTop - 1 || r.bottom > pr.top + p.clientTop + p.clientHeight + 1)) fits = false;
      }
      if (!clearAt(el, (r.left + r.right) / 2, (r.top + r.bottom) / 2)) clear = false;
    }
    const css = getComputedStyle(el);
    if (css.color === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(css.color)) clear = false;
    return { visible: true, fits, clear, characters: rects.length };
  };
  const errors = [];
  if (!root || document.querySelectorAll('#' + CSS.escape(id)).length !== 1) return { errors: ['target-missing'] };
  if (kind === 'hold') {
    const reasons = [...root.querySelectorAll('.module-record-summary')].filter(el => normalize(el.textContent) === normalize(holdText));
    if (reasons.length !== 1) return { errors: ['hold-missing'], count: reasons.length };
    const reason = reasons[0];
    const state = textState(reason);
    const outsideDetails = !reason.closest('details');
    const row = reason.closest('section[id^="project-review-gate-"]');
    const holdBadge = !!row && [...row.querySelectorAll('span')].some(el => normalize(el.textContent) === 'Hold' && visible(el));
    if (!outsideDetails) errors.push('hold-in-details');
    if (!state.visible) errors.push('hold-hidden');
    else if (!state.fits || !state.clear) errors.push('hold-not-readable');
    if (!holdBadge) errors.push('hold-state-missing');
    return { errors, count: reasons.length, outsideDetails, holdBadge, text: state, rect: box(reason) };
  }
  if (kind === 'control') {
    const el = root.querySelector(selector);
    const state = el ? textState(el) : { visible: false, fits: false, clear: false, characters: 0 };
    if (!el) errors.push('control-missing');
    else {
      if (document.activeElement !== el) errors.push('control-focus');
      if (!state.visible || !state.fits || !state.clear) errors.push('control-not-readable');
    }
    let content = null;
    if (el?.tagName === 'SUMMARY' && el.parentElement.open) {
      const firstParagraph = el.parentElement.querySelector(':scope > div > p, :scope > p');
      content = firstParagraph ? textState(firstParagraph) : { visible: false, fits: false, clear: false, characters: 0 };
      if (!content.visible || !content.fits || !content.clear) errors.push('disclosure-content-not-readable');
    }
    return { errors, text: state, content };
  }
  if (document.activeElement !== root) errors.push('target-focus');
  if (!visible(root)) errors.push('target-hidden');
  const r = box(root);
  const topClear = r.top >= 0 && r.top + 5 < innerHeight && r.left >= -1 && r.right <= innerWidth + 1 &&
    [r.left + Math.min(8, r.width / 4), (r.left + r.right) / 2, r.right - Math.min(8, r.width / 4)]
      .every(x => clearAt(root, x, r.top + Math.min(4, r.height / 2)));
  if (!topClear) errors.push('target-top-obscured');
  // Project details starts with jurisdiction context, before its identity h2.
  const title = root.querySelector('h2,h3');
  const state = title ? textState(title) : { visible: false, fits: false, clear: false, characters: 0 };
  if (!title || (heading && normalize(title.textContent) !== normalize(heading))) errors.push('heading-missing');
  else if (!state.visible) errors.push('heading-hidden');
  else if (!state.fits) errors.push('heading-clipped');
  else if (!state.clear) errors.push('heading-obscured');
  return { errors, focused: document.activeElement === root, topClear, rect: r, heading: state };
}

// Mutations live in a remote closure and have an exact restoration path.
function installControl({ type, holdText }) {
  const root = document.getElementById('project-governance');
  const heading = root?.querySelector('#project-review-heading');
  if (!root || !heading) throw Error('control-scope');
  const before = root.outerHTML;
  const focus = document.activeElement;
  const scroll = [...document.querySelectorAll('*')].filter(el => el.scrollLeft || el.scrollTop)
    .map(el => [el, el.scrollLeft, el.scrollTop]);
  const windowScroll = [scrollX, scrollY];
  const style = heading.getAttribute('style');
  const attribute = heading.getAttribute('data-review-nav-control');
  let overlay = null, removed = null, parent = null, next = null;
  if (type === 'harmless') heading.setAttribute('data-review-nav-control', 'presentation-only');
  else if (type === 'focus') root.blur();
  else if (type === 'hidden') heading.setAttribute('style', (style || '') + ';visibility:hidden!important;');
  else if (type === 'obscured') {
    const r = heading.getBoundingClientRect();
    overlay = document.createElement('div');
    overlay.setAttribute('data-review-nav-negative-overlay', 'true');
    Object.assign(overlay.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px',
      width: r.width + 'px', height: r.height + 'px', background: 'black', pointerEvents: 'auto', zIndex: '2147483647' });
    document.body.appendChild(overlay);
  } else if (type === 'missing-hold') {
    const matches = [...root.querySelectorAll('.module-record-summary')].filter(el =>
      el.textContent.replace(/\s+/g, ' ').trim() === holdText.replace(/\s+/g, ' ').trim());
    if (matches.length !== 1) throw Error('control-hold-scope');
    removed = matches[0]; parent = removed.parentNode; next = removed.nextSibling;
    removed.remove();
  } else throw Error('control-type');
  return {
    async restore() {
      if (style === null) heading.removeAttribute('style'); else heading.setAttribute('style', style);
      if (attribute === null) heading.removeAttribute('data-review-nav-control'); else heading.setAttribute('data-review-nav-control', attribute);
      if (overlay) overlay.remove();
      if (removed) parent.insertBefore(removed, next);
      if (focus?.isConnected) focus.focus({ preventScroll: true });
      for (const [el, x, y] of scroll) { el.scrollLeft = x; el.scrollTop = y; }
      window.scrollTo({ left: windowScroll[0], top: windowScroll[1], behavior: 'instant' });
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      return {
        connected: root.isConnected && heading.isConnected,
        sameMarkup: root.outerHTML === before,
        headingAttrs: heading.getAttribute('style') === style && heading.getAttribute('data-review-nav-control') === attribute,
        sameFocus: document.activeElement === focus,
        clearOverlay: !document.querySelector('[data-review-nav-negative-overlay]'),
        scroll: scroll.every(([el, x, y]) => Math.abs(el.scrollLeft - x) <= 1 && Math.abs(el.scrollTop - y) <= 1),
        window: Math.abs(scrollX - windowScroll[0]) <= 1 && Math.abs(scrollY - windowScroll[1]) <= 1,
      };
    },
  };
}

// The caller owns build custody, fixture preparation, original guards and health.
async function inspect(ctx) {
  const { page, B, go, step, checkpoint, observations: inherited, out, ids, axeSource } = ctx;
  const report = { schema: 'private.review-nav.v1', acceptanceClaim: false, status: 'running',
    startedAt: new Date().toISOString(), pins: null, combinations: [], controls: [], screens: [], failures: [],
    limitations: [
      'Scripted agent-run loopback regression on one disposable synthetic project only.',
      'Supplied pins are checked against inherited identities; lead proves source, running build, fixture history and health separately.',
      'One source disclosure and the held gate evidence disclosure per combination; other disclosures are not exercised.',
      'Axe scans changed sections in their real layout; incomplete rules remain incomplete.',
      'Character-center hit tests can miss sub-character occlusion; computed styles do not prove pixel contrast or visual quality.',
      'No screen reader, permission, write workflow, concurrency, hosted or scientific acceptance evidence.',
      'Lead independently inspects every saved image and reviews inherited console, page errors and request findings.',
    ] };
  let stage = 'preflight', original = null, pending = null;
  const fail = code => {
    report.failures.push({ stage, operation: report.operation || null, code });
    const error = Error(code); error.reviewNavCode = code; throw error;
  };
  const need = (condition, code) => { if (!condition) fail(code); };
  const rememberFailure = code => report.failures.push({ stage, operation: report.operation || null, code });
  const inspectErrors = (value, label) => {
    for (const code of value.errors) report.failures.push({ stage, code, target: label });
  };
  const inheritedCounts = () => ({ console: inherited?.console?.length ?? null,
    httpErrors: inherited?.httpErrors?.length ?? null, blockedRequests: inherited?.blockedRequests?.length ?? null,
    originalConsoleErrors: ctx.consoleErrors?.length ?? null });
  report.inheritedBefore = inheritedCounts();
  const targetFile = path.join(out, 'pages', 'review-nav.json');
  // Never overwrite an earlier attempt or save unfiltered exceptions or DOM.
  need(path.isAbsolute(out) && fs.statSync(out).isDirectory(), 'output-directory');
  fs.mkdirSync(path.join(out, 'pages'), { recursive: true });
  need(!fs.existsSync(targetFile), 'output-already-exists');
  const fd = fs.openSync(targetFile, 'wx', 0o600);
  const save = () => {
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, JSON.stringify(report, null, 2) + '\n', 0, 'utf8');
  };
  const check = async (args, label) => {
    const value = await page.evaluate(visualProbe, args);
    inspectErrors(value, label);
    return value;
  };
  async function appearance(width, height, mode) {
    const state = await page.evaluate(() => ({ width: innerWidth, height: innerHeight,
      dark: document.documentElement.classList.contains('dark'), light: document.documentElement.classList.contains('light'),
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
      mediaDark: matchMedia('(prefers-color-scheme: dark)').matches,
      stored: localStorage.getItem('theme'), palette: document.documentElement.getAttribute('data-palette'),
      corners: document.documentElement.getAttribute('data-corners'),
      paletteStored: localStorage.getItem('theme-palette'), cornersStored: localStorage.getItem('theme-corners'),
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > innerWidth + 1,
      reviewColor: getComputedStyle(document.querySelector('#project-governance')).color,
      reviewBackground: getComputedStyle(document.querySelector('#project-governance')).backgroundColor,
    }));
    need(new URL(page.url()).origin === ORIGIN && new URL(page.url()).pathname === '/projects/' + ids.projectId, 'navigation-scope');
    need(state.width === width && state.height === height && page.viewport().width === width, 'viewport-mismatch');
    need(state.dark === (mode === 'dark') && state.light === (mode === 'light') &&
      state.mediaDark === (mode === 'dark') && state.colorScheme === mode, 'appearance-mismatch');
    need(state.stored === original.stored && state.palette === original.palette && state.corners === original.corners &&
      state.paletteStored === original.paletteStored && state.cornersStored === original.cornersStored, 'appearance-preference-changed');
    if (state.overflow) rememberFailure('horizontal-overflow');
    return { width: state.width, height: state.height, mode, matched: true, overflow: state.overflow,
      reviewColor: state.reviewColor, reviewBackground: state.reviewBackground };
  }
  async function screen(combo, slug) {
    report.operation = 'screen-' + slug;
    await appearance(combo.width, combo.height, combo.mode);
    const relative = 'screens/review-nav-' + combo.width + '-' + combo.mode + '-' + slug + '.png';
    const file = path.join(out, relative);
    need(!fs.existsSync(file), 'screen-already-exists');
    const bytes = await page.screenshot({ path: file, fullPage: false });
    report.screens.push({ file: relative, sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      width: combo.width, height: combo.height, mode: combo.mode, state: slug, controlsApplied: false });
    save();
  }
  async function axe(combo, state) {
    report.operation = 'axe-' + state;
    if (!await page.evaluate(() => typeof window.axe?.run === 'function')) await page.evaluate(axeSource);
    const result = await page.evaluate(async nav => {
      const result = await window.axe.run({ include: [[nav], ['#project-governance'], ['#project-reporting'],
        ['#project-spine-crosslinks'], ['#project-identity']] },
      { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
      const summary = rule => ({ id: /^[a-z0-9-]+$/.test(rule.id) ? rule.id : 'omitted-rule',
        impact: ['minor', 'moderate', 'serious', 'critical'].includes(rule.impact) ? rule.impact : null,
        nodes: rule.nodes.length });
      return { violations: result.violations.map(summary), incompleteRules: result.incomplete.map(summary),
        engine: { name: result.testEngine.name, version: result.testEngine.version }, passes: result.passes.length };
    }, NAV);
    combo.axe.push({ state, ...result });
    if (result.violations.length) rememberFailure('axe-violations');
    save();
  }
  async function activate(id, label) {
    report.operation = 'activate-' + id;
    const selector = NAV + ' a[href="#' + id + '"]';
    const link = await page.$(selector);
    need(link, 'overview-link-missing');
    try {
      need(await link.evaluate(el => el.tabIndex === 0 && el.tagName === 'A' && !el.target), 'overview-link-not-native');
      await link.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      await link.focus();
      // Focus setup is limited to the link. Return via actual tab traversal,
      // then let Enter alone set the hash, scroll position and target focus.
      await page.keyboard.down('Shift');
      try { await page.keyboard.press('Tab'); } finally { await page.keyboard.up('Shift'); }
      need(!await link.evaluate(el => document.activeElement === el), 'keyboard-tab-did-not-leave-link');
      await page.keyboard.press('Tab');
      need(await link.evaluate(el => document.activeElement === el), 'keyboard-link-unreachable');
      const state = await link.evaluate(el => {
        const r = el.getBoundingClientRect(), hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        return el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && r.left >= 0 &&
          r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && el.contains(hit);
      });
      need(state, 'overview-link-obscured');
      await page.keyboard.press('Enter');
      await page.waitForFunction(wanted => location.hash === '#' + wanted, { timeout: 10000 }, id);
      await B.settle(page, 750);
      return await check({ id, heading: id === 'project-governance' ? ctx.reviewPins.heading : undefined }, label);
    } finally { await link.dispose(); }
  }

  async function statusSpacing(width) {
    const facts = await page.$eval('#project-spine-readiness', (root, width) => {
      const badges = [...root.querySelectorAll('[data-slot="badge"]')];
      const target = badges.find(el => el.textContent.trim() === 'Missing/not linked');
      if (badges.length !== 6 || !target) return { count: badges.length, target: !!target };
      const measure = () => [...root.querySelectorAll('[data-slot="badge"]')].map(badge => {
        const row = badge.parentElement.parentElement;
        const [name, column, explanation] = row.children;
        const bounds = el => el.getBoundingClientRect();
        const b = bounds(badge), c = bounds(column), n = bounds(name), e = bounds(explanation);
        const head = row.parentElement.previousElementSibling;
        const range = document.createRange();
        range.selectNodeContents(badge);
        const fragments = [...range.getClientRects()].filter(r => r.width>0);
        const wide = width===1440;
        return {
          name: n.width>0 && name.scrollWidth<=name.clientWidth+1,
          readable: fragments.length>0 && fragments.every(t => t.left>=b.left-1 && t.right<=b.right+1 &&
            t.top>=b.top-1 && t.bottom<=b.bottom+1) && badge.checkVisibility({visibilityProperty:true,opacityProperty:true}),
          contained: b.left>=c.left-1 && b.right<=c.right+1 && b.left>=0 && b.right<=innerWidth &&
            explanation.scrollWidth<=explanation.clientWidth+1 && row.scrollWidth<=row.clientWidth+1,
          aligned: !wide || [n,c,e].every((box,i) => Math.abs(box.left-bounds(head.children[i]).left)<1),
          before: +(b.left-n.right).toFixed(2),
          after: +((wide ? e.left-b.right : e.top-Math.max(b.bottom,n.bottom))).toFixed(2),
        };
      });
      const ok = rows => rows.every(r=>r.name && r.readable && r.contained && r.aligned && r.before>=5 && r.after>=5);
      const base = measure(), markup = root.outerHTML, focused = document.activeElement;
      // Keep the original badge and all of its attributes intact during the controls.
      const changed = (name,value) => {
        const sample = target.cloneNode(true);
        sample.style.setProperty(name,value,'important');
        if (name==='height') {
          sample.style.setProperty('min-height','0','important');
          sample.style.setProperty('overflow','hidden','important');
        }
        target.replaceWith(sample);
        try { return measure(); }
        finally { sample.replaceWith(target); }
      };
      const safe = changed('outline-offset','3px');
      const overlap = changed('transform',width===1440?'translateX(85px)':'translateY(85px)');
      const clip = changed('height','2px');
      const check = {sameMarkup:markup===root.outerHTML,
        sameFocus:document.activeElement===focused, sameRows:JSON.stringify(base)===JSON.stringify(measure()),
        sameNodes:badges.every((badge,i)=>badge===root.querySelectorAll('[data-slot="badge"]')[i])};
      return {rows:base, count:base.length, longLabel:true, valid:ok(base), harmless:ok(safe), check,
        overlap:!ok(overlap) && overlap.some(r=>r.after<0),
        clip:!ok(clip) && clip.some(r=>!r.readable),
        restored:Object.values(check).every(Boolean)};
    },width);
    return facts;
  }

  async function controls(combo, kind) {
    const isHold = kind === 'hold';
    const args = { id: 'project-governance', heading: ctx.reviewPins.heading, holdText: ctx.reviewPins.holdText,
      kind: isHold ? 'hold' : 'section' };
    const baseline = await page.evaluate(visualProbe, args);
    need(!baseline.errors.length, 'control-baseline-failed');
    const cases = isHold ? [['harmless', null], ['missing-hold', 'hold-missing']] :
      [['harmless', null], ['focus', 'target-focus'], ['hidden', 'heading-hidden'], ['obscured', 'heading-obscured']];
    for (const [type, expected] of cases) {
      report.operation = 'control-' + kind + '-' + type;
      let handle = null;
      const row = { width: combo.width, mode: combo.mode, kind, type, expectedRejection: expected, detected: false, restored: false };
      report.controls.push(row);
      try {
        handle = await page.evaluateHandle(installControl, { type, holdText: ctx.reviewPins.holdText });
        const changed = await page.evaluate(visualProbe, args);
        row.observedRejections = changed.errors;
        row.detected = expected === null ? changed.errors.length === 0 : changed.errors.length === 1 && changed.errors[0] === expected;
        if (!row.detected) rememberFailure('control-not-specific');
      } finally {
        if (handle) {
          row.after = await handle.evaluate(control => control.restore());
          row.restored = Object.keys(row.after).length === 7 && Object.values(row.after).every(v => v === true);
          await handle.dispose();
          need(row.restored, 'control-restoration-failed');
        }
      }
      need(!(await page.evaluate(visualProbe, args)).errors.length, 'control-postcondition-failed');
      save();
    }
  }
  async function holdReason(combo) {
    report.operation = 'held-reason';
    const handle = await page.evaluateHandle(text => {
      const matches = [...document.querySelectorAll('#project-governance .module-record-summary')].filter(el =>
        el.textContent.replace(/\s+/g, ' ').trim() === text.replace(/\s+/g, ' ').trim());
      return matches.length === 1 ? matches[0] : null;
    }, ctx.reviewPins.holdText);
    const element = handle.asElement();
    try {
      if (!element) {
        combo.hold = await check({ id: 'project-governance', kind: 'hold', holdText: ctx.reviewPins.holdText }, 'held-reason');
        return null;
      }
      await element.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      await B.settle(page, 150);
      combo.hold = await check({ id: 'project-governance', kind: 'hold', holdText: ctx.reviewPins.holdText }, 'held-reason');
      const gateId = await element.evaluate(el => el.closest('section[id^="project-review-gate-"]')?.id || null);
      need(gateId && /^project-review-gate-[A-Za-z0-9_%.-]+$/.test(gateId), 'held-gate-identity');
      const closed = await element.evaluate(el => [...el.closest('section').querySelectorAll('details')].every(d => !d.open));
      need(closed, 'held-reason-baseline-expanded');
      if (!combo.hold.errors.length) await controls(combo, 'hold');
      await screen(combo, 'held-reason-collapsed');
      return gateId;
    } finally { await handle.dispose(); }
  }
  async function disclosure(combo, rootId, selector, slug, gate = false) {
    report.operation = 'disclosure-' + slug;
    const element = await page.$('#' + rootId + ' ' + selector);
    need(element, 'disclosure-missing');
    const state = async () => element.evaluate(el => {
      const d = el.parentElement;
      return { native: el.tagName === 'SUMMARY' && d.tagName === 'DETAILS' && d.firstElementChild === el,
        open: d.open, children: [...d.children].filter(n => n !== el).length,
        label: el.innerText.replace(/\s+/g, ' ').trim() };
    });
    const before = await state();
    try {
      need(before.native && !before.open && before.children > 0, 'disclosure-baseline');
      need(gate ? /^Gate \d+ evidence\s*[\u00b7-]/.test(before.label) :
        /^(Evidence visible|No evidence yet|Read failed|Setup needed)(?:\s|$)/.test(before.label), 'disclosure-label');
      await element.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
      await element.focus();
      const probeArgs = { id: rootId, kind: 'control', selector };
      const focused = await check(probeArgs, slug);
      need(!focused.errors.length, 'disclosure-unusable');
      await page.keyboard.press('Enter');
      await page.waitForFunction(el => el.parentElement.open, { timeout: 5000 }, element);
      await B.settle(page, 150);
      const content = await element.evaluate(el => {
        const nodes = [...el.parentElement.children].filter(n => n !== el);
        const text = nodes.map(n => n.innerText).join(' ').replace(/\s+/g, ' ').trim();
        return { nonempty: text.length > 0, visible: nodes.some(n => n.checkVisibility({ visibilityProperty: true, opacityProperty: true })),
          templateCaveat: text.includes('This preview does not establish that evidence has been submitted or accepted.') };
      });
      need(content.nonempty && content.visible && (!gate || content.templateCaveat), 'disclosure-content');
      await check(probeArgs, slug);
      await screen(combo, slug + '-open');
      await axe(combo, slug + '-open');
      need(await element.evaluate(el => document.activeElement === el), 'disclosure-lost-focus');
      await page.keyboard.press('Space');
      await page.waitForFunction(el => !el.parentElement.open, { timeout: 5000 }, element);
      const closed = await element.evaluate(el => [...el.parentElement.children].filter(n => n !== el)
        .every(n => !n.checkVisibility({ visibilityProperty: true, opacityProperty: true })));
      need(closed, 'disclosure-content-remains-visible');
      await check(probeArgs, slug);
      await screen(combo, slug + '-closed');
      combo.disclosures.push({ kind: slug, native: true, enterOpened: true, spaceClosed: true,
        contentNonempty: content.nonempty, caveatPresent: gate ? content.templateCaveat : null, focusRetained: true });
    } finally {
      // Restore only through the same native keyboard control, even on failure.
      if ((await state()).open !== before.open) {
        await element.focus(); await page.keyboard.press('Enter');
        need((await state()).open === before.open, 'disclosure-restoration-failed');
      }
      await element.dispose();
    }
  }
  try {
    save();
    const pins = ctx.reviewPins;
    need(pins && Object.isFrozen(pins) && /^[a-f0-9]{40}$/.test(pins.app) && /^[a-f0-9]{40}$/.test(pins.operator), 'review-pins');
    need(/^[a-f0-9-]{36}$/.test(pins.projectId) && /^[a-f0-9-]{36}$/.test(pins.workspaceId) &&
      pins.projectId === ids.projectId && pins.workspaceId === ids.workspaceId, 'review-identity');
    need(pins.heading === 'Project review' && pins.holdText === 'Traffic count source needs review.' &&
      /^[A-Za-z0-9_-]{1,150}$/.test(pins.buildId), 'review-fixture-pins');
    if (inherited.environment) need(inherited.environment.commit === pins.app && inherited.environment.buildId === pins.buildId, 'inherited-build-pin');
    need(typeof step === 'function' && typeof go === 'function' && typeof checkpoint === 'function' &&
      typeof B?.settle === 'function' && typeof axeSource === 'string' && axeSource.length > 1000, 'review-interface');
    need(new URL(page.url()).origin === ORIGIN, 'loopback-required');
    need(page.viewport()?.width === 1440, 'desktop-start-required');
    report.pins = { app: pins.app, operator: pins.operator, projectId: pins.projectId, workspaceId: pins.workspaceId, buildId: pins.buildId };
    original = await page.evaluate(() => ({ stored: localStorage.getItem('theme'),
      paletteStored: localStorage.getItem('theme-palette'), cornersStored: localStorage.getItem('theme-corners'),
      palette: document.documentElement.getAttribute('data-palette'), corners: document.documentElement.getAttribute('data-corners'),
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      resolved: document.documentElement.classList.contains('dark') ? 'dark' : 'light' }));
    original.viewport = { ...page.viewport() };
    need(original.stored === null || original.stored === 'system', 'stored-theme-prevents-matrix');
    fs.mkdirSync(path.join(out, 'screens'), { recursive: true });
    await step('review-nav', async () => {
      for (const width of [1440, 390]) for (const mode of ['light', 'dark']) {
        stage = width + '-' + mode;
        checkpoint('Review navigation ' + stage);
        const combo = { width, height: width === 1440 ? 1000 : 900, mode, sections: [], disclosures: [], axe: [] };
        report.combinations.push(combo);
        report.operation = 'visible-project-navigation';
        await page.setViewport({ width: combo.width, height: combo.height });
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: mode }]);
        await go('/projects');
        await go('/projects/' + ids.projectId + '?tab=overview');
        await page.waitForSelector(NAV, { visible: true });
        await page.waitForFunction(expected => document.documentElement.classList.contains(expected) &&
          getComputedStyle(document.documentElement).colorScheme === expected, { timeout: 10000 }, mode);
        await B.settle(page, 300);
        combo.appearance = await appearance(width, combo.height, mode);
        const links = await page.$$eval(NAV + ' a[href]', elements => elements.map(el => ({
          label: el.innerText.replace(/\s+/g, ' ').trim(), href: el.getAttribute('href') })));
        need(links.length === LINKS.length && links.every((item, index) =>
          item.label === LINKS[index][1] && item.href === '#' + LINKS[index][0]), 'overview-links');
        const nav = await page.$(NAV);
        await nav.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
        await nav.dispose();
        await screen(combo, 'overview-links');
        for (const [id] of LINKS) {
          const result = await activate(id, id);
          combo.sections.push({ id, ...result });
          if (id === 'project-spine-readiness') {
            combo.spacing=await statusSpacing(width);
            save();
            need(['valid','longLabel','harmless','clip','overlap','restored'].every(k=>combo.spacing[k]===true), 'status-spacing');
          }
          await screen(combo, id);
          if (id === 'project-governance' && !result.errors.length) await controls(combo, 'section');
        }
        await axe(combo, 'all-details-closed');
        const gateId = await holdReason(combo);
        await disclosure(combo, 'project-spine-crosslinks', '.module-record-list article details > summary', 'source');
        if (gateId) await disclosure(combo, gateId, 'details > summary', 'gate-evidence', true);
        // Recheck the reason after a complete evidence open/close cycle.
        report.operation = 'held-reason-after-disclosure';
        const reason = await page.evaluateHandle(text => [...document.querySelectorAll('#project-governance .module-record-summary')]
          .find(el => el.textContent.replace(/\s+/g, ' ').trim() === text), pins.holdText);
        try {
          if (reason.asElement()) await reason.asElement().evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          combo.holdAfterDisclosure = await check({ id: 'project-governance', kind: 'hold', holdText: pins.holdText }, 'held-reason-after-disclosure');
        } finally { await reason.dispose(); }
        save();
      }
      for (const width of [1440, 390]) {
        const light = report.combinations.find(c => c.width === width && c.mode === 'light')?.appearance;
        const dark = report.combinations.find(c => c.width === width && c.mode === 'dark')?.appearance;
        need(light && dark && (light.reviewColor !== dark.reviewColor || light.reviewBackground !== dark.reviewBackground), 'appearance-colors-did-not-change');
      }
      need(report.combinations.length === 4 && report.combinations.every(c => c.sections.length === 5 && c.disclosures.length === 2) &&
        report.controls.length === 24 && report.controls.every(c => c.detected && c.restored), 'matrix-incomplete');
      if (report.failures.length) fail('review-checks-failed');
      return 'Four appearance/viewport combinations recorded; lead image and console review remains.';
    });
  } catch (error) {
    pending = error;
    // Never copy browser errors, URLs, private DOM, stacks or exception text.
    rememberFailure(error.reviewNavCode || 'operation-failed');
  } finally {
    stage = 'restore';
    if (original) {
      try {
        await page.setViewport(original.viewport);
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: original.dark ? 'dark' : 'light' }]);
        await B.settle(page, 300);
        const restored = await page.evaluate(() => ({ stored: localStorage.getItem('theme'),
          paletteStored: localStorage.getItem('theme-palette'), cornersStored: localStorage.getItem('theme-corners'),
          palette: document.documentElement.getAttribute('data-palette'), corners: document.documentElement.getAttribute('data-corners'),
          resolved: document.documentElement.classList.contains('dark') ? 'dark' : 'light' }));
        report.restored = JSON.stringify(page.viewport()) === JSON.stringify(original.viewport) &&
          ['stored', 'paletteStored', 'cornersStored', 'palette', 'corners', 'resolved'].every(key => restored[key] === original[key]);
        if (!report.restored) rememberFailure('desktop-appearance-restoration-failed');
      } catch { report.restored = false; rememberFailure('desktop-appearance-restoration-failed'); }
    }
    report.inheritedAfter = inheritedCounts();
    report.status = report.failures.length ? 'failed' : 'observations-recorded';
    report.endedAt = new Date().toISOString();
    try { save(); } finally { fs.closeSync(fd); }
    if (inherited) inherited.reviewNav = { file: 'pages/review-nav.json', status: report.status,
      combinations: report.combinations.length, failures: report.failures.length, acceptanceClaim: false };
  }
  if (pending || report.failures.length) throw Error('Review navigation failed; inspect pages/review-nav.json.');
  return report;
}
module.exports = { inspect };
