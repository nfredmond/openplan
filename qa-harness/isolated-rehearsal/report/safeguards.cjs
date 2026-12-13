'use strict';
const assert = require('node:assert/strict');
const ORIGIN = 'http://localhost:3590';
const AUTH = 'http://127.0.0.1:58591';
const MAIL = 'http://127.0.0.1:58594';
const normalize = value => String(value).replace(/\s+/g, ' ').trim();

// Restrict browser requests before they leave the isolated browser context.
function browserAllowed(value, method = 'GET', scope = null) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    if (url.protocol === 'about:') return url.href === 'about:blank' || url.href === 'about:srcdoc';
    if (url.protocol === 'data:') return method === 'GET';
    if (url.protocol === 'blob:') return method === 'GET' && url.origin === ORIGIN;
    if (url.origin === ORIGIN) return true;
    if (url.origin === AUTH && url.pathname.startsWith('/auth/v1/')) return true;
    if (url.origin === AUTH && method === 'GET' && scope) {
      return (scope.artifactIds || []).some(id => url.pathname === `/storage/v1/object/sign/report-artifacts/${scope.workspaceId}/${scope.reportId}/${id}.html`);
    }
    return false;
  } catch { return false; }
}

// No direct application writes, mailbox deletion, redirects or Auth admin reads.
function nodeAllowed(value) {
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return (url.origin === ORIGIN && url.pathname === '/api/health' && !url.search)
      || (url.origin === MAIL && (url.pathname === '/api/v1/search' || /^\/api\/v1\/message\/[^/]+$/.test(url.pathname)));
  } catch { return false; }
}

function validateStack(text) {
  const section = name => {
    const match = text.match(new RegExp('^\\[' + name.replaceAll('.', '\\.') + '\\][ \\t]*\\r?\\n([\\s\\S]*?)(?=^\\[|$(?![\\s\\S]))', 'm'));
    assert.ok(match, 'Missing stack section ' + name);
    return match[1];
  };
  assert.match(text, /^project_id\s*=\s*"award1212"\s*$/m, 'Wrong stack project');
  assert.match(section('api'), /^port\s*=\s*58591\s*$/m, 'Wrong stack API port');
  assert.match(section('inbucket'), /^port\s*=\s*58594\s*$/m, 'Wrong isolated Mailpit port');
  assert.match(section('auth'), /^site_url\s*=\s*"http:\/\/localhost:3590"\s*$/m, 'Wrong Auth site');
  assert.match(section('auth.email'), /^enable_confirmations\s*=\s*true\s*$/m, 'Signup confirmation must stay enabled');
  if (/^\[auth.email.smtp\]/m.test(text)) assert.match(section('auth.email.smtp'), /^enabled\s*=\s*false\s*$/m, 'External SMTP is forbidden');
}

function validateFullBounds(bounds, width) {
  assert.ok(bounds?.visible && bounds.width === width, 'Wrong full-screen subject');
  assert.ok(bounds.top >= -1 && bounds.bottom > bounds.top && bounds.bottom <= bounds.height + 1, 'Incomplete full-screen subject');
  assert.ok(bounds.hiddenScrollers === 0 && bounds.clippedDialog === false, 'Unmeasured vertical content');
}

function validateGeometry(before, after) {
  assert.equal(after.width, before.width, 'Scanner changed viewport width');
  assert.equal(after.height, before.height, 'Scanner changed viewport height');
  assert.equal(after.stylesRestored, true, 'Scanner did not restore inline styles');
  assert.equal(after.scrollRestored, true, 'Scanner did not restore scroll positions');
  assert.equal(after.horizontalScroll, before.horizontalScroll, 'Scanner changed horizontal geometry');
}

function validateStanding({ surface, text, expected, title }) {
  const value = normalize(text);
  const current = value.includes('Packet current') || (surface === 'projects' && value.includes('run release review on the current packet.'));
  const stale = value.includes('Refresh recommended') || (surface === 'projects' && value.includes('open this report and regenerate the packet.'));
  const unknown = /(?:Source|Comparison) evidence unassessed/.test(value) || (surface === 'projects' && value.includes('review the unassessed source evidence.'));
  if (surface === 'my-work') {
    assert.equal(value.includes(title), expected === 'stale', 'My Work stale report presence differs');
    if (expected === 'stale') assert.ok(stale && !current, 'My Work report must need refresh');
    return { current: false, stale, unassessed: unknown, listed: value.includes(title) };
  }
  assert.ok(current || stale || unknown, surface + ' has no packet standing');
  assert.ok(!(current && (stale || unknown)), surface + ' calls the same packet current and stale or unassessed');
  if (expected === 'stale') assert.ok(stale && !current, surface + ' must retain the changed-source refresh');
  if (expected === 'current') assert.ok(current && !stale && !unknown, surface + ' must show the regenerated packet current');
  return { current, stale, unassessed: unknown };
}

// Storage serves HTML as plain text to prevent inline execution. Only the
// signed redirect from this exact report's download may use that transport.
function downloadReceipt(response, linkPath, scope) {
  const id = scope.artifactIds.at(-1);
  const path = '/api/reports/' + scope.reportId + '/artifacts/' + id + '/download';
  assert.equal(linkPath, path, 'Wrong report or artifact');
  assert.equal(response.status(), 200, 'Missing attachment');
  const req = response.request();
  assert.equal(req.method(), 'GET', 'Wrong download method');
  const url = new URL(response.url());
  const chain = req.redirectChain();
  const headers = response.headers();
  const media = (headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const signed = url.origin === AUTH;
  if (signed) {
    assert.equal(chain.length, 1, 'Expected a single signed redirect');
    assert.equal(chain[0].method(), 'GET', 'Wrong route method');
    assert.equal(chain[0].url(), ORIGIN + path, 'Wrong redirect source');
    const redirect = chain[0].response();
    assert.equal(redirect?.status(), 307, 'Unexpected redirect status');
    assert.match(redirect.headers()['cache-control'] || '', /\bprivate\b/i, 'Public redirect');
    assert.match(redirect.headers()['cache-control'] || '', /\bno-store\b/i, 'Cacheable redirect');
    assert.ok(browserAllowed(url.href, 'GET', scope) && url.pathname.endsWith('/' + id + '.html'), 'Wrong storage object');
    assert.ok(url.searchParams.get('token'), 'Unsigned download');
    assert.match(url.searchParams.get('download') || '', /^[a-z0-9-]+\.html$/, 'Bad signed download filename');
    assert.ok(['text/plain', 'text/html'].includes(media), 'Unexpected signed media type');
  } else {
    assert.equal(url.href, ORIGIN + path, 'Wrong download path');
    assert.equal(chain.length, 0, 'Unexpected intermediate response');
    assert.equal(media, 'text/html', 'Unexpected inline media type');
  }
  const disposition = headers['content-disposition'] || '';
  const name = /^attachment;\s*filename="?([a-z0-9-]+\.html)"?(?:;|$)/i.exec(disposition)?.[1];
  assert.ok(name, 'Expected an HTML attachment filename');
  if (signed) assert.equal(name, url.searchParams.get('download'), 'Attachment filename differs');
  return { media, signed, name };
}

function validateHtml(html, { title, projectName }) {
  assert.ok(Buffer.byteLength(html) >= 1000, 'Downloaded HTML is empty or truncated');
  assert.match(html, /<!doctype html|<html[\s>]/i, 'Downloaded artifact is not HTML');
  assert.match(html, /<h[1-6][\s>]/i, 'Downloaded HTML lacks document headings');
  assert.ok(html.includes(title) && html.includes(projectName), 'Downloaded HTML belongs to another report or project');
  assert.ok(!/<script\b|\son[a-z]+\s*=|<base\b|<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(html), 'Downloaded HTML contains active content');
  assert.ok(!/\b(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b|[?&](?:token|token_hash|access_token|refresh_token)=/i.test(html), 'Downloaded HTML contains credential material');
  assert.ok(!/<(?:iframe|object|embed|link|form|template)\b|(?:href|src)\s*=\s*["']?\s*javascript:/i.test(html), 'Downloaded HTML contains active elements');
  return { bytes: Buffer.byteLength(html), headings: (html.match(/<h[1-6][\s>]/gi) || []).length };
}

function validateCompletion(observations) {
  assert.equal(observations.blockedRequests.length, 0, 'A browser request left the fixed local boundary');
  assert.equal(observations.httpErrors.length, 0, 'Unexpected HTTP errors require review');
  assert.ok(!observations.console.some(entry => ['error', 'pageerror'].includes(entry.kind)), 'Console or page errors require review');
  assert.equal(observations.findings.length, 0, 'Retained visual, accessibility or status findings require review');
  for (const required of ['health-start', 'sign-up', 'confirm-email', 'set-workspace-place', 'create-project', 'set-study-place', 'report-guided-create', 'generate-initial-html', 'download-and-render-initial-html', 'initial-status-comparison', 'change-source-through-project-controls', 'changed-source-status-comparison', 'regenerate-from-unresolved-source', 'download-and-render-regenerated-html', 'regenerated-status-comparison', 'phone-visible-navigation', 'health-end']) {
    assert.equal(observations.steps.filter(entry => entry.step === required && entry.status === 'passed').length, 1, 'Missing or duplicated completed step: ' + required);
  }
}

module.exports = { downloadReceipt, browserAllowed, nodeAllowed, validateStack, validateGeometry, validateFullBounds, validateStanding, validateHtml, validateCompletion, normalize };
