// Synthetic source-level reproduction. No database, network, or provider calls.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const deps = process.env.OPENPLAN_AUDIT_DEPS || '/home/nathaniel/code/openplan/openplan/node_modules';
const ts = require(path.join(deps, 'typescript'));
const cache = new Map();
const overrides = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file).exports;
  const source = overrides.get(file) ?? fs.readFileSync(file, 'utf8');
  const m = new Module(file); m.filename = file;
  cache.set(file, m);
  m.require = name => {
    if (name.startsWith('@/')) return load(path.join(root, 'openplan/src', name.slice(2)) + '.ts');
    if (name.startsWith('.')) return load(path.resolve(path.dirname(file), name) + '.ts');
    return require(name);
  };
  m._compile(ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText, file);
  return m.exports;
}
const queryFile = path.join(root, 'openplan/src/lib/rtp/financial-element-queries.ts');
const engineFile = path.join(root, 'openplan/src/lib/rtp/fiscal-constraint.ts');
const band = {id: 'band', label: '2026', start_year: 2026, end_year: 2026,
  escalation_target_year: 2026, cost_estimate_basis: 'itemized', sort_order: 0};
const ledger = Array.from({length: 1000}, (_, i) => ({id: `revenue-${i}`,
  horizon_band_id: 'band', entry_kind: 'revenue', source_name: `Synthetic source ${i}`,
  amount: '1000.00', amount_basis_year: 2026, notes: null}));
ledger.push({id: 'omitted-maintenance', horizon_band_id: 'band', entry_kind: 'operations_maintenance',
  source_name: 'Synthetic system maintenance', amount: '2000000.00', amount_basis_year: 2026, notes: null});
function client(cap) {
  const calls = [];
  return {calls, from(table) {
    let columns;
    const q = {select(value) {columns = value; calls.push({table, columns}); return q;},
      eq() {return q;}, order() {return q;},
      then(resolve, reject) {
        const rows = table === 'rtp_horizon_bands' ? [band] : table === 'rtp_financial_assumptions' ? ledger : [];
        return Promise.resolve({data: rows.slice(0, cap), error: null}).then(resolve, reject);
      }};
    return q;
  }};
}
async function observe() {
  cache.clear();
  const query = load(queryFile), engine = load(engineFile);
  const cappedClient = client(1000), completeClient = client(Infinity);
  const [capped, full] = await Promise.all([
    query.loadRtpFinancialElement(cappedClient, 'synthetic-cycle'),
    query.loadRtpFinancialElement(completeClient, 'synthetic-cycle'),
  ]);
  assert.equal(cappedClient.calls.filter(c => c.table === 'rtp_financial_assumptions').length, 1, 'one ledger query reaches the capped transport');
  assert.match(cappedClient.calls.find(c => c.table === 'rtp_financial_assumptions').columns, /entry_kind.*amount.*amount_basis_year/, 'the fixture exercises the production money projection');
  const calculate = input => engine.buildRtpFiscalConstraint({cycleHorizonStartYear: 2026,
    cycleHorizonEndYear: 2026, cycleFinancialBasisYear: 2026, annualInflationRate: 0,
    bands: input.bands, lines: input.lines, projects: [{linkId: 'link', projectId: 'project',
      projectName: 'Synthetic project', portfolioRole: 'constrained', horizonBandId: 'band',
      estimatedCost: '500000.00', costBasisYear: 2026}]});
  const actual = calculate(capped), expected = calculate(full);
  assert.equal(full.lines.length, 1001, 'complete control includes every synthetic financial line');
  assert.equal(expected.verdict, 'over_committed', 'complete control has a real funding deficit');
  assert.equal(capped.lines.length, 1000, 'production loader silently accepts the capped ledger');
  assert.equal(actual.verdict, 'constrained', 'capped ledger reverses the fiscal verdict');
  assert.equal(actual.operationsMaintenanceCost, 0, 'the omitted maintenance becomes zero');
  assert.equal(expected.operationsMaintenanceCost, 2000000, 'complete control retains maintenance');
  assert.equal(actual.blockers.length, 0, 'no incomplete-read blocker reaches the fiscal result');
  return {returnedLines: capped.lines.length, completeLines: full.lines.length,
    actual: {verdict: actual.verdict, revenue: actual.revenue, totalCost: actual.totalCost,
      balance: actual.balance, blockers: actual.blockers, prose: engine.describeRtpFiscalConstraint(actual)},
    expected: {verdict: expected.verdict, revenue: expected.revenue, totalCost: expected.totalCost, balance: expected.balance}};
}
(async () => {
  const original = fs.readFileSync(engineFile, 'utf8');
  const results = {baseline: await observe(), controls: []};
  try {
    overrides.set(engineFile, original + '\n// Harmless audit comment.\n');
    await observe(); results.controls.push({mutation: 'comment only', result: 'SURVIVED'});
    overrides.set(engineFile, original.replace('accumulator.operationsMaintenanceCost += escalated;', 'accumulator.operationsMaintenanceCost += 0;'));
    assert.notEqual(overrides.get(engineFile), original, 'target mutation applies');
    try {await observe(); throw new Error('target mutation unexpectedly survived');}
    catch (error) {
      assert.equal(error.code, 'ERR_ASSERTION', 'target fails an intended assertion, not import/runtime setup');
      assert.match(error.message, /complete control has a real funding deficit/, 'target fails at the intended fiscal assertion');
      results.controls.push({mutation: 'discard maintenance in the engine', result: 'KILLED', assertion: 'complete control has a real funding deficit'});
    }
  } finally {overrides.delete(engineFile); cache.clear(); assert.equal(fs.readFileSync(engineFile, 'utf8'), original, 'source bytes remain unchanged');}
  results.restored = await observe();
  console.log(JSON.stringify(results, null, 2));
})().catch(error => {console.error(error); process.exitCode = 1;});
