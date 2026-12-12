import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { auditProblems, reportedAdvisories } from './audit-dependencies.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const advisory = (name, id, severity = 'moderate', range = '>=7.0.0 <11.0.1') => ({
  source: 1,
  name,
  severity,
  range,
  title: `${name} test advisory`,
  url: `https://github.com/advisories/${id}`,
});
function report(...findings) {
  const vulnerabilities = {};
  for (const finding of findings) (vulnerabilities[finding.name] ??= { via: [] }).via.push(finding);
  return { vulnerabilities };
}
const lock = (packages) => ({ packages: { '': {}, ...packages } });
const exception = (pkg, id, reviewBy = '2026-12-01') => ({ advisory: id, package: pkg, reviewBy, severity: 'moderate', range: '>=7.0.0 <11.0.1', reason: 'Development tooling only.' });
const devLock = lock({ 'node_modules/x': { version: '1.0.0', dev: true }, 'node_modules/minimatch': { version: '3.1.4', dev: true }, 'node_modules/x/node_modules/minimatch': { version: '10.2.3', dev: true } });
const reviewedCopies = {
  minimatch: {
    'node_modules/minimatch': { version: '3.1.4' },
    'node_modules/x/node_modules/minimatch': { version: '10.2.3', parentVersion: '1.0.0' },
  },
};
const MM = 'GHSA-g3hv-75wg-m249';

test('a listed development-only advisory inside its review date passes', () => {
  assert.deepEqual(auditProblems({ reviewedCopies, report: report(advisory('minimatch', MM)), exceptions: [exception('minimatch', MM)], lock: devLock, today: '2026-11-02' }), []);
});

test('an unlisted advisory fails, whatever its severity', () => {
  for (const severity of ['low', 'moderate', 'high', 'critical']) {
    const problems = auditProblems({ reviewedCopies, report: report(advisory('qs', 'GHSA-6pq8-jhm2-2vcw', severity)), exceptions: [], lock: devLock, today: '2026-11-02' });
    assert.equal(problems.length, 1, severity);
    assert.match(problems[0], /GHSA-6pq8-jhm2-2vcw qs/);
  }
});

test('an exception past its review date fails', () => {
  const problems = auditProblems({ reviewedCopies, report: report(advisory('minimatch', MM)), exceptions: [exception('minimatch', MM, '2026-11-01')], lock: devLock, today: '2026-11-02' });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /expired on 2026-11-01/);
});

test('an exception cannot cover a copy installed for production', () => {
  const mixed = lock({ 'node_modules/x': { version: '1.0.0', dev: true }, 'node_modules/minimatch': { version: '3.1.4', dev: true }, 'node_modules/x/node_modules/minimatch': { version: '10.2.3' } });
  const problems = auditProblems({ reviewedCopies, report: report(advisory('minimatch', MM)), exceptions: [exception('minimatch', MM)], lock: mixed, today: '2026-11-02' });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /x\/node_modules\/minimatch is installed for production/);
});

test('an exception the audit no longer reports fails as stale', () => {
  const problems = auditProblems({ reviewedCopies, report: report(), exceptions: [exception('minimatch', MM)], lock: devLock, today: '2026-11-02' });
  assert.deepEqual(problems.map((p) => /no longer reported/.test(p)), [true]);
});

test('an exception must name its reason, a real date and an installed package', () => {
  const bad = { ...exception('minimatch', MM, 'soon'), reason: ' ' };
  const problems = auditProblems({ reviewedCopies: {}, report: report(advisory('minimatch', MM)), exceptions: [bad], lock: lock({}), today: '2026-11-02' });
  assert.equal(problems.length, 3);
  assert.match(problems[0], /no reason/);
  assert.match(problems[1], /YYYY-MM-DD/);
  assert.match(problems[2], /no copy of minimatch/);
});

test('an exception for one package does not cover the same advisory id on another', () => {
  const problems = auditProblems({ reviewedCopies, report: report(advisory('other-pkg', MM)), exceptions: [exception('minimatch', MM)], lock: devLock, today: '2026-11-02' });
  assert.ok(problems.some((p) => /GHSA-g3hv-75wg-m249 other-pkg/.test(p)));
});

test('reported advisories are read from via objects and skip package-name links', () => {
  const found = reportedAdvisories({ vulnerabilities: { eslint: { via: ['minimatch'] }, minimatch: { via: [advisory('minimatch', MM)] } } });
  assert.deepEqual(found.map((f) => `${f.advisory} ${f.package}`), [`${MM} minimatch`]);
});

test('two advisories on one package require two current, distinct reviews', () => {
  const other = 'GHSA-c859-jr93-m5j4';
  const first = advisory('minimatch', MM);
  const second = advisory('minimatch', other, 'moderate', '>=7.4.0 <=11.0.7');
  const both = report(first, second);
  const reviews = [exception('minimatch', MM), { ...exception('minimatch', other), range: second.range }];
  const input = { report: both, exceptions: reviews, reviewedCopies, lock: devLock, today: '2026-11-02' };
  assert.deepEqual(reportedAdvisories(both).map((a) => a.advisory), [MM, other]);
  assert.deepEqual(auditProblems(input), []);
  assert.match(auditProblems({ ...input, exceptions: [...reviews, reviews[1]] })[0], /listed twice/);
  assert.match(auditProblems({ ...input, reviewedCopies: undefined })[0], /copy count/);
  for (const index of [0, 1]) {
    const [missing] = auditProblems({ ...input, exceptions: [reviews[1 - index]] });
    assert.ok(missing.startsWith(reviews[index].advisory));
    assert.match(missing, /Update the dependency/);
    const [stale] = auditProblems({ ...input, report: report([first, second][1 - index]) });
    assert.ok(stale.startsWith(reviews[index].advisory));
    assert.match(stale, /no longer reported/);
  }
  for (const change of [{ severity: 'high' }, { severity: undefined }, { range: '*' }]) {
    assert.match(auditProblems({ ...input, report: report(first, { ...second, ...change }) })[0], /severity or affected range/);
  }
});

test('a review covers only the named copies, versions and nesting parents', () => {
  const check = (lock) => auditProblems({
    report: report(advisory('minimatch', MM)), exceptions: [exception('minimatch', MM)],
    reviewedCopies, lock, today: '2026-11-02',
  });
  const changed = (path, version) => lock({ ...devLock.packages, [path]: { version, dev: true } });
  assert.deepEqual(check(changed('node_modules/unrelated', '1.2.3')), []);
  assert.match(check(changed('node_modules/x/node_modules/minimatch', '10.2.4'))[0], /changed version/);
  assert.match(check(changed('node_modules/x', '1.0.1'))[0], /nesting parent/);
  const moved = changed('node_modules/y/node_modules/minimatch', '10.2.3');
  assert.match(check(moved)[0], /copy count/);
  delete moved.packages['node_modules/x/node_modules/minimatch'];
  assert.match(check(moved)[0], /missing from the review/);
  delete moved.packages['node_modules/y/node_modules/minimatch'];
  assert.match(check(moved)[0], /copy count/);
});

test('the checked-in exceptions match the real development inventory and current date', () => {
  const { exceptions, reviewedCopies } = JSON.parse(readFileSync(join(root, 'audit-exceptions.json'), 'utf8'));
  const realLock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const realReport = report(...exceptions.map((e) => advisory(e.package, e.advisory, e.severity, e.range)));
  const today = new Date().toISOString().slice(0, 10);
  assert.deepEqual(auditProblems({ report: realReport, exceptions, reviewedCopies, lock: realLock, today }), []);
});
