'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const base = require('../report/safeguards.cjs');
const ORIGIN = 'http://localhost:3590', AUTH = 'http://127.0.0.1:58591';
const uuid = value => /^[a-f0-9-]{36}$/.test(value || '');

function scrubTree(value, scrub) {
  if (typeof value === 'string') return scrub(value);
  if (Array.isArray(value)) return value.map(item => scrubTree(item, scrub));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrubTree(item, scrub)]));
  return value;
}

function validateCaptureText(text, secrets) {
  assert.ok(!/https?:\/\/|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text), 'Refused screen containing a raw address');
  assert.ok(!secrets.some(secret => typeof secret === 'string' && secret.length > 6 && text.includes(secret)), 'Refused screen containing credential material');
}

function accountMask({ text, labels, width, height, scale }, recipient, secrets) {
  assert.ok(scale === 1 && [390,1440].includes(width) && height >= 900, 'Unknown screen dimensions');
  if (!labels.length) {
    validateCaptureText(text, secrets);
    return { width, height, mask: null };
  }
  const [label] = labels;
  assert.ok(labels.length === 1 && width === 1440 && /^report-[0-9a-f]{24}@openplan\.test$/.test(recipient)
    && label.text === recipient && text.split(recipient).length === 2, 'Unexpected visible account');
  validateCaptureText(text.replace(recipient, ''), secrets);
  const left = Math.floor(label.left) - 2, top = Math.floor(label.top) - 2;
  const right = Math.ceil(label.right) + 2, bottom = Math.ceil(label.bottom) + 2;
  assert.ok(left >= 0 && right <= 240 && right - left >= 20 && top >= 0 && bottom <= height
    && bottom - top >= 8 && bottom - top <= 55, 'Account bounds outside the rail');
  return { width, height, mask: { left, top, width: right - left, height: bottom - top } };
}

function browserAllowed(value, method = 'GET', synthetic, scope, postData, media = '', request) {
  try {
    const u = new URL(value);
    if (u.username || u.password) return false;
    if (u.href === 'about:blank') return method === 'GET';
    if (u.protocol === 'data:') return method === 'GET' && /^data:(image|font)\//i.test(value);
    if (u.origin === AUTH) {
      // The local Auth endpoint is a separate origin. Permit its browser
      // preflight only. The following request must still match the owner.
      if (method === 'OPTIONS') return ['/auth/v1/signup','/auth/v1/token','/auth/v1/user'].includes(u.pathname);
      if (method === 'GET' && u.pathname === '/auth/v1/verify') return u.searchParams.get('type') === 'signup';
      if (method === 'GET' && u.pathname === '/auth/v1/user') return true;
      if (method === 'POST' && u.pathname === '/auth/v1/signup') return JSON.parse(postData).email === scope?.recipient;
      if (method === 'POST' && u.pathname === '/auth/v1/token') {
        const grant = u.searchParams.get('grant_type');
        if (grant === 'password') return JSON.parse(postData).email === scope?.recipient;
        return ['refresh_token', 'pkce'].includes(grant);
      }
      return false;
    }
    if (u.origin !== ORIGIN) return false;
    if (method === 'GET' || method === 'HEAD') {
      if (u.pathname.startsWith('/_next/') || ['/favicon.ico', '/icon.png', '/icon.svg', '/manifest.webmanifest'].includes(u.pathname)) return true;
      if (['/', '/terms', '/privacy', '/legal'].includes(u.pathname)) return true;
      if (uuid(synthetic?.projectId) && u.pathname === '/grants/bca/' + synthetic.projectId)
        return [...u.searchParams.keys()].every(k => k === '_rsc');
      if (u.pathname === '/grants/award-conditions') {
        if (!uuid(synthetic?.opportunityId)) return false;
        if (u.searchParams.has('opportunityId')) return u.searchParams.getAll('opportunityId').length === 1
          && u.searchParams.get('opportunityId') === synthetic.opportunityId
          && [...u.searchParams.keys()].every(k => k === '_rsc' || k === 'opportunityId');
        // Next also prefetches a route segment with no record identifier.
        // Never treat this request as a visit or allow an unscoped document.
        const h = request?.headers();
        return method === 'GET' && !u.hash && u.searchParams.size === 1
          && /^[a-z0-9_-]{1,32}$/i.test(u.searchParams.get('_rsc') || '')
          && h?.rsc === '1' && h['next-router-prefetch'] === '1'
          && !!h['next-router-segment-prefetch'] && request.isNavigationRequest() === false;
      }
      if (/^\/(?:sign-up|sign-in|auth\/callback|dashboard|projects(?:\/[a-f0-9-]{36})?|grants|my-work|workspace)$/.test(u.pathname)) return true;
      // The workspace rail prefetches these pages even when they aren't clicked.
      if (['/reports', '/maps', '/explore', '/assistant-activity', '/rtp', '/land-use-plans',
        '/plans', '/programs', '/invoicing', '/models', '/scenarios', '/county-runs',
        '/safety', '/engagement', '/data-hub', '/knowledge-base', '/aerial', '/help'].includes(u.pathname)) return true;
      return ['/api/health', '/api/workspaces/current', '/api/projects', '/api/workspaces/roster',
        '/api/assistant/context', '/api/map-layers/aerial-orthos'].includes(u.pathname);
    }
    if (method !== 'POST') return false;
    if (u.pathname === '/api/csp-report') return !u.search && ['application/csp-report', 'application/reports+json'].includes(media);
    const body = JSON.parse(postData);
    if (u.pathname === '/api/projects') return body.projectName === scope?.projectName && body.summary === scope?.projectSummary;
    const routeScoped = (u.pathname === `/api/projects/${synthetic?.projectId}/records` && body.recordType === 'issue')
      || (u.pathname === '/api/funding-opportunities' && body.projectId === synthetic?.projectId)
      || (u.pathname === '/api/invoicing/invoices' && body.projectId === synthetic?.projectId && body.workspaceId === synthetic?.workspaceId && body.status === 'draft' && !body.fundingAwardId);
    return routeScoped && scope?.write?.route === u.pathname && JSON.stringify(body) === JSON.stringify(scope.write.body);
  } catch { return false; }
}

function checkSourceLocks(root, home) {
  const locks = JSON.parse(fs.readFileSync(path.join(home, 'source-lock.json')));
  assert.deepEqual(Object.keys(locks.operatorSources).sort(), ['../report/report-steps.cjs', '../report/safeguards.cjs', '../report/source-adapter.cjs']);
  for (const [file, hash] of Object.entries(locks.operatorSources)) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(home, file))).digest('hex'), hash, 'Operator copy differs');
  }
  for (const [file, hash] of Object.entries(locks.sha256)) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex'), hash, 'Pinned source differs');
  }
}

function validateQueue(rows, titles, expanded, projectId) {
  assert.ok(uuid(projectId), 'Missing project identity');
  assert.ok(rows.every(r => r.title.length > 0), 'Empty queue receipt');
  assert.equal(new Set(rows.map(r => r.title)).size, rows.length, 'Duplicate queue receipt');
  for (const title of titles) assert.equal(rows.filter(r => r.title === title).length, 1, 'Missing known queue work');
  const knownVisible = rows.filter(r => titles.includes(r.title) && r.visible);
  assert.equal(knownVisible.length, expanded ? 7 : 6, 'Queue overflow visibility differs');
  for (const row of rows.filter(r => titles.includes(r.title))) assert.equal(row.href, `/projects/${projectId}#project-issues`, 'Issue destination differs');
}

function validateTarget(actual, expected) {
  assert.equal(actual.path, expected.path, 'Destination path differs');
  assert.equal(actual.query, expected.query, 'Destination scope differs');
  assert.equal(actual.hash, expected.hash, 'Destination anchor differs');
  assert.equal(actual.visible, true, 'Target is not visible');
  assert.equal(actual.selected, true, 'Wrong grants tab');
  assert.equal(actual.identity, true, 'Target lost saved identity');
}

function validateFocusRing(row) {
  const r = row.ring;
  assert.ok(r && r.width === row.width && r.height === 900 && r.panel === true &&
    row.outline === 'solid' && r.thickness === 3 && r.offset === 3 &&
    typeof r.color === 'string' && r.color.length > 0 && !/transparent|^rgba\([^)]*,\s*0(?:\.0+)?\)$|\/\s*0(?:\.0+)?%?\)$/.test(r.color), 'Missing keyboard outline');
  for (const edge of ['left','top','right','bottom']) {
    const gap = (edge === 'left' || edge === 'top' ? r.box[edge] - r.clip[edge] : r.clip[edge] - r.box[edge])
      - r.thickness - r.offset;
    assert.ok([r.box[edge], r.clip[edge], r.gaps[edge], gap].every(Number.isFinite) &&
      r.gaps[edge] === gap && gap >= 0, 'Clipped keyboard outline at ' + edge);
  }
  assert.ok(r.clip.left >= 0 && r.clip.top >= 0 && r.clip.right <= r.width &&
    r.clip.bottom <= r.height && r.box.right > r.box.left && r.box.bottom > r.box.top &&
    r.clear === true, 'Obscured keyboard outline');
}

function validateCompletion(o) {
  for (const key of ['blockedRequests', 'httpErrors', 'findings']) assert.equal(o[key].length, 0, 'Retained failure requires review');
  assert.equal(o.console.length, 0, 'Console warnings or errors require review');
  const names = ['health-start', 'sign-up', 'confirm-email', 'create-project', 'queue-setup', 'queue-desktop', 'queue-phone', 'health-end'];
  assert.deepEqual(o.steps.map(s => s.step), names, 'Missing or reordered step');
  assert.ok(o.steps.every(s => s.status === 'passed'), 'Incomplete step');
  assert.deepEqual(o.queueWidths, [1440, 390]);
  const deadlines = o.responses.filter(row => row.kind === 'deadline');
  assert.deepEqual(deadlines.map(row => [row.width, row.offset]), [[1440, 720], [390, -840]], 'Missing opposite browser zones');
  assert.notEqual(deadlines[0].browserDay, deadlines[1].browserDay, 'Browser dates must differ');
  assert.equal(deadlines[0].dueOn, deadlines[1].dueOn, 'Invoice deadline changed');
  for (const row of deadlines) {
    const days = (Date.parse(row.dueOn) - Date.parse(row.utcDay)) / 86400000;
    assert.ok(row.visible && !row.overdue && [6,7].includes(days) && row.relative === 'In ' + days + ' days', 'Workspace deadline differs');
  }
  const activations = o.responses.filter(r => r.kind === 'keyboard-activation');
  const expected = [1440, 390].flatMap(w => ['overflow','project','opportunity','invoice','work'].map(n => n+'-'+w));
  assert.deepEqual(activations.map(r => r.name+'-'+r.width), expected, 'Missing or duplicate keyboard evidence');
  for (const row of activations) {
    assert.ok(row.tag === (row.name === 'overflow' ? 'SUMMARY' : 'A') && row.key === 'Enter'
      && Number.isInteger(row.tabs) && row.tabs > 0 && row.tabs <= 120 && row.order >= 0 && row.focus === true
      && row.visible === true && row.image === 'key-'+row.name+'-'+row.width+'.png', 'Inaccessible keyboard action');
    validateFocusRing(row);
  }
  assert.equal(o.responses.filter(r => r.kind === 'scoped-grant-destination').length, 4);
  assert.equal(o.responses.filter(r => r.kind === 'invoice-destination').length, 2);
  assert.equal(o.screens.length, 12, 'Missing desktop or phone screen evidence');
  assert.ok(o.screens.every(s => s.complete === true && s.violations.length === 0 && s.incompleteRules.length === 0), 'Incomplete accessibility reading');
  assert.ok(uuid(o.synthetic?.projectId) && uuid(o.synthetic?.workspaceId));
  assert.equal(o.synthetic.issueCount, 7);
  const files = new Set(o.screens.map(s => `${s.screen}-${s.width}`));
  assert.equal(files.size, 12, 'Duplicated screen evidence');
}

module.exports = { ...base, browserAllowed, checkSourceLocks, validateQueue, validateTarget, validateCompletion, validateFocusRing, scrubTree, validateCaptureText, accountMask };
