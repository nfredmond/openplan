'use strict';
const assert = require('node:assert/strict');
const ORIGIN = 'http://localhost:3590';
const AUTH = 'http://127.0.0.1:58591';
const MAIL = 'http://127.0.0.1:58594';
const normalize = value => String(value).replace(/\s+/g, ' ').trim();

// Restrict browser requests before they leave the isolated browser context.
function browserAllowed(value, method = 'GET', recipient = null, body) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'about:') return url.href === 'about:blank' || url.href === 'about:srcdoc';
    if (url.protocol === 'data:') return method === 'GET';
    if (url.protocol === 'blob:') return method === 'GET' && url.origin === ORIGIN;
    if (url.origin === ORIGIN) return !/\/public-share(?:\/|$)/.test(url.pathname);
    if (url.origin === AUTH) {
      // The isolated app and Auth have different ports. Only the expected
      // endpoints need a browser preflight. Authorize the actual request separately.
      if (method === 'OPTIONS') return ['/auth/v1/signup', '/auth/v1/token', '/auth/v1/user'].includes(url.pathname);
      if (method === 'GET' && url.pathname === '/auth/v1/user') return true;
      if (method === 'GET' && url.pathname === '/auth/v1/verify') return url.searchParams.get('type') === 'signup';
      if (method !== 'POST' || !/^recipient-[a-f0-9]{24}@openplan\.test$/.test(recipient)) return false;
      if (url.pathname === '/auth/v1/signup') return JSON.parse(body).email === recipient;
      if (url.pathname !== '/auth/v1/token') return false;
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') return JSON.parse(body).email === recipient;
      return grant === 'pkce' || grant === 'refresh_token';
    }
    return false;
  } catch { return false; }
}

// No direct application writes, mailbox deletion, redirects or Auth admin reads.
function nodeAllowed(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return (url.origin === ORIGIN && url.pathname === '/api/health' && !url.search)
      || (url.origin === MAIL && (url.pathname === '/api/v1/search' || /^\/api\/v1\/message\/[^/]+$/.test(url.pathname)));
  } catch { return false; }
}

function validateStack(text) {
  const section = name => {
    const match = text.match(new RegExp('^\\[' + name.replaceAll('.', '\\.') + '\\][ \\t]*\\r?\\n([\\s\\S]*?)(?=^\\[|$(?![\\s\\S]))', 'm'));
    assert.ok(match, 'Missing stack section ' + name);
    return match[1];
  };
  assert.match(text, /^project_id\s*=\s*"award1212"\s*$/m, 'Wrong stack project');
  assert.match(section('api'), /^port\s*=\s*58591\s*$/m, 'Wrong stack API port');
  assert.match(section('inbucket'), /^port\s*=\s*58594\s*$/m, 'Wrong isolated Mailpit port');
  assert.match(section('auth'), /^site_url\s*=\s*"http:\/\/localhost:3590"\s*$/m, 'Wrong Auth site');
  assert.match(section('auth.email'), /^enable_confirmations\s*=\s*true\s*$/m, 'Signup confirmation must stay enabled');
  if (/^\[auth.email.smtp\]/m.test(text)) assert.match(section('auth.email.smtp'), /^enabled\s*=\s*false\s*$/m, 'External SMTP is forbidden');
}

function validateCreatedRecipient(sent, row, expected) {
  assert.equal(sent.name, expected.name, 'Wrong synthetic recipient request');
  assert.equal(sent.recipientKind, 'municipality', 'Wrong recipient kind request');
  assert.equal(row?.name, expected.name, 'Wrong synthetic recipient response');
  assert.equal(row?.recipient_kind, 'municipality', 'Wrong returned recipient kind');
  assert.equal(row?.measure_fund_id, expected.measureId, 'Recipient response escaped the synthetic fund');
}

function validateProgramDialog(state) {
  assert.equal(state?.count, 1, 'Expected one live native program dialog');
  assert.equal(state.tag, 'DIALOG', 'Program creator must use a native dialog');
  assert.equal(state.modal, true, 'Program creator must be live and modal');
  assert.equal(state.testId, 'guided-flow-create-program', 'Wrong native program dialog');
}

function validateFullBounds(bounds, width) {
  assert.ok(bounds?.visible && bounds.width === width, 'Wrong full-screen subject');
  assert.ok(bounds.top >= -1 && bounds.bottom > bounds.top && bounds.bottom <= bounds.height + 1, 'Incomplete full-screen subject');
  assert.ok(bounds.hiddenScrollers === 0 && bounds.clippedDialog === false, 'Unmeasured vertical content');
}

function validateGeometry(before, after) {
  assert.equal(after.width, before.width, 'Scanner changed viewport width');
  assert.equal(after.height, before.height, 'Scanner changed viewport height');
  assert.equal(after.stylesRestored, true, 'Scanner did not restore inline styles');
  assert.equal(after.scrollRestored, true, 'Scanner did not restore scroll positions');
  assert.equal(after.horizontalScroll, before.horizontalScroll, 'Scanner changed horizontal geometry');
}

// Compare named figures, not a currency string found anywhere on the page.
function validateLedger(values, expected) {
  const names = { asked: 'Asked for', paid: 'Paid out', waiting: 'Waiting on us', remaining: 'Left of what was allocated' };
  assert.ok(values, 'The claim ledger is absent');
  for (const [key, title] of Object.entries(names)) {
    assert.equal(typeof values[title], 'string', 'Missing ledger figure ' + title);
    const observed = Number(values[title].replace(/[^0-9.-]/g, ''));
    assert.ok(/\d/.test(values[title]) && /\$|USD/.test(values[title]), 'Ledger figure is not USD money: ' + title);
    assert.equal(observed, expected[key], 'Ledger figure differs: ' + title);
  }
}

// Chrome receives these two functions directly. Neither depends on a layout class or an action.
function claimRecord(reference, recipient, root = document) {
  const name = 'Claim ' + reference + ' for ' + recipient;
  const matches = [...root.querySelectorAll('article')].filter(el => el.getAttribute('aria-label') === name);
  if (matches.length !== 1) throw Error('Missing or duplicate named claim');
  const record = matches[0];
  if (!record.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
      record.closest('[hidden],[inert],[aria-hidden="true"]') || !record.getClientRects().length)
    throw Error('Hidden claim');
  return record;
}
function claimSnapshot(record) {
  const badges = [...record.querySelectorAll('[data-slot="badge"][data-tone]')];
  if (badges.length !== 1 || !badges[0].checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
      badges[0].closest('[hidden],[inert],[aria-hidden="true"]') || !badges[0].getClientRects().length)
    throw Error('Missing, hidden or duplicate claim status');
  const documents = [...record.querySelectorAll('ul > li')].map(item => {
    const wrapper = item.querySelector(':scope > span'), role = wrapper?.querySelector(':scope > span');
    if (!wrapper?.checkVisibility({ visibilityProperty:true, opacityProperty:true }) ||
        !role?.checkVisibility({ visibilityProperty:true, opacityProperty:true }) ||
        role.closest('[hidden],[inert],[aria-hidden="true"]')) throw Error('Invisible backup identity');
    return { title:[...wrapper.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim(),
      role:role.innerText.trim() };
  });
  return { text: record.innerText, documents, badge: badges[0].innerText.trim(), buttons: record.querySelectorAll('button').length };
}
function validateDisplay(snapshot, expected) {
  const { text, badge, buttons } = snapshot;
  const { reference, recipient, status, period, category, purpose, fy, amount } = expected;
  assert.equal(badge, status, 'Wrong saved status');
  const display = normalize(text);
  assert.ok(purpose && fy && category && display.includes(purpose + ' · ' + fy + ' · ' + period + ' · Claim ' + reference), 'Wrong recorded purpose or period');
  assert.ok(!display.includes(category), 'Unexpected internal code on a confirmed claim');
  const count = expected.documentCount === undefined ? 0 : expected.documentCount;
  assert.ok(count === 0 || count === 1, 'Unknown backup count');
  const words = display.match(/\b(?:No backup attached|\d+ backup documents? attached)\b/g) || [];
  assert.deepEqual(words,[count === 1 ? '1 backup document attached' : 'No backup attached'],'Claim backup count differs');
  if (count === 1) {
    assert.ok(typeof expected.backupTitle === 'string' && expected.backupTitle.startsWith('Synthetic backup ') &&
      display.includes(expected.backupTitle) && display.includes('Other backup'), 'Claim backup identity differs');
  } else assert.ok(!display.includes('Other backup') && !display.includes('Synthetic backup '), 'Unexpected backup identity');
  assert.deepEqual(snapshot.documents ?? [], count === 1 ? [{ title:expected.backupTitle, role:'Other backup' }] : [], 'Claim backup record differs');
  for (const required of [recipient, 'Claim ' + reference, period])
    assert.ok(display.includes(required), 'Claim display omitted ' + required);
  assert.ok(!display.includes('Backup records unavailable'), 'Failed backup read is not an empty backup list');
  const figures = { 100: ['$100.00 claimed', '$10.00 retained', '$90.00 net'], 50: ['$50.00 claimed', '$5.00 retained', '$45.00 net'] };
  assert.ok(Object.hasOwn(figures, amount), 'Unknown claim fixture');
  assert.deepEqual(display.match(/\$[0-9,.]+ (?:claimed|retained|net)\b/g), figures[amount], 'Wrong claim amounts');
  if (['Paid', 'Denied', 'Withdrawn'].includes(status)) assert.equal(buttons, 0, 'Closed claim still has actions');
  if (status === 'Paid') {
    assert.match(expected.paidOn || '', /^\d{4}-\d{2}-\d{2}$/, 'Missing saved payment date');
    assert.deepEqual(display.match(/\bpaid \d{4}-\d{2}-\d{2}\b/g), ['paid ' + expected.paidOn], 'Wrong date of payment');
  }
  if (status === 'Denied') assert.ok(display.includes('Denied because: Synthetic denial: this expense lacks the requested supporting record.'), 'Wrong denial reason');
}

function validateCleared(state) {
  assert.deepEqual(state,{ description:null, oldText:false, boxes:1, receipt:'' },'Prior decision feedback survived');
}

function validateReview(snapshot, expected) {
  assert.equal(snapshot.focused, true, 'Decision review focus');
  assert.equal(snapshot.scoped, true, 'Decision review is outside this claim');
  assert.equal(normalize(snapshot.heading), expected.action, 'Decision review heading');
  assert.equal(normalize(snapshot.summary), expected.summary, 'Decision review claim, recipient, purpose, amounts or period');
  assert.deepEqual(snapshot.buttons, [expected.confirmation,'Cancel'], 'Decision review buttons');
}

function validateDecisionRequest(sent, expected) {
  assert.equal(sent.status, expected.status, 'Decision status differs');
  assert.ok(typeof sent.expectedUpdatedAt === 'string' && sent.expectedUpdatedAt.length > 0, 'Decision omitted the reviewed version');
  assert.equal(sent.expectedUpdatedAt, expected.updatedAt, 'Decision did not use the reviewed version');
  if (sent.status === 'denied') assert.ok(sent.denialReason?.trim(), 'Denial omitted its reason');
  if (sent.status === 'paid') assert.match(sent.paidOn || '', /^\d{4}-\d{2}-\d{2}$/, 'Payment omitted its date');
}

function validateStatement(html, { title, fiscalYear }) {
  assert.ok(Buffer.byteLength(html) >= 1000, 'Statement bytes are empty or truncated');
  assert.match(html, /<!doctype html|<html[\s>]/i, 'Statement is not HTML');
  assert.match(html, /<h[1-6][\s>]/i, 'Statement has no document heading');
  assert.ok(html.includes(title) && html.includes(fiscalYear), 'Statement identity differs');
  assert.ok(!/<script\b|\son[a-z]+\s*=|<base\b|<iframe\b|<form\b|<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(html), 'Statement has active content');
  assert.ok(!/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|[?&](?:token|token_hash|access_token|refresh_token)=/i.test(html), 'Statement contains secret material');
  return true;
}

const REQUIRED_STEPS = ['health-start', 'sign-up', 'confirm-email', 'set-workspace-place', 'program-visible-create', 'fund-visible-setup', 'periods-visible-create-and-allocate', 'period-category-switch', 'draft-visible-file-and-submit', 'later-visible-file', 'review-approve-pay-visible', 'deny-visible', 'statement-visible-open-and-retain', 'phone-visible-navigation', 'health-end'];
function validateOpened(first, reload) {
  assert.equal(first.href, reload.href, 'Statement changed address');
  assert.equal(first.redirects, 0, 'Statement redirected');
  assert.equal(first.status, 200, 'Statement did not open successfully');
  assert.equal(first.mime, 'text/html', 'Statement type differs');
  assert.ok(first.bytes >= 1000 && first.bytes === reload.bytes, 'Statement size differs');
  assert.ok(first.text.trim() && first.text === reload.text, 'Statement text changed');
  assert.ok(first.html?.length >= 1000 && first.html === reload.html, 'Statement markup changed');
}

function validateFigures(rows) {
  const amounts = [['Where the money came from', 'USD 2,000.00'], ['What cities and districts asked for', 'USD 100.00'], ['What the fund paid out', 'USD 90.00']];
  for (const [heading, amount] of amounts) {
    const found = rows.filter(([name]) => normalize(name).toLowerCase() === heading.toLowerCase());
    assert.equal(found.length, 1, 'Missing or duplicate statement heading: ' + heading);
    assert.equal(normalize(found[0][1]), amount, 'Wrong statement amount: ' + heading);
  }
}
function validatePurposeRows(rows) {
  const expected = [
    ['Synthetic first half', 'Synthetic prior streets', '100% of what is left to divide', 'USD 1,000.00', 'USD 100.00'],
    ['Synthetic second half', 'Synthetic later access', '100% of what is left to divide', 'USD 1,000.00', 'USD 0.00'],
  ];
  assert.equal(rows.length, expected.length, 'Unexpected number of statement purposes');
  for (const row of expected) {
    const matches = rows.filter(actual => normalize(actual[0]) === row[0]);
    assert.equal(matches.length, 1, 'Missing or duplicate purpose period');
    assert.deepEqual(matches[0].map(normalize), row, 'Period, purpose, share or amount differs');
  }
}
function validateTables(rows) {
  const expected = { 'measure-receipts': 'What the fund has received', 'measure-apportionment': 'The figures the ordinance apportions on', 'measure-moe': 'Maintenance of effort' };
  assert.deepEqual(rows.map(r => r.id).sort(), Object.keys(expected).sort(), 'Missing or duplicate measure table');
  for (const r of rows) {
    assert.equal(r.name, expected[r.id], 'Wrong table label');
    assert.equal(r.tabIndex, 0, 'Table missing from keyboard sequence');
    assert.ok(r.width > 0 && r.width < r.scrollWidth && r.left === 0 && r.after > r.left && r.after <= r.scrollWidth - r.width + 1, 'Table did not scroll');
  }
}
function validateCompletion(observations, backup = false, origin = ORIGIN) {
  validateTables(observations.keyboardTables);
  assert.equal(observations.acceptanceClaim, false, 'Preparation and exercise cannot grant acceptance');
  for (const key of ['blockedRequests', 'findings']) assert.deepEqual(observations[key], [], key + ' requires review');
  if (backup === true) require('./backup-guard.cjs').validate(observations, origin);
  else {
    assert.deepEqual(observations.httpErrors, [], 'httpErrors requires review');
    assert.ok(!observations.console.some(entry => ['error', 'pageerror'].includes(entry.kind)), 'Console errors require review');
  }
  for (const required of REQUIRED_STEPS) assert.equal(observations.steps.filter(entry => entry.step === required && entry.status === 'passed').length, 1, 'Missing or duplicate step: ' + required);
  for (const slug of ['program-guided-review', 'periods-and-receipts', 'later-period-categories', 'earlier-period-categories', 'draft-claim', 'submitted-claims', 'final-ledger', 'actual-annual-statement', 'phone-navigation-return']) {
    for (const width of [1440, 390]) assert.equal(observations.screens.filter(row => row.screen === slug && row.width === width).length, 1, 'Missing or duplicate screen: ' + slug + ' at ' + width);
  }
  assert.equal(observations.artifacts.length, 1, 'A usable statement is required');
  assert.ok(observations.artifacts[0].bytes >= 1000 && /^[a-f0-9]{64}$/.test(observations.artifacts[0].sha256), 'Statement custody is incomplete');
}
module.exports = { validateCleared, validateReview, claimRecord, claimSnapshot, validateDisplay, browserAllowed, nodeAllowed, validateStack, validateCreatedRecipient, validateProgramDialog, validateGeometry, validateFullBounds, validateLedger, validateDecisionRequest, validateStatement, validateCompletion, validateTables, validateOpened, validateFigures, validatePurposeRows, REQUIRED_STEPS, normalize };
