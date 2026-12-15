#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { stripTypeScriptTypes, createRequire } = require('node:module');
const crypto = require('node:crypto');
const S = require('./safeguards.cjs');
const R = require('./recipient-browser.cjs');
const A = require('./source-adapter.cjs');
const SOURCE = R.HARNESS;
const read = relative => fs.readFileSync(path.join(SOURCE, relative), 'utf8');
const result = { schema: 'private.recipient-offline.v1', acceptanceClaim: false, at: new Date().toISOString(), cases: [], sourcePins: {}, limits: ['No browser, services, HTTP, database, suite or build runs.', 'Production pure functions and isolated route guard fragments run with synthetic inputs.', 'Filing uses query fixtures and response stubs. This does not prove RLS, transaction isolation or complete route behavior.', 'No full React rendering, click, keyboard, artifact transport or screen-reader proof.'] };
async function record(name, fn) {
  try { await fn(); }
  catch (error) {
    result.cases.push({ name, passed: false });
    throw error;
  }
  result.cases.push({ name, passed: true });
}
function compile(source, bindings, names) {
  const js = stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^import[\s\S]*?;\s*/gm, '').replace(/^export /gm, '');
  return vm.compileFunction(js + '\nreturn {' + names.join(',') + '};', Object.keys(bindings))(...Object.values(bindings));
}
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
async function main() {
  for (const file of fs.readdirSync(__dirname).filter(file => file.endsWith('.cjs'))) {
    new vm.Script(fs.readFileSync(path.join(__dirname, file), 'utf8'), { filename: file });
    result.cases.push({ name: 'syntax ' + file, passed: true });
  }
  result.scriptPins = Object.fromEntries(R.KIT_FILES.map(file => [file, sha(fs.readFileSync(path.join(__dirname, file)))]));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, R.MANIFEST), 'utf8'));
  for (const [relative, hash] of Object.entries(manifest.sources)) { assert.equal(sha(fs.readFileSync(path.join(SOURCE, relative))), hash, 'Source moved: ' + relative); result.sourcePins[relative] = hash; }
  R.verifyPinnedSources(SOURCE, manifest.sources);
  R.verifyPinnedSources(R.HARNESS, manifest.harnessSources);
  result.harnessPins = { ...manifest.harnessSources };
  if (R.BACKUP) {
    const backup = require('./claim-backup-controls.cjs').runControls();
    const guard = require('./backup-controls.cjs').runControls();
    assert.equal(backup.cases,62);
    assert.ok(guard.length>=90);
    result.backup = { cases:backup.cases, guard:guard.length };
    for (const row of backup.results) result.cases.push({name:'backup '+row.name, passed:true, outcome:row.outcome});
    for (const name of guard) result.cases.push({name:'guard '+name, passed:true});
  }
  const raw = fs.readFileSync(path.join(R.HARNESS, 'qa-harness/award-job-journey.js'), 'utf8');
  const helper = fs.readFileSync(path.join(R.HARNESS, 'qa-harness/journey-browser-lib.js'), 'utf8');
  const { replaceField, checkRule } = require('./recipient-steps.cjs');
  const { JSDOM } = createRequire(path.join(SOURCE, 'openplan/package.json'))('jsdom');
  const expectReview = {action:'Mark paid',confirmation:'Confirm payment',summary:'Claim A1 for Town. $100.00 claimed. $90.00 net. Road repairs · FY26 · Q1.'};
  const review = {heading:'Mark paid',summary:expectReview.summary,focused:true,scoped:true,buttons:['Confirm payment','Cancel']};
  await record('named decision and harmless spacing', () => {
    S.validateReview(review,expectReview);
    S.validateReview({...review,summary:review.summary.replace('Town.', 'Town.  ')},expectReview);
  });
  for(const [key,bad] of [['heading','Paid'],['focused',false],['scoped',false],['buttons',['Confirm denial','Cancel']],
      ['summary',review.summary.replace('Road repairs','Station access')],['summary',review.summary.replace('Q1','Q2')],['summary',review.summary.replace('90.00','90.01')],
      ['summary',review.summary.replace('A1','A2')],['summary',review.summary.replace('Town','City')]]) {
    await record('wrong decision ' + key + ' ' + String(bad).slice(0,45), () => assert.throws(() => S.validateReview({...review,[key]:bad},expectReview),/Decision review/));
  }
  const cleared = {description:null,oldText:false,boxes:1,receipt:''};
  await record('cleared receipt with reordered fields', () => S.validateCleared({receipt:'',boxes:1,oldText:false,description:null}));
  for (const [key,wrong] of [['description','claim-saved-a1'],['oldText',true],['boxes',0],['boxes',2],['receipt','Claim set to Approved.']]) {
    await record('stale review ' + key + ' ' + String(wrong), () =>
      assert.throws(() => S.validateCleared({...cleared,[key]:wrong}),/Prior decision feedback/));
  }
  const paid = { reference: 'A1', recipient: 'Town', status: 'Paid', paidOn: '2026-12-12', period: 'Q1', category: 'old_roads', purpose:'Road repairs', fy:'FY26', amount: 100 };
  const card = '<article aria-label="Claim A1 for Town">Town. Road repairs · FY26 · Q1 · Claim A1. <span data-slot="badge" data-tone="success">Paid</span> · paid 2026-12-12 · $100.00 claimed · $10.00 retained · $90.00 net. No backup attached.</article>';
  // JSDOM has no layout. Browser checks exercise actual CSS and geometry.
  function inspectCard(html, expected = paid) {
    const { window } = new JSDOM(html);
    try {
      const proto = window.HTMLElement.prototype;
      Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
      proto.getClientRects = function () { return this.hidden ? [] : [1]; };
      proto.checkVisibility = function () { return !this.hidden; };
      const found = S.claimRecord(expected.reference, expected.recipient, window.document);
      S.validateDisplay(S.claimSnapshot(found), expected);
    } finally { window.close(); }
  }
  const withLink={ ...paid, documentCount:1, backupTitle:'Synthetic backup TEST' };
  const linked=card.replace('No backup attached','1 backup document attached <ul><li><span>Synthetic backup TEST<span>Other backup</span></span></li></ul>');
  await record('correct linked document and role',()=>inspectCard(linked,withLink));
  await record('harmless document wrapper spacing',()=>inspectCard(linked.replace('<li>','<li class="pt-2">'),withLink));
  for (const [label,html,pattern] of [
    ['wrong title',linked.replace('backup TEST','backup OTHER'),/backup identity/],
    ['wrong role',linked.replace('Other backup','Receipt'),/backup identity/],
    ['longer title',linked.replace('backup TEST','backup TESTING'),/backup record/],
    ['invisible role',linked.replace('<span>Other','<span hidden>Other'),/Invisible backup/],
    ['duplicated count',linked.replace('<ul>','No backup attached <ul>'),/backup count/],
    ['missing count',linked.replace('1 backup document attached',''),/backup count/],
    ['unavailable',linked.replace('<ul>','Backup records unavailable <ul>'),/Failed backup read/],
  ]) await record('refuse backup '+label,()=>assert.throws(()=>inspectCard(html,withLink),pattern));
  await record('refuse unlinked claim with a backup name',()=>assert.throws(()=>inspectCard(card.replace('</article>',' Other backup</article>')),/Unexpected backup/));
  await record('closed claim has a name and needs no action', () => inspectCard(card));
  await record('harmless unrelated claim and padding survive', () => inspectCard(card.replace('A1 for Town','A10 for Town') + card.replace('<article','<article class="small"')));
  for (const [what, html, why] of [
    ['bare category', card.replace('Road repairs', 'old_roads'), /Wrong recorded purpose/],
    ['category next to label', card.replace('Town. Road', 'Town. old_roads Road'), /Unexpected internal/],
    ['purpose outside detail', card.replace('Road repairs', 'Station access').replace('No backup','Road repairs. No backup'), /Wrong recorded purpose/],
    ['recipient', card.replace('for Town', 'for County'), /Missing or duplicate/],
    ['reference', card.replace('A1 for','A10 for'), /Missing or duplicate/],
    ['duplicate', card + card, /Missing or duplicate/],
    ['hidden', card.replace('<article','<article hidden'), /Hidden claim/],
    ['excluded', card.replace('<article','<article aria-hidden="true"'), /Hidden claim/],
    ['hidden badge', card.replace('<span','<span hidden'), /hidden or duplicate/],
    ['old badge', card.replace('Paid</span>', 'Approved</span> Paid'), /Wrong saved status/],
    ['paid date', card.replace('2026-12-12','2026-12-13'), /Wrong date/],
    ['retention', card.replace('10.00 retained','10.01 retained'), /Wrong claim amounts/],
    ['net', card.replace('90.00 net','89.99 net'), /Wrong claim amounts/],
    ['action', card.replace('</article>','<button>Paid</button></article>'), /still has actions/],
  ]) await record('broken claim ' + what + ' fails', () => assert.throws(() => inspectCard(html), why));
  await record('another saved day survives', () => inspectCard(card.replace('2026-12-12','2026-12-15'),{...paid,paidOn:'2026-12-15'}));
  await record('missing saved day fails', () => assert.throws(() => inspectCard(card,{...paid,paidOn:undefined}),/Missing saved payment date/));
  await record('two payment dates fail', () => assert.throws(() => inspectCard(card.replace('paid 2026-12-12','paid 2026-12-12 paid 2026-12-13')),/Wrong date/));
  const denial = card.replace('Paid</span>', 'Denied</span>').replace('paid 2026-12-12', 'Denied because: Synthetic denial: this expense lacks the requested supporting record.');
  const denied = { ...paid, status: 'Denied' };
  await record('denial retains reason', () => inspectCard(denial, denied));
  await record('broken displayed denial reason fails', () => assert.throws(() => inspectCard(denial.replace('record.', '...'), denied), /Wrong denial reason/));
  function changeNote(previous, mode) {
    const field = { value: previous };
    let ctrl = false, all = false;
    return replaceField({
      click() {}, evaluate: fn => fn(field),
      press(key) {
        assert.equal(key, 'Backspace');
        field.value = all && mode !== 'partial' ? '' : field.value.slice(0, -1);
      },
      type(text) {
        assert.equal(ctrl, false);
        field.value += mode === 'short' ? text.slice(1) : text;
      },
    }, {
      down(key) { ctrl = key === 'Control'; },
      press(key) { all = ctrl && key === 'a'; },
      up(key) { assert.equal(key, 'Control'); ctrl = false; },
    }, 'Later rule', '#measure-rule-note');
  }
  await record('replace retained note beyond the visible line', () => changeNote('Previous source. '.repeat(20)));
  await record('harmless empty field survives', () => changeNote(''));
  await record('broken partial selection fails before typing', () => assert.rejects(changeNote('old note', 'partial'), /Previous value still present/));
  await record('broken typing loses a character', () => assert.rejects(changeNote('', 'short'), /did not retain/));
  const draftRule = { version: 1, categories: [{ id: 'road' }] };
  const submission = { rule: draftRule, effectiveFrom: '2026-07-01', adoptedNote: 'Later' };
  const savedRule = { rule: draftRule, effective_from: '2026-07-01', adopted_note: 'Later' };
  const inspect = (sent, saved) => checkRule({ sent, body: { allocationRule: saved } }, draftRule, '2026-07-01', 'Later');
  await record('submitted and returned rule agree', () => inspect(submission, savedRule));
  await record('harmless rule metadata survives', () => inspect({ ...submission, statedOn: '2026-12-12' }, { ...savedRule, id: 'abc' }));
  for (const [sentKey, savedKey] of [['rule', 'rule'], ['adoptedNote', 'adopted_note'], ['effectiveFrom', 'effective_from']]) {
    await record('broken submitted ' + sentKey, () => assert.throws(() => inspect({ ...submission, [sentKey]: 'prior' }, savedRule), /Submitted rule differs/));
    await record('broken stored ' + savedKey, () => assert.throws(() => inspect(submission, { ...savedRule, [savedKey]: 'prior' }), /Saved rule differs/));
  }
  await record('generated setup and signup compile without executing', () => { A.generateSetup(raw); A.generateSignup(helper); });
  await record('harmless setup comments survive', () => A.generateSetup('// harmless\n' + raw));
  await record('broken setup anchor fails', () => assert.throws(() => A.generateSetup(raw.replace('async function main() {', 'async function renamedMain() {')), /anchor/));
  const env = { ...JSON.parse(fs.readFileSync(path.join(__dirname, 'environment.example.json'), 'utf8')), after526: true, buildTree: R.HARNESS, buildId: 'synthetic-build', commit: 'a'.repeat(40) };
  await record('fixed local environment passes', () => R.validateEnvironment(env));
  await record('harmless environment field order survives', () => R.validateEnvironment(Object.fromEntries(Object.entries(env).reverse())));
  for (const [key, value] of Object.entries({ after526: false, appOrigin: 'https://openplan-zeta.vercel.app', stackApiOrigin: 'http://127.0.0.1:54321', mailpitOrigin: 'http://127.0.0.1:54324', actualMigrationCount: 459, actualMigrationLatest: '20261212000000', commit: 'main', externalSmtp: true, confirmationsRequired: false, productionMode: 'next-dev', buildTree: path.join(R.HARNESS, 'wrong-checkout') })) await record('broken environment ' + key + ' fails', () => assert.throws(() => R.validateEnvironment({ ...env, [key]: value })));
  const reviewedBytes = Buffer.from('reviewed synthetic source\n');
  const fixturePins = { 'first.cjs': sha(reviewedBytes), 'second.cjs': sha(reviewedBytes) };
  await record('reviewed direct source bytes pass', () => R.verifyPinnedSources(SOURCE, fixturePins, () => reviewedBytes));
  await record('harmless source manifest ordering survives', () => R.verifyPinnedSources(SOURCE, Object.fromEntries(Object.entries(fixturePins).reverse()), () => reviewedBytes));
  await record('broken actual source byte fails', () => assert.throws(() => R.verifyPinnedSources(SOURCE, fixturePins, () => Buffer.from('changed')), /Reviewed source differs/));
  await record('broken missing source pins fail', () => assert.throws(() => R.verifyPinnedSources(SOURCE, {}, () => reviewedBytes), /required/));
  await record('broken source traversal fails', () => assert.throws(() => R.verifyPinnedSources(SOURCE, { '../escape.cjs': sha(reviewedBytes) }, () => reviewedBytes), /escaped/));
  await record('broken malformed source hash fails', () => assert.throws(() => R.verifyPinnedSources(SOURCE, { 'file.cjs': 'invalid' }, () => reviewedBytes), /malformed/));
  const syntheticEmail = 'recipient-' + 'a'.repeat(24) + '@openplan.test';
  const mail = { To: [{ Address: syntheticEmail }] };
  await record('exact synthetic signup recipient passes', () => R.validateSignupRecipient(mail, syntheticEmail));
  await record('harmless signup display metadata survives', () => R.validateSignupRecipient({ ...mail, To: [{ ...mail.To[0], Name: 'Synthetic owner' }], Cc: [], Bcc: [] }, syntheticEmail));
  await record('broken different signup recipient fails', () => assert.throws(() => R.validateSignupRecipient({ To: [{ Address: 'recipient-' + 'b'.repeat(24) + '@openplan.test' }] }, syntheticEmail), /Unexpected/));
  await record('broken multiple signup recipients fail', () => assert.throws(() => R.validateSignupRecipient({ To: [...mail.To, ...mail.To] }, syntheticEmail), /Unexpected/));
  await record('broken copied signup recipient fails', () => assert.throws(() => R.validateSignupRecipient({ ...mail, Cc: mail.To }, syntheticEmail), /additional/));
  await record('broken hidden signup recipient fails', () => assert.throws(() => R.validateSignupRecipient({ ...mail, Bcc: mail.To }, syntheticEmail), /additional/));
  await record('broken nonsynthetic signup recipient fails', () => assert.throws(() => R.validateSignupRecipient(mail, 'owner@example.test'), /random synthetic/));
  const recipientRequest = { name: 'Synthetic Example Municipality fixture', recipientKind: 'municipality' };
  const recipientRow = { name: recipientRequest.name, recipient_kind: 'municipality', measure_fund_id: 'synthetic-fund' };
  const expectedRecipient = { name: recipientRequest.name, measureId: 'synthetic-fund' };
  await record('created synthetic fund recipient identity passes', () => S.validateCreatedRecipient(recipientRequest, recipientRow, expectedRecipient));
  await record('harmless recipient response metadata survives', () => S.validateCreatedRecipient({ ...recipientRequest, externalReference: 'synthetic' }, { ...recipientRow, is_active: true }, expectedRecipient));
  await record('broken recipient request name fails', () => assert.throws(() => S.validateCreatedRecipient({ ...recipientRequest, name: 'Wrong' }, recipientRow, expectedRecipient)));
  await record('broken recipient request kind fails', () => assert.throws(() => S.validateCreatedRecipient({ ...recipientRequest, recipientKind: 'other' }, recipientRow, expectedRecipient)));
  for (const [key, value] of Object.entries({ name: 'Wrong', recipient_kind: 'other', measure_fund_id: 'other-fund' })) await record('broken created recipient ' + key + ' fails', () => assert.throws(() => S.validateCreatedRecipient(recipientRequest, { ...recipientRow, [key]: value }, expectedRecipient)));
  const nativeDialog = { count: 1, tag: 'DIALOG', modal: true, testId: 'guided-flow-create-program' };
  await record('live native program dialog passes', () => S.validateProgramDialog(nativeDialog));
  await record('harmless native dialog metadata survives', () => S.validateProgramDialog({ ...nativeDialog, width: 390 }));
  for (const [key, value] of Object.entries({ count: 2, tag: 'DIV', modal: false, testId: 'other-dialog' })) await record('broken native dialog ' + key + ' fails', () => assert.throws(() => S.validateProgramDialog({ ...nativeDialog, [key]: value })));
  const stack = 'project_id = "award1212"\n[api]\nport = 58591\n[inbucket]\nport = 58594\n[auth]\nsite_url = "http://localhost:3590"\n[auth.email]\nenable_confirmations = true\n[auth.email.smtp]\nenabled = false\n';
  await record('isolated signup stack configuration passes', () => S.validateStack(stack));
  await record('harmless stack comment and line endings survive', () => S.validateStack(('# harmless\n' + stack).replace(/\n/g, '\r\n')));
  for (const [before, after] of [['award1212', 'wrong-project'], ['58591', '54321'], ['58594', '54324'], ['http://localhost:3590', 'https://example.test'], ['enable_confirmations = true', 'enable_confirmations = false'], ['enabled = false', 'enabled = true']]) await record('broken stack ' + before + ' fails', () => assert.throws(() => S.validateStack(stack.replace(before, after))));
  const owner = 'recipient-' + 'a'.repeat(24) + '@openplan.test';
  const other = owner.replace('aaa', 'bbb');
  const auth = env.stackApiOrigin + '/auth/v1/';
  await record('local app and exact owner signup pass', () => {
    assert.ok(S.browserAllowed(env.appOrigin + '/programs'));
    assert.ok(S.browserAllowed(auth + 'signup', 'POST', owner, JSON.stringify({ email: owner })));
    assert.ok(S.browserAllowed(auth + 'signup?example=1', 'POST', owner, JSON.stringify({ other: 'harmless', email: owner })));
    assert.ok(S.browserAllowed(auth + 'token?grant_type=password', 'POST', owner, JSON.stringify({ email: owner })));
  });
  for (const path of ['signup', 'token?grant_type=pkce', 'user']) {
    await record('local Auth preflight ' + path, () => assert.ok(S.browserAllowed(auth + path, 'OPTIONS')));
  }
  await record('local Auth preflight cannot authorize unrelated requests', () => {
    for (const path of ['admin/users', 'verify', 'signup/other', 'logout']) assert.equal(S.browserAllowed(auth + path, 'OPTIONS'), false);
    for (const url of ['https://example.org/auth/v1/signup', env.stackApiOrigin + '/rest/v1/measure_claims']) assert.equal(S.browserAllowed(url, 'OPTIONS'), false);
    for (const path of ['signup', 'token?grant_type=password']) {
      for (const body of [undefined, 'bad', '{}', JSON.stringify({ email: other })]) assert.equal(S.browserAllowed(auth + path, 'POST', owner, body), false);
      assert.equal(S.browserAllowed(auth + path, 'POST', 'unrelated', JSON.stringify({ email: 'unrelated' })), false);
    }
    assert.equal(S.browserAllowed(auth + 'token?grant_type=other', 'POST', owner, '{}'), false);
    assert.equal(S.browserAllowed(auth + 'verify?type=recovery', 'GET'), false);
  });
  await record('health and isolated Mailpit reads pass', () => { assert.ok(S.nodeAllowed(env.appOrigin + '/api/health')); assert.ok(S.nodeAllowed(env.mailpitOrigin + '/api/v1/search?query=to%3Asynthetic%40openplan.test')); });
  await record('broken Node boundary refuses application writes', () => assert.equal(S.nodeAllowed(env.appOrigin + '/api/programs'), false));
  await record('matching public health passes expected-history check', () => R.validateHealth({ status: 'ok', service: 'openplan', deployment: { commit: env.commit.slice(0, 12), migrations: { expected: 461, latest: env.actualMigrationLatest } } }, env));
  await record('broken public health commit fails', () => assert.throws(() => R.validateHealth({ status: 'ok', service: 'openplan', deployment: { commit: 'b'.repeat(12), migrations: { expected: 461, latest: env.actualMigrationLatest } } }, env)));
  for (const url of ['https://example.com/', env.stackApiOrigin + '/rest/v1/measure_claims', env.stackApiOrigin + '/auth/v1/admin/users', env.appOrigin + '/api/measures/x/public-share']) await record('forbidden browser boundary fails ' + new URL(url).pathname, () => assert.equal(S.browserAllowed(url, 'POST'), false));
  const link = env.stackApiOrigin + '/auth/v1/verify?type=signup&token=synthetic&redirect_to=' + encodeURIComponent(env.appOrigin + '/auth/callback');
  await record('synthetic confirmation passes in memory', () => assert.equal(R.confirmationUrl({ Text: link }), link));
  await record('harmless confirmation HTML survives', () => assert.equal(R.confirmationUrl({ HTML: '<p><a href="' + link.replaceAll('&', '&amp;') + '">Confirm</a></p>' }), link));
  await record('broken confirmation redirect fails', () => assert.throws(() => R.confirmationUrl({ Text: link.replace(encodeURIComponent(env.appOrigin + '/auth/callback'), encodeURIComponent('https://example.com/')) })));
  await record('broken recovery confirmation fails', () => assert.throws(() => R.confirmationUrl({ Text: link.replace('type=signup', 'type=recovery') })));
  const beforeGeometry = { width: 390, height: 900, horizontalScroll: false };
  const restored = { ...beforeGeometry, stylesRestored: true, scrollRestored: true };
  await record('scanner geometry restoration passes', () => S.validateGeometry(beforeGeometry, restored));
  await record('harmless scanner metadata survives', () => S.validateGeometry(beforeGeometry, { ...restored, synthetic: true }));
  await record('broken scanner restoration fails', () => assert.throws(() => S.validateGeometry(beforeGeometry, { ...restored, scrollRestored: false }), /scroll positions/));
  const bounds = { visible: true, width: 390, height: 1200, top: 10, bottom: 1100, hiddenScrollers: 0, clippedDialog: false };
  await record('unrolled subject bounds pass', () => S.validateFullBounds(bounds, 390));
  await record('harmless subject margin survives', () => S.validateFullBounds({ ...bounds, top: 11 }, 390));
  await record('broken hidden scroller fails', () => assert.throws(() => S.validateFullBounds({ ...bounds, hiddenScrollers: 1 }, 390), /Unmeasured/));
  const values = { 'Asked for': '$100.00', 'Paid out': '$90.00', 'Waiting on us': '$0.00', 'Left of what was allocated': '$1,900.00' };
  const totals = { asked: 100, paid: 90, waiting: 0, remaining: 1900 };
  await record('named ledger arithmetic passes', () => S.validateLedger(values, totals));
  await record('harmless ledger order survives', () => S.validateLedger(Object.fromEntries(Object.entries(values).reverse()), totals));
  await record('broken net and gross confusion fails', () => assert.throws(() => S.validateLedger({ ...values, 'Asked for': '$90.00' }, totals), /Asked for/));
  await record('broken unavailable is not zero', () => assert.throws(() => S.validateLedger({ ...values, 'Waiting on us': 'Unavailable' }, totals), /not USD money/));
  const reviewed = { status: 'approved', updatedAt: '2026-12-12T12:00:00+00:00' };
  const sent = { status: 'approved', expectedUpdatedAt: reviewed.updatedAt };
  await record('versioned decision passes', () => S.validateDecisionRequest(sent, reviewed));
  await record('harmless decision note survives', () => S.validateDecisionRequest({ ...sent, decisionNote: 'Synthetic note' }, reviewed));
  await record('broken missing decision version fails', () => assert.throws(() => S.validateDecisionRequest({ status: 'approved' }, reviewed), /omitted/));
  await record('broken stale decision version fails', () => assert.throws(() => S.validateDecisionRequest({ ...sent, expectedUpdatedAt: 'old' }, reviewed), /reviewed version/));
  await record('broken denial reason fails', () => assert.throws(() => S.validateDecisionRequest({ status: 'denied', expectedUpdatedAt: reviewed.updatedAt }, { ...reviewed, status: 'denied' }), /reason/));
  await record('broken payment date fails', () => assert.throws(() => S.validateDecisionRequest({ status: 'paid', expectedUpdatedAt: reviewed.updatedAt }, { ...reviewed, status: 'paid' }), /date/));
  const identity = { title: 'Synthetic recipient statement', fiscalYear: 'Synthetic FY 2026' };
  const html = '<!doctype html><html><body><h1>' + identity.title + '</h1><p>' + identity.fiscalYear + '</p><p>' + 'Synthetic content. '.repeat(80) + '</p></body></html>';
  await record('statement fixture passes', () => S.validateStatement(html, identity));
  const opened = { href: 'http://localhost:3590/statement', mime: 'text/html', status: 200, redirects: 0, bytes: 14600, text: 'Private annual statement', html };
  await record('statement matches its reload', () => S.validateOpened(opened, opened));
  await record('harmless response metadata', () => S.validateOpened({ ...opened, timestamp: 0 }, opened));
  for (const [key, value] of Object.entries({ href: '/other', mime: 'text/plain', status: 403, redirects: 1, bytes: 15001, text: 'New balance', html: html.replace('<h1>', '<h2>') })) {
    await record('wrong statement response ' + key, () => assert.throws(() => S.validateOpened({ ...opened, [key]: value }, opened), /Statement/));
  }
  const purposes = [
    ['Synthetic first half', 'Synthetic prior streets', '100% of what is left to divide', 'USD 1,000.00', 'USD 100.00'],
    ['Synthetic second half', 'Synthetic later access', '100% of what is left to divide', 'USD 1,000.00', 'USD 0.00'],
  ];
  await record('both periods and purposes reconciled', () => S.validatePurposeRows(purposes));
  await record('harmless order and nonbreaking money spaces', () =>
    S.validatePurposeRows(purposes.map(row => row.map(text => text.replace(' ', '\u00a0'))).reverse()));
  await record('missing second purpose fails', () => assert.throws(() => S.validatePurposeRows(purposes.slice(0, 1)), /number/));
  for (const [index, value] of [[0,'Synthetic first half'],[1,'Synthetic prior streets'],[2,'50% of what is left to divide'],[3,'USD 999.99'],[4,'USD 50.00']]) {
    const changed = structuredClone(purposes);
    changed[1][index] = value;
    await record('broken second purpose column ' + index, () =>
      assert.throws(() => S.validatePurposeRows(changed), /duplicate|differs/));
  }
  const headings = [['Where the money came from','USD 2,000.00'],['What cities and districts asked for','USD 100.00'],['What the fund paid out','USD 90.00']];
  await record('three statement headings', () => S.validateFigures(headings));
  await record('harmless transformed headings and nonbreaking spaces', () => S.validateFigures(headings.map(([name, value]) => [name.toUpperCase(), value.replace(' ', '\u00a0')]).reverse()));
  await record('absent heading fails', () => assert.throws(() => S.validateFigures(headings.slice(1)), /Missing or duplicate/));
  await record('duplicate heading fails', () => assert.throws(() => S.validateFigures([...headings, headings[0]]), /Missing or duplicate/));
  for (const [i, pair] of headings.entries()) {
    await record('wrong amount ' + i, () => assert.throws(() => S.validateFigures(headings.map((row,j) => j === i ? [pair[0],headings[(i+1)%3][1]] : row)), /Wrong statement amount/));
  }
  await record('harmless statement comment survives', () => S.validateStatement(html.replace('<body>', '<body><!-- harmless -->'), identity));
  await record('broken statement identity fails', () => assert.throws(() => S.validateStatement(html.replace(identity.title, 'Other fund'), identity), /identity/));
  await record('broken active statement fails', () => assert.throws(() => S.validateStatement(html + '<script>alert(1)</script>', identity), /active/));
  const completion = { acceptanceClaim: false, blockedRequests: [], httpErrors: [], findings: [], console: [], steps: S.REQUIRED_STEPS.map(step => ({ step, status: 'passed' })), screens: ['program-guided-review', 'periods-and-receipts', 'later-period-categories', 'earlier-period-categories', 'draft-claim', 'submitted-claims', 'final-ledger', 'actual-annual-statement', 'phone-navigation-return'].flatMap(screen => [1440, 390].map(width => ({ screen, width }))), artifacts: [{ bytes: 1200, sha256: 'a'.repeat(64) }] };
  completion.keyboardTables = [['measure-receipts', 'What the fund has received'], ['measure-apportionment', 'The figures the ordinance apportions on'], ['measure-moe', 'Maintenance of effort']].map(([id, name]) => ({ id, name, tabIndex: 0, width: 300, scrollWidth: 750, left: 0, after: 40 }));
  await record('completion fixture passes', () => S.validateCompletion(completion));
  await record('harmless different region sequence', () => S.validateCompletion({ ...completion, keyboardTables: completion.keyboardTables.slice().reverse() }));
  for (const [key, bad] of Object.entries({ name: 'unrelated', tabIndex: -1, left: 1, after: 0, width: 0, scrollWidth: 300, id: 'measure-moe' })) {
    const keyboardTables = completion.keyboardTables.map((row, i) => i === 0 ? { ...row, [key]: bad } : row);
    await record('broken keyboard ' + key, () => assert.throws(() => S.validateCompletion({ ...completion, keyboardTables }), /[Tt]able/));
  }
  await record('harmless retained warning survives', () => S.validateCompletion({ ...completion, console: [{ kind: 'warning', message: 'Synthetic warning for review' }] }));
  await record('broken completion missing phone screen fails', () => assert.throws(() => S.validateCompletion({ ...completion, screens: completion.screens.filter(row => row.width !== 390) }), /screen/));
  await record('broken completion missing step fails', () => assert.throws(() => S.validateCompletion({ ...completion, steps: completion.steps.slice(1) }), /step/));
  await record('broken completion console error fails', () => assert.throws(() => S.validateCompletion({ ...completion, console: [{ kind: 'error', message: 'Synthetic' }] }), /Console/));

  // Run actual pure production sources. No Next, React, Supabase or application startup.
  const fundText = read('openplan/src/lib/measures/fund.ts');
  const fund = compile(fundText, {}, ['resolveAllocationRuleInForce', 'MEASURE_FUND_PERIOD_COLUMNS', 'MEASURE_RECIPIENT_COLUMNS', 'MEASURE_ALLOCATION_COLUMNS', 'MEASURE_ALLOCATION_RULE_COLUMNS']);
  const req = createRequire(path.join(R.HARNESS, 'openplan/package.json'));
  const allocation = compile(read('openplan/src/lib/measures/allocation.ts'), { z: req('zod').z }, ['parseMeasureAllocationRule', 'isNarrativeRule']);
  const claims = read('openplan/src/lib/measures/claims.ts');
  const oneExport = name => { const a = claims.indexOf('export function ' + name + '('); assert.ok(a >= 0); const b = claims.indexOf('\nexport ', a + 1); assert.ok(b > a); return claims.slice(a, b); };
  const category = compile(oneExport('resolveMeasureClaimCategories') + oneExport('checkMeasureClaimEligibility'), allocation, ['resolveMeasureClaimCategories', 'checkMeasureClaimEligibility']);
  const periodText = read('openplan/src/lib/measures/claim-period.ts');
  const loadPeriod = text => compile(text, { ...allocation, ...fund, ...category }, ['readPeriodRule', 'manualCategoriesByPeriod', 'categoriesForPeriod', 'needsManualCategories']);
  const p = loadPeriod(periodText);
  const rule = id => ({ version: 1, offTheTop: [], reserves: [], categories: [{ id, label: id, percentOfAllocable: 100, distribution: { kind: 'pooled' } }], basisDefinitions: [] });
  const versions = [{ effective_from: '2026-07-01', rule: rule('later') }, { effective_from: '2026-01-01', rule: rule('prior') }];
  const periodExercise = p => {
    assert.equal(p.readPeriodRule(versions, '2026-01-01').rule.categories[0].id, 'prior');
    assert.equal(p.readPeriodRule(versions, '2026-07-01').rule.categories[0].id, 'later');
    const bad = p.readPeriodRule([{ effective_from: '2026-01-01', rule: { damaged: true } }], '2026-01-01');
    assert.equal(bad.ok, false); assert.equal(p.needsManualCategories(bad), false);
    const manual = p.manualCategoriesByPeriod([{ period_id: 'early', category_id: 'manual', computation_basis: 'manual' }, { period_id: 'early', category_id: 'computed', computation_basis: 'descriptor' }, { period_id: 'late', category_id: 'later_manual', computation_basis: 'manual' }]);
    assert.deepEqual(p.categoriesForPeriod('early', { ok: true, rule: null }, manual).categories.map(row => row.id), ['manual']);
    assert.equal(p.categoriesForPeriod('absent', { ok: true, rule: null }, manual).ok, false);
  };
  await record('production period and manual-category guards', () => periodExercise(p));
  await record('harmless period source comment survives', () => periodExercise(loadPeriod('// harmless\n' + periodText)));
  await record('broken descriptor fallback fails', () => assert.throws(() => periodExercise(loadPeriod(A.replaceOnce(periodText, 'if (line.computation_basis !== "manual") continue;', 'if (false) continue;')))));
  await record('broken period selection fails', () => assert.throws(() => periodExercise(loadPeriod(A.replaceOnce(periodText, 'resolveAllocationRuleInForce(versions, start)', 'resolveAllocationRuleInForce(versions, "2099-01-01")')))));

  const paged = compile(read('openplan/src/lib/supabase/paged-read.ts'), {}, ['readEveryPageAsResult']);
  const readsText = read('openplan/src/lib/measures/fund-reads.ts');
  const loadReads = text => compile(text, { ...fund, ...paged }, ['readMeasureRows', 'readMeasureBatches']);
  async function readExercise(reader) {
    let calls = 0;
    const good = await reader.readMeasureRows(async from => { calls++; assert.equal(from, 0, 'Exact-count exhaustion must not fetch a past-end page'); return { data: [{ id: 'a' }, { id: 'b' }], count: 2, error: null }; });
    assert.equal(good.error, null); assert.equal(good.data.length, 2); assert.equal(calls, 1);
    const duplicate = await reader.readMeasureRows(async from => ({ data: [{ id: 'same' }], count: 2, error: null }));
    assert.ok(duplicate.error && duplicate.data === null, 'Duplicate rows must refuse the ledger');
    const changed = await reader.readMeasureRows(async from => ({ data: [{ id: String(from) }], count: from ? 3 : 2, error: null }));
    assert.ok(changed.error, 'Changed exact counts must refuse the ledger');
    const missing = await reader.readMeasureRows(async () => ({ data: [], count: null, error: null })); assert.ok(missing.error);
    const short = await reader.readMeasureRows(async from => ({ data: from === 0 ? [{ id: 'one' }] : [], count: 2, error: null })); assert.ok(short.error);
  }
  await record('production exact-count and duplicate guards', () => readExercise(loadReads(readsText)));
  await record('harmless read source line endings survive', () => readExercise(loadReads(readsText.replace(/\r?\n/g, '\r\n'))));
  for (const [name, before, after] of [['duplicates', ' || ids.has(id)', ''], ['count drift', ' || (total !== null && total !== count)', ''], ['exact exhaustion', 'if (total !== null && from === total)', 'if (false)']]) await record('broken production read ' + name + ' fails', async () => assert.rejects(() => readExercise(loadReads(A.replaceOnce(readsText, before, after)))));

  const route = read('openplan/src/app/api/measures/[measureId]/claims/[claimId]/route.ts');
  const versionFragment = A.between(route.replace(/\r\n/g, '\n'), '    if (nextStatus && payload.data.expectedUpdatedAt === undefined)', '    const updates: Record<string, unknown> = {};');
  function versionGuard(text) { return vm.compileFunction(text + '\nreturn {status:200};', ['nextStatus', 'payload', 'existing', 'NextResponse']); }
  const callVersion = (fn, expectedUpdatedAt) => fn('approved', { data: { expectedUpdatedAt } }, { updated_at: reviewed.updatedAt }, { json: (body, options) => ({ ...options, body }) });
  function versionExercise(text) { const fn = versionGuard(text); assert.equal(callVersion(fn, undefined).status, 428); assert.equal(callVersion(fn, 'stale').status, 409); assert.equal(callVersion(fn, reviewed.updatedAt).status, 200); }
  await record('production isolated version gate returns 428 and 409', () => versionExercise(versionFragment));
  await record('harmless route comment survives', () => versionExercise('// harmless\n' + versionFragment));
  await record('broken omitted-version gate fails', () => assert.throws(() => versionExercise(A.replaceOnce(versionFragment, 'if (nextStatus && payload.data.expectedUpdatedAt === undefined)', 'if (false)'))));
  await record('broken stale-version gate fails', () => assert.throws(() => versionExercise(A.replaceOnce(versionFragment, 'payload.data.expectedUpdatedAt !== existing.updated_at', 'false'))));

  const filingText = read('openplan/src/lib/measures/claim-filing.ts');
  const loadFiling = text => compile(text, {
    ...fund, ...p, ...category,
    NextResponse: { json: (body, options) => ({ ...options, body }) },
    classifyRouteReadFailure: (subject, response) => response.error ? { message: subject, body: { error: subject }, status: 502 } : null,
    readFundRules: async client => ({ data: client.rules, error: null }),
    readFundAllocations: async client => { client.allocationReads++; return { data: client.allocations, error: null }; },
  }, ['checkClaimFiling']);
  async function filingExercise(api) {
    const client = { rules: versions, allocations: [], allocationReads: 0, active: true,
      from(table) {
        assert.ok(['measure_fund_periods', 'measure_recipients'].includes(table), 'Unexpected fixture table');
        const expectedColumns = table === 'measure_fund_periods' ? fund.MEASURE_FUND_PERIOD_COLUMNS : fund.MEASURE_RECIPIENT_COLUMNS;
        const filters = {};
        return { select(columns) { assert.equal(columns, expectedColumns, 'Projection omits filing evidence'); return this; }, eq(key, value) { filters[key] = value; return this; }, async maybeSingle() {
          assert.equal(filters.measure_fund_id, 'synthetic-fund', 'Lookup escaped fund scope');
          if (table === 'measure_fund_periods') { assert.equal(filters.id, 'early'); return { data: { id: 'early', period_start: '2026-01-01', fiscal_year_label: 'Synthetic FY' }, error: null }; }
          assert.equal(filters.id, 'recipient'); return { data: { id: 'recipient', name: 'Synthetic recipient', is_active: client.active }, error: null };
        } };
      } };
    const audit = { error() {}, warn() {} };
    const request = { periodId: 'early', recipientId: 'recipient', categoryId: 'prior' };
    let answer = await api.checkClaimFiling(client, audit, 'synthetic-fund', request);
    assert.equal(answer.ok, true); assert.equal(client.allocationReads, 0, 'Structured rule must not depend on manual allocation reads');
    answer = await api.checkClaimFiling(client, audit, 'synthetic-fund', { ...request, categoryId: 'later' });
    assert.equal(answer.ok, false); assert.equal(answer.response.status, 400, 'Future category must fail for early period');
    client.active = false;
    answer = await api.checkClaimFiling(client, audit, 'synthetic-fund', request);
    assert.equal(answer.ok, false); assert.equal(answer.response.body.reason, 'recipient_inactive');
    client.active = true; client.rules = [{ effective_from: '2026-01-01', rule: { damaged: true } }];
    answer = await api.checkClaimFiling(client, audit, 'synthetic-fund', request);
    assert.equal(answer.ok, false); assert.equal(answer.response.status, 409); assert.equal(answer.response.body.reason, 'rule_unreadable');
    assert.equal(client.allocationReads, 0, 'Unreadable rule must not fall back to manual evidence');
  }
  await record('production filing rechecks period recipient and projections', () => filingExercise(loadFiling(filingText)));
  await record('harmless filing source comment survives', () => filingExercise(loadFiling('// harmless\n' + filingText)));
  await record('broken filing active-status check fails', async () => assert.rejects(() => filingExercise(loadFiling(A.replaceOnce(filingText, 'categoryId: request.categoryId, recipient', 'categoryId: request.categoryId, recipient: { ...recipient, is_active: true }')))));
  await record('broken filing period-start choice fails', async () => assert.rejects(() => filingExercise(loadFiling(A.replaceOnce(filingText, 'readPeriodRule(versions.data ?? [], period.period_start)', 'readPeriodRule(versions.data ?? [], "2099-01-01")')))));
  result.passed = true;
  result.count = result.cases.length;
  fs.writeFileSync(path.join(__dirname, 'static-verification.json'), JSON.stringify(result, null, 2));
  process.stdout.write('Offline cases passed: ' + result.count + '. No browser or acceptance claim.\n');
}
main().catch(error => { result.passed = false; result.failure = error.message; fs.writeFileSync(path.join(__dirname, 'static-verification.json'), JSON.stringify(result, null, 2)); process.stderr.write('Offline check failed: ' + error.message + '\n'); process.exitCode = 1; });
