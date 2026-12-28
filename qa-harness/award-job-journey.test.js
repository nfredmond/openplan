// Unit tests for the award to reimbursement journey helpers (the fourth
// proven job). No browser, no server. Run: node --test award-job-journey.test.js
//
// Blind category: these tests read the helpers, the job's definition, the
// synthetic example record and three product source files. They cannot show
// that a screen still prints a figure where the readers look, that a control
// still answers as recorded, or that the hosted site's database refuses a
// direct write; a rehearsal journey on a local build shows those.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const lib = require('./award-job-journey-lib');
const { repoRoot, appRoot } = require('./harness-env');

const job = lib.loadJobDefinition();
const fixture = () => JSON.parse(fs.readFileSync(lib.REHEARSAL_INPUTS_PATH, 'utf8'));
const example = () => JSON.parse(fs.readFileSync(path.join(repoRoot, 'schemas', 'examples', 'proven_job_record.v1.award.synthetic.json'), 'utf8'));
const COUNTY_RUN = { role: 'county', placeKind: 'county', placeQuery: 'Plumas County, CA' };
const PROOF_ORIGIN = 'https://openplan-zeta.vercel.app';
const LOCAL_ORIGIN = 'http://localhost:3590';
const TODAY = '2026-11-17';

test('closeout uses the workspace calendar returned by the server', () => {
  const zone = 'America/Los_Angeles';
  const result = { closedAt: '2026-12-15T06:36:00Z', calendarLabel: zone, calendarDate: '2026-12-14' };
  assert.strictEqual(lib.confirmedCloseoutDay(result, zone), '2026-12-14');
  for (const calendarLabel of ['Pacific/Kiritimati', undefined]) {
    assert.throws(() => lib.confirmedCloseoutDay({ ...result, calendarLabel }, zone), /saved workspace time zone/);
  }
  for (const calendarDate of ['2026-12-15', undefined]) {
    assert.throws(() => lib.confirmedCloseoutDay({ ...result, calendarDate }, zone), /does not match the workspace day/);
  }
  assert.strictEqual(lib.isCalendarDate('0000-01-01'), false);
});

test('uses the workspace day for the payment and resubmission fields across midnight', () => {
  const moment = new Date('2026-12-15T06:36:00Z');
  for (const field of ['Payment date', 'Resubmission invoice date', 'Saved payment date']) {
    assert.doesNotThrow(() => lib.requireWorkspaceDay('2026-12-14', 'America/Los_Angeles', field, moment));
    assert.throws(() => lib.requireWorkspaceDay('2026-12-15', 'America/Los_Angeles', field, moment), /does not match the workspace day/);
    assert.doesNotThrow(() => lib.requireWorkspaceDay('2026-12-15', 'Pacific/Kiritimati', field, moment));
    assert.throws(() => lib.requireWorkspaceDay('2026-12-14', 'Pacific/Kiritimati', field, moment), /does not match the workspace day/);
    assert.throws(() => lib.requireWorkspaceDay(null, 'UTC', field, moment), /does not match the workspace day/);
  }
});

/** The fixture with its rehearsal label taken out: inputs a proof would not refuse for being rehearsal text. */
const unlabel = (inputs) => {
  delete inputs.rehearsal;
  delete inputs.label;
  inputs.note = 'Inputs for a test.';
  inputs.projectSummary = 'A demonstration project typed by an automated OpenPlan proof run. It describes no real project and speaks for no agency.';
  return inputs;
};
/** The fixture with one change, checked in a mode. */
const validate = (change, mode = 'rehearsal', options = {}) => {
  const inputs = fixture();
  if (mode === 'proof') unlabel(inputs);
  change(inputs);
  return lib.validateAwardInputs(inputs, mode, { job, today: TODAY, run: COUNTY_RUN, ...options });
};

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

const BASE_ARGS = ['--base-url', LOCAL_ORIGIN, '--mode', 'rehearsal', '--place-query', 'Plumas County, CA', '--place-kind', 'county', '--role', 'county', '--email', 'a@openplan.test', '--member-email', 'm@openplan.test', '--second-email', 'b@openplan.test', '--out', 'runs/x'];
const withArg = (key, value) => {
  const args = [...BASE_ARGS];
  const at = args.indexOf(key);
  if (at >= 0) args[at + 1] = value;
  else args.push(key, value);
  return args;
};

test('the arguments name three different accounts, a role the definition has and its place kind', () => {
  const parsed = lib.parseAwardArgs(BASE_ARGS, job);
  assert.strictEqual(parsed.role, 'county');
  assert.strictEqual(parsed.memberEmail, 'm@openplan.test');
  assert.throws(() => lib.parseAwardArgs(withArg('--member-email', 'A@openplan.test'), job), /three different addresses/);
  assert.throws(() => lib.parseAwardArgs(withArg('--second-email', 'm@openplan.test'), job), /three different addresses/);
  assert.throws(() => lib.parseAwardArgs(withArg('--role', 'metro'), job), /--role must be one of county, city, tribal-area/);
  assert.throws(() => lib.parseAwardArgs(withArg('--place-kind', 'city'), job), /needs --place-kind county/);
  assert.throws(() => lib.parseAwardArgs(BASE_ARGS.filter((arg, index) => index < 12 || index > 13), job), /Missing required arguments: --member-email/);
  assert.throws(() => lib.parseAwardArgs([...BASE_ARGS, '--confirm-link', 'http://x'], job), /never taken as an argument/);
  assert.throws(() => lib.parseAwardArgs([...BASE_ARGS, '--invitation-link', 'http://x'], job), /never taken as an argument/);
});

test('a proof names its inputs, commit, all three link files and its executor', () => {
  const proof = withArg('--mode', 'proof');
  assert.throws(() => lib.parseAwardArgs(proof, job), /A proof run needs --inputs, --expected-commit, --confirm-link-file, --member-confirm-link-file, --second-confirm-link-file, --executor-agent, --executor-model/);
  const complete = [...proof, '--inputs', 'i.json', '--expected-commit', 'a'.repeat(40), '--confirm-link-file', '1', '--member-confirm-link-file', '2', '--second-confirm-link-file', '3', '--executor-agent', 'Claude Code', '--executor-model', 'claude-opus-5-5'];
  assert.strictEqual(lib.parseAwardArgs(complete, job).mode, 'proof');
  assert.throws(() => lib.parseAwardArgs(withArg('--expected-commit', 'abc'), job), /40-character commit/);
});

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

test('the rehearsal fixture is valid and a proof refuses it for its label', () => {
  assert.doesNotThrow(() => validate(() => {}));
  assert.throws(() => lib.validateAwardInputs(fixture(), 'proof', { job, today: TODAY }), /labeled "Rehearsal inputs for the award to reimbursement journey, not an award\."/);
  assert.doesNotThrow(() => validate(() => {}, 'proof'));
  const flagged = fixture();
  unlabel(flagged);
  flagged.rehearsal = true;
  assert.throws(() => lib.validateAwardInputs(flagged, 'proof', { job, today: TODAY }), /A proof needs its own inputs/);
});

test('the fixed amounts are refused if they differ from the definition by a cent or a word', () => {
  assert.throws(() => validate((inputs) => { inputs.award.ceiling = '200000.01'; }), /award\.ceiling is "200000\.01"; this job's fixed demonstration figure is "200000\.00"/);
  assert.throws(() => validate((inputs) => { inputs.award.ceiling = '200000'; }), /award\.ceiling is "200000"/);
  assert.throws(() => validate((inputs) => { inputs.award.match = '0.00'; }), /award\.match is "0\.00"/);
  assert.throws(() => validate((inputs) => { inputs.award.matchPosture = 'complete'; }), /award\.matchPosture is "complete"/);
  assert.throws(() => validate((inputs) => { inputs.requests[0].gross = '60000.10'; }), /requests\[0\]\.gross is "60000\.10"; this job's fixed first request has "60000\.00"/);
  assert.throws(() => validate((inputs) => { inputs.requests[1].retention = '4500.00'; }), /requests\[1\]\.retention is "4500\.00"/);
  assert.throws(() => validate((inputs) => { inputs.requests[2].number = 'INV-3'; }), /requests\[2\]\.number is "INV-3"/);
  assert.throws(() => validate((inputs) => { inputs.requests.reverse(); }), /requests\[0\]\.key is "resubmission"/);
  assert.throws(() => validate((inputs) => { inputs.requests.pop(); }), /requests lists 2/);
});

test('the dates are held to the definition\'s date rules before anything is typed', () => {
  assert.throws(() => validate((inputs) => { inputs.award.obligatedOn = '2026-04-02'; }), /requests\.first period starts 2026-04-01, before the award was obligated on 2026-04-02/);
  assert.throws(() => validate((inputs) => { inputs.award.obligatedOn = '2026-02-30'; }), /not a calendar date/);
  assert.throws(() => validate((inputs) => { inputs.requests[0].periodEnd = '2026-03-31'; }), /period ends before it starts/);
  assert.throws(() => validate((inputs) => { inputs.requests[0].invoiceDate = '2026-03-31'; }), /invoiced 2026-03-31, before its period starts/);
  assert.throws(() => validate((inputs) => { inputs.requests[1].invoiceDate = '2026-11-18'; }), /after today \(2026-11-17\)/);
  assert.throws(() => validate((inputs) => { inputs.requests[0].dueDate = '2026-07-01'; }), /due before it is invoiced/);
  assert.throws(() => validate((inputs) => { inputs.requests[0].invoiceDate = lib.PREFILLED; }), /only for the resubmission/);
  assert.throws(() => validate((inputs) => { inputs.requests[2].periodStart = '2026-07-02'; }), /must claim the period of the request it resubmits \(2026-07-01 to 2026-09-30\)/);
  assert.throws(() => validate((inputs) => { inputs.requests[2].invoiceDate = '2026-10-14'; }), /invoiced before the request it resubmits/);
  assert.doesNotThrow(() => validate((inputs) => { inputs.requests[2].invoiceDate = '2026-10-16'; }));
});

test('typed text holds no email address, placeholder, amount, refused phrase or form name', () => {
  assert.throws(() => validate((inputs) => { inputs.rejectionReason = 'Write to staff@agency.gov for the report.'; }), /rejectionReason holds an email address/);
  assert.throws(() => validate((inputs) => { inputs.closeOutNote = 'Demonstration by an automated OpenPlan proof run. Balance TBD.'; }), /closeOutNote holds a placeholder/);
  for (const amount of ['$45,000', 'claimed 45,000 in all', 'a fee of 12.50', 'sixty USD', 'ten dollars', 'fee ４５']) {
    assert.throws(() => validate((inputs) => { inputs.rejectionReason = `Missing the report; ${amount}.`; }), /rejectionReason holds an amount/, amount);
  }
  assert.throws(() => validate((inputs) => { inputs.closeOutNote = 'Demonstration by an automated OpenPlan proof run. The rest was deobligated.'; }), /closeOutNote holds "deobligated"/);
  assert.throws(() => validate((inputs) => { inputs.awardTitle = `${inputs.awardTitle} on form SF 270`; }), /awardTitle names the form "SF-270"/);
  assert.throws(() => validate((inputs) => { inputs.projectName = 'Plumas County walking improvements'; }), /projectName must say "Demonstration by an automated OpenPlan proof run"/);
  assert.throws(() => validate((inputs) => { inputs.awardTitle = 'Plumas County SS4A planning award'; }), /awardTitle must say/);
  assert.throws(() => validate((inputs) => { inputs.memberOrganization = 'Plumas County public works'; }), /memberOrganization must be a demonstration name/);
  assert.throws(() => validate((inputs) => { inputs.secondOrganization = inputs.organization; }), /three different names/);
  assert.throws(() => validate((inputs) => { inputs.timeZone = 'Pacific'; }), /not a time zone name/);
  assert.throws(() => validate((inputs) => { inputs.overCeilingProbe.gross = '150000.00'; }), /above the ceiling on its own/);
  assert.throws(() => validate((inputs) => { inputs.overCeilingProbe.number = 'INV-1'; }), /must differ from the fixed requests' numbers/);
  assert.throws(() => validate((inputs) => { inputs.placeQuery = 'Sierra County, CA'; }), /written for placeQuery "Sierra County, CA"/);
});

// ---------------------------------------------------------------------------
// The place
// ---------------------------------------------------------------------------

test('each role takes only a place of its definition\'s rule', () => {
  const county = { kind: 'county', geoid: '06063', stateFips: '06', label: 'Plumas County, CA' };
  assert.deepStrictEqual(lib.assertAwardPlaceForRole(county, 'county', job), ['06']);
  assert.throws(() => lib.assertAwardPlaceForRole({ ...county, geoid: '41035', stateFips: '41', label: 'Klamath County, OR' }, 'county', job), /does not end with ", CA"/);
  const city = { kind: 'city', geoid: '4139700', stateFips: '41', label: 'Klamath Falls, OR' };
  assert.deepStrictEqual(lib.assertAwardPlaceForRole(city, 'city', job), ['41']);
  assert.throws(() => lib.assertAwardPlaceForRole({ kind: 'city', geoid: '0664000', stateFips: '06', label: 'Sacramento, CA' }, 'city', job), /FIPS 06, which has a reimbursement profile of its own/);
  assert.throws(() => lib.assertAwardPlaceForRole({ ...city, geoid: '41397' }, 'city', job), /not the form of a city id/);
  assert.throws(() => lib.assertAwardPlaceForRole({ ...city, label: 'Altamont CDP, OR' }, 'city', job), /is a Census designated place/);
  assert.throws(() => lib.assertAwardPlaceForRole({ ...city, kind: 'cdp' }, 'city', job), /needs a place of kind city/);
  const tribal = { kind: 'aiannh', geoid: '2810R', stateFips: null, label: 'Pine Ridge Reservation, NE--SD' };
  assert.deepStrictEqual(lib.assertAwardPlaceForRole(tribal, 'tribal-area', job), ['31', '46']);
  assert.throws(() => lib.assertAwardPlaceForRole({ ...tribal, label: 'Hoopa Valley Reservation, CA' }, 'tribal-area', job), /in 1 state\(s\)/);
  assert.throws(() => lib.assertAwardPlaceForRole({ ...tribal, label: 'Some Reservation, ZZ--SD' }, 'tribal-area', job), /names a state this journey does not know/);
});

// ---------------------------------------------------------------------------
// The product's path
// ---------------------------------------------------------------------------

test('the journey\'s one-step moves are the product\'s control, read from its source', () => {
  const source = fs.readFileSync(path.join(appRoot, 'src', 'components', 'invoicing', 'invoice-status-advance-button.tsx'), 'utf8');
  const nextBlock = source.slice(source.indexOf('function nextStatusForInvoice'), source.indexOf('function actionLabelForInvoice'));
  const labelBlock = source.slice(source.indexOf('function actionLabelForInvoice'), source.indexOf('function canMarkInvoiceRejected'));
  const pairs = (block) => [...block.matchAll(/case "([a-z_]+)":\s*return "([^"]+)";/g)].map((match) => [match[1], match[2]]);
  const next = new Map(pairs(nextBlock));
  const labels = new Map(pairs(labelBlock));
  assert.ok(next.size >= 4, 'the control\'s source still has its four forward moves');
  for (const status of job.award.statuses.all) {
    const move = lib.offeredMove(status, job);
    if (!next.has(status)) {
      assert.strictEqual(move, null, `the product offers no forward move from ${status}`);
      continue;
    }
    assert.deepStrictEqual(move, { status: next.get(status), control: labels.get(status) }, `from ${status}`);
  }
});

test('the fixed paths follow the product control and a skipped internal review is detected', () => {
  assert.deepStrictEqual(lib.productPathTo('draft', 'submitted', job).map((move) => move.status), ['internal_review', 'submitted']);
  assert.deepStrictEqual(lib.productPathTo('submitted', 'paid', job).map((move) => move.control), ['Mark approved for payment', 'Mark paid']);
  assert.throws(() => lib.productPathTo('paid', 'submitted', job), /offers no move from paid/);
  assert.deepStrictEqual(lib.pathGaps(job), []);
  const skipped = structuredClone(job);
  for (const request of skipped.award.fixed.requests.slice(1)) request.path.splice(1, 1);
  const gaps = lib.pathGaps(skipped);
  assert.deepStrictEqual(gaps.map((gap) => `${gap.number} ${gap.from}->${gap.to} via ${gap.product.join(',')}`), [
    'INV-2 draft->submitted via internal_review,submitted',
    'INV-2A draft->submitted via internal_review,submitted',
  ]);
});

test('the SS4A catalog name the journey tracks is the catalog\'s own', () => {
  const source = fs.readFileSync(path.join(appRoot, 'src', 'lib', 'grants', 'programs', 'us-federal.ts'), 'utf8');
  const entry = /key: "ss4a",\s*name: "([^"]+)"/.exec(source);
  assert.ok(entry, 'the catalog still lists ss4a with a name');
  assert.strictEqual(lib.CATALOG_NAMES.ss4a, entry[1]);
  assert.strictEqual((job.journeyFields.find((rule) => rule.field === 'award.catalogKey') || {}).equals, 'ss4a');
});

// ---------------------------------------------------------------------------
// Money and the screens
// ---------------------------------------------------------------------------

test('money is read and printed in whole cents', () => {
  assert.strictEqual(lib.cents('105000.00'), 10500000);
  assert.strictEqual(lib.money(10500000), '105000.00');
  assert.strictEqual(lib.printed(10500000), '$105,000.00');
  assert.strictEqual(lib.printed(-50), '-$0.50');
  assert.throws(() => lib.cents('105000'), /not dollars and cents/);
  assert.throws(() => lib.cents(105000), /not dollars and cents/);
});

test('every synthetic screen reading equals the position the journey recomputes at its time', () => {
  for (const journey of example().journeys) {
    for (const reading of journey.screenReadings) {
      assert.deepStrictEqual(lib.screenFigureDifferences(reading, lib.positionAt(journey, reading.at, job), job), [], `${journey.role} ${reading.screen} at ${reading.at}`);
    }
    const changed = structuredClone(journey.screenReadings[0]);
    changed.figures.paidNet = '$0.00';
    assert.deepStrictEqual(lib.screenFigureDifferences(changed, lib.positionAt(journey, changed.at, job), job), [{ figure: 'paidNet', read: '$0.00', expected: '$60,000.00' }]);
  }
});

test('the readers take each figure from the words the product prints beside it', () => {
  const fundingRow = [
    'Partial', 'Active', 'No risk flag', 'Plumas County SS4A planning award (Demonstration by an automated OpenPlan proof run)',
    'Awarded $200,000.00 · Match $50,000.00 (partial) · Reimbursed $60,000.00 · Outstanding $45,000.00 · Obligation Not set · Safe Streets and Roads for All (SS4A)',
    'Obligated on 2026-03-31',
    'Claim progress: recorded award ceiling $200,000.00 · claimed $105,000.00 gross · paid $60,000.00 net · $95,000.00 not yet claimed',
    'Download worksheet (PDF)', 'Linked invoice chain', '3 linked invoice records totaling $105,000.00 net requested. $45,000.00 rejected, not counted.',
  ].join('\n');
  assert.deepStrictEqual(lib.readFundingTabFigures(fundingRow), { ceiling: '$200,000.00', match: '$50,000.00', claimedGross: '$105,000.00', paidNet: '$60,000.00', outstandingNet: '$45,000.00', rejectedGross: '$45,000.00', remaining: '$95,000.00' });
  assert.strictEqual(lib.readFundingTabFigures(fundingRow.replace(/ \$45,000\.00 rejected, not counted\./, '')).rejectedGross, null, 'a figure the row does not print is null, never zero');
  const closed = fundingRow.replace('$95,000.00 not yet claimed', '$95,000.00 below the recorded ceiling (closed to new claims)');
  const readClosed = (text) => lib.readFundingTabFigures(text, { closed: true }).remaining;
  assert.strictEqual(readClosed(closed), '$95,000.00');
  assert.strictEqual(readClosed(fundingRow), null, 'an open billing message cannot establish the closed figure');
  assert.strictEqual(lib.readFundingTabFigures(closed).remaining, null, 'a closed figure cannot establish the open one');
  assert.strictEqual(readClosed(closed.replace(' (closed to new claims)', '')), null, 'the closed label is required');
  assert.strictEqual(readClosed(closed.replace('$95,000.00 below', '$94,999.99 below')), '$94,999.99', 'read the amount printed, never subtract or copy the release');
  assert.strictEqual(readClosed(fundingRow + '\nNotes: $95,000.00 below the recorded ceiling (closed to new claims)'), null);
  assert.strictEqual(readClosed(closed + '\n' + closed), null, 'ambiguous progress lines cannot identify an award');
  const grants = 'Plumas County safety and walking improvements\nRecorded award ceilings $200,000.00\nMatch $50,000.00\nRequested $105,000.00\nPaid $60,000.00\nOutstanding $45,000.00\nUninvoiced $95,000.00';
  assert.deepStrictEqual(lib.readGrantsAwardsFigures(grants), { ceiling: '$200,000.00', match: '$50,000.00', claimedGross: '$105,000.00', paidNet: '$60,000.00', outstandingNet: '$45,000.00' });
  const register = 'Records\n4\n1 draft, 1 in review or payment flow.\nNet requested\n$105,000.00\nClaimed from funders: in review, submitted, approved, or paid. 1 draft and 1 rejected record are excluded, holding $45,000.00 the funder refused.\nOutstanding\n$45,000.00\nSubmitted, internal-review, or approved-for-payment net amount.\nPaid\n$60,000.00\n0 overdue invoice record(s) still need attention.';
  assert.deepStrictEqual(lib.readRegisterFigures(register), { claimedGross: '$105,000.00', outstandingNet: '$45,000.00', paidNet: '$60,000.00', rejectedGross: '$45,000.00' });
  assert.deepStrictEqual(lib.readDashboardFigures('Awarded\n$200,000\n53% drawn'), { awardedWhole: '$200,000', drawnPercent: '53%' });
  assert.deepStrictEqual(lib.readDashboardFigures('Awarded\n$200,000.00\n53% drawn').awardedWhole, null, 'a whole-dollar figure with cents is not the dashboard\'s form');
  assert.strictEqual(lib.readRegisterFigures(register.replace('Net requested\n$105,000.00', 'Net requested\nNot recorded')).claimedGross, 'Not recorded');
});

// ---------------------------------------------------------------------------
// The database's custody
// ---------------------------------------------------------------------------

test('a direct write counts as refused only by the database\'s status and code together, or by no row for a listed account', () => {
  const row = (fields) => ({ account: 'owner', target: 'award-closure-columns', status: 400, code: '23514', rowsChanged: 0, ...fields });
  assert.strictEqual(lib.custodyRefused(row({}), job), true);
  assert.strictEqual(lib.custodyRefused(row({ status: 403, code: '42501' }), job), true);
  assert.strictEqual(lib.custodyRefused(row({ status: 400, code: '42501' }), job), false, 'a status paired with another refusal\'s code');
  assert.strictEqual(lib.custodyRefused(row({ status: 401, code: null }), job), false, 'a request with no session');
  assert.strictEqual(lib.custodyRefused(row({ status: 200, code: null }), job), false, 'the owner\'s 200 is a write that went through');
  assert.strictEqual(lib.custodyRefused(row({ status: 204, code: null }), job), false);
  assert.strictEqual(lib.custodyRefused(row({ account: 'member', target: 'paid-request-amount', status: 200, code: null }), job), true, 'row security hides the request from the member');
  assert.strictEqual(lib.custodyRefused(row({ account: 'member', target: 'paid-request-amount', status: 200, code: null, rowsChanged: 1 }), job), false, 'a row changed');
  assert.strictEqual(lib.custodyRefused(row({ account: 'member', target: 'award-closure-columns', status: 200, code: null }), job), false, 'the member can see the award, so 200 is a write');
  assert.strictEqual(lib.custodyRefused(row({ rowsChanged: 1 }), job), false);
});

test('a custody row records the status the database answered, never a reading of it', () => {
  const unchanged = [{ id: 'a', amount: 60000 }];
  const refused = lib.custodyRow({ account: 'owner', target: 'paid-request-amount', response: { status: 400, text: JSON.stringify({ code: '23514', message: 'fixed once it leaves draft' }) }, before: unchanged, after: unchanged });
  assert.deepStrictEqual(refused, { account: 'owner', target: 'paid-request-amount', status: 400, code: '23514', rowsChanged: 0, unchangedOnReadBack: true });
  const wrote = lib.custodyRow({ account: 'owner', target: 'paid-request-amount', response: { status: 200, text: JSON.stringify([{ id: 'a', amount: 1 }]) }, before: unchanged, after: [{ id: 'a', amount: 1 }] });
  assert.deepStrictEqual(wrote, { account: 'owner', target: 'paid-request-amount', status: 200, code: null, rowsChanged: 1, unchangedOnReadBack: false });
  assert.strictEqual(lib.custodyRefused(wrote, job), false, 'a 200 can never be recorded as a refusal');
  const hidden = lib.custodyRow({ account: 'member', target: 'paid-request-amount', response: { status: 200, text: '[]' }, before: unchanged, after: unchanged });
  assert.deepStrictEqual(hidden, { account: 'member', target: 'paid-request-amount', status: 200, code: null, rowsChanged: 0, unchangedOnReadBack: true });
  assert.strictEqual(lib.custodyRefused(hidden, job), true);
  const noSession = lib.custodyRow({ account: 'owner', target: 'award-closure-columns', response: { status: 401, text: '{"code":"PGRST301"}' }, before: unchanged, after: unchanged });
  assert.strictEqual(lib.custodyRefused(noSession, job), false);
});

// ---------------------------------------------------------------------------
// The run file
// ---------------------------------------------------------------------------

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'award-journey-'));
}

const SESSION_JWT = `eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(30)}.${'c'.repeat(30)}`;

test('the run file never holds an address, a token, a key, an invitation link or a password', () => {
  const dir = tempDir();
  const write = (result, secrets = []) => lib.writeAwardRunFile({ outDir: dir, role: 'county', result: { baseUrl: LOCAL_ORIGIN, ...result }, scrub: (text) => text, secrets });
  const written = write({ note: 'clean' });
  assert.strictEqual(JSON.parse(fs.readFileSync(written.runFile, 'utf8')).note, 'clean');
  assert.throws(() => write({ note: 'owner a@openplan.test' }), /would hold an email address/);
  assert.throws(() => write({ note: `token ${SESSION_JWT}` }), /would hold a key, a session token or an invitation link/);
  assert.throws(() => write({ note: 'key sb_publishable_ABCDEFGHijklmnop' }), /would hold a key/);
  assert.throws(() => write({ note: 'key sb_secret_ABCDEFGHijklmnop' }), /would hold a key/);
  assert.throws(() => write({ note: 'header Bearer abcdefghijklmnopqrstu' }), /would hold a key/);
  assert.throws(() => write({ note: 'link http://localhost:3590/invitations/AbCdEfGhIjKlMnOpQrSt' }), /invitation link/);
  assert.throws(() => write({ note: 'password Jr-secret-value-1' }, ['Jr-secret-value-1']), /would hold 1 of the run's secrets/);
  assert.ok(!fs.existsSync(path.join(dir, 'public-address.txt')), 'the job opens no public page, so no address file is written');
});

test('the run file\'s journey has the record\'s fields and no other', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(repoRoot, 'schemas', 'proven_job_record.v1.schema.json'), 'utf8'));
  const required = schema.$defs.awardJourney.required.filter((field) => !['mode', 'harness'].includes(field));
  const synthetic = example().journeys[0];
  const built = lib.buildAwardJourney({ ...synthetic, extra: 'never written' });
  assert.deepStrictEqual(Object.keys(built).sort(), [...required].sort());
  for (const field of required) assert.deepStrictEqual(built[field], synthetic[field], field);
});

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

/** One run file per synthetic journey, written as a finished proof run would be. */
function syntheticRuns(dir, change = () => {}) {
  const record = example();
  return record.journeys.map((journey) => {
    const { mode, harness, ...rest } = journey;
    const own = (entries) => entries.filter((entry) => entry.journey === journey.role).map(({ journey: role, ...entry }) => entry);
    const run = {
      schema: 'openplan.award_job_journey_run.v1',
      jobId: lib.JOB_ID,
      mode,
      baseUrl: PROOF_ORIGIN,
      expectedCommit: record.commit,
      harness,
      stoppedAt: null,
      consoleErrorsDuringJourney: 1,
      unexpectedConsoleErrors: 0,
      accessReview: { ownerReceiptCount: 0, distinctWorkspace: true, genericDenials: ['award-history-read', 'worksheet-download'] },
      probeConsoleErrors: [{ account: 'member', action: 'log-request', status: 403, step: 'member-refusals-open' }],
      workspacePlace: { timeZoneStatus: 200, timeZone: rest.workspaceTimeZone },
      journey: rest,
      crossWorkspace: { checks: own(record.crossWorkspace.checks), ownerChecks: own(record.crossWorkspace.ownerChecks), secondAccounts: own(record.crossWorkspace.secondAccounts) },
    };
    change(run);
    const file = path.join(dir, `journey-${journey.role}.json`);
    fs.writeFileSync(file, JSON.stringify(run));
    return file;
  });
}

const assemble = (files, extra = {}) => lib.assembleAwardRecord({ journeyFiles: files, commit: example().commit, baseUrl: PROOF_ORIGIN, recordedOn: '2026-11-20', proofOrigin: PROOF_ORIGIN, job, ...extra });

test('three finished proof runs assemble into the record the checker reads, limits in the definition\'s words', () => {
  const record = example();
  const assembled = assemble(syntheticRuns(tempDir()));
  assert.deepStrictEqual(assembled.journeys, record.journeys);
  assert.deepStrictEqual(assembled.crossWorkspace, record.crossWorkspace);
  assert.deepStrictEqual(assembled.limits, record.limits);
  assert.deepStrictEqual(assembled.limits.map((entry) => entry.id), job.requiredLimits, 'exactly the required limits, in order; no other id (limitIdsClosed)');
  assert.ok(assembled.limits.some((entry) => entry.id === 'who-acted-is-the-journeys-word' && entry.text === job.limitTexts['who-acted-is-the-journeys-word']));
  const reordered = syntheticRuns(tempDir()).reverse();
  assert.deepStrictEqual(assemble(reordered).journeys.map((journey) => journey.role), ['county', 'city', 'tribal-area'], 'journeys go in the definition\'s order');
  const pageOk = assemble(syntheticRuns(tempDir(), (run) => {
    const page = run.crossWorkspace.checks.find((check) => check.kind === 'page');
    Object.assign(page, { status: 200, notFoundRendered: true, recordTextFound: false });
  }));
  assert.deepStrictEqual(pageOk.limits.at(-1), { id: job.crossWorkspace.pageAnsweredOkLimit, text: job.limitTexts[job.crossWorkspace.pageAnsweredOkLimit] });
});

test('the assembler refuses a run that is not a finished proof run on the record\'s origin and commit', () => {
  const refuses = (change, pattern) => assert.throws(() => assemble(syntheticRuns(tempDir(), change)), pattern);
  refuses((run) => { delete run.workspacePlace; }, /workspace time zone/);
  refuses((run) => { run.workspacePlace.timeZoneStatus = 503; }, /workspace time zone/);
  refuses((run) => { run.journey.workspaceTimeZone = 'Asia/Tokyo'; }, /workspace time zone/);
  refuses((run) => { delete run.journey.workspaceTimeZone; }, /workspace time zone/);
  refuses((run) => { run.journey.workspaceTimeZone = run.workspacePlace.timeZone = 'Bad/Zone'; }, /workspace time zone/);
  refuses((run) => { delete run.accessReview; }, /lacks verified owner/);
  refuses((run) => { run.accessReview.genericDenials.pop(); }, /lacks verified owner/);
  refuses((run) => { run.unexpectedConsoleErrors = 1; }, /unaccounted console errors/);
  refuses((run) => { run.consoleErrorsDuringJourney = 2; }, /unaccounted console errors/);
  refuses((run) => { run.probeConsoleErrors[0].status = 404; }, /without a corresponding refusal/);
  refuses((run) => { run.probeConsoleErrors.push(run.probeConsoleErrors[0]); run.consoleErrorsDuringJourney++; }, /without a corresponding refusal/);
  refuses((run) => { run.mode = 'rehearsal'; }, /is a rehearsal run; a record on the proof origin takes proof runs only/);
  refuses((run) => { run.stoppedAt = 'close-out'; }, /stopped at close-out; an unfinished run cannot go into a record/);
  refuses((run) => { run.baseUrl = LOCAL_ORIGIN; }, /ran on http:\/\/localhost:3590, not the record's/);
  refuses((run) => { run.expectedCommit = 'b'.repeat(40); }, /expected commit b+, not the record's/);
  refuses((run) => { run.expectedCommit = null; }, /named no expected commit/);
  refuses((run) => { run.jobId = 'california-atp-application-in-three-places'; }, /is a run of california-atp-application-in-three-places/);
  refuses((run) => { delete run.harness; }, /names no harness checkout/);
  refuses((run) => { run.harness.clean = false; }, /uncommitted changes; a proof runs from a clean checkout/);
  refuses((run) => { run.journey.pdfs = run.journey.pdfs.slice(0, 1); }, /holds the PDFs worksheet-open; this job's journey holds worksheet-open, worksheet-closed/);
  refuses((run) => { run.crossWorkspace.checks[0].journey = run.journey.role === 'county' ? 'city' : 'county'; }, /named for the (city|county) journey, not its own/);
  refuses((run) => { run.journey.projectName = 'One project name for all (Demonstration by an automated OpenPlan proof run)'; }, /name the same project/);
  const dir = tempDir();
  const files = syntheticRuns(dir);
  assert.throws(() => assemble([files[0], files[0], files[1]]), /Two run files are the county journey/);
  assert.throws(() => assemble(files.slice(0, 2)), /No run file is the tribal-area journey/);
  assert.throws(() => assemble(files, { commit: 'abc' }), /40-character commit/);
  assert.throws(() => assemble(files, { proofOrigin: '' }), /proof origin/);
});

test('a scan needs the right workspace, actual route, record and matching figures even on HTTP 200', () => {
  const state = example().journeys[0];
  const expectedUrl = PROOF_ORIGIN + '/projects/project?tab=funding';
  const scan = { ...state.screenReadings.at(-4), state, actualUrl: expectedUrl, expectedUrl, status: 200,
    workspaceId: 'a', expectedWorkspace: 'a', text: 'More details  ' + state.award.title + '\nClaim progress' };
  lib.assertAwardScreen(scan, job);
  const refuse = (changes, reason) => assert.throws(() => lib.assertAwardScreen({ ...scan, ...changes }, job), reason);
  refuse({ text: 'Page not found' }, /lacks the expected record/);
  refuse({ actualUrl: PROOF_ORIGIN + '/sign-in' }, /did not reach its route/);
  refuse({ actualUrl: expectedUrl.replace('funding', 'overview') }, /did not reach its route/);
  refuse({ status: 404 }, /did not reach its route/);
  refuse({ workspaceId: 'b' }, /wrong workspace/);
  refuse({ figures: { ...scan.figures, paidNet: '$105,000.01' } }, /disagrees on paidNet/);
  refuse({ ...state.screenReadings.at(-2), text: 'Net requested INV-1 INV-2A' }, /expected request number/);
});

test('clock skew only defers the next action and never rewrites an event time', () => {
  const instant = (s) => new Date(s * 1000).toISOString();
  const wait = (goal, reading, received, now) => lib.waitForClockMs(instant(goal), instant(reading), instant(received), now * 1000);
  assert.strictEqual(wait(105, 91, 100, 110), 4000);
  assert.strictEqual(wait(105, 91, 100, 115), 0);
  assert.strictEqual(wait(109, 100, 100, 100), 9000);
  assert.strictEqual(wait(100, 100, 100, 100), 0);
  assert.throws(() => wait(260, 100, 100, 100), /two minutes/);
  assert.throws(() => lib.waitForClockMs(instant(100), null, instant(100)), /missing or invalid/);
});

test('each expected browser error matches one deliberate refusal by account, step, URL and status', () => {
  const probe = { account: 'owner', step: 'product-refusals', url: PROOF_ORIGIN + '/api/example', status: 422, action: 'paid-before-approval' };
  const error = { account: 'owner', step: probe.step, url: probe.url, kind: 'console',
    message: 'Failed to load resource: the server responded with a status of 422 (Unprocessable Content)' };
  const classify = (errors) => lib.classifyConsole(errors, [probe]);
  assert.deepStrictEqual(classify([error]), { expected: [{ account: probe.account, step: probe.step, action: probe.action, status: 422 }], unexpected: [] });
  assert.strictEqual(classify([{ ...error, message: error.message.split(' (')[0] }]).unexpected.length, 0);
  assert.strictEqual(classify([error, error]).unexpected.length, 1);
  for (const changes of [{ account: 'member' }, { step: 'screens' }, { url: probe.url + '/other' },
    { kind: 'exception' }, { message: 'network error' }, { message: error.message.replace('422', '403') }]) {
    assert.strictEqual(classify([{ ...error, ...changes }]).unexpected.length, 1);
  }
});

test('a failed invitation retains only a scrubbed message, never a screenshot of the pending link', async () => {
  // Run the real step with an invitation-bearing page. No real sign-up or secret.
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, 'award-job-journey.js'), 'utf8');
  const body = source.slice(source.indexOf('async function step('), source.indexOf('  /** A rehearsal records'));
  const link = 'https://example.test/invite/test-only-secret';
  const steps = [];
  const captures = [];
  const step = vm.runInNewContext('(' + body.trim() + ')', {
    first: require('./first-job-journey-lib'), steps, secrets: [link], log() {}, path, out: 'fixture',
    page: { screenshot: async () => captures.push(link) },
  });
  await assert.rejects(step('invite-member', async () => { throw new Error('Timeout at ' + link); }), /Timeout at \[redacted\]/);
  assert.strictEqual(steps[0].status, 'failed');
  assert.strictEqual(JSON.stringify(steps).includes(link), false);
  assert.deepStrictEqual(captures, []);
});

// Synthetic HTTP responses isolate the body checks. They cannot prove RLS
// or what the deployed server sent to another signed-in account.
function responseBody(value, status = 200) {
  return { status, isPdf: false, contentType: 'application/json; charset=utf-8', redirected: false, truncated: false, text: JSON.stringify(value) };
}

test('the owner control reads the scoped history, and the other account owns a different workspace', () => {
  const awardId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const workspaceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const different = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const valid = { state: 'available', awardId, workspaceId, limit: 500, receipts: [] };
  const read = (result) => lib.assertOwnerHistory(result, awardId, workspaceId);
  assert.strictEqual(read(responseBody(valid)), 0);
  const receipt = { id: different, workspace_id: workspaceId, award_id: awardId, event: 'earned_coverage',
    revision_id: null, actor_id: different, basis: {}, created_at: '2026-11-20T13:00:00Z' };
  assert.strictEqual(read(responseBody({ ...valid, receipts: [receipt] })), 1);
  for (const changed of [{ awardId: different }, { workspaceId: different }, { state: 'error' }, { limit: 10 },
    { receipts: [{}] }, { receipts: [{ ...receipt, award_id: different }] }, { receipts: [receipt, receipt] }]) {
    assert.throws(() => read(responseBody({ ...valid, ...changed })), /valid history/);
  }
  for (const changed of [{ text: '<html>Sign in</html>' }, { text: '{' }, { redirected: true }, { truncated: true }, { status: 503 }]) {
    assert.throws(() => read({ ...responseBody(valid), ...changed }), /valid history/);
  }
  lib.assertSecondWorkspace(responseBody({ workspaceId: different, role: 'owner' }), workspaceId);
  for (const body of [{ workspaceId, role: 'owner' }, { workspaceId: different, role: 'member' }, { workspaceId: 'wrong', role: 'owner' }, {}]) {
    assert.throws(() => lib.assertSecondWorkspace(responseBody(body), workspaceId), /different workspace/);
  }
});

test('no private or unassessed body passes as a generic refusal at 403 or 404', () => {
  for (const [request, denied, missing] of [
    ['award-history-read', 'Award access denied', 'Award not found'],
    ['worksheet-download', 'Workspace access denied', 'Funding award not found'],
  ]) {
    for (const status of [403, 404]) {
      const error = status === 403 ? denied : missing;
      const valid = responseBody({ error }, status);
      const check = (changes) => lib.assertDataRefusal(request, { ...valid, ...changes });
      assert.deepStrictEqual(check({ text: JSON.stringify({ error }, null, 2) }), { status, contentReturned: false });
      for (const changes of [
        { ...responseBody({ error, award: 'private fixture' }, status) }, { text: '<html>private fixture</html>' },
        { text: JSON.stringify({ error: 'private fixture' }) }, { text: '{"error":"private fixture","error":"' + error + '"}' },
        { text: valid.text + 'private fixture' }, { status: 200 }, { isPdf: true }, { redirected: true },
        { truncated: true }, { contentType: 'text/html' }, { text: '' },
      ]) {
        assert.throws(() => check(changes), (failure) => /verified generic denial/.test(failure.message) && !failure.message.includes('private fixture'));
      }
    }
  }
});

// Navigation stand-ins run the actual DOM readers and pointer selection code.
// jsdom has no layout or browser history: this proves route decisions and
// rejection paths, not CSS visibility, hydration, pointer delivery or Chrome.
const N = require('./award-job-navigation');
const { JSDOM } = require(require.resolve('jsdom', { paths: [appRoot] }));
const NAV_PROJECT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NAV_AWARD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NAV_REQUEST = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const navState = () => ({ projectName: 'Synthetic project', award: { projectId: NAV_PROJECT, awardId: NAV_AWARD, title: 'Synthetic award' },
  requests: [{ invoiceId: NAV_REQUEST, number: 'INV-1' }] });
// Run the product's actual URL-builder body: its default reimbursement tab
// omits direction, and carries Resubmit until the planner leaves the composer.
const directionSource = fs.readFileSync(path.join(appRoot, 'src/app/(app)/invoicing/_components/invoicing-page-helpers.ts'), 'utf8');
const directionStart = directionSource.indexOf('  const search = new URLSearchParams();', directionSource.indexOf('export function buildInvoicingDirectionHref('));
const directionBody = directionSource.slice(directionStart, directionSource.indexOf('\n}\n', directionStart));
const directionHref = require('node:vm').runInNewContext('(resolvedParams, direction) => {' + directionBody + '}', { URLSearchParams });

function navigationPage({ phone = false, missing = false, wrongProject = false, wrongTab = false, wrongRecord = false, wrongNumber = false, unsafe = false, streaming = false, afterCreate = false, pointer = 'center' } = {}) {
  let url = LOCAL_ORIGIN + (afterCreate ? `/projects/${NAV_PROJECT}` : '/dashboard');
  let width = phone ? 390 : 1440;
  let sheet = false;
  let dom;
  const clicks = [];
  const moves = [];
  let hover;
  const events = new Map();
  const hydrationWaits = [];
  const tabLink = (key, label = key) => `<a data-page-tab="${key}" href="?tab=${key}${new URL(url).pathname === '/grants' ? '&focusProjectId=' + NAV_PROJECT : ''}" aria-current="${!wrongTab && new URL(url).searchParams.get('tab') === key ? 'page' : 'false'}">${label}</a>`;
  const menuLinks = () => ['/projects', '/workspace', '/invoicing', '/dashboard'].map((route) => `<a href="${route}">${route}</a>`).join('');
  function render(hydrated = 0) {
    const current = new URL(url);
    let body = `<nav>${!phone ? menuLinks() : ''}</nav><button class="op-cart-rail__more">More</button>${sheet ? '<dialog open aria-labelledby="nav-sheet-title">' + menuLinks() + '</dialog>' : ''}`;
    if (current.pathname === '/projects') body += `<a href="/projects/${wrongProject ? 'other' : NAV_PROJECT}">Synthetic project</a>`;
    if (current.pathname === `/projects/${NAV_PROJECT}`) {
      body += `<h1>Synthetic project</h1><nav data-testid="page-tabs-nav">${tabLink('overview')}${tabLink('funding')}</nav>`;
      if (current.searchParams.get('tab') === 'overview') body += missing ? '' : `<a href="/grants?focusProjectId=${NAV_PROJECT}">Open Grants</a>`;
      if (current.searchParams.get('tab') === 'funding') body += `<div class="module-record-row"><h3>Synthetic award</h3>Claim progress<a href="/grants/award-conditions?awardId=${wrongRecord ? 'other' : NAV_AWARD}">Save award conditions and view history</a></div>`;
    }
    if (current.pathname === '/grants') body += `<nav data-testid="page-tabs-nav">${tabLink('opportunities')}${tabLink('awards')}</nav><div id="award-stack-${NAV_PROJECT}"><h3>Synthetic project</h3><a href="/grants/award-conditions?awardId=${wrongRecord ? 'other' : NAV_AWARD}">Conditions: Synthetic award</a></div>`;
    if (current.pathname === '/invoicing') body += `<nav aria-label="Invoicing direction"><a href="${directionHref(Object.fromEntries(current.searchParams), 'reimbursement')}" aria-current="page">Funder reimbursements</a></nav><li id="invoice-record-${wrongRecord ? 'other' : NAV_REQUEST}"><p class="text-sm font-semibold">${wrongNumber ? 'INV-9' : 'INV-1'}</p>\n<a href="/invoicing?resubmit=${NAV_REQUEST}#record-invoice">Resubmit</a></li>`;
    // Traps precede the real links. The helper must skip them, with no URL in evidence.
    if (unsafe) body = `<a href="https://elsewhere.test/projects">external</a><a href="/projects?token=PRIVATE-TOKEN">secret</a><a href="/projects" target="_blank">new window</a><a href="/projects" download>download</a><a href="/projects" data-hidden>hidden</a>` + body;
    dom?.window.close();
    dom = new JSDOM(body, { url });
    if (afterCreate && !current.search && hydrated < 2) {
      // The creator pushes the URL before Next finishes streaming the project.
      for (const link of dom.window.document.querySelectorAll('a[data-page-tab]')) {
        if (hydrated === 0) link.remove();
        else link.setAttribute('href', '/projects/other?tab=overview');
      }
    }
    if (streaming && hydrated < 1) {
      for (const el of dom.window.document.querySelectorAll('[aria-current="page"]')) el.removeAttribute('aria-current');
      for (const el of dom.window.document.querySelectorAll('h1')) el.remove();
    }
    if (streaming && hydrated < 2) {
      for (const el of dom.window.document.querySelectorAll('.module-record-row, [id^="award-stack-"], [id^="invoice-record-"]')) el.remove();
    }
    const proto = dom.window.HTMLElement.prototype;
    proto.checkVisibility = function () { return !this.closest('[data-hidden]'); };
    proto.getBoundingClientRect = function () { return { left: pointer === 'outside' ? width : 10, top: 20, width: this.checkVisibility() ? 80 : 0, height: 20 }; };
    proto.getClientRects = function () {
      if (!this.checkVisibility()) return [];
      if (pointer.startsWith('wrapped')) return [
        { left: 297, top: 445, width: 516, height: 16 },
        { left: 297, top: 465, width: 206, height: 16 },
      ];
      return [this.getBoundingClientRect()];
    };
    if (pointer.startsWith('wrapped')) {
      proto.getBoundingClientRect = () => ({ left: 297, top: 445, width: 516, height: 36 });
    }
    proto.scrollIntoView = function () {
      const el = this;
      hover = el;
      if (pointer === 'changed' && el.tagName === 'A') el.href = '/changed';
      if (pointer === 'child') el.append(dom.window.document.createElement('span'));
      dom.window.document.elementFromPoint = (x, y) => {
        if (pointer === 'hover-moved' && moves.length && x === 60 && y === 30) return el;
        if (pointer === 'hover-down' && moves.length && x === 50 && y === 40) return el;
        if (pointer.startsWith('wrapped')) {
          if ((x === 555 && y === 453 && pointer === 'wrapped')
            || (x === 400 && y === 473 && pointer !== 'wrapped-covered')) return el;
          return dom.window.document.body;
        }
        if (pointer === 'covered' || x !== 50 || y !== 30) return dom.window.document.body;
        return pointer === 'child' ? el.lastElementChild : el;
      };
    };
    Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
  }
  render();
  const evaluate = (fn, args) => require('node:vm').runInNewContext('(' + fn.toString() + ')', {
    document: dom.window.document, location: { href: url, pathname: new URL(url).pathname }, URL, innerWidth: width, innerHeight: 900,
  })(...args);
  const mouse = {
    move: async (x, y) => {
      moves.push([x, y]);
      if (pointer === 'hover-changed') hover.href = '/changed';
      if (pointer === 'hover-hidden') hover.setAttribute('data-hidden', '');
      if (pointer === 'hover-moved') hover.getBoundingClientRect = () => ({ left: 20, top: 20, width: 80, height: 20 });
      if (pointer === 'hover-down') hover.getBoundingClientRect = () => ({ left: 10, top: 30, width: 80, height: 20 });
      if (pointer === 'hover-inert') hover.parentElement.setAttribute('inert', '');
      if (pointer === 'hover-aria') hover.setAttribute('aria-disabled', 'true');
      if (pointer === 'hover-disabled') hover.disabled = true;
      if (pointer === 'hover-lost') hover.remove();
      if (pointer === 'hover-covered') dom.window.document.elementFromPoint = () => dom.window.document.body;
      if (pointer === 'hover-download') hover.setAttribute('download', '');
      if (pointer === 'hover-window') hover.target = '_blank';
    },
    click: async (x, y) => {
      assert.deepStrictEqual(moves.at(-1), [x, y], 'Pointer must click the checked position');
      const el = dom.window.document.elementFromPoint(x, y)?.closest('a, button');
      assert.ok(el, 'Pointer must land on an actual link or button');
      assert.ok(el.checkVisibility(), 'Pointer cannot click a hidden control');
      clicks.push(el.tagName === 'A' ? el.href : 'More');
      if (el.tagName === 'A') {
        if (el.target === '_blank' || el.hasAttribute('download')) return;
        url = el.href; sheet = false;
      } else sheet = true;
      render();
    },
  };
  const handle = (el) => ({
    element: el,
    evaluate: async (fn, ...args) => evaluate(fn, [el, ...args]),
    click: async () => { throw new Error('Cannot recompute an unchecked click point'); },
  });
  return {
    mouse, moves, clicks, hydrationWaits, url: () => url, viewport: () => ({ width, height: 900 }),
    $$: async (selector) => [...dom.window.document.querySelectorAll(selector)].map(handle),
    $: async (selector) => { const el = dom.window.document.querySelector(selector); return el ? handle(el) : null; },
    evaluate: async (fn, ...args) => evaluate(fn, args),
    waitForFunction: async (fn, options, ...args) => {
      args = args.map(value => value?.element ?? value);
      const initial = evaluate(fn, args);
      if (initial) return { jsonValue: async () => initial, dispose: async () => {} };
      if (streaming) for (const stage of [1, 2]) {
        hydrationWaits.push({ url, stage });
        render(stage);
        if (evaluate(fn, args)) return;
      }
      if (!evaluate(fn, args)) throw new Error('Navigation wait did not reach its target.');
    },
    waitForSelector: async (selector) => { assert.ok(dom.window.document.querySelector(selector)); },
    goto: async () => { throw new Error('Owner address shortcut forbidden.'); },
    on: (event, fn) => { const list = events.get(event) ?? []; list.push(fn); events.set(event, list); },
    off: (event, fn) => events.set(event, events.get(event).filter((entry) => entry !== fn)),
    setViewport: async (value) => { width = value.width; },
    emulateMediaFeatures: async (features) => dom.window.document.documentElement.classList.toggle('dark', features[0]?.value === 'dark'),
    close: () => dom.window.close(),
  };
}

test('the first project tab can arrive after the creator has changed the address', async () => {
  const page = navigationPage({ afterCreate: true, streaming: true });
  const observations = [];
  const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations });
  try {
    const route = `/projects/${NAV_PROJECT}?tab=overview`;
    await go(route);
    assert.deepStrictEqual(page.clicks, [LOCAL_ORIGIN + route]);
    assert.ok(page.hydrationWaits.some((row) => row.url.endsWith(NAV_PROJECT) && row.stage === 2));
    assert.deepStrictEqual(observations.map((row) => [row.tab, row.projectId]), [['overview', NAV_PROJECT]]);
  } finally { page.close(); }
});

test('award navigation waits through absent streamed tab selection and saved records', async () => {
  const page = navigationPage({ streaming: true });
  const observations = [];
  const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations });
  try {
    for (const route of [`/projects/${NAV_PROJECT}`, `/projects/${NAV_PROJECT}?tab=overview`, `/projects/${NAV_PROJECT}?tab=funding`,
      `/grants?focusProjectId=${NAV_PROJECT}&tab=opportunities`, `/grants?focusProjectId=${NAV_PROJECT}&tab=awards`, '/invoicing']) await go(route);
    for (const stage of [1, 2]) {
      assert.ok(page.hydrationWaits.some((wait) => wait.url.endsWith('tab=funding') && wait.stage === stage));
      assert.ok(page.hydrationWaits.some((wait) => wait.url.includes('tab=awards') && wait.stage === stage));
      assert.ok(page.hydrationWaits.some((wait) => wait.url.endsWith('/invoicing') && wait.stage === stage));
    }
    assert.ok(observations.some((row) => row.tab === 'funding'));
    assert.ok(observations.some((row) => row.tab === 'awards'));
    assert.ok(observations.some((row) => row.tab === 'reimbursement'));
  } finally { page.close(); }
});

test('award navigation follows visible project, grants, invoice and workspace links, with phone More and selected tabs', async () => {
  for (const phone of [false, true]) {
    const page = navigationPage({ phone, unsafe: true });
    const observations = [];
    const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations });
    try {
      for (const route of ['/workspace', `/projects/${NAV_PROJECT}?tab=funding`, `/grants?focusProjectId=${NAV_PROJECT}&tab=opportunities`,
        `/grants?focusProjectId=${NAV_PROJECT}&tab=awards`, '/invoicing', '/dashboard']) await go(route);
      assert.ok(observations.every((entry) => entry.width === (phone ? 390 : 1440) && entry.via === 'visible existing link or tab'));
      assert.ok(observations.some((entry) => entry.path === '/grants' && entry.tab === 'awards' && entry.projectId === NAV_PROJECT));
      assert.ok(page.clicks.some((href) => href === LOCAL_ORIGIN + `/projects/${NAV_PROJECT}?tab=funding`));
      assert.strictEqual(page.clicks.includes('More'), phone);
      assert.ok(page.clicks.every((href) => href === 'More' || !/elsewhere|token=/.test(href)));
      assert.ok(!JSON.stringify(observations).includes('PRIVATE-TOKEN'));
    } finally { page.close(); }
  }
});

test('a wrapped project link uses a visible line, never the empty space between lines', async () => {
  for (const [pointer, point] of [['wrapped', [555, 453]], ['wrapped-second', [400, 473]]]) {
    const page = navigationPage({ pointer });
    const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations: [] });
    try {
      await go(`/projects/${NAV_PROJECT}`);
      assert.deepStrictEqual(page.clicks, [LOCAL_ORIGIN + '/projects', LOCAL_ORIGIN + '/projects/' + NAV_PROJECT]);
      assert.deepStrictEqual(page.moves, [point, point]);
    } finally { page.close(); }
  }
});

test('a covered, offscreen or retargeted award control cannot generate a navigation click', async () => {
  for (const [phone, pointer] of [[false, 'child'], [false, 'covered'], [true, 'covered'], [false, 'outside'], [false, 'changed'],
    [false, 'wrapped-covered'], [false, 'hover-changed'], [false, 'hover-covered'], [false, 'hover-hidden'],
    [false, 'hover-download'], [false, 'hover-window'], [false, 'hover-moved'], [false, 'hover-down'],
    [false, 'hover-inert'], [false, 'hover-aria'], [true, 'hover-disabled'], [false, 'hover-lost']]) {
    const page = navigationPage({ phone, pointer });
    const observations = [];
    const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations });
    try {
      if (pointer === 'child') {
        await go('/projects');
        assert.deepStrictEqual(page.clicks, [LOCAL_ORIGIN + '/projects']);
      } else {
        await assert.rejects(go('/projects'), /covered or changed/, pointer);
        assert.deepStrictEqual(page.clicks, []);
        assert.deepStrictEqual(observations, []);
      }
    } finally { page.close(); }
  }
});

test('award navigation stops on absent links, the wrong project, inactive tabs and missing saved rows', async () => {
  for (const [config, route, reason] of [
    [{ missing: true }, `/grants?focusProjectId=${NAV_PROJECT}&tab=awards`, /No visible existing link/],
    [{ wrongProject: true }, `/projects/${NAV_PROJECT}?tab=funding`, /No visible existing link/],
    [{ wrongTab: true }, `/projects/${NAV_PROJECT}?tab=funding`, /requested tab/],
    [{ wrongRecord: true }, '/invoicing', /saved request record/],
    [{ wrongNumber: true }, '/invoicing', /saved request record/],
    [{ wrongRecord: true }, `/projects/${NAV_PROJECT}?tab=funding`, /saved award record/],
    [{ wrongRecord: true }, `/grants?focusProjectId=${NAV_PROJECT}&tab=awards`, /saved award record/],
  ]) {
    const page = navigationPage(config);
    const observations = [];
    const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations });
    try {
      await assert.rejects(go(route), reason);
      assert.ok(!observations.some((entry) => entry.path + (entry.tab ? '?tab=' + entry.tab : '') === route));
    } finally { page.close(); }
  }
});

test('award navigation accepts only its origin, route, project and secret-free query shapes', () => {
  const target = (route) => lib.awardNavigationTarget(route, LOCAL_ORIGIN, NAV_PROJECT);
  assert.strictEqual(target(`/grants?focusProjectId=${NAV_PROJECT}&tab=awards`).pathname, '/grants');
  for (const route of ['https://elsewhere.test/projects', 'http://owner:PRIVATE-TOKEN@localhost:3590/projects',
    '/projects?token=PRIVATE-TOKEN', '/projects#PRIVATE-TOKEN', '/sign-in', '/projects/other', '/grants',
    `/grants?focusProjectId=other&tab=awards`, `/projects/${NAV_PROJECT}?tab=overview&tab=funding`, '/invoicing?direction=receivables']) {
    assert.throws(() => target(route), (error) => /Award|Grants/.test(error.message) && !/PRIVATE-TOKEN|owner:/.test(error.message));
  }
  assert.strictEqual(lib.awardNavigationTarget(`/invoicing?resubmit=${NAV_REQUEST}#record-invoice`, LOCAL_ORIGIN, NAV_PROJECT, [NAV_REQUEST]).searchParams.get('resubmit'), NAV_REQUEST);
  assert.throws(() => target(`/invoicing?resubmit=${NAV_REQUEST}#record-invoice`), /unexpected query/);
});

test('a known Resubmit link can return to the plain register through visible navigation', async () => {
  const page = navigationPage({ phone: true });
  const observations = [];
  const go = N.createAwardNavigator({ page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state: navState(), B: { settle: async () => {} }, observations });
  try {
    await go('/invoicing');
    assert.strictEqual(await N.clickAwardLink(page, (href) => new URL(href).searchParams.get('resubmit') === NAV_REQUEST), true);
    assert.ok(new URL(page.url()).searchParams.has('resubmit'));
    await go('/invoicing');
    assert.strictEqual(new URL(page.url()).searchParams.has('resubmit'), false);
    assert.strictEqual(observations.length, 2);
    assert.ok(!JSON.stringify(observations).includes('resubmit='));
  } finally { page.close(); }
});

test('award navigation verifies final project, award and request identities and selected tabs', () => {
  const state = navState();
  const expectedUrl = LOCAL_ORIGIN + `/projects/${NAV_PROJECT}?tab=funding`;
  const valid = { actualUrl: expectedUrl, expectedUrl, origin: LOCAL_ORIGIN, projectId: NAV_PROJECT, selectedTab: 'funding', state,
    identity: { projectName: state.projectName, awardMatches: 1, requests: [] } };
  lib.assertAwardNavigation(valid);
  for (const [change, reason] of [
    [{ selectedTab: 'overview' }, /requested tab/],
    [{ identity: { ...valid.identity, projectName: 'Different project' } }, /wrong project record/],
    [{ identity: { ...valid.identity, awardMatches: 2 } }, /saved award record/],
    [{ actualUrl: expectedUrl.replace('funding', 'overview') }, /requested screen/],
  ]) assert.throws(() => lib.assertAwardNavigation({ ...valid, ...change }), reason);
  const invoice = { ...valid, actualUrl: LOCAL_ORIGIN + '/invoicing', expectedUrl: LOCAL_ORIGIN + '/invoicing', selectedTab: 'reimbursement',
    identity: { requests: [{ id: NAV_REQUEST, number: 'INV-1' }] } };
  lib.assertAwardNavigation(invoice);
  assert.throws(() => lib.assertAwardNavigation({ ...invoice, identity: { requests: [{ id: NAV_REQUEST, number: 'INV-2' }] } }), /saved request record/);
  assert.throws(() => lib.assertAwardNavigation({ ...invoice, identity: { requests: [{ id: 'other', number: 'INV-1' }] } }), /saved request record/);
  assert.throws(() => lib.assertAwardNavigation({ ...invoice, identity: { requests: [...invoice.identity.requests, ...invoice.identity.requests] } }), /saved request record/);
});

test('the actual owner go binding and request row helper use the saved identities through visible navigation', async () => {
  const vm = require('node:vm');
  const source = fs.readFileSync(path.join(__dirname, 'award-job-journey.js'), 'utf8');
  const binding = source.slice(source.indexOf('  const go = '), source.indexOf('  async function step('));
  const page = navigationPage();
  const state = navState();
  const sandbox = { N, page, origin: LOCAL_ORIGIN, ids: { projectId: NAV_PROJECT }, state,
    B: { settle: async () => {} }, navigationObservations: [], URL };
  try {
    const go = vm.runInNewContext(binding + '\ngo;', sandbox);
    await go('/workspace');
    assert.strictEqual(page.url(), LOCAL_ORIGIN + '/workspace');
    assert.strictEqual(sandbox.navigationObservations.length, 1);
    const start = source.indexOf('  async function rowSelector(');
    const end = source.indexOf('  async function clickInRow(', start);
    await go('/invoicing');
    const row = vm.runInNewContext('(' + source.slice(start, end).trim() + ')', { ...sandbox, go: async () => {} });
    assert.strictEqual(await row('INV-1'), `[id="invoice-record-${NAV_REQUEST}"]`);
    state.requests[0].invoiceId = 'other';
    await assert.rejects(row('INV-1'), /saved request/);
  } finally { page.close(); }
});

test('the actual screens step forwards its navigator and owner page to the scoped scanner', async () => {
  const source = fs.readFileSync(path.join(__dirname, 'award-job-journey.js'), 'utf8');
  const start = source.indexOf('      const rules = await ', source.indexOf("await step('screens'"));
  const statement = source.slice(start, source.indexOf(';', start) + 1);
  const page = {};
  const go = () => {};
  let called = false;
  const sandbox = { page, go, screens: [], out: 'unused', secrets: [], axeSource: '', state: { screens: [] },
    B: { scanScreens: () => { throw new Error('Shared deep-link scanner forbidden.'); } },
    N: { scanAwardScreens: async (options) => {
      assert.strictEqual(options.page, page);
      assert.strictEqual(options.go, go);
      called = true;
      return [];
    } },
  };
  await require('node:vm').runInNewContext('(async () => { ' + statement + ' })()', sandbox);
  assert.strictEqual(called, true);
});

test('the award scanner navigates every required screen at both widths and modes, checks readiness, and restores the page', async () => {
  const rows = [];
  const observations = [];
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'screens'));
  fs.mkdirSync(path.join(dir, 'console'));
  const listeners = new Map();
  let viewport = { width: 1440, height: 1000 };
  let mode = 'light';
  let wrongMode = false;
  const page = {
    viewport: () => viewport, url: () => LOCAL_ORIGIN + '/dashboard',
    setViewport: async (value) => { viewport = value; },
    emulateMediaFeatures: async (features) => { mode = features[0]?.value ?? 'light'; },
    evaluate: async () => wrongMode ? 'wrong-mode' : mode,
    waitForFunction: async () => {},
    on: (event, fn) => listeners.set(event, fn), off: (event) => listeners.delete(event),
    goto: async () => { throw new Error('Screen address shortcut forbidden.'); },
  };
  let ready = 0;
  const screens = job.screens.required.map((slug) => ({ slug, route: '/dashboard', assertReady: async ({ tab, navigation }) => {
    assert.strictEqual(tab, page);
    assert.ok(navigation);
    listeners.get('console')({ type: () => 'error', text: () => 'Synthetic console error' });
    listeners.get('pageerror')(new Error('Synthetic page exception'));
    ready++;
  } }));
  const B = { readWholeScreen: async (tab, options) => {
    assert.strictEqual(tab, page);
    assert.strictEqual(options.width, viewport.width);
    assert.strictEqual(options.restoreLayout, true);
    assert.strictEqual(options.captureViewport, true);
    assert.deepStrictEqual(options.tags, require('./first-job-journey-lib').AXE_TAGS);
    assert.strictEqual(ready, observations.length);
    return { results: { violations: [{ id: 'synthetic-rule', impact: 'serious', nodes: [{}] }] }, horizontalScroll: true };
  } };
  const run = (go) => N.scanAwardScreens({ page, go, screens, out: dir, secrets: [], axeSource: 'fixture', rows, B });
  const rules = await run(async (route) => { observations.push({ route, width: viewport.width, mode }); return { via: 'fixture link' }; });
  assert.strictEqual(rules.length, 16);
  assert.ok(rules.every((entry) => entry.rules.some((rule) => rule.id === 'synthetic-rule')));
  assert.strictEqual(rows.length, 16);
  assert.strictEqual(ready, 16);
  assert.strictEqual(observations.length, 16);
  assert.deepStrictEqual([...new Set(observations.map((entry) => entry.width))].sort(), [1440, 390]);
  assert.deepStrictEqual([...new Set(observations.map((entry) => entry.mode))].sort(), ['dark', 'light']);
  assert.ok(rows.every((row) => row.paneUnrolled));
  assert.ok(rows.every((row) => row.axe.serious === 1 && row.consoleErrors === 2 && row.horizontalScroll));
  assert.deepStrictEqual(viewport, { width: 1440, height: 1000 });
  assert.strictEqual(listeners.size, 0);
  assert.strictEqual(mode, 'light');
  wrongMode = true;
  await assert.rejects(run(async () => ({ via: 'fixture link' })), /wrong color mode/);
  wrongMode = false;
  await assert.rejects(run(async () => { throw new Error('No visible link'); }), /No visible link/);
  assert.strictEqual(rows.length, 16, 'a failed navigation must not add a scan row');
  assert.deepStrictEqual(viewport, { width: 1440, height: 1000 });
  assert.strictEqual(listeners.size, 0);
});

// Run the real unroll/reader on persistent DOM nodes with declared geometry.
// Only its 600ms timers are immediate. This does not model Chrome CSS or axe.
function persistentScreenPage() {
  const dom = new JSDOM('<nav class="op-cart-rail"></nav><header class="op-cart-hdr"></header><div class="op-cart-surface"><main style="height: 100px !important; max-height: 100px; overflow: hidden scroll; color: red"><h1>Invoices</h1></main></div><aside></aside>', { url: LOCAL_ORIGIN });
  const nodes = [...dom.window.document.querySelectorAll('main, aside')];
  const styles = nodes.map((el) => el.getAttribute('style'));
  let viewport = { width: 1440, height: 1000 };
  let failure = null;
  let mode = 'light';
  const starts = [];
  const layouts = [];
  const shots = [];
  const prototype = dom.window.HTMLElement.prototype;
  prototype.checkVisibility = () => true;
  prototype.getAnimations = function () {
    return failure === 'sliding' && this.matches('.op-cart-hdr') ? [{ playState: 'running' }] : [];
  };
  prototype.getBoundingClientRect = function () {
    if (this.matches('.op-cart-rail')) return { right: viewport.width === 390 ? 390 : 240, width: 240 };
    const underRail = (failure === 'ordinary' && this.matches('main') && viewport.height === 900)
      || (failure === 'expanded' && this.matches('h1') && viewport.height > 900)
      || (failure === 'header' && this.matches('header'));
    return { width: 170, left: underRail ? 199 : viewport.width === 390 ? 0 : 240 };
  };
  const listeners = new Map();
  const emit = (event, value) => { for (const fn of listeners.get(event) ?? []) fn(value); };
  for (const el of nodes) {
    Object.defineProperty(el, 'scrollHeight', { get: () => 1100 });
    Object.defineProperty(el, 'clientHeight', { get: () => failure !== 'unroll' && el.style.height === 'auto' ? 1100 : 100 });
  }
  let measured = false;
  const root = dom.window.document.documentElement;
  Object.defineProperty(root, 'clientWidth', { get: () => viewport.width });
  Object.defineProperty(root, 'scrollWidth', { get: () => nodes[0].style.height === 'auto' && !(failure === 'wider' && measured) ? viewport.width : viewport.width + 20 });
  Object.defineProperty(root, 'scrollHeight', { get: () => viewport.height + (failure === 'taller' && measured ? 24 : 0) });
  const sandbox = { window: dom.window, document: dom.window.document,
    getComputedStyle: (el) => ({ overflowY: nodes.includes(el) ? (failure === 'unroll' ? 'auto' : el.style.overflowY || (el.style.overflow === 'visible' ? 'visible' : 'auto')) : 'visible' }) };
  const vm = require('node:vm');
  const context = vm.createContext(sandbox);
  dom.window.axe = { run: async () => {
    measured = true;
    if (failure === 'viewport') dom.window.innerHeight -= 1;
    assert.ok(nodes.every((el) => el.style.height === 'auto'), 'axe must read the expanded content');
    if (failure === 'panel') {
      // Only the side panel collapses. The document and main column still fit.
      nodes[1].style.setProperty('height', '100px', 'important');
      nodes[1].style.setProperty('overflow-y', 'auto', 'important');
    }
    emit('console', { type: () => 'error', text: () => 'Synthetic PRIVATE-SCAN error' });
    if (failure === 'axe') throw new Error('Synthetic axe failure');
    return { violations: [] };
  } };
  const page = {
    viewport: () => ({ ...viewport }), url: () => LOCAL_ORIGIN + '/dashboard',
    setViewport: async (value) => { viewport = { ...value }; dom.window.innerHeight = value.height; },
    emulateMediaFeatures: async (features) => { mode = features[0]?.value ?? 'light'; root.classList.toggle('dark', mode === 'dark'); },
    evaluate: async (fn, ...args) => typeof fn === 'string' ? vm.runInContext(fn, context) : vm.runInContext('(' + fn.toString() + ')', context)(...args),
    waitForFunction: async (fn, options, ...args) => {
      assert.ok(options.timeout > 0 && options.timeout <= 5000 && options.polling === 'raf');
      sandbox.innerWidth = failure === 'size' && measured ? viewport.width - 1 : viewport.width;
      layouts.push([viewport.width, viewport.height, args[1]]);
      if (!await page.evaluate(fn, ...args)) throw Error('Fixture layout still moving or obstructed');
    },
    screenshot: async (options) => {
      if (failure === 'screenshot') throw new Error('Synthetic screenshot failure');
      shots.push({ file: path.basename(options.path), fullPage: options.fullPage, height: viewport.height });
    },
    on: (event, fn) => { const set = listeners.get(event) ?? new Set(); set.add(fn); listeners.set(event, set); },
    off: (event, fn) => listeners.get(event)?.delete(fn),
  };
  const helperPath = path.join(__dirname, 'journey-browser-lib.js');
  const B = vm.runInNewContext(fs.readFileSync(helperPath, 'utf8') + '\nmodule.exports;', {
    module: { exports: {} }, require: require('node:module').createRequire(helperPath), process: { env: {} }, setTimeout: (fn) => fn(),
  });
  return { page, B, nodes, dom, styles, starts, layouts, shots,
    fail: (stage) => { failure = stage; }, mode: () => mode,
    assertClean: () => {
      assert.deepStrictEqual(nodes.map((el) => el.getAttribute('style')), styles, 'all inline style bytes and priorities must be restored');
      assert.strictEqual(dom.window.__openplanUnrollSeen, undefined, 'unroll measurements must not survive');
      assert.strictEqual(dom.window.__openplanUnrollRestore, undefined, 'style custody must not survive');
    },
    go: async () => {
      assert.deepStrictEqual(layouts.at(-1), [viewport.width, 900, false], 'width must settle before navigation');
      starts.push({ ...viewport, mode });
      assert.deepStrictEqual(nodes.map((el) => el.getAttribute('style')), styles, 'next sample must start with original styles');
      if (failure === 'navigation') { emit('pageerror', new Error('Synthetic PRIVATE-SCAN navigation failure')); throw new Error('Synthetic navigation failure'); }
      return { via: 'fixture link' };
    }, listeners, emit,
  };
}

test('the award scanner restores persistent DOM styles before every width and mode and retains original-width overflow', async () => {
  const f = persistentScreenPage();
  const dir = tempDir();
  fs.mkdirSync(path.join(dir, 'console'));
  const rows = [];
  try {
    await N.scanAwardScreens({ page: f.page, B: f.B, go: f.go, screens: [{ slug: 'fixture', route: '/dashboard', assertReady: async () => {} }],
      out: dir, secrets: ['PRIVATE-SCAN'], axeSource: 'void 0', rows });
    f.assertClean();
    assert.deepStrictEqual(f.starts, [
      { width: 1440, height: 900, mode: 'light' }, { width: 1440, height: 900, mode: 'dark' },
      { width: 390, height: 900, mode: 'light' }, { width: 390, height: 900, mode: 'dark' },
    ]);
    assert.ok(rows.length === 4 && rows.every((row) => row.horizontalScroll && row.consoleErrors === 1));
    assert.deepStrictEqual(f.shots.map(s => [s.file, s.fullPage, s.height > 900]),
      f.starts.map(s => [`fixture-${s.width}-${s.mode}.png`, false, true]));
    assert.deepStrictEqual(f.layouts.map(([width, height, capture]) => [width, height > 900, capture]),
      [1440, 1440, 390, 390].flatMap(width => [[width, false, false], [width, false, true], [width, true, true]]));
    assert.deepStrictEqual(f.page.viewport(), { width: 1440, height: 1000 });
    assert.strictEqual(f.mode(), 'light');
    assert.ok([...f.listeners.values()].every((set) => set.size === 0));
  } finally { f.dom.window.close(); }
});

test('a moving layout or clipped ordinary or expanded view refuses the sample', async () => {
  for (const [failure, reason] of [['sliding', /before navigation/], ['header', /ordinary view/], ['ordinary', /ordinary view/], ['expanded', /expanded view/],
    ['taller', /no longer fits/], ['wider', /no longer fits/], ['viewport', /no longer fits/], ['size', /expanded view/], ['panel', /no longer fits/]]) {
    const f = persistentScreenPage();
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'console'));
    const rows = [];
    f.fail(failure);
    try {
      await assert.rejects(N.scanAwardScreens({ page: f.page, B: f.B, go: f.go,
        screens: [{ slug: 'fixture', route: '/dashboard', assertReady: async () => {} }],
        out: dir, secrets: [], axeSource: 'void 0', rows }), reason);
      assert.strictEqual(f.starts.length, failure === 'sliding' ? 0 : 1);
      assert.deepStrictEqual(f.shots, []);
      assert.deepStrictEqual(rows, []);
      assert.deepStrictEqual(f.page.viewport(), { width: 1440, height: 1000 });
      f.assertClean();
    } finally { f.dom.window.close(); }
  }
});

test('award scan cleanup restores layout and keeps scrubbed console evidence on navigation, readiness, unroll, axe and screenshot failures', async () => {
  for (const failure of ['navigation', 'readiness', 'unroll', 'axe', 'screenshot']) {
    const f = persistentScreenPage();
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, 'console'));
    const rows = [];
    const outerErrors = [];
    const outer = (error) => outerErrors.push(error.message);
    f.page.on('pageerror', outer);
    f.fail(failure);
    try {
      await assert.rejects(N.scanAwardScreens({ page: f.page, B: f.B, go: f.go,
        screens: [{ slug: 'fixture', route: '/dashboard', assertReady: async () => {
          if (failure === 'readiness') { f.emit('pageerror', new Error('Synthetic PRIVATE-SCAN readiness failure')); throw new Error('Synthetic readiness failure'); }
        } }], out: dir, secrets: ['PRIVATE-SCAN'], axeSource: 'void 0', rows }),
      failure === 'unroll' ? /twelve rounds/ : new RegExp('Synthetic ' + failure + ' failure'));
      f.assertClean();
      assert.deepStrictEqual(f.page.viewport(), { width: 1440, height: 1000 });
      assert.strictEqual(f.mode(), 'light');
      assert.strictEqual(rows.length, 0);
      const consoleText = fs.readFileSync(path.join(dir, 'console', 'fixture-1440-light.txt'), 'utf8');
      assert.ok(!consoleText.includes('PRIVATE-SCAN'));
      if (failure !== 'unroll') assert.ok(consoleText.includes('Synthetic'), 'failed samples retain console evidence');
      assert.strictEqual(f.listeners.get('pageerror').size, 1, 'the owner listener survives cleanup');
      f.emit('pageerror', new Error('owner listener retained'));
      assert.strictEqual(outerErrors.at(-1), 'owner listener retained');
      assert.strictEqual(f.listeners.get('console').size, 0);
    } finally { f.dom.window.close(); }
  }
});

test('opt-in whole-screen reads restore their original viewport on success and reader failures', async () => {
  for (const failure of [null, 'unroll', 'axe', 'screenshot']) {
    const f = persistentScreenPage();
    f.fail(failure);
    try {
      const read = () => f.B.readWholeScreen(f.page, { width: 1440, height: 1000, axeSource: 'void 0', tags: [], screenshotPath: 'unused', restoreLayout: true });
      if (failure) await assert.rejects(read(), failure === 'unroll' ? /twelve rounds/ : new RegExp('Synthetic ' + failure + ' failure'));
      else {
        await read();
        assert.deepStrictEqual(f.shots.map(s => s.fullPage), [true], 'other jobs retain full page captures');
      }
      f.assertClean();
      assert.deepStrictEqual(f.page.viewport(), { width: 1440, height: 1000 });
    } finally { f.dom.window.close(); }
  }
});

test('shared whole-screen callers retain legacy unroll behavior unless restoration is requested', async () => {
  const f = persistentScreenPage();
  try {
    const result = await f.B.readWholeScreen(f.page, { width: 1440, height: 1000, axeSource: 'void 0', tags: [] });
    assert.strictEqual(result.horizontalScroll, true);
    assert.ok(f.nodes.every((el) => el.style.height === 'auto'));
    assert.ok(f.dom.window.__openplanUnrollSeen?.has(f.nodes[0]));
    assert.ok(f.page.viewport().height > 1000);
    assert.strictEqual(f.dom.window.__openplanUnrollRestore, undefined);
  } finally { f.dom.window.close(); }
});

test('award screen scans use verified link receipts without manufacturing an HTTP success', () => {
  const state = example().journeys[0];
  const expectedUrl = PROOF_ORIGIN + '/projects/project?tab=funding';
  const scan = { ...state.screenReadings.at(-4), state, actualUrl: expectedUrl, expectedUrl,
    workspaceId: 'a', expectedWorkspace: 'a', text: state.award.title + '\nClaim progress',
    navigation: { via: 'visible existing link or tab', path: '/projects/project', tab: 'funding', projectId: state.award.projectId } };
  lib.assertAwardScreen(scan, job);
  for (const changes of [{ navigation: { ...scan.navigation, via: 'direct address' } }, { navigation: null }, { status: 404 }, { navigation: { ...scan.navigation, tab: 'overview' } },
    { navigation: { ...scan.navigation, projectId: 'other' } }, { navigation: { ...scan.navigation, path: '/dashboard' } }]) {
    assert.throws(() => lib.assertAwardScreen({ ...scan, ...changes }, job), /did not reach its route/);
  }
});

test('an emailed link that lands on the button page is pressed, and one that lands past it is not', async () => {
  const { pressEmailedLinkButton } = require('./journey-browser-lib');
  const visit = async (url) => {
    const calls = [];
    await pressEmailedLinkButton({
      url: () => url,
      waitForNavigation: async () => { calls.push('wait'); },
      click: async (selector) => { calls.push(selector); },
    });
    return calls;
  };
  assert.deepEqual(await visit(PROOF_ORIGIN + '/auth/confirm?token_hash=x&type=signup'), ['wait', 'form[method=post] button[type=submit]']);
  assert.deepEqual(await visit(PROOF_ORIGIN + '/dashboard'), []);
});
