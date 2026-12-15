#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { generateSetup, generateSignup } = require('./source-adapter.cjs');

const HOME = __dirname;
const HARNESS = path.resolve(HOME, '../../application');
const STACK = path.resolve(HOME, '../stack/supabase/config.toml');
const BACKUP = process.env.CLAIM_BACKUP === '1';
const MANIFEST = BACKUP ? 'backup-manifest.json' : 'source-manifest.json';
const KIT_FILES = ['recipient-browser.cjs', 'recipient-steps.cjs', 'safeguards.cjs', 'screen-tools.cjs', 'source-adapter.cjs', 'static-check.cjs', MANIFEST, 'environment.example.json',
  'claim-backup-step.cjs','claim-backup-controls.cjs','backup-guard.cjs','backup-controls.cjs'];

const ORIGIN = 'http://localhost:3590';
const AUTH = 'http://127.0.0.1:58591';
const MAIL = 'http://127.0.0.1:58594';
const LATEST = '20261215000200';
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const ensure = (value, label) => assert.ok(value, label);

function parseArgs(args) {
  const result = {};
  for (let i = 0; i < args.length; i += 2) {
    ensure(['--environment', '--run'].includes(args[i]) && args[i + 1] && !result[args[i]], 'Use --environment FILE --run LABEL');
    result[args[i]] = args[i + 1];
  }
  ensure(typeof result['--environment'] === 'string' && /^[a-z0-9][a-z0-9-]{0,45}$/.test(result['--run'] || ''), 'An environment file and a fresh run label are required');
  return { file: path.resolve(result['--environment']), label: result['--run'] };
}

// Only the lead can attest to the running process and actual migration history.
// Health names expected migrations and cannot establish the database's history.
function validateEnvironment(env) {
  assert.deepEqual(Object.keys(env).sort(), ['after526', 'confirmationsRequired', 'externalSmtp', 'actualMigrationCount', 'actualMigrationLatest', 'appOrigin', 'buildId', 'buildTree', 'commit', 'mailpitOrigin', 'productionMode', 'stackApiOrigin', 'stackProjectId'].sort(), 'Unexpected environment fields');
  assert.equal(env.appOrigin, ORIGIN);
  assert.equal(env.stackApiOrigin, AUTH);
  assert.equal(env.mailpitOrigin, MAIL);
  assert.equal(env.stackProjectId, 'award1212');
  assert.equal(env.productionMode, 'next-start');
  assert.equal(env.after526, true);
  assert.equal(env.confirmationsRequired, true);
  assert.equal(env.externalSmtp, false);
  assert.equal(env.actualMigrationCount, 461);
  assert.equal(env.actualMigrationLatest, LATEST);
  ensure(/^[a-f0-9]{40}$/.test(env.commit), 'A full committed build pin is required');
  ensure(typeof env.buildTree === 'string' && path.isAbsolute(env.buildTree), 'An absolute build tree is required');
  ensure(typeof env.buildId === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(env.buildId), 'A nonsecret BUILD_ID is required');
  assert.equal(path.resolve(env.buildTree), HARNESS, 'Build and harness must use the same isolated application checkout');
  return env;
}

function validateHealth(body, env) {
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'openplan');
  assert.equal(body.deployment?.commit, env.commit.slice(0, 12));
  assert.equal(body.deployment?.migrations?.expected, 461);
  assert.equal(body.deployment?.migrations?.latest, LATEST);
  return { commit: body.deployment.commit, version: body.deployment.version, expectedMigrations: 461, latest: LATEST, checkedAt: body.checkedAt };
}

async function localJson(url) {
  const parsed = new URL(url);
  ensure(require('./safeguards.cjs').nodeAllowed(parsed.href), 'Node fetch outside the fixed health or isolated Mailpit read refused');
  const response = await fetch(parsed, { redirect: 'error', signal: AbortSignal.timeout(8000) });
  ensure(response.ok, 'Local preflight or Mailpit read failed');
  return response.json();
}

function confirmationUrl(message) {
  const match = message.HTML?.match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/) || message.Text?.match(/(http[^\s<>]+\/auth\/v1\/verify[^\s<>]*)/);
  ensure(match, 'Synthetic signup mail contains no confirmation link');
  const url = new URL(match[1].replaceAll('&amp;', '&'));
  ensure(url.origin === AUTH && url.pathname === '/auth/v1/verify' && !url.username && !url.password, 'Confirmation must use award1212 Auth');
  ensure(url.searchParams.get('type') === 'signup', 'Only signup confirmation is allowed');
  const redirect = new URL(url.searchParams.get('redirect_to'));
  ensure(redirect.origin === ORIGIN && ['/auth/callback', '/dashboard', '/'].includes(redirect.pathname), 'Confirmation redirect must return to the fixed local app');
  return url.href;
}

// Refuse mail that names anyone other than this run's one synthetic signup.
function validateSignupRecipient(message, email) {
  ensure(/^recipient-[a-f0-9]{24}@openplan\.test$/.test(email), 'Only the random synthetic recipient is allowed');
  ensure(message.To?.length === 1 && message.To[0].Address === email, 'Unexpected signup recipient');
  ensure((message.Cc?.length || 0) === 0 && (message.Bcc?.length || 0) === 0, 'Unexpected additional signup recipient');
}

// Compare actual disk bytes with reviewed source pins, not Git identity alone.
function verifyPinnedSources(root, pins, readFile = fs.readFileSync) {
  ensure(pins && Object.keys(pins).length > 0, 'Reviewed source pins are required');
  for (const [relative, hash] of Object.entries(pins)) {
    const file = path.resolve(root, relative);
    const rel = path.relative(root, file);
    ensure(rel && !rel.startsWith('..') && !path.isAbsolute(rel), 'Source pin escaped the application');
    ensure(/^[a-f0-9]{64}$/.test(hash), 'Source hash is malformed');
    assert.equal(sha(readFile(file)), hash, 'Reviewed source differs: ' + relative);
  }
}

// Each read uses the one random recipient, with a three-minute deadline.
// The relay keeps the message, confirmation link and password in memory.
// Private screen captures can include the invented address in the account rail.
async function relay(email, secrets) {
  const until = Date.now() + 180000;
  while (Date.now() < until) {
    const list = await localJson(MAIL + '/api/v1/search?query=' + encodeURIComponent('to:' + email));
    const message = list.messages?.find((entry) => entry.To?.some((to) => to.Address === email));
    if (message) {
      const body = await localJson(MAIL + '/api/v1/message/' + encodeURIComponent(message.ID));
      validateSignupRecipient(body, email);
      const link = confirmationUrl(body);
      secrets.push(link);
      return link;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw Error('Synthetic confirmation did not arrive within three minutes');
}

function reportInputs(original, label) {
  const inputs = structuredClone(original);
  inputs.organization = 'Recipient ' + label + ' synthetic demonstration workspace';
  inputs.projectName = 'Synthetic report standing ' + label + ' demonstration project';
  inputs.projectSummary = 'Private local synthetic report exercise. No agency participates. No scientific or funding claim is established.';
  return inputs;
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  ensure(path.dirname(cli.file) === HOME, 'Keep the nonsecret environment file inside recipient');
  const env = validateEnvironment(JSON.parse(fs.readFileSync(cli.file, 'utf8')));
  const verification = JSON.parse(fs.readFileSync(path.join(HOME, 'static-verification.json'), 'utf8'));
  assert.equal(verification.passed, true, 'Offline controls must pass before browser execution');
  assert.deepEqual(Object.keys(verification.scriptPins || {}).sort(), [...KIT_FILES].sort(), 'Offline script custody is incomplete');
  for (const [file, hash] of Object.entries(verification.scriptPins || {})) assert.equal(sha(fs.readFileSync(path.join(HOME, file))), hash, 'Private script changed after offline verification: ' + file);
  const git = (args) => execFileSync('git', args, { cwd: env.buildTree, encoding: 'utf8', windowsHide: true }).trim();
  assert.equal(git(['rev-parse', 'HEAD']), env.commit, 'Build checkout commit differs');
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Uncommitted source changes invalidate the build pin');
  assert.equal(fs.readFileSync(path.join(env.buildTree, 'openplan/.next/BUILD_ID'), 'utf8').trim(), env.buildId, 'Production BUILD_ID differs');

  const manifest = JSON.parse(fs.readFileSync(path.join(HOME, MANIFEST), 'utf8'));
  assert.equal(manifest.candidate, env.commit, 'Unexpected candidate');
  assert.equal(manifest.harnessCommit, env.commit, 'Unexpected harness');
  assert.deepEqual(manifest.sources, verification.sourcePins, 'Source manifest changed after offline checks');
  assert.deepEqual(manifest.harnessSources, verification.harnessPins, 'Harness manifest changed after offline checks');
  verifyPinnedSources(env.buildTree, manifest.sources);
  verifyPinnedSources(HARNESS, manifest.harnessSources);
  const stackText = fs.readFileSync(STACK, 'utf8');
  require('./safeguards.cjs').validateStack(stackText);
  const before = validateHealth(await localJson(ORIGIN + '/api/health'), env);
  const out = path.join(HOME, 'runs', cli.label);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.mkdirSync(out); // Deliberately refuses overwriting an earlier attempt.
  const original = path.join(HARNESS, 'qa-harness/award-job-journey.js');
  const helper = path.join(HARNESS, 'qa-harness/journey-browser-lib.js');
  const rawSetup = fs.readFileSync(original, 'utf8');
  const rawHelper = fs.readFileSync(helper, 'utf8');
  const generated = generateSetup(rawSetup);
  const generatedSignup = generateSignup(rawHelper);
  fs.writeFileSync(path.join(out, 'generated-setup.cjs.txt'), generated, { flag: 'wx' });
  fs.writeFileSync(path.join(out, 'generated-signup.cjs.txt'), generatedSignup, { flag: 'wx' });
  fs.writeFileSync(path.join(out, 'offline-verification.json'), JSON.stringify(verification, null, 2), { flag: 'wx' });
  const observations = { schema: 'private.recipient-browser.observations.v1', acceptanceClaim: false, startedAt: new Date().toISOString(), environment: env, health: [before], sourcePins: {}, steps: [], screens: [], responses: [], artifacts: [], comparisons: [], console: [], httpErrors: [], blockedRequests: [], findings: [], limitations: ['Synthetic local owner, workspace, program, fund, two periods and claims only.', 'Lead attests to next-start and actual history; public health checks expected history only.', 'No direct database, RLS, concurrency, hosted or three-place proof. No scientific validation or acceptance claim.', 'Automated geometry and axe results require visual review.'] };
  const pins = [...Object.keys(manifest.sources).map(relative => path.join(env.buildTree, relative)), ...Object.keys(manifest.harnessSources).map(relative => path.join(HARNESS, relative)), STACK, original, helper, path.join(HARNESS, 'schemas/proven_job_definitions.v1.json'), ...['scripts/lib/poppler-text.mjs', 'scripts/lib/pdf-text-match.mjs', 'src/lib/grants/award-closure-history.ts', 'node_modules/axe-core/axe.min.js'].map((file) => path.join(HARNESS, 'openplan', file)), ...['award-job-journey-lib.js', 'award-job-navigation.js', 'first-job-journey-lib.js', 'journey-campaign-lib.js', 'atp-job-journey-lib.js', 'harness-env.js', 'fixtures/award-job-rehearsal-inputs.json'].map((file) => path.join(HARNESS, 'qa-harness', file)), ...KIT_FILES.map((file) => path.join(HOME, file)), path.join(HOME, 'static-verification.json')];
  for (const file of pins) observations.sourcePins[file] = sha(fs.readFileSync(file));
  observations.generatedSetupSha256 = sha(generated);
  observations.generatedSignupSha256 = sha(generatedSignup);
  observations.stackConfigSha256 = sha(stackText);
  const secrets = [];
  if (BACKUP) { observations.changes = []; observations.reports = []; observations.readPaths = []; }
  let browser;
  let currentStep = 'preflight';
  let timedOut = false;
  process.env.OPENPLAN_JOURNEY_IDLE_TIMEOUT_MS = '8000';
  const req = createRequire(original);
  const B0 = req('./journey-browser-lib');
  const first = req('./first-job-journey-lib');
  const signup = vm.compileFunction(generatedSignup, ['lib', 'settle', 'clickText', 'sleep', 'relay']) (first, B0.settle, B0.clickText, B0.sleep, relay);
  function scrub(value) {
    return first.scrubText(String(value), secrets)
      .replace(/(?:[?&](?:token|token_hash|code|apikey|access_token|refresh_token)=)[^\s&"<>]+/gi, '[redacted]')
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]');
  }
  function writeObservation() {
    fs.writeFileSync(path.join(out, 'observations.json'), scrub(JSON.stringify(observations, null, 2)));
  }
  const hardStop = setTimeout(() => {
    timedOut = true;
    observations.stopped = '25-minute runtime limit';
    writeObservation();
    if (browser) void browser.close().catch(() => {});
    setTimeout(() => process.exit(1), 3000).unref();
  }, 25 * 60000);
  // An in-memory, isolated browser context is used. No existing Chrome session.
  const guarded = new WeakMap();
  let owner = null, primary, opened = 0;
  function guardPage(page) {
    if (!guarded.has(page)) guarded.set(page, install(page));
    return guarded.get(page);
  }
  async function install(page) {
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(45000);
    await page.setBypassServiceWorker(true);
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = new URL(request.url());
      const permission = BACKUP ? require('./backup-guard.cjs').decide(page,request,ORIGIN) : null;
      if (BACKUP && url.origin === ORIGIN && request.method() === 'GET') {
        const short = url.pathname.replace(/[a-f0-9]{8}-[a-f0-9-]{27,}/gi,'ID');
        if (/^\/(?:api\/)?[a-zA-Z0-9-\/]+$/.test(short) && !observations.readPaths.includes(short)) observations.readPaths.push(short);
      }
      if (BACKUP && url.origin === ORIGIN && url.pathname === '/api/csp-report') {
        const metadata={kind:request.resourceType(),native:permission===null,policy:'unknown'};
        try {
          const body=JSON.parse(request.postData())['csp-report'];
          if (body && ['enforce','report'].includes(body.disposition)) metadata.policy=body.disposition;
          if (/^[a-z-]{1,36}$/.test(body?.['effective-directive'] || '')) metadata.directive=body['effective-directive'];
        } catch { /* Chrome can withhold the body from the observer. */ }
        observations.reports.push(metadata);
      }
      const allowed = permission !== false && require('./safeguards.cjs').browserAllowed(url.href, request.method(), owner, request.postData());
      if (BACKUP && url.origin === ORIGIN && !['GET','HEAD','OPTIONS'].includes(request.method())) {
        observations.changes.push({step:currentStep,method:request.method(),path:url.pathname,primary:page===primary,armed:permission===true});
      }
      if (!allowed || url.username || url.password) {
        observations.blockedRequests.push({ step: currentStep, method: request.method(), protocol: url.protocol, host: url.host, path: url.origin === AUTH && /^\/auth\/v1\/[a-z]+$/.test(url.pathname) ? url.pathname : '[omitted]' });
        void request.abort('blockedbyclient').catch(() => {});
      } else void request.continue().catch(() => {});
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        const url = new URL(response.url());
        observations.httpErrors.push({ step: currentStep, origin: url.origin, route: url.origin === ORIGIN ? url.pathname : '[omitted]', status: response.status(), method:response.request().method(), primary:page===primary });
      }
    });
    page.on('console', (message) => {
      let location = null, sourceOrigin = null;
      try { const url = new URL(message.location().url); if (url.origin === ORIGIN) { location = url.pathname; sourceOrigin = url.origin; } } catch { /* No location is distinct from an expected API refusal. */ }
      if (['error', 'warning', 'warn'].includes(message.type())) observations.console.push({ step: currentStep, kind: message.type(), origin:sourceOrigin, primary:page===primary, route: location, message: scrub(message.text()) });
    });
    page.on('pageerror', (error) => observations.console.push({ step: currentStep, kind: 'pageerror', message: scrub(error.message) }));
  }
  const { navigate } = require('./screen-tools.cjs');
  const { recipient: report } = require('./recipient-steps.cjs');
  const bridge = {
    origin: ORIGIN,
    argv: ['--mode', 'rehearsal', '--base-url', ORIGIN, '--role', 'county', '--place-kind', 'county', '--place-query', 'Plumas County, CA', '--expected-commit', env.commit, '--executor-agent', 'GitHub Actions Node and Puppeteer', '--executor-model', 'no-model-scripted-rehearsal', '--out', out],
    reportInputs: (inputs) => reportInputs(inputs, cli.label),
    navigate: (page, route, ids) => navigate({ page, route, ids, B: B0, observations }),
    trackStep: (entry) => { currentStep = entry.step; observations.steps.push(entry); },
    wrapBrowser: (B) => ({ ...B, IDLE_TIMEOUT_MS: 8000, settle: (page, ms = 350) => page.waitForNetworkIdle({ idleTime: 400, timeout: 8000 }).catch(() => {}).then(() => B.sleep(ms)), signUpAndConfirm: async (args) => {
      ensure(owner === null && /^recipient-[a-f0-9]{24}@openplan\.test$/.test(args.email), 'Expected a single local synthetic owner');
      owner = args.email;
      secrets.push(...args.secrets);
      try { return await signup(args); }
      finally { secrets.push(...args.secrets); }
    }, readHealth: async (args) => {
      const health = validateHealth(await localJson(ORIGIN + '/api/health'), env);
      observations.health.push(health);
      return 'Pinned local build, 461 expected migrations';
    } }),
    wrapPuppeteer: (puppeteer) => ({ launch: async (options) => {
      browser = await puppeteer.launch({ ...options, timeout: 30000 });
      browser.on('targetcreated', async target => {
        if (target.type() !== 'page') return;
        try { const targetPage = await target.page(); if (targetPage) await guardPage(targetPage); }
        catch { observations.findings.push({ issue: 'Could not install page request guard' }); }
      });
      const createContext = browser.createBrowserContext.bind(browser);
      browser.createBrowserContext = async (...args) => {
        const context = await createContext(...args);
        const newPage = context.newPage.bind(context);
        context.newPage = async () => { const page = await newPage(); await guardPage(page); return page; };
        return context;
      };
      return browser;
    } }),
    report: (ctx) => {
      primary = ctx.page;
      const openGuardedTab = async () => {
        assert.ok(BACKUP && opened++ === 0, 'Single second tab required');
        const other = await ctx.context.newPage();
        await guardPage(other);
        return other;
      };
      return report({ ...ctx, observations, out, scrub, backup:BACKUP, openGuardedTab });
    },
  };
  for (let i = 0; i < 3; i++) bridge.argv.push(['--email', '--member-email', '--second-email'][i], 'recipient-' + crypto.randomBytes(12).toString('hex') + '@openplan.test');
  try {
    const run = vm.compileFunction(generated, ['require', 'bridge'], { filename: original })(req, bridge);
    await run();
    ensure(!timedOut, 'Runtime bound exceeded');
    require('./safeguards.cjs').validateCompletion(observations, BACKUP);
    observations.completed = true;
  } catch (error) {
    observations.completed = false;
    observations.stopped = scrub(error.message).split('\n')[0];
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close().catch(() => {});
    clearTimeout(hardStop);
    observations.endedAt = new Date().toISOString();
    try {
      for (const file of pins) ensure(sha(fs.readFileSync(file)) === observations.sourcePins[file], 'Harness source changed during the run');
      assert.equal(git(['rev-parse', 'HEAD']), env.commit, 'Build source moved during the run');
      assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Build source changed during the run');
      assert.equal(fs.readFileSync(path.join(env.buildTree, 'openplan/.next/BUILD_ID'), 'utf8').trim(), env.buildId, 'Build artifact changed during the run');
    } catch (error) {
      observations.completed = false;
      observations.custodyFailure = scrub(error.message).split('\n')[0];
      process.exitCode = 1;
    }
    writeObservation();
  }
  process.stdout.write(observations.completed ? 'Private observations recorded. No acceptance claim.\n' : 'Private run stopped. Review observations.json.\n');
}

module.exports = { parseArgs, validateEnvironment, validateHealth, confirmationUrl, reportInputs, validateSignupRecipient, verifyPinnedSources, KIT_FILES, HARNESS, STACK, ORIGIN, AUTH, MAIL, LATEST, HOME, MANIFEST, BACKUP };
if (require.main === module) main().catch(() => { process.stderr.write('Recipient browser preflight or evidence custody failed. No acceptance claim.\n'); process.exitCode = 1; });
