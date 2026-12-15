#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const { generateSetup, generateSignup } = require('./queue-adapter.cjs');

const HOME = __dirname;
const HARNESS = path.resolve(HOME, '../../application');
const STACK = path.resolve(HOME, '../stack/supabase/config.toml');
const ORIGIN = 'http://localhost:3590';
const AUTH = 'http://127.0.0.1:58591';
const MAIL = 'http://127.0.0.1:58594';
const APP_PIN = '374216c698dfae0e0caae86ac26a9b3aa3aef6a6';
function catalog(commit) {
  assert.ok([APP_PIN,require('../report/review-pin.cjs')].includes(commit), 'Unrecognized queue build');
  return { expected: 461, latest: '20261215000200' };
}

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
  assert.deepEqual(Object.keys(env).sort(), ['actualMigrationCount', 'actualMigrationLatest', 'appOrigin', 'buildId', 'buildTree', 'commit', 'mailpitOrigin', 'productionMode', 'stackApiOrigin', 'stackProjectId'].sort(), 'Unexpected environment fields');
  assert.equal(env.appOrigin, ORIGIN);
  assert.equal(env.stackApiOrigin, AUTH);
  assert.equal(env.mailpitOrigin, MAIL);
  assert.equal(env.stackProjectId, 'award1212');
  assert.equal(env.productionMode, 'next-start');
  const { expected, latest } = catalog(env.commit);
  assert.equal(env.actualMigrationCount, expected);
  assert.equal(env.actualMigrationLatest, latest);
  ensure(/^[a-f0-9]{40}$/.test(env.commit), 'A full committed build pin is required');
  ensure(typeof env.buildTree === 'string' && path.isAbsolute(env.buildTree), 'An absolute build tree is required');
  assert.equal(path.resolve(env.buildTree), HARNESS, 'Environment must name the adjacent pinned application');
  ensure(typeof env.buildId === 'string' && /^[A-Za-z0-9_-]{1,150}$/.test(env.buildId), 'A nonsecret BUILD_ID is required');
  return env;
}

function validateHealth(body, env) {
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'openplan');
  assert.equal(body.deployment?.commit, env.commit.slice(0, 12));
  const { expected, latest } = catalog(env.commit);
  assert.equal(body.deployment?.migrations?.expected, expected);
  assert.equal(body.deployment?.migrations?.latest, latest);
  return { commit: body.deployment.commit, version: body.deployment.version, expectedMigrations: expected, latest, checkedAt: body.checkedAt };
}

async function localJson(url) {
  const parsed = new URL(url);
  ensure(require('./queue-guards.cjs').nodeAllowed(parsed.href), 'Node fetch outside the fixed health or isolated Mailpit read refused');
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

// Each read uses the one random recipient, with a three-minute deadline.
// No confirmation link, mailbox body, address or password is written to disk.
async function relay(email, secrets) {
  const until = Date.now() + 180000;
  while (Date.now() < until) {
    const list = await localJson(MAIL + '/api/v1/search?query=' + encodeURIComponent('to:' + email));
    const message = list.messages?.find((entry) => entry.To?.some((to) => to.Address === email));
    if (message) {
      const body = await localJson(MAIL + '/api/v1/message/' + encodeURIComponent(message.ID));
      ensure(body.To?.length === 1 && body.To[0].Address === email && !body.Cc?.length && !body.Bcc?.length, 'Unexpected signup recipient');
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
  inputs.organization = 'Queue ' + label + ' synthetic demonstration workspace';
  inputs.projectName = 'Synthetic queue standing ' + label + ' demonstration project';
  inputs.projectSummary = 'Private local synthetic queue exercise. No agency participates. No scientific or funding claim is established.';
  return inputs;
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  ensure(path.dirname(cli.file) === HOME, 'Keep the nonsecret environment file inside queue-browser');
  const env = validateEnvironment(JSON.parse(fs.readFileSync(cli.file, 'utf8')));
  const git = (args) => execFileSync('git', args, { cwd: env.buildTree, encoding: 'utf8', windowsHide: true }).trim();
  assert.equal(git(['rev-parse', 'HEAD']), env.commit, 'Build checkout commit differs');
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Uncommitted source changes invalidate the build pin');
  assert.equal(fs.readFileSync(path.join(env.buildTree, 'openplan/.next/BUILD_ID'), 'utf8').trim(), env.buildId, 'Production BUILD_ID differs');
  const stackText = fs.readFileSync(STACK, 'utf8');
  require('./queue-guards.cjs').validateStack(stackText);
  require('./queue-guards.cjs').checkSourceLocks(HARNESS, HOME);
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
  const observations = { schema: 'private.queue-browser.observations.v1', acceptanceClaim: false, startedAt: new Date().toISOString(), environment: { commit: env.commit, buildId: env.buildId, catalog: env.actualMigrationCount }, health: [before], sourcePins: {}, steps: [], screens: [], responses: [], artifacts: [], comparisons: [], console: [], httpErrors: [], blockedRequests: [], findings: [], limitations: ['One disposable synthetic owner workspace. Geography remains unresolved.', 'Lead attests to next-start and actual history; public health checks expected history only.', 'No direct database, RLS, concurrency, hosted or three-place proof. No scientific validation or acceptance claim.', 'Automated geometry and axe results require visual review.'] };
  const pins = [original, helper, STACK, ...['queue-browser.cjs', 'queue-adapter.cjs', 'queue-steps.cjs', 'queue-guards.cjs', '../report/source-adapter.cjs', '../report/safeguards.cjs', '../report/report-steps.cjs', 'source-lock.json', 'offline-controls.cjs'].map(file => path.join(HOME, file)), path.join(HARNESS, 'openplan/node_modules/axe-core/axe.min.js')];
  require('./queue-guards.cjs').checkSourceLocks(HARNESS, HOME);
  for (const file of pins) observations.sourcePins[file] = sha(fs.readFileSync(file));
  observations.generatedSetupSha256 = sha(generated);
  const secrets = [];
  const scope = {};
  Object.defineProperty(observations, 'scope', { value: scope, enumerable: false });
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
      .replace(/https?:\/\/[^\s\"<>]+/gi, '[address omitted]')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[recipient omitted]')
      .replace(/(?:[?&](?:token|token_hash|code|apikey|access_token|refresh_token)=)[^\s&"<>]+/gi, '[redacted]')
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]');
  }
  function writeObservation() {
    fs.writeFileSync(path.join(out, 'observations.json'), JSON.stringify(require('./queue-guards.cjs').scrubTree(observations, scrub), null, 2));
  }
  const hardStop = setTimeout(() => {
    timedOut = true;
    process.exitCode = 1;
    observations.completed = false;
    observations.stopped = '25-minute runtime limit';
    writeObservation();
    if (browser) void browser.close().catch(() => {});
    setTimeout(() => process.exit(1), 3000);
  }, 25 * 60000);
  // An in-memory, isolated browser context is used. No existing Chrome session.
  async function guardPage(page) {
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(45000);
    await page.setRequestInterception(true);
    page.on('request', (request) => {
      const url = new URL(request.url());
      const media = (request.headers()['content-type'] || '').split(';')[0].toLowerCase().trim();
      const allowed = require('./queue-guards.cjs').browserAllowed(url.href, request.method(), observations.synthetic, scope, request.postData(), media, request);
      if (!allowed || url.username || url.password) {
        // Describe the rejected prefetch without recording any query content
        // or request header values. The original request remains blocked.
        if (url.origin === ORIGIN && url.pathname === '/grants/award-conditions') {
          const keys = [...url.searchParams.keys()];
          const h = request.headers();
          (observations.rejectedConditions ??= []).push({
            opportunity: url.searchParams.getAll('opportunityId').length,
            expected: !!observations.synthetic?.opportunityId && url.searchParams.get('opportunityId') === observations.synthetic.opportunityId,
            award: url.searchParams.has('awardId'), rsc: url.searchParams.getAll('_rsc').length,
            extra: keys.filter(k => !['opportunityId','awardId','_rsc'].includes(k)).length,
            flight: h.rsc === '1', prefetch: h['next-router-prefetch'] === '1',
            segment: !!h['next-router-segment-prefetch'], navigation: request.isNavigationRequest()
          });
        }
        observations.blockedRequests.push({ step: currentStep, protocol: url.protocol, host: '[omitted]', method: request.method(), path: url.origin === ORIGIN && /^\/[a-zA-Z0-9/-]{0,128}$/.test(url.pathname) ? url.pathname : '[omitted]' });
        void request.abort('blockedbyclient').catch(() => {});
      } else void request.continue().catch(() => {});
    });
    page.on('response', (response) => {
      if (response.status() >= 400) {
        const url = new URL(response.url());
        observations.httpErrors.push({ step: currentStep, route: url.origin === ORIGIN ? url.pathname : '[omitted]', status: response.status() });
      }
    });
    page.on('console', (message) => {
      let location = null;
      try { const url = new URL(message.location().url); if (url.origin === ORIGIN) location = url.pathname; } catch { /* No location is distinct from an expected API refusal. */ }
      if (['error', 'warning', 'warn'].includes(message.type())) observations.console.push({ step: currentStep, kind: message.type(), route: location, message: scrub(message.text()) });
    });
    page.on('pageerror', (error) => observations.console.push({ step: currentStep, kind: 'pageerror', message: scrub(error.message) }));
  }
  const { navigate, queue: report } = require('./queue-steps.cjs');
  const bridge = {
    origin: ORIGIN,
    argv: ['--mode', 'rehearsal', '--base-url', ORIGIN, '--role', 'county', '--place-kind', 'county', '--place-query', 'Plumas County, CA', '--expected-commit', env.commit, '--executor-agent', 'GitHub Actions Puppeteer', '--executor-model', 'no-model-scripted-rehearsal', '--out', out],
    reportInputs: (inputs) => {
      const result = reportInputs(inputs, cli.label);
      scope.projectName = result.projectName; scope.projectSummary = result.projectSummary;
      return result;
    },
    navigate: (page, route, ids) => navigate({ page, route, ids, B: B0, observations }),
    trackStep: (entry) => { currentStep = entry.step; observations.steps.push(entry); writeObservation(); },
    wrapBrowser: (B) => ({ ...B, IDLE_TIMEOUT_MS: 8000, settle: (page, ms = 350) => page.waitForNetworkIdle({ idleTime: 400, timeout: 8000 }).catch(() => {}).then(() => B.sleep(ms)), signUpAndConfirm: async (args) => {
      secrets.push(...args.secrets);
      try { return await signup(args); } finally { secrets.push(...args.secrets); }
    }, readHealth: async (args) => {
      const health = validateHealth(await localJson(ORIGIN + '/api/health'), env);
      observations.health.push(health);
      return `Pinned local build, ${env.actualMigrationCount} expected migrations`;
    } }),
    wrapPuppeteer: (puppeteer) => ({ launch: async (options) => {
      browser = await puppeteer.launch({ ...options, timeout: 30000 });
      const createContext = browser.createBrowserContext.bind(browser);
      browser.createBrowserContext = async (...args) => {
        const context = await createContext(...args);
        const newPage = context.newPage.bind(context);
        context.newPage = async () => { const page = await newPage(); await guardPage(page); return page; };
        return context;
      };
      return browser;
    } }),
    report: (ctx) => report({ ...ctx, observations, out, scrub }),
  };
  for (let i = 0; i < 3; i++) bridge.argv.push(['--email', '--member-email', '--second-email'][i], 'report-' + crypto.randomBytes(12).toString('hex') + '@openplan.test');
  scope.recipient = bridge.argv[bridge.argv.indexOf('--email') + 1];
  try {
    const run = vm.compileFunction(generated, ['require', 'bridge'], { filename: original })(req, bridge);
    await run();
    ensure(!timedOut, 'Runtime bound exceeded');
    require('./queue-guards.cjs').validateCompletion(observations);
    observations.completed = true;
  } catch (error) {
    observations.completed = false;
    observations.stopped = 'Check failed at ' + currentStep;
    observations.failureSites = String(error.stack || '').split('\n').slice(1)
      .map(line => line.match(/(?:queue-[a-z]+|report-steps)\.cjs:\d+:\d+/)?.[0]).filter(Boolean).slice(0, 5);
    writeObservation();
    process.exitCode = 1;
  } finally {
    if (browser) {
      try { await require('../report/report-steps.cjs').bounded('queue shutdown', () => browser.close(), 12000); }
      catch {
        observations.completed = false;
        observations.shutdownFailed = true;
        process.exitCode = 1;
        browser.process()?.kill();
      }
    }
    clearTimeout(hardStop);
    observations.endedAt = new Date().toISOString();
    try {
      for (const file of pins) ensure(sha(fs.readFileSync(file)) === observations.sourcePins[file], 'Harness source changed during the run');
      assert.equal(git(['rev-parse', 'HEAD']), env.commit, 'Build source moved during the run');
      assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Build source changed during the run');
      assert.equal(fs.readFileSync(path.join(env.buildTree, 'openplan/.next/BUILD_ID'), 'utf8').trim(), env.buildId, 'Build artifact changed during the run');
    } catch (error) {
      observations.completed = false;
      observations.custodyFailure = 'Source or build identity changed';
      process.exitCode = 1;
    }
    writeObservation();
  }
  process.stdout.write(observations.completed ? 'Private observations recorded. No acceptance claim.\n' : 'Private run stopped. Review observations.json.\n');
}

module.exports = { parseArgs, validateEnvironment, validateHealth, confirmationUrl, reportInputs, HARNESS, ORIGIN, AUTH, MAIL, catalog, HOME };
if (require.main === module) main().catch(() => { process.stderr.write('Queue browser preflight or evidence custody failed. No acceptance claim.\n'); process.exitCode = 1; });
