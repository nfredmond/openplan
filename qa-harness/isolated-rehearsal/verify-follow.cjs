'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const guard = require('./grant-screen-guard.cjs');
const extra = require('./award_follow_review.cjs');
const filename = path.resolve('award-job-journey.js');
const original = fs.readFileSync(filename, 'utf8');
assert.equal(typeof guard.compileJourney(original, filename), 'function');
assert.equal(typeof guard.compileJourney(original.replace('\n', '\r\n'), filename), 'function');
assert.throws(() => guard.compileJourney(original + ' ', filename), /guard journey source/);
const joined = extra.injectFollow(original);
assert.equal(joined.replace(extra.CALL + '\n', ''), original);
assert.equal(extra.injectFollow('// benign change\n' + original), '// benign change\n' + joined);
assert.throws(() => extra.injectFollow(original.replace(extra.ANCHOR, '')), /unique reading anchor/);
assert.throws(() => extra.injectFollow(original + '\n' + extra.ANCHOR), /unique reading anchor/);
assert.throws(() => extra.injectFollow(joined), /not already injected/);

// Check the same build comparison before creating an account on the isolated stack.
const { compileFunction } = require('node:vm');
const launch = fs.readFileSync(path.join(__dirname, 'award.cjs'), 'utf8');
const start = launch.indexOf(' const calendar =');
const end = launch.indexOf(' const log=', start);
assert.ok(start > 0 && end > start && start === launch.lastIndexOf(' const calendar ='));
const checkHealth = compileFunction(launch.slice(start, end), ['commit','health','require']);
const outcome = (commit, expected, latest, recorded = commit.slice(0, 12)) =>
  checkHealth(commit, { deployment: { commit: recorded, migrations: {expected, latest} } }, require);
const current = extra.APP;
assert.match(current, /^[0-9a-f]{40}$/);
const previous = 'c69c33f508d98944afcb92b2ff029c202574ea78';
outcome(current, 462, '20261215000300');
outcome('374216c698dfae0e0caae86ac26a9b3aa3aef6a6', 461, '20261215000200');
for (const args of [
  [previous, 462, '20261215000300'],
  [current, 461, '20261215000300'],
  [current, 462, '20261215000200'],
  [current, 462, '20261215000300', previous.slice(0, 12)],
]) assert.throws(() => outcome(...args), /unidentified build/);
if (process.env.OPENPLAN_GRANT_SCREEN_PIN)
  assert.equal(current, process.env.OPENPLAN_GRANT_SCREEN_PIN);
