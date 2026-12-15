'use strict';
// Pure Node controls. No browser module, application suite or socket is opened.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const S = require('./queue-guards.cjs');
const A = require('./queue-adapter.cjs');
const browser = require('./queue-browser.cjs');
const root = __dirname;
S.checkSourceLocks(browser.HARNESS, root);
let checks = 0;
const good = fn => { fn(); checks++; };
const bad = (fn, message) => { assert.throws(fn, message); checks++; };
for (const file of ['queue-browser.cjs', 'queue-steps.cjs', 'queue-guards.cjs', 'queue-adapter.cjs']) good(() => new vm.Script(fs.readFileSync(path.join(root, file), 'utf8')));
const raw = fs.readFileSync(path.join(browser.HARNESS, 'qa-harness/award-job-journey.js'), 'utf8');
const helper = fs.readFileSync(path.join(browser.HARNESS, 'qa-harness/journey-browser-lib.js'), 'utf8');
good(() => {
  const setup = A.generateSetup(raw);
  for (const forbidden of ["step('set-workspace-place'", "step('set-study-place'", "step('track-ss4a'", 'async function memberTries', 'async function directWrite', 'buildAwardJourney(state)']) assert.ok(!setup.includes(forbidden));
  for (const expected of ["step('health-start'", "step('sign-up'", "step('confirm-email'", "step('create-project'", 'await bridge.report(']) assert.ok(setup.includes(expected));
  assert.ok(A.generateSignup(helper).includes('await relay(email, secrets)'));
});
good(() => A.generateSetup(raw.replace('async function main() {', '// harmless formatting note\nasync function main() {')));
bad(() => A.generateSetup(raw.replace("    await step('create-project',", "    await step('missing-create-project',")), /anchor/);
bad(() => A.generateSignup(helper.replace('  const tokenSha256 = lib.confirmationTokenHash(link);', '  const missing = 1;')), /anchor/);
const uuid = '11111111-1111-4111-8111-111111111111';
const titles = Array.from({ length: 7 }, (_, i) => `known-${i}`);
const rows = titles.map((title, i) => ({ title, href: `/projects/${uuid}#project-issues`, visible: i < 6 }));
good(() => S.validateQueue(rows, titles, false, uuid));
good(() => S.validateQueue(rows.map(r => ({ ...r, visible: true })), titles, true, uuid));
good(() => S.validateQueue(rows.map(r => ({ ...r, ignoredDecoration: 'harmless' })), titles, false, uuid));
bad(() => S.validateQueue(rows.slice(0, 6), titles, false, uuid), /known queue/);
bad(() => S.validateQueue(rows.map(r => ({ ...r, visible: true })), titles, false, uuid), /visibility/);
bad(() => S.validateQueue(rows.map(r => ({ ...r, href: '/grants' })), titles, false, uuid), /destination/);
const { queueReceipts, settledQueueLayout } = require('./queue-steps.cjs');
function layout(width, topRequired, overrides = {}) {
  const side = width === 390 ? 0 : 240;
  const values = { '.op-cart-rail': { right: side }, '.op-cart-hdr': { bottom: 64 },
    '.op-cart-surface': {}, main: {}, 'main h1, .op-cart-surface__hd h1': { top: 95 } };
  const document = { querySelector(key) {
    if (overrides[key] === null || !values[key]) return null;
    const data = { width: 100, left: side, ...values[key], ...overrides[key] };
    return { checkVisibility: () => !data.hidden, getAnimations: () => data.animations || [], getBoundingClientRect: () => data };
  } };
  return vm.runInNewContext('(' + settledQueueLayout.toString() + ')', { document, innerWidth: width })(width, topRequired);
}
const heading = 'main h1, .op-cart-surface__hd h1';
good(() => assert.equal(layout(1440, true).left, 240));
good(() => assert.equal(layout(390, true).title, 0));
good(() => assert.equal(layout(1440, true, { main: { left: 239.5 } }).main, 239.5));
good(() => assert.equal(layout(390, false, { [heading]: { top: 41 } }).belowHeader, false));
for (const change of [{ [heading]: null }, { [heading]: { left: 197 } }, { [heading]: { top: 40 } },
    { '.op-cart-hdr': { left: 200 } }, { '.op-cart-surface': { left: 200 } }, { main: { left: 200 } },
    { '.op-cart-rail': { right: 0 } }, { main: { hidden: true } },
    { main: { animations: [{ pending: true }] } }, { main: { animations: [{ playState: 'running' }] } }]) {
  good(() => assert.equal(layout(1440, true, change), false));
}
function collapsedNodes(links) {
  return links.map(({title,visible,href}) => ({
    innerText: visible ? title : '',
    querySelector: () => ({ innerText: visible ? title : '', textContent: ' ' + title + ' ',
      checkVisibility: () => visible, closest: () => null, getClientRects: () => visible ? [{}] : [], getAttribute: () => href }),
  }));
}
const withOverflow = rows.concat(['Grant decision', 'Funding gap'].map(title => ({ title, visible: false, href: '/grants' })));
good(() => S.validateQueue(queueReceipts(collapsedNodes(withOverflow)), titles, false, uuid));
good(() => S.validateQueue(queueReceipts(collapsedNodes(withOverflow.map(r => ({...r, visible:true})))), titles, true, uuid));
bad(() => S.validateQueue(queueReceipts(collapsedNodes(withOverflow)), titles, true, uuid), /visibility/);
bad(() => S.validateQueue([...rows,rows[0]], titles, false, uuid), /Duplicate/);
bad(() => S.validateQueue(rows, titles, false, uuid.replace('1','2')), /destination/);
bad(() => S.validateQueue([...rows, { title:'' }], titles, false, uuid), /Empty/);
const target = { path: '/grants', query: '?focusProjectId=' + uuid, hash: '#grants-funding-need-editor', visible: true, selected: true, identity: true };
good(() => {
  const value = { text: 'A quote " and address http://example.invalid/private?token=synthetic', flags: [false, 2] };
  const clean = S.scrubTree(value, s => s.replace(/https?:\/\/[^\s]+/g, '[omitted]'));
  assert.deepEqual(JSON.parse(JSON.stringify(clean)), { text: 'A quote " and address [omitted]', flags: [false, 2] });
  assert.equal(value.text.includes('token='), true);
});
good(() => S.validateTarget({ ...target, color: 'harmless' }, target));
for (const [key, value, reason] of [['path', '/invoicing', /path/], ['query', '', /scope/], ['hash', '#wrong', /anchor/], ['visible', false, /visible/], ['selected', false, /tab/], ['identity', false, /identity/]]) bad(() => S.validateTarget({ ...target, [key]: value }, target), reason);
const scope = { recipient: 'synthetic@openplan.test', projectName: 'Synthetic project', projectSummary: 'Synthetic only', write: { route: `/api/projects/${uuid}/records`, body: { recordType: 'issue', title: 'Synthetic issue' } } };
const synthetic = { projectId: uuid, workspaceId: uuid };
const recordScope = { ...synthetic, opportunityId: uuid.replace('1', '2') };
const flightHeaders = { rsc: '1', 'next-router-prefetch': '1', 'next-router-segment-prefetch': '/_tree' };
const prefetchUrl = browser.ORIGIN + '/grants/award-conditions?_rsc=R1-X';
function prefetch({ url = prefetchUrl, method = 'GET', scope = recordScope, h = flightHeaders, navigation = false } = {}) {
  return S.browserAllowed(url, method, scope, null, undefined, '', { headers: () => h, isNavigationRequest: () => navigation });
}
good(() => assert.equal(prefetch(), true));
good(() => assert.equal(prefetch({ h: { ...flightHeaders, accept: '*/*' } }), true));
for (const change of [
  { navigation: true }, { method:'HEAD' }, { method:'POST' }, { scope: synthetic },
  { url: prefetchUrl.replace('3590','3591') }, { url: prefetchUrl + '&_rsc=more' },
  { url: prefetchUrl + '&opportunityId=' + uuid }, { url: prefetchUrl + '&awardId=' + uuid },
  { url: prefetchUrl + '&unknown=1' }, { url: prefetchUrl.replace('R1-X','') },
  { url: prefetchUrl + '#other' }, { url: prefetchUrl.replace('_rsc','other') },
  ...Object.keys(flightHeaders).map(k => ({ h: { ...flightHeaders, [k]: '' } })),
]) good(() => assert.equal(prefetch(change), false));
for (const path of ['/grants/bca/' + uuid + '?_rsc=test', '/grants/award-conditions?opportunityId=' + recordScope.opportunityId + '&_rsc=test']) {
  const url = browser.ORIGIN + path;
  good(() => assert.ok(S.browserAllowed(url, 'GET', recordScope)));
  good(() => assert.equal(S.browserAllowed(url.replace(/\d/, '5'), 'GET', recordScope), false));
  good(() => assert.equal(S.browserAllowed(url.replace('1111111-', '0000000-'), 'GET', recordScope), false));
  good(() => assert.equal(S.browserAllowed(url + '&awardId=' + uuid, 'GET', recordScope),false));
  good(() => assert.equal(S.browserAllowed(url, 'POST', recordScope, {}, '{}'),false));
}
for (const route of ['/api/assistant/context','/api/map-layers/aerial-orthos','/maps','/invoicing','/reports']) {
  good(() => assert.ok(S.browserAllowed(browser.ORIGIN+route+'?_rsc=synthetic', 'GET', null, scope)));
  good(() => assert.equal(S.browserAllowed(browser.ORIGIN+route, 'POST', null, scope, '{}'),false));
  good(() => assert.equal(S.browserAllowed('https://example.invalid'+route, 'GET', null, scope),false));
}
good(() => assert.ok(S.browserAllowed(browser.ORIGIN+'/api/csp-report', 'POST', null, scope, '{}', 'application/csp-report')));
good(() => assert.equal(S.browserAllowed(browser.ORIGIN+'/api/csp-report', 'POST', null, scope, '{}', 'application/json'),false));
good(() => assert.ok(S.browserAllowed('data:image/png;base64,AA==')));
good(() => assert.equal(S.browserAllowed('data:text/html,x'),false));
for (const p of ['/', '/terms', '/privacy', '/legal', '/icon.svg']) {
  good(() => assert.ok(S.browserAllowed(browser.ORIGIN+p+'?_rsc=test', 'GET', null, scope)));
  good(() => assert.equal(S.browserAllowed(browser.ORIGIN+p, 'POST', null, scope, '{}'), false));
}
for (const p of ['signup','token','user']) {
  good(() => assert.ok(S.browserAllowed(browser.AUTH+'/auth/v1/'+p, 'OPTIONS', null, scope)));
  good(() => assert.equal(S.browserAllowed('https://example.invalid/auth/v1/'+p, 'OPTIONS', null, scope), false));
}
good(() => assert.equal(S.browserAllowed(browser.AUTH+'/auth/v1/admin/users', 'OPTIONS', null, scope), false));
good(() => assert.equal(S.browserAllowed(browser.AUTH+'/auth/v1/signup', 'POST', null, scope, '{"email":"other@openplan.test"}'), false));
good(() => assert.ok(S.browserAllowed('http://localhost:3590/dashboard', 'GET', null, scope)));
good(() => assert.ok(S.browserAllowed('http://localhost:3590' + scope.write.route, 'POST', synthetic, scope, JSON.stringify(scope.write.body, null, 2))));
good(() => S.validateCaptureText('Synthetic queue, with harmless punctuation.', ['test-secret-password']));
const owner = 'report-' + 'a'.repeat(24) + '@openplan.test';
const label = { text: owner, left: 22.5, top: 832.5, right: 216, bottom: 850 };
const area = { text: 'Workspace ' + owner + ' owner', labels: [label], width: 1440, height: 900, scale: 1 };
const mask = view => S.accountMask(view, owner, [owner, 'test-secret-password']);
good(() => assert.deepEqual(mask(area).mask, { left: 20, top: 830, width: 198, height: 22 }));
good(() => assert.equal(mask({ ...area, text:'Phone', width:390, labels:[] }).mask, null));
good(() => assert.deepEqual(mask({ ...area, text: 'Synthetic ' + area.text }).mask, mask(area).mask));
bad(() => mask({ ...area, text: area.text + ' ' + owner }), /visible account/);
bad(() => mask({ ...area, text: area.text + ' someone@openplan.test' }), /address/);
bad(() => mask({ ...area, text: area.text + ' test-secret-password' }), /credential/);
bad(() => mask({ ...area, labels:[{ ...label, right: 241 }] }), /bounds/);
bad(() => mask({ ...area, labels:[{ ...label, text:'other@openplan.test' }] }), /visible account/);
bad(() => mask({ ...area, labels:[] }), /address/);
bad(() => mask({ ...area, width:390 }), /visible account/);
bad(() => mask({ ...area, scale:2 }), /dimensions/);
bad(() => S.validateCaptureText('Signed in as test-secret-password', ['test-secret-password']), /credential/);
bad(() => S.validateCaptureText('Confirm synthetic@openplan.test', []), /address/);
bad(() => S.validateCaptureText('Open https://example.invalid', []), /address/);
good(() => assert.equal(S.browserAllowed('http://localhost:3590/api/engagement/send', 'POST', synthetic, { ...scope, write: { route: '/api/engagement/send', body: {} } }, '{}'), false));
for (const [url, method, body] of [
  ['https://example.invalid/', 'GET'], ['http://localhost:3590/api/engagement/send', 'POST', '{}'],
  ['http://localhost:3590/api/grants-gov/opportunities', 'GET'], ['http://127.0.0.1:58591/rest/v1/projects', 'POST', '{}'],
  ['http://127.0.0.1:58591/auth/v1/admin/users', 'GET'], ['http://127.0.0.1:58591/auth/v1/signup', 'POST', '{"email":"wrong@openplan.test"}'],
  ['http://localhost:3590' + scope.write.route, 'POST', '{"recordType":"decision"}'],
  ['http://localhost:3590/api/invoicing/invoices/' + uuid, 'PATCH', '{"status":"paid"}'],
]) good(() => assert.equal(S.browserAllowed(url, method, null, scope, body), false));
good(() => assert.deepEqual(browser.catalog('374216c698dfae0e0caae86ac26a9b3aa3aef6a6'), { expected: 461, latest: '20261215000200' }));
bad(() => browser.catalog('9451604a21e24a62b9738fbe49b1c36e622f2af3'), /build/);
const env = { actualMigrationCount: 461, actualMigrationLatest: '20261215000200', appOrigin: browser.ORIGIN, buildId: 'synthetic-build', buildTree: browser.HARNESS,
  commit: '374216c698dfae0e0caae86ac26a9b3aa3aef6a6', mailpitOrigin: browser.MAIL, productionMode: 'next-start', stackApiOrigin: browser.AUTH, stackProjectId: 'award1212' };
good(() => browser.validateEnvironment({ ...env, buildId: 'harmless-build-label' }));
bad(() => browser.validateEnvironment({ ...env, buildTree: path.dirname(browser.HARNESS) }), /adjacent pinned/);
bad(() => browser.validateEnvironment({ ...env, actualMigrationCount: 459 }));
const confirmation = { To: [{ Address: 'synthetic@openplan.test' }], Text: browser.AUTH + '/auth/v1/verify?type=signup&token=synthetic-test-token&redirect_to=' + encodeURIComponent(browser.ORIGIN + '/auth/callback') };
good(() => assert.equal(new URL(browser.confirmationUrl(confirmation)).origin, browser.AUTH));
bad(() => browser.confirmationUrl({ ...confirmation, Text: confirmation.Text.replace('type=signup', 'type=recovery') }), /signup/);
const before = { width: 390, height: 900, horizontalScroll: false };
good(() => S.validateGeometry(before, { ...before, stylesRestored: true, scrollRestored: true }));
bad(() => S.validateGeometry(before, { ...before, stylesRestored: false, scrollRestored: true }), /styles/);
good(() => S.validateFullBounds({ visible: true, width: 390, height: 1200, top: 0, bottom: 1199, hiddenScrollers: 0, clippedDialog: false }, 390));
bad(() => S.validateFullBounds({ visible: true, width: 390, height: 900, top: 0, bottom: 1200, hiddenScrollers: 0, clippedDialog: false }, 390), /Incomplete/);
const complete = { blockedRequests: [], httpErrors: [], findings: [], console: [], queueWidths: [1440, 390],
  steps: ['health-start', 'sign-up', 'confirm-email', 'create-project', 'queue-setup', 'queue-desktop', 'queue-phone', 'health-end'].map(step => ({ step, status: 'passed' })),
  responses: [...Array.from({ length: 4 }, () => ({ kind: 'scoped-grant-destination' })), ...Array.from({ length: 2 }, () => ({ kind: 'invoice-destination' }))],
  screens: [1440, 390].flatMap(width => ['queue-collapsed', 'queue-expanded', 'grant-project-target', 'grant-opportunity-target', 'invoice-target', 'my-work'].map(screen => ({ screen, width, complete: true, violations: [], incompleteRules: [] }))),
  synthetic: { projectId: uuid, workspaceId: uuid, issueCount: 7 } };
const ring = width => ({
  width, height:900, panel:true, thickness:3, offset:3, color:'rgb(23, 114, 99)', clear:true,
  box:{left:16,top:70,right:width-16,bottom:838},
  clip:{left:0,top:56,right:width,bottom:844},
  gaps:{left:10,top:8,right:10,bottom:0}
});
const outlineRow = {width:390, outline:'solid', ring:ring(390)};
good(() => S.validateFocusRing(outlineRow));
good(() => S.validateFocusRing({...outlineRow,ring:{...ring(390),color:'rgb(0, 0, 0)'}}));
good(() => S.validateFocusRing({...outlineRow,ring:{...ring(390),color:'rgb(250, 110, 0)'}}));
for (const edge of ['left','top','right','bottom']) {
  const test = ring(390);
  const sign = edge === 'top' || edge === 'left' ? 1 : -1;
  test.box[edge] = test.clip[edge] + sign * 5;
  test.gaps[edge] = -1;
  bad(() => S.validateFocusRing({...outlineRow,ring:test}), new RegExp('Clipped keyboard outline at '+edge));
  test.gaps[edge] = 1;
  bad(() => S.validateFocusRing({...outlineRow,ring:test}), new RegExp('Clipped keyboard outline at '+edge));
}
for (const change of [{clear:false},{offset:0},{thickness:0},{color:'transparent'},
  {color:'rgba(0, 0, 0, 0)'},{color:'color(srgb 0 0 0 / 0)'},{panel:false},{width:1440}]) {
  bad(() => S.validateFocusRing({...outlineRow,ring:{...ring(390),...change}}), /keyboard outline/);
}
bad(() => S.validateFocusRing({...outlineRow,outline:'none'}), /keyboard outline/);
const keyRows = [1440,390].flatMap(width => ['overflow','project','opportunity','invoice','work'].map(name => ({
  kind: 'keyboard-activation', width, name, key: 'Enter', tag: name === 'overflow' ? 'SUMMARY' : 'A', tabs: 4,
  order: 0, visible: true, focus: true, outline:'solid', ring:ring(width), image: 'key-'+name+'-'+width+'.png',
})));
const deadlines = [
  { kind:'deadline', width:1440, offset:720, browserDay:'2026-12-31', utcDay:'2027-01-01', dueOn:'2027-01-08', relative:'In 7 days', visible:true, overdue:false },
  { kind:'deadline', width:390, offset:-840, browserDay:'2027-01-01', utcDay:'2027-01-01', dueOn:'2027-01-08', relative:'In 7 days', visible:true, overdue:false }
];
complete.responses.push(...deadlines, ...keyRows);
for (const error of [{width:390},{offset:0},{browserDay:'2027-01-01'},{dueOn:'2027-01-07'}, {relative:'In 8 days'},{visible:false},{overdue:true}]) {
  bad(() => S.validateCompletion({ ...complete, responses: complete.responses.map(row =>
    row.kind === 'deadline' && row.width === 1440 ? {...row,...error} : row) }), /zones|dates|deadline/);
}
good(() => S.validateCompletion(complete));
good(() => S.validateCompletion({ ...complete, responses: complete.responses.map(r => ({...r,tabs: 11})) }));
bad(() => S.validateCompletion({ ...complete, responses: complete.responses.slice(0,-1) }), /keyboard/);
for (const problem of [{tag:'DIV'},{width:380},{image:'wrong.png'},{key:'click'},{tabs:0},{tabs:121},{order:-1},{focus:false},{visible:false},{ring:null}]) {
  bad(() => S.validateCompletion({ ...complete, responses: complete.responses.map(r => r.name === 'opportunity' ? {...r,...problem} : r) }), /keyboard/);
}
good(() => S.validateCompletion({ ...complete, harmlessNote: 'no effect' }));
for (const key of ['blockedRequests', 'httpErrors', 'findings', 'console']) bad(() => S.validateCompletion({ ...complete, [key]: [{}] }), /review/);
bad(() => S.validateCompletion({ ...complete, steps: complete.steps.slice(0, -1) }), /step/);
bad(() => S.validateCompletion({ ...complete, screens: complete.screens.slice(1) }), /screen evidence/);
bad(() => S.validateCompletion({ ...complete, screens: complete.screens.map(s => ({ ...s, complete: false })) }), /accessibility/);
bad(() => S.validateCompletion({ ...complete, screens: complete.screens.map(s => ({ ...s, incompleteRules: ['color-contrast'] })) }), /accessibility/);
console.log(JSON.stringify({ offlineOnly: true, controls: checks, browserRun: false, acceptanceClaim: false }));
