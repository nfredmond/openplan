'use strict';
const path = require('node:path');

// Fixed, reviewed CSS targets only. Never emit text, HTML, arbitrary axe
// selectors, screenshots or image hashes from this supplemental measurement.
const reviewedProject = process.env.REVIEW_SCOPE === 'overview461' && process.env.REVIEW_APP === require('./review-pin.cjs');
const TARGETS = {
  kicker: '.public-kicker',
  eyebrow: '.eyebrow',
  posture: '.opacity-75',
  hint: '.flex-1.min-w-0 > .mt-2.text-sm.text-muted-foreground',
  record: reviewedProject
    ? '#project-governance .module-record-list > section:nth-child(2) > .module-record-main > details > div > p:nth-child(2)'
    : '.module-record-row:nth-child(2) > .module-record-main > .mt-1\\.5.text-label.text-muted-foreground',
};

function expectedTargets(screen, width) {
  if (['disclosure-landing', 'disclosure-legal'].includes(screen)) return ['kicker'];
  if (/^(initial|regenerated)-actual-html$/.test(screen)) return ['eyebrow'];
  if (/^(initial|changed|regenerated)-detail$/.test(screen)) return ['posture'];
  if (screen === 'guided-evidence') return ['hint'];
  if (width === 390 && ['changed-project', 'project-source-now-unresolved'].includes(screen)) return ['record'];
  return [];
}

function contrast(foreground, background) {
  const luminance = rgb => rgb.reduce((sum, v, i) => {
    const c = v / 255;
    return sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// Keep known failures distinct from unsupported or absent measurements.
function assess(row) {
  const failures = [];
  if (row.geometry && !row.geometry.visible) failures.push('not-visible');
  if (row.geometry?.clippedGlyphs) failures.push('clipped-text');
  if (row.geometry?.blockedPoints) failures.push('obscured-text');
  if (Number.isFinite(row.minContrast) && row.minContrast < row.requiredContrast) failures.push('contrast-below-threshold');
  if (row.glyphsWithoutInk > 0) failures.push('no-visible-ink');
  if (row.restoration && !Object.values(row.restoration).every(Boolean)) failures.push('restoration-failed');
  const missing = [...(row.missing || [])];
  if (!Number.isFinite(row.minContrast)) missing.push('no-contrast-measurement');
  if (!row.geometry?.samplePoints) missing.push('no-occlusion-measurement');
  if (!Number.isInteger(row.glyphsWithoutInk)) missing.push('no-ink-measurement');
  return { status: failures.length ? 'fail' : missing.length ? 'missing' : 'pass', reasons: [...new Set([...failures, ...missing])] };
}

// Runs in Chromium. The closure retains DOM references and original state in
// memory only. It never returns a string read from the document.
function startSession(el) {
  const style = el.getAttribute('style');
  const ancestors = [];
  for (let p = el; p; p = p.parentElement) ancestors.push({ el: p, x: p.scrollLeft, y: p.scrollTop });
  const windowScroll = [scrollX, scrollY];
  const initialSheets = [...document.adoptedStyleSheets];
  const sameSheets = sheets => document.adoptedStyleSheets.length === sheets.length &&
    sheets.every((sheet, i) => document.adoptedStyleSheets[i] === sheet);
  const box = r => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  const arrival = box(el.getBoundingClientRect());
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  // Never edit the application's inline style, even temporarily. The path
  // addresses this element alone in its real light DOM, without marking it.
  const inkSheet = new CSSStyleSheet();
  const path = [];
  for (let node = el; node?.parentElement; node = node.parentElement) {
    path.unshift(':nth-child(' + ([...node.parentElement.children].indexOf(node) + 1) + ')');
  }
  const selector = [':root', ...path].join(' > ');
  if (document.querySelector(selector) !== el) throw new Error('Cannot scope contrast measurement');
  inkSheet.replaceSync(selector + ' { -webkit-text-fill-color: transparent !important; }');
  function showInk() {
    if (document.adoptedStyleSheets.includes(inkSheet)) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== inkSheet);
    }
  }
  function inspect() {
    const s = getComputedStyle(el), missing = [];
    if (el.children.length || !el.textContent.trim()) missing.push('not-plain-text');
    if (el.textContent.length > 4096) missing.push('text-size-bound');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    function rgba(color) {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }
    const color = rgba(s.webkitTextFillColor || s.color);
    const opacity = Number(s.opacity);
    if (opacity !== 1 && (rgba(s.backgroundColor)[3] !== 0 || s.backgroundImage !== 'none')) missing.push('opacity-with-own-background');
    for (const { el: p } of ancestors) {
      const a = getComputedStyle(p);
      if (p !== el && Number(a.opacity) !== 1) missing.push('ancestor-group-opacity');
      if (a.filter !== 'none' || a.backdropFilter !== 'none' || a.mixBlendMode !== 'normal' || a.maskImage !== 'none' || a.clipPath !== 'none') missing.push('unsupported-compositing');
      const matrix = a.transform === 'none' ? null : new DOMMatrixReadOnly(a.transform);
      if ((matrix && (!matrix.is2D || matrix.a !== 1 || matrix.b !== 0 || matrix.c !== 0 || matrix.d !== 1)) ||
          a.perspective !== 'none' || !['1', 'normal'].includes(a.zoom) || !['none', '1'].includes(a.scale) || !['none', '0deg'].includes(a.rotate)) missing.push('transformed-text');
      if (a.backgroundClip === 'text' || a.webkitBackgroundClip === 'text') missing.push('background-clipped-text');
    }
    for (const pseudo of ['::before', '::after']) {
      const content = getComputedStyle(el, pseudo).content;
      if (!['none', 'normal', '""'].includes(content)) missing.push('generated-content');
    }
    if (s.textShadow !== 'none' || parseFloat(s.webkitTextStrokeWidth) > 0 || s.textDecorationLine !== 'none') missing.push('decorated-text');
    const glyphs = [];
    if (!el.children.length && el.textContent.length <= 4096) {
      for (const node of el.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        for (let i = 0; i < node.length; i++) {
          if (/\s/u.test(node.data[i])) continue;
          const range = document.createRange();
          range.setStart(node, i); range.setEnd(node, i + 1);
          for (const r of range.getClientRects()) if (r.width > 0 && r.height > 0) glyphs.push(box(r));
        }
      }
    }
    let clippedGlyphs = 0, blockedPoints = 0, samplePoints = 0;
    // Include pointerless covers in the synchronous hit test. Touching every
    // inline style can change SVG serialization and trigger page observers.
    // Use one private constructable sheet and verify its complete removal.
    const pointerSheet = new CSSStyleSheet();
    pointerSheet.replaceSync('* { pointer-events: auto !important; }');
    const priorSheets = [...document.adoptedStyleSheets];
    const pointerless = [...document.querySelectorAll('*')].filter(p => getComputedStyle(p).pointerEvents === 'none');
    try {
      document.adoptedStyleSheets = [...priorSheets, pointerSheet];
      for (const p of pointerless) {
        if (getComputedStyle(p).pointerEvents !== 'none') continue;
        const b = p.getBoundingClientRect();
        if (b.width && b.height && glyphs.some(r => b.right > r.left && b.left < r.right &&
            b.top < r.bottom && b.bottom > r.top)) missing.push('pointerless-cover-not-testable');
      }
      for (const r of glyphs) {
        let clipped = r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight;
        for (const { el: p } of ancestors) {
          const a = getComputedStyle(p), b = p.getBoundingClientRect();
          if (/(auto|scroll|hidden|clip)/.test(a.overflowX) && (r.left < b.left + p.clientLeft - 0.5 || r.right > b.left + p.clientLeft + p.clientWidth + 0.5)) clipped = true;
          if (/(auto|scroll|hidden|clip)/.test(a.overflowY) && (r.top < b.top + p.clientTop - 0.5 || r.bottom > b.top + p.clientTop + p.clientHeight + 0.5)) clipped = true;
        }
        if (clipped) clippedGlyphs++;
        const nx = Math.max(2, Math.ceil((r.right - r.left) / 3)), ny = Math.max(2, Math.ceil((r.bottom - r.top) / 3));
        for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
          const px = r.left + (x + 0.5) * (r.right - r.left) / nx, py = r.top + (y + 0.5) * (r.bottom - r.top) / ny;
          samplePoints++;
          if (!el.contains(document.elementFromPoint(px, py))) blockedPoints++;
        }
      }
    } finally {
      document.adoptedStyleSheets = priorSheets;
    }
    if (!sameSheets(priorSheets) || pointerless.some(p => getComputedStyle(p).pointerEvents !== 'none')) {
      missing.push('pointer-styles-not-restored');
    }
    const weight = parseFloat(s.fontWeight), fontSize = parseFloat(s.fontSize);
    const panel = ancestors.map(row => row.el).find(p => p.matches('dialog[open]') || /(auto|scroll)/.test(getComputedStyle(p).overflowY));
    return { viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio }, arrival,
      geometry: { visible: el.isConnected && !el.closest('[hidden],[inert],[aria-hidden="true"]') && el.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
        bounds: box(el.getBoundingClientRect()), glyphCount: glyphs.length, clippedGlyphs, blockedPoints, samplePoints,
        modalPanel: !!el.closest('dialog[open]'), panelBounds: panel ? box(panel.getBoundingClientRect()) : { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, centeredWithRealLayout: true },
      color, opacity, fontSize, weight, requiredContrast: fontSize >= 24 || (fontSize >= 18.6667 && weight >= 700) ? 3 : 4.5,
      glyphs, missing: [...new Set(missing)] };
  }
  return {
    async center() { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await document.fonts.ready; await frame(); },
    inspect,
    async hideInk() {
      if (document.querySelector(selector) !== el) throw new Error('Contrast target moved');
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, inkSheet];
      await frame();
    },
    async showInk() { showInk(); await frame(); },
    async restore() {
      showInk();
      for (const row of [...ancestors].reverse()) row.el.scrollTo({ left: row.x, top: row.y, behavior: 'instant' });
      scrollTo({ left: windowScroll[0], top: windowScroll[1], behavior: 'instant' });
      await frame();
      const final = box(el.getBoundingClientRect());
      return { stylesRestored: el.isConnected && el.getAttribute('style') === style,
        pointerStylesRestored: sameSheets(initialSheets),
        scrollRestored: ancestors.every(row => Math.abs(row.el.scrollLeft - row.x) <= 1 && Math.abs(row.el.scrollTop - row.y) <= 1) && Math.abs(scrollX - windowScroll[0]) <= 1 && Math.abs(scrollY - windowScroll[1]) <= 1,
        positionRestored: Object.keys(arrival).every(key => Math.abs(final[key] - arrival[key]) <= 1) };
    },
  };
}

// Sample every device pixel inside every non-space character range. The minimum
// includes whitespace within those rectangles, a conservative background bound.
// CSS opacity is supported only for transparent text nodes under opaque groups.
async function paintMetrics(page, session, info, sharp) {
  const buffers = [];
  async function capture() {
    const bytes = await page.screenshot({ type: 'png', fullPage: false });
    buffers.push(bytes);
    const { data, info: image } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    buffers.push(data);
    return { data, image };
  }
  try {
    const visible = await capture();
    await session.evaluate(s => s.hideInk());
    const hiddenInfo = await session.evaluate(s => s.inspect());
    if (hiddenInfo.color[3] !== 0 || JSON.stringify(hiddenInfo.glyphs) !== JSON.stringify(info.glyphs)) return { missing: ['ink-not-hidden-with-stable-geometry'] };
    const hidden = await capture();
    await session.evaluate(s => s.showInk());
    const restored = await capture();
    const after = await session.evaluate(s => s.inspect());
    const stableGeometry = JSON.stringify(after.glyphs) === JSON.stringify(info.glyphs) && JSON.stringify(after.geometry) === JSON.stringify(info.geometry);
    const stablePaint = JSON.stringify(after.color) === JSON.stringify(info.color) && after.opacity === info.opacity && after.requiredContrast === info.requiredContrast;
    const dimensions = [visible, hidden, restored].every(p => p.image.width === visible.image.width && p.image.height === visible.image.height && p.image.channels === 3);
    const scale = visible.image.width / info.viewport.width;
    if (!dimensions || Math.abs(scale - info.viewport.dpr) > 0.01 || Math.abs(visible.image.height / info.viewport.height - scale) > 0.01) return { missing: ['screenshot-dimensions'] };
    let minContrast = Infinity, maxContrast = 0, sampledPixels = 0, glyphsWithoutInk = 0, maxRepeatDelta = 0;
    const alpha = info.color[3] / 255 * info.opacity;
    const backgroundMin = [255, 255, 255], backgroundMax = [0, 0, 0];
    for (const r of info.glyphs) {
      let inkPixels = 0;
      const left = Math.max(0, Math.floor(r.left * scale)), right = Math.min(visible.image.width, Math.ceil(r.right * scale));
      const top = Math.max(0, Math.floor(r.top * scale)), bottom = Math.min(visible.image.height, Math.ceil(r.bottom * scale));
      for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
        const offset = (y * visible.image.width + x) * 3;
        const bg = Array.from(hidden.data.subarray(offset, offset + 3));
        const fg = bg.map((v, i) => info.color[i] * alpha + v * (1 - alpha));
        const ratio = contrast(fg, bg);
        minContrast = Math.min(minContrast, ratio); maxContrast = Math.max(maxContrast, ratio); sampledPixels++;
        let delta = 0;
        for (let i = 0; i < 3; i++) {
          delta = Math.max(delta, Math.abs(visible.data[offset + i] - hidden.data[offset + i]));
          maxRepeatDelta = Math.max(maxRepeatDelta, Math.abs(visible.data[offset + i] - restored.data[offset + i]));
          backgroundMin[i] = Math.min(backgroundMin[i], bg[i]); backgroundMax[i] = Math.max(backgroundMax[i], bg[i]);
        }
        if (delta >= 2) inkPixels++;
      }
      if (!inkPixels) glyphsWithoutInk++;
    }
    return { minContrast: Number.isFinite(minContrast) ? minContrast : null, maxContrast, sampledPixels, glyphsWithoutInk,
      effectiveAlpha: alpha, backgroundMin, backgroundMax, maxRepeatDelta,
      missing: [...hiddenInfo.missing, ...after.missing, ...(!stableGeometry ? ['geometry-changed-during-pair'] : []), ...(!stablePaint ? ['foreground-changed-during-pair'] : []), ...(maxRepeatDelta > 1 ? ['unstable-visible-pixels'] : []), ...(!sampledPixels ? ['no-background-pixels'] : [])] };
  } finally {
    // No capture is written to disk or returned. Existing protected captures
    // remain the sole images retained by the runner.
    for (const buffer of buffers) buffer.fill(0);
  }
}

async function measureNode(page, element, sharp) {
  let session;
  const row = { missing: [] };
  try {
    session = await element.evaluateHandle(startSession);
    await session.evaluate(s => s.center());
    const info = await session.evaluate(s => s.inspect());
    const { glyphs, ...metrics } = info;
    Object.assign(row, metrics);
    if (!info.missing.length && glyphs.length) {
      const paint = await paintMetrics(page, session, info, sharp);
      Object.assign(row, paint, { missing: [...row.missing, ...paint.missing] });
    }
  } catch {
    // Do not copy exception text that can contain document content or a URL.
    row.missing.push('measurement-operation-failed');
  } finally {
    if (session) {
      try { row.restoration = await session.evaluate(s => s.restore()); }
      catch { row.restoration = { stylesRestored: false, scrollRestored: false, positionRestored: false }; }
      try { await session.dispose(); } catch { row.missing.push('session-disposal-failed'); }
    }
  }
  Object.assign(row, assess(row));
  // A failed reading is retained and does not stop the workflow. An inability
  // to restore the document is different: continuing could taint later steps.
  if (row.restoration && !Object.values(row.restoration).every(Boolean)) {
    const error = new Error('Supplemental contrast could not restore the document');
    error.contrastMeasurement = row;
    throw error;
  }
  return row;
}

// These controls exercise the same browser, screenshot and verdict path as the
// real nodes. The opaque control alone is placed in a temporary top-layer box.
async function controls(page, sharp) {
  const fixture = await page.evaluateHandle(() => {
    const host = document.createElement('div');
    host.setAttribute('popover', 'manual');
    host.style.cssText = 'all:initial;position:fixed;left:8px;top:8px;margin:0;padding:12px;width:240px;height:48px;border:0;background:white;color:black;overflow:visible;';
    // Stay in an open modal's non-inert subtree and within its real bounds.
    const parent = document.querySelector('dialog[open]:modal') || document.body;
    if (parent.matches('dialog')) {
      const r = parent.getBoundingClientRect();
      host.style.left = Math.max(8, r.left + 8) + 'px';
      host.style.top = Math.max(8, r.top + 8) + 'px';
    }
    const text = document.createElement('span');
    const base = 'all:initial;display:inline;color:rgb(0,0,0);-webkit-text-fill-color:rgb(0,0,0);font:20px/1.5 sans-serif;';
    text.style.cssText = base;
    text.textContent = 'Contrast control';
    const cover = document.createElement('div');
    cover.style.cssText = 'all:initial;display:none;position:absolute;inset:0;background:white;pointer-events:auto;';
    host.append(text, cover); parent.append(host);
    try { host.showPopover(); } catch (error) { host.remove(); throw error; }
    return { text,
      change(kind) { text.style.cssText = base; cover.style.display = 'none';
        if (kind === 'harmless') text.style.setProperty('letter-spacing', '0.2px');
        if (kind === 'low-contrast') { text.style.color = 'white'; text.style.webkitTextFillColor = 'white'; }
        if (kind === 'faded') text.style.opacity = '0.5';
        cover.style.pointerEvents = kind === 'pointerless-cover' ? 'none' : 'auto';
        if (['obscured', 'pointerless-cover'].includes(kind)) cover.style.display = 'block';
      },
      remove() { try { host.hidePopover(); } finally { host.remove(); } return !host.isConnected; },
    };
  });
  const rows = [];
  try {
    const text = await fixture.evaluateHandle(f => f.text);
    try {
      for (const kind of ['baseline', 'harmless', 'low-contrast', 'faded', 'obscured', 'pointerless-cover']) {
        await fixture.evaluate((f, kind) => f.change(kind), kind);
        const measurement = await measureNode(page, text, sharp);
        const expectedStatus = ['baseline', 'harmless'].includes(kind) ? 'pass' : 'fail';
        const covered = ['obscured', 'pointerless-cover'].includes(kind);
        const expectedReason = ['low-contrast', 'faded'].includes(kind) ? 'contrast-below-threshold' : covered ? 'obscured-text' : null;
        // WCAG sRGB reference: opaque black/white = 21; equal colors = 1;
        // 50% black over white yields sRGB 127.5 and ratio 3.9766530249.
        const expectedRatio = kind === 'faded' ? 3.976653024912438 : kind === 'low-contrast' ? 1 : covered ? null : 21;
        rows.push({ kind, expectedStatus, expectedReason, expectedRatio, measurement,
          matched: measurement.status === expectedStatus && (!expectedReason || measurement.reasons.includes(expectedReason)) &&
            (expectedRatio === null || Math.abs(measurement.minContrast - expectedRatio) < 0.01) });
      }
    } finally { await text.dispose(); }
  } finally {
    let removed = false;
    try { removed = await fixture.evaluate(f => f.remove()); } catch { /* Checked below. */ }
    try { await fixture.dispose(); } catch { removed = false; }
    if (!removed) throw new Error('Supplemental contrast control could not restore the document');
  }
  return rows;
}

// Inspect the existing step with its own keyboard outline. Exercise each side
// separately so a larger lower gap cannot mask a collision above the heading.
async function headingSpace(hint) {
  const title = hint.previousElementSibling, before = title?.previousElementSibling;
  if (!hint.matches('dialog[open] h2 + p') || !before?.matches('p')) return {matched:false};
  const originals = [...document.adoptedStyleSheets], sheet = new CSSStyleSheet();
  const active = document.activeElement;
  const styleBefore = [before, title, hint].map(el=>el.getAttribute('style'));
  const styles = () => [before, title, hint].every((el,i)=>el.getAttribute('style')===styleBefore[i]);
  const frame = () => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const selector = 'dialog[open] h2[tabindex="-1"]';
  if (document.querySelectorAll(selector).length !== 1 || document.querySelector(selector)!==title) return {matched:false};
  function sample() {
    const s = getComputedStyle(title);
    const stroke = parseFloat(s.outlineWidth), offset = parseFloat(s.outlineOffset);
    const top = before.getBoundingClientRect(), box = title.getBoundingClientRect(), bottom = hint.getBoundingClientRect();
    const above = box.top - top.bottom - stroke - offset, below = bottom.top - box.bottom - stroke - offset;
    const focused = document.activeElement===title && title.matches(':focus-visible') && stroke>0 && s.outlineStyle!=='none';
    const visible = [top, box, bottom].every(rect => rect.width>0 && rect.height>0 && rect.left>=0 && rect.right<=innerWidth &&
      rect.top>=0 && rect.bottom<=innerHeight);
    return { focused, visible, stroke, offset, above, below, clear:focused && visible && above>0 && below>0 };
  }
  const normal=sample(), out={ normal };
  try {
    document.adoptedStyleSheets=[...originals,sheet];
    for (const [mode,upper,lower] of [['harmless',9,9],['tightAbove',4,8],['tightBelow',8,4]]) {
      sheet.replaceSync(selector+' { margin-top:'+upper+'px !important } '+selector+' + p { margin-top:'+lower+'px !important }');
      await frame();
      out[mode]=sample();
    }
  } finally {
    document.adoptedStyleSheets=originals;
    await frame();
    out.restored=sample();
    out.sameDocument = document.adoptedStyleSheets.length===originals.length &&
      originals.every((value,i)=>document.adoptedStyleSheets[i]===value) && styles() && active===document.activeElement &&
      [before,title,hint].every(el=>el.isConnected) && JSON.stringify(out.restored)===JSON.stringify(normal);
  }
  out.matched=out.sameDocument && normal.clear && out.harmless.clear && out.restored.clear &&
    out.tightAbove.focused && out.tightAbove.visible && !out.tightAbove.clear && out.tightAbove.above<0 && out.tightAbove.below>0 &&
    out.tightBelow.focused && out.tightBelow.visible && !out.tightBelow.clear && out.tightBelow.below<0 && out.tightBelow.above>0;
  return out;
}

// The second review's references moved behind a disclosure. Measure that
// same paragraph at the real viewport and restore both the disclosure and scroll.
async function revealReferences(el) {
  const details = el.closest('details'), gate = el.closest('section'), root = el.closest('#project-governance');
  const summary = details?.querySelector(':scope > summary');
  if (!root || !summary || !/^Gate 2 evidence /.test(summary.textContent.trim()) ||
      !['project-review-gate-G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS','project-review-gate-agreement-pe-authorization'].includes(gate?.id) ||
      details.open || !el.textContent.trim() || el.checkVisibility()) throw Error('review scope');
  const before = details.outerHTML, active = document.activeElement, x = scrollX, y = scrollY;
  const state = [];
  for (let p = el; p; p = p.parentElement) state.push([p, p.scrollLeft, p.scrollTop]);
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  summary.click();
  await frame();
  return {
    shown: details.open && !!el.getClientRects().length && root.contains(el),
    async restore() {
      if (details.open) summary.click();
      await frame();
      if (active?.isConnected && active !== document.activeElement) active.focus({ preventScroll: true });
      for (const [p, left, top] of [...state].reverse()) p.scrollTo({ left, top, behavior: 'instant' });
      scrollTo({ left: x, top: y, behavior: 'instant' });
      await frame();
      return !details.open && details.outerHTML === before && active === document.activeElement &&
        !el.checkVisibility() && el.isConnected && Math.abs(scrollX - x) <= 1 && Math.abs(scrollY - y) <= 1 &&
        state.every(([p, left, top]) => Math.abs(p.scrollLeft - left) <= 1 && Math.abs(p.scrollTop - top) <= 1);
    },
  };
}

async function collect({ page, results, screen, width, controlWidths }) {
  const nodes = results.incomplete.filter(rule => rule.id === 'color-contrast').flatMap(rule => rule.nodes);
  const expected = expectedTargets(screen, width);
  if (!nodes.length && !expected.length) return null;
  const keys = new Set(expected);
  const mappings = nodes.map(node => node.target?.length === 1 && typeof node.target[0] === 'string'
    ? Object.keys(TARGETS).find(key => TARGETS[key] === node.target[0]) : undefined);
  for (const key of mappings) if (key) keys.add(key);
  const evidence = { schema: 'private.report-contrast.v1', screen, width, axeIncompleteNodeCount: nodes.length,
    expectedPriorNodes: expected.length, changesAxeClassification: false,
    method: { background: 'hidden-text-fill screenshot; original color, backgrounds and layout retained', foreground: 'CSS text fill alpha times own opacity over sampled background',
      sampling: 'Every device pixel in non-space character rectangles; whitespace inside each rectangle included', repeatPixelTolerance: 1, visibleInkDelta: 2, occlusionGridPx: 3,
      blindCategories: ['Sub-grid obstruction', 'Other themes and scroll positions', 'Screen-reader use', 'Unsupported paint remains missing'] }, nodes: [], controls: [] };
  evidence.viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  if (evidence.viewport.width !== width || evidence.viewport.height !== 900) evidence.missing = ['unexpected-real-viewport'];
  let sharp;
  try { sharp = require(require.resolve('sharp', { paths: [path.resolve(__dirname, '../../application/openplan')] })); }
  catch { (evidence.missing ??= []).push('sharp-unavailable'); }
  if (sharp && !controlWidths.has(width)) {
    try { evidence.controls = await controls(page, sharp); }
    catch (error) {
      if (/could not restore the document/.test(error.message)) {
        evidence.status = 'fail';
        evidence.controls = [{ matched: false, missing: ['control-restoration-failed'], ...(error.contrastMeasurement ? { measurement: error.contrastMeasurement } : {}) }];
        error.contrastEvidence = evidence; throw error;
      }
      evidence.controls = [{ matched: false, missing: ['controls-operation-failed'] }];
    }
    // A failed control does not become a passing measurement at the next screen.
    controlWidths.add(width);
  }
  for (const key of keys) {
    const entry = { target: key, priorExpected: expected.includes(key), axeIncompleteMatches: mappings.filter(value => value === key).length };
    if (!sharp) Object.assign(entry, { status: 'missing', reasons: ['sharp-unavailable'] });
    else {
      let elements = [];
      try {
        elements = await page.$$(TARGETS[key]);
        if (elements.length !== 1) Object.assign(entry, { status: 'missing', reasons: ['absent-or-ambiguous-target'], matchCount: elements.length });
        else {
          const disclosure = reviewedProject && key === 'record'
            ? await elements[0].evaluateHandle(revealReferences) : null;
          try {
            if (disclosure) {
              entry.disclosureOpen = await disclosure.evaluate(d => d.shown);
              if (!entry.disclosureOpen) throw Error('review disclosure');
            }
            Object.assign(entry, await measureNode(page, elements[0], sharp));
          } finally {
            if (disclosure) {
              entry.disclosureRestored = await disclosure.evaluate(d => d.restore());
              await disclosure.dispose();
              if (!entry.disclosureRestored) throw Error('Disclosure measurement could not restore the document');
            }
          }
          if (key === 'hint') {
            entry.headingSpace = await elements[0].evaluate(headingSpace);
            if (entry.headingSpace.sameDocument === false) {
              const error = new Error('Heading measurement could not restore the document');
              error.contrastMeasurement = { status:'fail', reasons:['heading-restoration-failed'] };
              throw error;
            }
            if (!entry.headingSpace.matched) {
              entry.status = 'fail';
              entry.reasons.push('heading-clearance-check');
            }
          }
        }
      } catch (error) {
        if (/could not restore the document/.test(error.message)) {
          evidence.status = 'fail';
          evidence.nodes.push({ ...entry, ...error.contrastMeasurement });
          error.contrastEvidence = evidence; throw error;
        }
        Object.assign(entry, { status: 'missing', reasons: ['target-operation-failed'] });
      } finally { for (const element of elements) await element.dispose(); }
    }
    evidence.nodes.push(entry);
  }
  for (const key of mappings) if (!key) evidence.nodes.push({ target: 'unmapped-incomplete', status: 'missing', reasons: ['unsupported-target'] });
  evidence.status = evidence.controls.some(row => !row.matched) || evidence.nodes.some(row => row.status === 'fail') ? 'fail'
    : evidence.missing || evidence.nodes.some(row => row.status === 'missing') ? 'missing' : 'pass';
  return evidence;
}

module.exports = { collect, controls, measureNode, expectedTargets, assess, contrast };
