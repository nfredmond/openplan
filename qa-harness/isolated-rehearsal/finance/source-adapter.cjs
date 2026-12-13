'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');

function between(source, start, end) {
  assert.equal(source.split(start).length, 2, 'Source start anchor changed');
  assert.equal(source.split(end).length, 2, 'Source end anchor changed');
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(b > a, 'Source anchors changed order');
  return source.slice(a, b);
}

function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length, 2, 'Replacement anchor changed');
  return source.replace(before, after);
}

// Reuse only the original imports, browser setup and seven setup steps.
// The member, direct-write, public, closure and evidence-assembly paths are omitted.
function generateSetup(raw) {
  const source = raw.replace(/\r\n/g, '\n');
  let preamble = between(source, "const fs = require('fs');", 'const STEPS = [');
  preamble = replaceOnce(preamble, "const B = require('./journey-browser-lib');", "const B = bridge.wrapBrowser(require('./journey-browser-lib'));\nconst STEPS = [];");
  preamble = replaceOnce(preamble, "const puppeteer = require(require.resolve('puppeteer-core', { paths: [appRoot] }));", "const puppeteer = bridge.wrapPuppeteer(require(require.resolve('puppeteer-core', { paths: [appRoot] })));" );
  let setup = between(source, 'async function main() {', '  // ---- helpers for the register\'s rows and its controls ----');
  setup = replaceOnce(setup, '  const argv = process.argv.slice(2);', '  const argv = bridge.argv;');
  setup = replaceOnce(setup, "  if (argv[0] === '--assemble') return assembleMain(argv.slice(1));", '  // This private script has no assembly or hosted mode.');
  setup = replaceOnce(setup, '  const proofOrigin = await first.loadProofOrigin();', '  const proofOrigin = bridge.origin;');
  setup = replaceOnce(setup, '  const inputs = loadedInputs.inputs;', '  const inputs = bridge.financeInputs(loadedInputs.inputs);');
  setup = replaceOnce(setup, '  const go = N.createAwardNavigator({ page, origin, ids, state, B, observations: navigationObservations });', '  const go = (route, target = page) => bridge.navigate(target, route, ids);');
  setup = replaceOnce(setup, "    const entry = { step: name, startedAt: first.utcNow(), status: 'running' };", "    const entry = { step: name, startedAt: first.utcNow(), status: 'running' };\n    bridge.trackStep(entry);");
  const date = between(source, '  async function typeDate(selector, value) {', '  /** Walk the register\'s composer');
  const workspace = between(source, '  const ownerWorkspace = async () => {', '  const worksheetRoute = () =>');
  let steps = between(source, '  async function mainSteps() {', "    await step('invite-member', async () => {");
  const catalogStep = between(steps, "    await step('track-ss4a', async () => {", "    await step('record-award', async () => {");
  steps = replaceOnce(steps, catalogStep, '');
  steps = replaceOnce(steps, "      await B.selectByText(await page.$('#record-funding-award-opportunityId'), lib.CATALOG_NAMES[ids.catalogKey]);", '      // Ordinary synthetic award, with no catalog opportunity or managed handoff.');
  steps = replaceOnce(steps, "      if (award.funding_opportunity_id !== undefined && award.funding_opportunity_id !== ids.opportunityId) throw new Error('The award is not recorded against the tracked opportunity.');", "      if (award.funding_opportunity_id || award.current_handoff_revision_id || award.latest_handoff_revision_id) throw new Error('The retained fixture must be an ordinary synthetic award.');");
  const tail = `
    await bridge.finance({ page, browser, context, B, ids, inputs, state, step, go, typeDate, downloads, axeSource: fs.readFileSync(AXE_SOURCE, 'utf8'), secrets, consoleErrors, harness, loadedInputs });
    await step('health-end', () => health('end'));
  }
  try { await mainSteps(); }
  finally { await browser.close().catch(() => {}); }
}
return main;
`;
  const generated = preamble + '\nfunction log() {}\n' + setup + date + workspace + steps + tail;
  assert.ok(!generated.includes('async function memberTries'));
  assert.ok(!generated.includes('async function directWrite'));
  assert.ok(!generated.includes('buildAwardJourney(state)'));
  vm.compileFunction(generated, ['require', 'bridge']);
  return generated;
}

// Preserve the original signup and sign-in controls. Replace only file polling.
function generateSignup(raw) {
  const source = raw.replace(/\r\n/g, '\n');
  let fn = between(source, 'async function signUpAndConfirm(', '/**\n * Create a project');
  const start = "  if (!confirmFile) throw new Error('Sign-up asks for email confirmation; pass --confirm-link-file (or --second-confirm-link-file) and write the link there.');";
  const end = '  const tokenSha256 = lib.confirmationTokenHash(link);';
  const fileLoop = between(fn, start, end);
  fn = replaceOnce(fn, fileLoop, '  let link = await relay(email, secrets);\n');
  vm.compileFunction(fn + '\nreturn signUpAndConfirm;', ['lib', 'settle', 'clickText', 'sleep', 'relay']);
  return fn + '\nreturn signUpAndConfirm;';
}

module.exports = { between, replaceOnce, generateSetup, generateSignup };
