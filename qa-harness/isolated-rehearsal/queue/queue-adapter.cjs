'use strict';
const vm = require('node:vm');
const base = require('../report/source-adapter.cjs');

// The pinned operator owns imports, signup and browser setup. This add-on
// removes the two geography lookups, which would require server-side egress.
function generateSetup(raw) {
  let source = base.generateSetup(raw);
  source = base.replaceOnce(source,
    base.between(source, "    await step('set-workspace-place',", "    await step('create-project',"), '');
  source = base.replaceOnce(source,
    base.between(source, "    await step('set-study-place',", '    await bridge.report('), '');
  source = base.replaceOnce(source, 'await bridge.report({ page,', 'await bridge.report({ setupFindings: findings, page,');
  vm.compileFunction(source, ['require', 'bridge']);
  return source;
}
module.exports = { generateSetup, generateSignup: base.generateSignup };
