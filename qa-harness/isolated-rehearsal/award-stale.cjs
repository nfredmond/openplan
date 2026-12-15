'use strict';
// Additional synthetic Linux scope. No CLI, launcher, service, or application writes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const ORIGIN = 'http://localhost:3590';
const APP_REFERENCE = '9e8b3d304aae0e4da0bafcd20f08369b40364ac2';
const OPERATOR_REFERENCE = 'd3f8ab83bf71e3f2db26f443f62136de56933b09';
const ERROR = 'The request or award link has changed. Review the current project and award before saving.';
const RECOVERY = 'Reload the invoice and review the saved link before trying again.';
const CONSOLE = 'Failed to load resource: the server responded with a status of 409 (Conflict)';
const SHA = /^[a-f0-9]{64}$/, COMMIT = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
const input = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const APP_FILES = Object.freeze({
  'qa-harness/award-job-journey.js': '7cf1701db3c72ffdf7ce879c90ae804c0183f5fed6d107541e74f01fe38af8e1',
  'qa-harness/award-job-navigation.js': '73f31641a801c1961d5777cd307d1a27024098128f68bee5169d3351c4c5138f',
  'qa-harness/journey-browser-lib.js': 'aa5462d5aa3e5049f4c7337361908eb8e16e1174fb6a6a3ac4aa8e2d6ad7067a',
  'openplan/src/components/invoicing/invoice-funding-award-linker.tsx': '63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba',
  'openplan/src/app/api/invoicing/invoices/[invoiceId]/route.ts': '3c645fe765981845fc928e2022e00e055e0d6431c708d205ee5a15f55537f263',
  'openplan/src/lib/invoicing/invoice-records.ts': '78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a',
});
const OPERATOR_FILES = Object.freeze({
  'project-suggestion.cjs': '321b0708dee4128583dc9706c6915a33cb8d3f210af7a9357e11c1d2196c4513',
  'project-run.cjs': 'f072999bba833206ca65a71c414d0f60ad4145461d85d0fe5d30a2677a31eb45',
  'project-suggestion.py': '61ecc4d3c9150167ac41a44dcd7c197ba073a923dcd6a14802c13a80ef968555',
  'run.py': '0468559376407a4b8fee097eecb2f7230484b83bac12f32ff55f563a405bcc24',
  'award.cjs': '09be38539887122d1ae33b1b90ea8bdd404e03484698f98fda8bdf7adb1762cd',
});
const HOOKS = Object.freeze([
  Object.freeze({ name: 'arm', anchor: "      await snapshot('invoices-register', 'manual-reviewed', { project: false, suggested: false, selected: p.awardId, assignment: true, saveDisabled: false });",
    call: '      await awardStale.arm(o);' }),
  Object.freeze({ name: 'refuse', anchor: "      await snapshot('invoices-register', 'unlinked-reloaded');",
    call: '      await awardStale.refuse(o);' }),
  Object.freeze({ name: 'checkpoint', anchor: '    report.originalStateUnchanged = true; report.complete = true;',
    call: '    await awardStale.checkpoint(o, report);' }),
]);

// The lead compiles this returned text in memory and supplies awardStale as a
// lexical parameter. Remove exactly these calls to recover every original byte.
function inject(source) {
  const normalized = source.replace(/\r\n/g, '\n');
  assert.equal(hash(normalized), OPERATOR_FILES['project-suggestion.cjs'], 'stale injection source');
  let joined = normalized;
  for (const h of HOOKS) {
    assert.equal(joined.split(h.anchor).length, 2, 'stale unique anchor');
    joined = joined.replace(h.anchor, h.anchor + '\n' + h.call);
  }
  let restored = joined;
  for (const h of HOOKS) restored = restored.replace('\n' + h.call, '');
  assert.equal(restored, normalized, 'stale reversible source');
  return joined;
}

function bodyFor(p) {
  return { workspaceId: p.workspaceId, fundingAwardId: p.awardId,
    reviewedLink: { projectId: null, fundingAwardId: null, awardProjectId: p.projectId } };
}

function validateBody(body, p) {
  assert.deepEqual(body, bodyFor(p), 'stale exact body');
}

function validatePins(p) {
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.machine), 'stale immutable pins');
  assert.equal(p.scope, 'award-stale462'); assert.equal(p.origin, ORIGIN);
  assert.equal(p.mode, 'rehearsal'); assert.equal(p.acceptanceClaim, false);
  for (const name of ['app', 'operator', 'ciAppSha']) assert.match(p[name] || '', COMMIT);
  assert.equal(p.app, p.ciAppSha, 'stale CI app');
  assert.match(p.machine.runId || '', /^\d+$/); assert.match(p.machine.attempt || '', /^\d+$/);
  assert.equal(p.machine.database, 'supabase_db_award1212');
  assert.equal(p.machine.migrationCount, 462); assert.equal(p.machine.migrationLatest, '20261215000300');
  assert.ok(typeof p.machine.buildId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(p.machine.buildId));
  for (const name of ['ownerSubject', 'workspaceId', 'projectId', 'awardId', 'probeId']) assert.match(p[name] || '', UUID);
  assert.ok(/^[^\s@]+@[^\s@]+\.test$/.test(p.ownerEmail || ''), 'stale synthetic email');
  assert.ok(['county', 'city', 'tribal-area'].includes(p.role));
  assert.ok(Object.isFrozen(p.requestIds) && p.requestIds.length === 3 && p.requestIds.every(id => UUID.test(id)));
  assert.equal(new Set([...p.requestIds, p.probeId, p.awardId, p.projectId]).size, 6);
  assert.equal(p.probeAmountCents, 25000000);
  for (const name of ['projectName', 'workspaceName', 'awardTitle']) assert.ok(typeof p[name] === 'string' && p[name].length > 0);
  assert.match(p.moduleSha256 || '', SHA); assert.match(p.verifierSha256 || '', SHA);
}

function guardSources(p) {
  for (const [root, files] of [[p.appRoot, APP_FILES], [p.operatorRoot, OPERATOR_FILES]]) {
    assert.ok(path.isAbsolute(root) && fs.realpathSync(root) === root, 'stale canonical root');
    for (const [name, digest] of Object.entries(files)) {
      const target = path.join(root, name);
      assert.equal(fs.realpathSync(target), target, 'stale canonical file');
      checkSource(input(target), digest);
    }
  }
  assert.equal(hash(input(__filename)), p.moduleSha256, 'stale module pin');
  assert.equal(hash(input(path.join(path.dirname(__filename), 'award-stale.py'))), p.verifierSha256, 'stale verifier pin');
  assert.equal(input(path.join(p.appRoot,'openplan/.next/BUILD_ID')).trim(),p.machine.buildId,'stale installed build');
}

function checkSource(text, expected) {
  assert.match(expected, SHA, 'stale source digest');
  assert.equal(hash(text.replace(/\r\n/g,'\n')), expected, 'stale exact source');
}

// Reads only rendered product fields. It never changes page content or sessions.
function readDom(c) {
  const visible = el => Boolean(el?.isConnected && el.getClientRects().length &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('[inert],[aria-hidden="true"]'));
  const norm = el => el.innerText.trim().replace(/\s+/g, ' ');
  const all = (root, s) => [...root.querySelectorAll(s)].filter(visible);
  const one = (root, s) => { const els = all(root, s); if (els.length !== 1) throw new Error('stale DOM structure'); return els[0]; };
  if (location.origin !== 'http://localhost:3590' || location.pathname !== '/invoicing' || location.search || location.hash) throw new Error('stale DOM route');
  const row = one(document, 'li#invoice-record-' + c.probeId);
  const select = one(row, 'select[aria-label="Funding award link"]');
  const root = select.parentElement.parentElement;
  const buttons = all(root, 'button').filter(el => norm(el) === 'Save funding link');
  if (buttons.length !== 1) throw new Error('stale DOM save');
  const text = all(root, 'p').map(norm);
  const scope = norm(one(row, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)'));
  const amountBox = one(row, ':scope > div:nth-child(2) > div:nth-child(2)');
  const money = el => { const t = norm(el).replace(/^Gross /, ''); if (!/^\$[\d,]+(?:\.\d{2})?$/.test(t)) throw new Error('stale DOM money'); return Math.round(Number(t.replace(/[$,]/g, '')) * 100); };
  return { url: location.href, width: innerWidth, height: innerHeight,
    workspace: norm(one(document, '.op-cart-ws-name')),
    number: norm(one(row, ':scope > div:nth-child(2) > div:first-child > p:first-child')),
    status: norm(one(one(row, ':scope > div:first-child'), '[data-slot="badge"]:first-child')),
    scope, selected: select.value, saveDisabled: buttons[0].disabled,
    saved: text.filter(t => t.startsWith('Saved award:')),
    assignment: text.includes('Saving this link will also assign this invoice to the award’s project.'),
    unmanaged: text.includes('No award conditions are recorded. Reimbursement eligibility remains unassessed.'),
    caveat: text.includes('Choose an award, review its conditions, then save the link. A project match does not establish reimbursement eligibility.'),
    alerts: all(root, '[role="alert"]').map(norm), recovery: text.filter(t => t === c.recovery),
    amountCents: money(one(amountBox, ':scope > p:nth-child(2)')),
    netCents: money(one(amountBox, ':scope > p:first-child')),
    reviewDetails: all(root, 'details').length, exceptions: all(root, 'form,textarea').length,
    overflow: document.documentElement.scrollWidth > innerWidth,
    options: [...select.options].map(el => ({ value: el.value, disabled: el.disabled, text: el.textContent.trim() })),
  };
}

function assessDom(d, stage, p) {
  assert.equal(d.url, ORIGIN + '/invoicing', 'stale DOM route');
  assert.ok([390, 1440].includes(d.width) && d.height === 900, 'stale DOM viewport');
  assert.equal(d.workspace, p.workspaceName, 'stale DOM workspace');
  assert.equal(d.number, 'PROBE-OVER-CEILING', 'stale DOM number'); assert.equal(d.status, 'Draft', 'stale DOM status');
  assert.equal(d.amountCents, p.probeAmountCents, 'stale DOM amount'); assert.equal(d.netCents, p.probeAmountCents, 'stale DOM amount');
  assert.equal(d.caveat, true, 'stale DOM caveat'); assert.equal(d.exceptions, 0, 'stale DOM exceptions');
  assert.equal(d.reviewDetails, 0, 'stale DOM unmanaged'); assert.equal(d.overflow, false, 'stale DOM overflow');
  assert.deepEqual(d.saved, [], 'stale DOM saved');
  assert.deepEqual(d.options.map(x => x.value).sort(), ['', p.awardId].sort(), 'stale DOM options');
  assert.ok(d.options.every(x => !x.disabled), 'stale DOM open award');
  assert.equal(d.options.find(x => x.value === p.awardId).text, p.awardTitle, 'stale DOM open award');
  const recovered = stage === 'reloaded';
  assert.ok(['prepared', 'before-save', 'refused', 'reloaded'].includes(stage), 'stale DOM stage');
  assert.equal(d.scope, recovered ? 'Project ' + p.projectName : 'Workspace-level record', 'stale DOM project');
  assert.equal(d.selected, recovered ? '' : p.awardId, 'stale DOM selection');
  assert.equal(d.assignment, !recovered, 'stale DOM assignment');
  assert.equal(d.unmanaged, !recovered, 'stale DOM unmanaged');
  assert.equal(d.saveDisabled, stage === 'refused' || recovered, 'stale DOM save-state');
  assert.deepEqual(d.alerts, stage === 'refused' ? [ERROR] : [], 'stale DOM error');
  assert.deepEqual(d.recovery, stage === 'refused' ? [RECOVERY] : [], 'stale DOM recovery');
}

// Native requests must pass here before the browser can send them. A supplied
// policy classifier is the unchanged, source-pinned project supplement helper.
function bootstrapReport(request) {
  try {
    if (request.url() !== ORIGIN + '/api/csp-report' || request.method() !== 'POST' ||
        request.redirectChain().length !== 0 || !['other', 'cspviolationreport'].includes(request.resourceType())) return null;
    const headers = request.headers();
    if (headers['content-type']?.toLowerCase() !== 'application/csp-report' || 'next-action' in headers || 'rsc' in headers) return null;
    const data = request.postData();
    if (typeof data !== 'string' || Buffer.byteLength(data) > 16384) return null;
    const parsed = JSON.parse(data), body = parsed['csp-report'];
    if (Object.keys(parsed).length !== 1 || body?.disposition !== 'report' ||
        body['effective-directive'] !== 'script-src' || body['blocked-uri'] !== 'eval') return null;
    const doc = new URL(body['document-uri']);
    if (doc.origin !== ORIGIN || doc.username || doc.password) return null;
    if (doc.href!==ORIGIN+'/projects') return null;
    return {surface:'projects', disposition:'report', directive:'script-src', blocked:'eval'};
  } catch { return null; }
}

function classify(request, p, armed, policyReport) {
  let u; try { u = new URL(request.url()); } catch { return 'blocked'; }
  if (u.origin !== ORIGIN || u.username || u.password || request.redirectChain().length || request.headers()['next-action']) return 'blocked';
  if (['GET', 'HEAD'].includes(request.method())) return 'read';
  if (policyReport(request)?.surface==='invoices' || bootstrapReport(request)) return 'policy';
  if (armed && request.url() === ORIGIN + '/api/invoicing/invoices/' + p.probeId && request.method() === 'PATCH' &&
      request.resourceType() === 'fetch' && /^application\/json(?:;.*)?$/.test(request.headers()['content-type'] || '')) {
    try { validateBody(JSON.parse(request.postData()), p); return 'stale'; } catch { return 'blocked'; }
  }
  return 'blocked';
}

function assessTraffic(t, p) {
  assert.deepEqual(t.blocked, [], 'stale traffic blocked'); assert.deepEqual(t.failures, [], 'stale traffic failed');
  assert.deepEqual(t.pageErrors, [], 'stale page errors');
  assert.equal(t.requests.length, 1, 'stale unique operation');
  assert.equal(t.requests[0].method, 'PATCH'); assert.equal(t.requests[0].url, ORIGIN + '/api/invoicing/invoices/' + p.probeId);
  validateBody(t.requests[0].body, p);
  assert.deepEqual(t.responses, [{ url: ORIGIN + '/api/invoicing/invoices/' + p.probeId, status: 409, body: { error: ERROR } }], 'stale exact response');
  assert.deepEqual(t.httpErrors, [{ url: ORIGIN + '/api/invoicing/invoices/' + p.probeId, status: 409 }], 'stale HTTP errors');
  assert.deepEqual(t.consoleErrors, [{ text: CONSOLE, url: ORIGIN + '/api/invoicing/invoices/' + p.probeId }], 'stale measured console');
  assert.ok(t.policyReports.length <= 32, 'stale policy bound');
  for (const x of t.policyReports) assert.deepEqual(x, { surface: x.surface==='projects'?'projects':'invoices', disposition: 'report', directive: 'script-src', blocked: 'eval' }, 'stale policy shape');
}

// Local pointer helper because the existing navigator does not export its
// clickClearControl. No DOM click, dispatchEvent, or application function calls.
async function pointerClick(page, element) {
  await element.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}));
  const point=await element.evaluate(el=>{
    if(!el.isConnected || el.disabled || el.closest('[inert],[aria-hidden="true"]') ||
        !el.checkVisibility({visibilityProperty:true,opacityProperty:true}))return null;
    const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    return r.width>0 && r.height>0 && x>=0 && y>=0 && x<innerWidth && y<innerHeight &&
      el.contains(document.elementFromPoint(x,y))?{x,y}:null;
  });
  assert.ok(point,'stale uncovered control');
  await page.mouse.move(point.x,point.y);
  assert.ok(await element.evaluate((el,pt)=>el.contains(document.elementFromPoint(pt.x,pt.y)),point),'stale unchanged pointer');
  await page.mouse.click(point.x,point.y);
}

// Inspect text where staff see it. A native save must expose the error without
// scrolling the test page after the response. Separately observe the reflow.
function linkGeometry({id,award,error,recovery,refused}) {
  const root=document.getElementById('invoice-record-'+id);
  const field=root.querySelector('select[aria-label="Funding award link"]');
  const label=document.getElementById(field.getAttribute('aria-describedby'));
  const strong=label?.querySelector('strong');
  const warning=root.querySelector('[role="alert"]');
  const next=warning && document.getElementById(warning.getAttribute('aria-describedby'));
  const inspect=el=>{
    if (!el || !el.checkVisibility({visibilityProperty:true,opacityProperty:true}) || !root.contains(el))
      return {clear:false,fragments:0};
    const range=document.createRange();
    range.selectNodeContents(el);
    const pieces=[...range.getClientRects()].filter(r=>r.width>0 && r.height>0);
    const block=(el.closest('p')||el).getBoundingClientRect();
    const clear=pieces.length>0 && pieces.every(r=>
      r.left>=Math.max(0,block.left)-1 && r.right<=Math.min(innerWidth,block.right)+1 &&
      r.top>=Math.max(0,block.top)-1 && r.bottom<=Math.min(innerHeight,block.bottom)+1 &&
      [0.06,0.5,0.94].every(k=>el.contains(document.elementFromPoint(r.left+r.width*k,r.top+r.height/2))));
    return {clear,fragments:pieces.length,top:Math.floor(pieces[0]?.top||0),bottom:Math.ceil(pieces.at(-1)?.bottom||0)};
  };
  const read=()=>({
    manual:!!strong && strong.textContent===award && label.innerText.trim()==='Selected award: '+award &&
      field.selectedOptions[0]?.textContent.trim()===award && root.contains(label),
    title:inspect(strong), locked:field.disabled,
    focused:refused && warning===document.activeElement,
    message:refused && warning?.innerText.trim()===error && next?.innerText.trim()===recovery,
    notice:refused?inspect(warning):null, recovery:refused?inspect(next):null,
  });
  const baseline=read();
  const subject=refused?warning:strong;
  if(!subject)return {baseline};
  const markup=root.outerHTML, focus=document.activeElement, pos=[scrollX,scrollY];
  const cover=document.createElement('span');
  cover.setAttribute('aria-hidden','true');
  cover.style.cssText='position:fixed;inset:0;z-index:2147483647;display:block;pointer-events:none';
  let safe,blocked;
  document.body.append(cover);
  try {
    safe=JSON.stringify(read())===JSON.stringify(baseline);
    cover.style.pointerEvents='auto';
    const revised=read();
    blocked=refused ? !revised.notice.clear && !revised.recovery.clear : !revised.title.clear;
  } finally {cover.remove();}
  return {baseline,safe,blocked,restored:!cover.isConnected && focus===document.activeElement &&
    pos[0]===scrollX && pos[1]===scrollY && markup===root.outerHTML && JSON.stringify(read())===JSON.stringify(baseline)};
}

function requireGeometry(g,stage,width) {
  const f=g?.baseline;
  assert.ok(f?.manual && f.title.clear && f.title.fragments>=(width===390?2:1),'stale complete selection');
  assert.ok(f.locked===(stage==='refused'),'stale choice lock');
  if(stage==='refused') {
    assert.ok(f.focused && f.message,'stale conflict focus');
    assert.ok(f.notice.clear && f.recovery.clear && f.notice.bottom<=f.recovery.top+1,'stale conflict readable');
  }
  assert.ok(g.safe && g.blocked && g.restored,'stale geometry controls');
}

function create({ pins: p, Project, dbCheckpoint }) {
  const submittedWidth = p.role==="city" ? 1440 : 390;
  validatePins(p); guardSources(p);
  assert.equal(Project.policyReport,require(path.join(p.operatorRoot,'project-suggestion.cjs')).policyReport,'stale original policy helper');
  assert.equal(process.platform, 'linux'); assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.GITHUB_RUN_ID, p.machine.runId); assert.equal(process.env.GITHUB_RUN_ATTEMPT, p.machine.attempt);
  assert.equal(typeof dbCheckpoint, 'function');
  const report = { schema: 'openplan.award_stale.v1', scope: p.scope, mode: p.mode, origin: ORIGIN,
    app: p.app, operator: p.operator, ciAppSha: p.ciAppSha, machine: p.machine,
    moduleSha256: p.moduleSha256, verifierSha256: p.verifierSha256, role: p.role,
    sources: APP_FILES, operatorSources: OPERATOR_FILES, acceptanceClaim: false, complete: false,
    refs: Object.fromEntries(['ownerSubject', 'ownerEmail', 'workspaceId', 'projectId', 'awardId', 'probeId'].map(k => [k, hash(p[k])])),
    frames: [], foreground: [], db: {}, checkpoints: [], originalEvidenceUnchanged: false };
  let older, original, originalBefore, authorized = false, used = false, phase = 'new', out, beforeHooks;
  const endpoint=ORIGIN+'/api/invoicing/invoices/'+p.probeId;
  const boundedURL=url=>url===endpoint?url:'sha256-'+hash(String(url));
  const pending = [];
  const traffic = report.traffic = { requests: [], responses: [], httpErrors: [], consoleErrors: [], pageErrors: [], failures: [], blocked: [], policyReports: [] };
  const needClean = () => {
    assert.deepEqual(traffic.blocked, [], 'stale traffic blocked'); assert.deepEqual(traffic.failures, [], 'stale traffic failed');
    assert.deepEqual(traffic.pageErrors, [], 'stale page errors');
  };
  const observeRequest = async request => {
    const kind = classify(request, p, authorized && !used, Project.policyReport);
    if (kind === 'blocked') { traffic.blocked.push({ kind: 'unexpected-request', method: request.method(), pathHash: hash(request.url()) }); await request.abort('blockedbyclient'); return; }
    if (kind === 'policy') {
      traffic.policyReports.push(Project.policyReport(request) || bootstrapReport(request));
      if (traffic.policyReports.length > 32) { traffic.blocked.push({kind:'policy-limit'}); await request.abort('blockedbyclient'); return; }
    }
    if (kind === 'stale') {
      authorized = false; used = true;
      traffic.requests.push({ method: request.method(), url: request.url(), body: JSON.parse(request.postData()) });
    }
    await request.continue();
  };
  const recordResponse = async response => {
    const req = response.request();
    if (response.status() >= 400) traffic.httpErrors.push({ url: boundedURL(response.url()), status: response.status() });
    if (req.method() === 'PATCH') {
      let body; try { body = await response.json(); } catch { body = null; }
      traffic.responses.push({ url: boundedURL(response.url()), status: response.status(), body:body && Object.keys(body).length===1 && body.error===ERROR?body:null });
    }
  };
  const sameOriginal = o => {
    assert.equal(o.page, original); assert.equal(o.out, out); assert.equal(o.pins.probeId, p.probeId);
    assert.equal(o.options.mode, 'rehearsal'); assert.equal(o.options.baseUrl, ORIGIN); assert.equal(o.options.expectedCommit, p.app);
    assert.equal(o.ids.workspaceId, p.workspaceId); assert.equal(o.ids.projectId, p.projectId); assert.equal(o.ids.overCeilingDraftId, p.probeId);
    assert.equal(o.state.award.awardId, p.awardId); assert.deepEqual(o.state.requests.map(r => r.invoiceId), p.requestIds);
  };
  const identity = async o => {
    sameOriginal(o); guardSources(p);
    for (const tab of [original, older]) {
      assert.equal(new URL(tab.url()).origin, ORIGIN, 'stale live origin');
      const cookies = await tab.cookies();
      const token = o.B.sessionTokenFromCookies(cookies);
      let claims; try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { throw new Error('stale owner session'); }
      assert.equal(claims.sub, p.ownerSubject); assert.equal(claims.email, p.ownerEmail); assert.equal(claims.role, 'authenticated');
      assert.ok(Number.isFinite(claims.exp) && claims.exp > Date.now()/1000);
      assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(claims.iss).hostname));
      const active = cookies.filter(c => c.name === 'openplan_active_workspace');
      assert.ok(active.length <= 1 && (!active.length || active[0].value === p.workspaceId));
      assert.equal(await tab.$eval('.op-cart-ws-name', el => el.innerText.trim().replace(/\s+/g, ' ')), p.workspaceName);
    }
  };
  const control = async (o, selector, label) => {
    await identity(o); needClean();
    const matches = [];
    for (const el of await older.$$('#invoice-record-' + p.probeId + ' ' + selector)) {
      if (await el.evaluate((node, text) => node.checkVisibility({ visibilityProperty:true, opacityProperty:true }) && !node.disabled && !node.closest('[inert],[aria-hidden="true"]') && (!text || node.innerText.trim().replace(/\s+/g,' ') === text), label)) matches.push(el);
    }
    assert.equal(matches.length, 1, 'stale unique visible control');
    return matches[0];
  };
  const capture = async (o, stage, width) => {
    const direct = stage==='refused' && width===submittedWidth;
    if (!direct) await older.setViewport({width,height:900});
    await o.B.settle(older,300);
    await identity(o);
    const facts = await older.evaluate(readDom, {probeId:p.probeId,recovery:RECOVERY});
    assessDom(facts,stage,p); needClean();
    const relative = 'pages/award-stale-' + stage + '-' + width + '.png';
    const target = path.join(out,relative); assert.ok(!fs.existsSync(target), 'stale new frame');
    const row = await older.$('#invoice-record-' + p.probeId);
    if (!direct) await row.evaluate((el,which)=>{
      const field=el.querySelector('select[aria-label="Funding award link"]');
      const target=which==='refused'?el.querySelector('[role="alert"]'):
        which==='reloaded'?field:document.getElementById(field.getAttribute('aria-describedby'));
      target.scrollIntoView({block:'center',behavior:'instant'});
    },stage);
    await o.B.settle(older,160);
    const geometry=stage==='reloaded'?null:await older.evaluate(linkGeometry,{
      id:p.probeId,award:p.awardTitle,error:ERROR,recovery:RECOVERY,refused:stage==='refused'
    });
    const bytes = await older.screenshot({path:target,fullPage:false});
    report.frames.push({stage,width,facts,file:relative,sha256:hash(bytes),direct,geometry});
    if (stage!=='reloaded') requireGeometry(geometry,stage,width);
  };
  const persist = () => {
    // Suppress all unexpected content, even in the sealed failed record.
    const bytes = JSON.stringify(report) + '\n'; assert.ok(Buffer.byteLength(bytes) <= 1048576);
    fs.writeFileSync(path.join(out,'pages','award-stale.json'),bytes,{flag:'wx',mode:0o600});
  };
  const checkpointDB = async label => {
    // Bridge returns award-stale.py:snapshot(read_scalar, ids). That Python API
    // performs one bounded SELECT in the existing disposable DB callback only.
    const snap = await dbCheckpoint(label);
    assert.equal(snap.schema,'openplan.award_stale_db.v1');
    report.db[label] = snap;
    return snap;
  };
  const focus = async (tab, step) => {
    await tab.bringToFront();
    await tab.waitForFunction(() => document.visibilityState === 'visible' && document.hasFocus(), {timeout:10000});
    const active = await tab.evaluate(() => ({visible:document.visibilityState==='visible',focused:document.hasFocus()}));
    assert.deepEqual(active, {visible:true,focused:true}, 'stale foreground');
    report.foreground.push({step,...active});
  };
  async function arm(o) {
    assert.equal(phase,'new'); assert.equal(o.point,'open'); original=o.page; out=o.out;
    sameOriginal(o); beforeHooks=JSON.stringify({state:o.state,ids:o.ids,steps:o.steps});
    assert.ok(path.isAbsolute(out) && fs.realpathSync(out) === out && fs.realpathSync(path.join(out,'pages')) === path.join(out,'pages'));
    assert.ok(o.state.health.some(h => h.point==='start' && h.commit===p.app.slice(0,12) && h.status==='ok' && h.migrationsExpected===462 && h.migrationsLatest==='20261215000300'));
    assert.deepEqual(o.state.requests.map(r=>r.history.at(-1).status),['paid','rejected','submitted']); assert.ok(!o.state.closeOut);
    await checkpointDB('before-original');
    older=await original.browserContext().newPage();
    assert.equal(older.browserContext(),original.browserContext());
    await older.setBypassServiceWorker(true);
    await older.setRequestInterception(true);
    older.on('request',req=>{const job=observeRequest(req).catch(()=>{traffic.blocked.push({kind:'interception-error'});});pending.push(job);});
    older.on('response',res=>{pending.push(recordResponse(res).catch(()=>{traffic.blocked.push({kind:'response-error'});}));});
    older.on('console',msg=>{if(msg.type()==='error')traffic.consoleErrors.push({text:msg.text()===CONSOLE?CONSOLE:'other',url:boundedURL(msg.location().url)});});
    older.on('pageerror',()=>traffic.pageErrors.push('pageerror'));
    older.on('requestfailed',req=>traffic.failures.push({method:req.method(),pathHash:hash(req.url())}));
    older.on('popup',()=>traffic.blocked.push({kind:'popup'}));
    older.on('workercreated',()=>traffic.blocked.push({kind:'worker'}));
    await older.setViewport({width:1440,height:900});
    // One same-origin bootstrap to the existing Projects landing page. The
    // register itself MUST be reached through visible navigation after it.
    await older.goto(ORIGIN+'/projects',{waitUntil:'domcontentloaded'});
    await o.B.settle(older,300); await focus(older,'prepare'); await identity(o);
    const navigation=[];
    const go=o.N.createAwardNavigator({page:older,origin:ORIGIN,ids:o.ids,state:o.state,B:o.B,observations:navigation});
    const nav=await go('/invoicing'); assert.equal(nav.via,'visible existing link or tab');
    report.navigation={bootstrap:'/projects',path:nav.path,via:nav.via};
    const select=await control(o,'select[aria-label="Funding award link"]');
    await select.select(p.awardId);
    await older.waitForFunction(id=>{
      const s=document.querySelector('#invoice-record-'+id+' select[aria-label="Funding award link"]');
      return s && s.parentElement.parentElement.innerText.includes('No award conditions are recorded. Reimbursement eligibility remains unassessed.');
    },{timeout:30000},p.probeId);
    await capture(o,'prepared',1440); await capture(o,'prepared',390);
    await Promise.all(pending);
    assert.equal(traffic.requests.length,0); assert.deepEqual(traffic.consoleErrors,[]); needClean();
    assert.equal(JSON.stringify({state:o.state,ids:o.ids,steps:o.steps}),beforeHooks,'stale original evidence');
    await focus(original,'link-and-unlink');
    await identity(o);
    originalBefore=JSON.stringify({state:o.state,ids:o.ids,steps:o.steps}); phase='armed';
  }
  async function refuse(o) {
    assert.equal(phase,'armed'); assert.equal(o.point,'open'); await identity(o);
    assert.equal(JSON.stringify({state:o.state,ids:o.ids,steps:o.steps}),originalBefore,'stale original evidence');
    await focus(older,'older-save'); await identity(o);
    await checkpointDB('before-stale');
    // Do not refresh, reselect, or inject a request. Keep the first form's
    // reviewed project and award props until its single real Save click.
    await capture(o,'before-save',submittedWidth);
    assert.equal(await older.evaluate(()=>innerWidth),submittedWidth,'stale click width');
    authorized=true;
    const answered=older.waitForResponse(r=>r.request().method()==='PATCH' && r.url()===ORIGIN+'/api/invoicing/invoices/'+p.probeId,{timeout:30000}).then(r=>r,()=>null);
    const save=await control(o,'button','Save funding link'); await pointerClick(older,save);
    const response=await answered;
    assert.ok(response,'stale observed response timeout');
    assert.equal(response.status(),409,'stale 409 required'); assert.deepEqual(await response.json(),{error:ERROR},'stale response body');
    await older.waitForFunction((id,text)=>[...document.querySelectorAll('#invoice-record-'+id+' [role="alert"]')].some(el=>el.innerText.trim()===text),{timeout:15000},p.probeId,ERROR);
    await o.B.settle(older,300); await Promise.all(pending); assessTraffic(traffic,p);
    await checkpointDB('after-stale');
    assert.deepEqual(report.db['after-stale'],report.db['before-stale'],'stale database unchanged');
    await capture(o,'refused',submittedWidth);
    await capture(o,'refused',submittedWidth===390 ? 1440 : 390);
    // This source has an instruction, not a reload button. Browser reload is
    // the visible recovery action; never reset React state or rewrite the URL.
    await identity(o); await older.reload({waitUntil:'domcontentloaded'}); await o.B.settle(older,300);
    await capture(o,'reloaded',1440); await capture(o,'reloaded',390);
    await Promise.all(pending); assessTraffic(traffic,p);
    assert.equal(JSON.stringify({state:o.state,ids:o.ids,steps:o.steps}),originalBefore,'stale original evidence');
    await older.close(); await focus(original,'continue'); phase='refused';
  }
  async function checkpoint(o, projectReport) {
    assert.equal(o.page,original); sameOriginal(o);
    assert.ok(['open','closed'].includes(o.point),'stale checkpoint point');
    assert.equal(phase,o.point==='open'?'refused':'open-checked');
    assert.equal(projectReport.complete,true); assert.equal(projectReport.originalStateUnchanged,true);
    assert.deepEqual(projectReport.writes.map(w=>[w.action,w.status]),o.point==='open'?[['link',200],['unlink',200]]:[],'stale original writes');
    assert.equal(projectReport.consoleErrors,0); assert.equal(projectReport.unexpectedWriteCount,0);
    assert.deepEqual(o.state.requests.map(r=>r.history.at(-1).status),['paid','rejected',o.point==='open'?'submitted':'paid']);
    assert.equal(Boolean(o.state.closeOut),o.point==='closed');
    const stateBefore=JSON.stringify({state:o.state,ids:o.ids,steps:o.steps,projectReport});
    report.checkpoints.push({point:o.point,writes:projectReport.writes.length,originalReportSha256:hash(JSON.stringify(projectReport)),
      requestStatuses:o.state.requests.map(r=>r.history.at(-1).status),historySha256:hash(JSON.stringify(o.state.requests.map(r=>r.history))),closed:Boolean(o.state.closeOut)});
    if(o.point==='closed'){
      await checkpointDB('closed'); await Promise.all(pending); assessTraffic(traffic,p);
      assert.equal(JSON.stringify({state:o.state,ids:o.ids,steps:o.steps,projectReport}),stateBefore,'stale checkpoint evidence');
      report.originalEvidenceUnchanged=true;report.complete=true;phase='complete';persist();
    }else phase='open-checked';
  }
  // The lead calls this in its own finally. A failed report remains incomplete;
  // never swallow the original failure or continue the original journey after it.
  async function abort() {
    if(older && !older.isClosed())await older.close();
    if(out && phase!=='complete'){report.complete=false;report.stopPhase=phase;persist();}
  }
  return Object.freeze({arm,refuse,checkpoint,abort});
}

// Run on captured open and closed records before leaving the guarded scope.
// The lead supplies real captured fields. No invented passing browser evidence.
function controls({source,pins,prepared,traffic}) {
  const policy=(doc,more={})=>({url:()=>ORIGIN+'/api/csp-report',method:()=>'POST',redirectChain:()=>[],
    resourceType:()=>'other',headers:()=>({'content-type':'application/csp-report'}),
    postData:()=>JSON.stringify({'csp-report':{'document-uri':ORIGIN+doc,'effective-directive':'script-src','blocked-uri':'eval',disposition:'report',...more}})});
  assert.equal(bootstrapReport(policy('/projects',{'line-number':3})).surface,'projects');
  for(const blocked of [policy('/reports'),policy('/projects?q=1'),policy('/projects',{disposition:'enforce'}),policy('/projects',{'blocked-uri':'inline'})])assert.equal(bootstrapReport(blocked),null);
  const joined=inject(source); assert.equal(inject(source.replace(/\n/g,'\r\n')),joined);
  for(const broken of [source+' ',source.replace(HOOKS[0].anchor,''),source.replace(HOOKS[1].anchor,HOOKS[0].anchor)]) assert.throws(()=>inject(broken));
  validatePins(pins); validatePins(Object.freeze({...pins,extraMetadata:true}));
  for(const change of [{origin:'https://example.invalid'},{mode:'proof'},{ciAppSha:'0'.repeat(40)},{probeAmountCents:1},
    {machine:Object.freeze({...pins.machine,migrationCount:461})}])assert.throws(()=>validatePins(Object.freeze({...pins,...change})));
  checkSource(source,OPERATOR_FILES['project-suggestion.cjs']);
  checkSource(source.replace(/\n/g,'\r\n'),OPERATOR_FILES['project-suggestion.cjs']);
  assert.throws(()=>checkSource(source+' ',OPERATOR_FILES['project-suggestion.cjs']));
  validateBody(bodyFor(pins),pins); validateBody(JSON.parse(JSON.stringify(bodyFor(pins))),pins);
  for(const change of [{status:'paid'},{overCeilingNote:'wrong'},{fundingAwardId:null},{reviewedLink:{projectId:pins.projectId,fundingAwardId:null,awardProjectId:pins.projectId}}])assert.throws(()=>validateBody({...bodyFor(pins),...change},pins));
  assessDom(prepared,'prepared',pins); assessDom({...prepared,extraMetadata:true},'prepared',pins);
  for(const [key,value,reason] of [['scope','Project '+pins.projectName,'stale DOM project'],['selected','','stale DOM selection'],['saveDisabled',true,'stale DOM save-state'],['amountCents',1,'stale DOM amount'],['alerts',[ERROR],'stale DOM error']]){
    assert.throws(()=>assessDom({...prepared,[key]:value},'prepared',pins),e=>e.message.split('\n')[0]===reason);
  }
  assessTraffic(traffic,pins); assessTraffic({...traffic,extraMetadata:true},pins);
  for(const [key,value] of [['requests',[]],['responses',[{...traffic.responses[0],status:200}]],['consoleErrors',[...traffic.consoleErrors,...traffic.consoleErrors]],['httpErrors',[]],['blocked',[{kind:'extra'}]]])assert.throws(()=>assessTraffic({...traffic,[key]:value},pins));
  const request={url:()=>ORIGIN+'/api/invoicing/invoices/'+pins.probeId,method:()=>'PATCH',redirectChain:()=>[],headers:()=>({'content-type':'application/json'}),resourceType:()=>'fetch',postData:()=>JSON.stringify(bodyFor(pins))};
  assert.equal(classify(request,pins,true,()=>null),'stale');
  assert.equal(classify(request,pins,false,()=>null),'blocked');
  for(const mutate of [{url:()=>'https://example.invalid/'},{redirectChain:()=>[1]},{method:()=>'POST'},{headers:()=>({'next-action':'x','content-type':'application/json'})},{postData:()=>JSON.stringify({...bodyFor(pins),status:'paid'})}])assert.equal(classify({...request,...mutate},pins,true,()=>null),'blocked');
  return {policyHarmless:1,policyBroken:4,sourceHarmless:2,sourceBroken:4,pinsHarmless:1,pinsBroken:5,bodyHarmless:1,bodyBroken:4,domHarmless:1,domBroken:5,trafficHarmless:1,trafficBroken:5,interceptionBroken:6};
}

module.exports={ORIGIN,APP_REFERENCE,OPERATOR_REFERENCE,APP_FILES,OPERATOR_FILES,ERROR,RECOVERY,HOOKS,inject,bodyFor,validateBody,validatePins,guardSources,checkSource,readDom,assessDom,classify,assessTraffic,create,controls};
