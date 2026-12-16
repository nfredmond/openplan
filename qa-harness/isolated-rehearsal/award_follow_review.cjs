'use strict';
// Supplemental observer only. The lead compiles its call into the private runner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const APP = 'ff9c2dd0706ef11f18544157af31bfd251eac25c';
const OPERATOR_REFERENCE = 'c7547483fd67be5028b27ff3e007a6215bc95e35';
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const normalizedSha = value => sha(Buffer.from(value.toString('utf8').replace(/\r\n/g, '\n')));
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const APP_SOURCES = Object.freeze({
  '../openplan/src/components/grants/grants-reimbursement-triage-section.tsx': '79faab7d72e1233cf20598cffc433550b7b6ac984c6a52566604a7bf4baf37e1',
  '../openplan/src/app/(app)/invoicing/_components/reimbursement-lane.tsx': '0b6ee82f934a264f2455eed3874dded836a30e245a1b49208f91d64bb236f108',
  '../openplan/src/lib/invoicing/invoice-records.ts': '78dba239b6ba02d2764080f1a558cc1f6f73de087521636aac2f4321504aba9a',
  '../openplan/src/components/invoicing/invoice-funding-award-linker.tsx': '63bed3c68a03dd4b2b1eeba6b28ec8e7fbb4b501235107f4b6200016ca683eba',
  '../openplan/src/components/grants/grants-awards-reimbursement-section.tsx': '6acb25693966abd72cc99b33885d6c2a536af8edc18d5dd8df76b86dff8232ba',
  '../openplan/src/components/invoicing/invoice-status-advance-button.tsx': '1ea5eabdedd7f3bbf73db6efe2e672f77f079c1e66bd72f55c5f4565733441f1',
  '../openplan/src/components/invoicing/invoice-register-amounts.tsx': 'ea180e32c31eb614ee10c678160f10243a319f199fa1d5710474cba78c44f680',
  '../openplan/src/lib/operations/workspace-summary.ts': '5fdeee1771f092701e10d9ecb575a9743801f348635c8c6567dd38167d684625',
});
// Keep the closeout renderer and calendar helper bound to this application.
const CLOCK_SOURCES = Object.freeze({"../openplan/src/components/grants/funding-award-closeout-control.tsx": "3243db096f5b2ac51abdb70312a756bde0f5a6cebc57fc30dd682dc57f5c548f", "../openplan/src/lib/time/workspace-calendar.ts": "78fc2ad2ee005a3a132bc20ac842da54ab5d74d757b2d15ed13f731c6396f293"});
const ANCHOR = "    return `${point}: ${said.join(', ')}`;";
const CALL = '    await checkAwardFollow({ point, page, go, state, clock, workspaceTimeZone: ids.workspacePlace.timeZone, probeId: ids.overCeilingDraftId, out, secrets, B, N, routes: screenRoutes(), axeSource: fs.readFileSync(AXE_SOURCE, "utf8"), expectedCommit: options.expectedCommit, role: options.role, mode: options.mode });';

// Adds a call after the normal money readings. It never replaces a scan or step.
function injectFollow(source) {
  assert.equal(source.split(ANCHOR).length, 2, 'follow unique reading anchor');
  assert.ok(!source.includes('await checkAwardFollow('), 'follow not already injected');
  const inserted = CALL + '\n';
  const joined = source.replace(ANCHOR, inserted + ANCHOR);
  assert.equal(joined.replace(inserted, ''), source, 'follow reversible injection');
  return joined;
}

// This complete closure is serialized by Puppeteer. It reads rendered nodes and
// changes DOM children/attributes only during synchronous, restored controls.
// Reachability uses reversible scroll and a hit test, never a click or write.
function observe(context) {
  const grants = context.surface === 'grants-awards';
  const norm = el => el.innerText.trim().replace(/\s+/g, ' ');
  const visible = el => Boolean(el?.isConnected && el.getClientRects().length &&
    el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('[inert],[aria-hidden="true"]'));
  const all = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const fail = code => { const error = new Error(code); error.guardCode = code; throw error; };
  const need = (ok, code) => { if (!ok) fail(code); };
  const one = (root, selector, code = 'structure') => {
    const rows = all(root, selector); need(rows.length === 1, code); return rows[0];
  };
  const byLabel = (root, selector, label) => {
    const rows = all(root, selector).filter(el => norm(el) === label);
    need(rows.length === 1, 'structure'); return rows[0];
  };
  // Document coordinates permit normal vertical scrolling. A Range measures
  // actual text, including text hidden by a narrower child or line clamp.
  const rect = r => [r.left + window.scrollX, r.top + window.scrollY,
    r.right + window.scrollX, r.bottom + window.scrollY];
  const union = boxes => boxes.length ? [Math.min(...boxes.map(b => b[0])), Math.min(...boxes.map(b => b[1])),
    Math.max(...boxes.map(b => b[2])), Math.max(...boxes.map(b => b[3]))] : null;
  const inside = (b, p) => b && p && b[0] >= p[0] - 2 && b[1] >= p[1] - 2 && b[2] <= p[2] + 2 && b[3] <= p[3] + 2;
  const rangeBoxes = el => {
    const boxes = [], clips = [], walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.textContent.trim() || !visible(node.parentElement) || node.parentElement.closest('svg,select,textarea,script,style')) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      const parts = [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(rect);
      boxes.push(...parts);
      // Start at the text node's parent. A narrow inner span can crop the text
      // even when the outer heading and invoice card both fit on screen.
      const witness = clipWitness(node.parentElement, parts);
      if (witness) clips.push(witness);
    }
    need(boxes.length <= 4096, 'geometry-limit');
    return { boxes, clip: clips.sort((a, b) => margin(a) - margin(b))[0] || null };
  };
  const margin = w => w.axis === 'x' ? Math.min(w.box[0] - w.limit[0], w.limit[2] - w.box[2])
    : Math.min(w.box[1] - w.limit[1], w.limit[3] - w.box[3]);
  const clipWitness = (el, boxes, reachable = false) => {
    let worst = null, scrollableY = false;
    for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
      const css = getComputedStyle(ancestor), r = ancestor.getBoundingClientRect();
      const limit = ancestor === document.scrollingElement
        ? [window.scrollX, window.scrollY, window.scrollX + ancestor.clientWidth, window.scrollY + ancestor.clientHeight]
        : [r.left + ancestor.clientLeft + window.scrollX, r.top + ancestor.clientTop + window.scrollY,
        r.left + ancestor.clientLeft + ancestor.clientWidth + window.scrollX,
        r.top + ancestor.clientTop + ancestor.clientHeight + window.scrollY];
      for (const [axis, overflow] of [['x', css.overflowX], ['y', css.overflowY]]) {
        // A vertical page/pane can be scrolled. Hidden/clip is never reachable.
        if (!['hidden', 'clip'].includes(overflow) && !((axis === 'x' || reachable) && ['auto', 'scroll'].includes(overflow))) continue;
        if (axis === 'y' && scrollableY && !reachable) continue;
        for (const box of boxes) {
          const witness = { axis, box, limit };
          if (!worst || margin(witness) < margin(worst)) worst = witness;
        }
      }
      if (['auto', 'scroll'].includes(css.overflowY) && ancestor.scrollHeight > ancestor.clientHeight) scrollableY = true;
    }
    return worst;
  };
  const token = (key, el) => {
    const { boxes: ranges, clip } = rangeBoxes(el);
    need(ranges.length > 0, 'text-geometry');
    return { key, text: norm(el), box: rect(el.getBoundingClientRect()), textBox: union(ranges),
      fragments: ranges.length, clip };
  };
  const card = (key, el, tokens = []) => {
    const elements = [el, ...all(el, '*')].filter(n => !n.closest('svg,select,textarea,script,style'));
    need(elements.length <= 1024, 'geometry-limit');
    const boxes = [], texts = [], clips = [], overflow = { x: null, y: null };
    for (const node of elements) {
      const b = rect(node.getBoundingClientRect());
      if (b[2] > b[0] && b[3] > b[1]) boxes.push(b);
      // Direct text only avoids counting each text once for every ancestor.
      const direct = [...node.childNodes].filter(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
      const ranges = direct.flatMap(n => { const range = document.createRange(); range.selectNodeContents(n);
        return [...range.getClientRects()].filter(r => r.width > 0 && r.height > 0).map(rect); });
      texts.push(...ranges);
      const clip = clipWitness(node, [b, ...ranges]); if (clip) clips.push(clip);
      if (node.clientWidth > 0 && !['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName)) {
        for (const [axis, client, scroll] of [['x', node.clientWidth, node.scrollWidth], ['y', node.clientHeight, node.scrollHeight]]) {
          if (!overflow[axis] || client - scroll < overflow[axis].client - overflow[axis].scroll) overflow[axis] = { client, scroll };
        }
      }
    }
    need(texts.length > 0 && texts.length <= 4096, 'geometry-limit');
    return { key, box: rect(el.getBoundingClientRect()), descendants: union(boxes), textBox: union(texts),
      elements: elements.length, fragments: texts.length, overflow,
      clip: clips.sort((a, b) => margin(a) - margin(b))[0] || null, tokens };
  };
  const actionFacts = roots => {
    const matches = roots.flatMap(root => all(root, 'button').filter(el => norm(el) === 'Mark rejected'));
    if (context.point !== 'open') { need(matches.length === 0, 'reject-action'); return null; }
    need(matches.length === 1, 'reject-action');
    const el = matches[0];
    const owner = el.closest('[id^="invoice-record-"]');
    need(owner?.id === 'invoice-record-' + context.requests[2].id, 'reject-action');
    need(!el.disabled && el.tabIndex >= 0 && el.getAttribute('aria-disabled') !== 'true', 'reject-action');
    const scroll = [...document.querySelectorAll('*')].filter(n => n.scrollLeft || n.scrollTop || n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth)
      .map(n => [n, n.scrollLeft, n.scrollTop]);
    const oldX = window.scrollX, oldY = window.scrollY;
    let result;
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      const r = el.getBoundingClientRect(), hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      result = { id: owner.id, label: norm(el), disabled: el.disabled, ariaDisabled: el.getAttribute('aria-disabled'),
        tabIndex: el.tabIndex, box: [r.left, r.top, r.right, r.bottom],
        viewport: [document.documentElement.clientWidth, window.innerHeight], hit: Boolean(hit && (hit === el || el.contains(hit))),
        measurement: 'scrolled-center-hit-test', clip: clipWitness(el, [rect(r)], true) };
    } finally {
      for (const [node, left, top] of scroll) node.scrollTo({ left, top, behavior: 'instant' });
      window.scrollTo({ left: oldX, top: oldY, behavior: 'instant' });
    }
    need(window.scrollX === oldX && window.scrollY === oldY && scroll.every(([n, x, y]) => n.scrollLeft === x && n.scrollTop === y), 'restoration');
    result.scrollRestored = true;
    need(result.hit && inside(result.box, [0, 0, ...result.viewport]) && (!result.clip || margin(result.clip) >= -2), 'reject-action');
    return result;
  };
  const prohibited = root => {
    const rawText = norm(root);
    const text = rawText
      .replaceAll('A project match does not establish reimbursement eligibility.', '')
      .replaceAll('Reimbursement eligibility remains unassessed.', '');
    return {
      text: rawText,
      suggestion: /\bpossible\s+(?:award\s+)?(?:match|link)|\bsuggested award|\bexact award relink/i.test(text),
      eligibility: /\beligib(?:le|ility)\b/i.test(text),
      clearance: /\bqueue clear\b|\bno (?:active |reimbursement )?(?:invoices?|requests?|triage|follow-up) (?:items|records)|\ball (?:invoices|requests) (?:settled|paid|cleared)|\bnothing (?:left|to review)\b/i.test(text),
    };
  };
  // Format from an explicitly offset instant, never a browser-local day.
  // Python recomputes this independently from the retained journey receipts.
  const moment = value => {
    need(typeof context.workspaceTimeZone === 'string' && context.workspaceTimeZone.length <= 128, 'clock-calendar');
    need(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:?\d{2})$/.test(value) &&
      Number.isFinite(Date.parse(value)), 'clock-instant');
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: context.workspaceTimeZone,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
    const part = key => parts.find(p => p.type === key)?.value;
    const day = `${part('year')}-${part('month')}-${part('day')}`;
    const longDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(day + 'T12:00:00Z'));
    return { day, text: `${longDay} at ${part('hour')}:${part('minute')} (${context.workspaceTimeZone})` };
  };
  const clockNodes = () => {
    const stack = one(document, '#award-stack-' + context.projectId, 'clock-identity');
    const condition = byLabel(stack, 'a', 'Conditions: ' + context.awardTitle);
    const url = new URL(condition.href);
    need(url.origin === 'http://localhost:3590' && url.pathname === '/grants/award-conditions' &&
      url.searchParams.getAll('awardId').length === 1 && url.searchParams.get('awardId') === context.awardId, 'clock-identity');
    const matches = all(stack, 'li').filter(row => {
      const title = row.querySelector(':scope > div:first-child > div:first-child > p:first-child');
      return visible(title) && norm(title) === context.awardTitle;
    });
    need(matches.length === 1, 'clock-identity');
    const row = matches[0], title = one(row, ':scope > div:first-child > div:first-child > p:first-child', 'clock-identity');
    const status = one(row, ':scope > div:first-child > div:nth-child(2) > [data-slot="badge"]', 'clock-state');
    const stamps = all(row, ':scope > div:nth-child(2) > div:first-child > span:not([data-slot="badge"])');
    const closedText = all(row, 'span:not([data-slot="badge"])').filter(el => /^Closed /.test(norm(el)));
    return { stack, condition, row, title, status, stamps, closedText, awardId: url.searchParams.get('awardId') };
  };
  const readClock = () => {
    if (!grants) return null;
    const n = clockNodes(), closed = context.point === 'closed';
    need(norm(n.status) === (closed ? 'Closed out' : 'Open'), 'clock-state');
    need(closed ? n.stamps.length === 1 && n.closedText.length === 1 && n.closedText[0] === n.stamps[0]
      : n.stamps.length === 0 && n.closedText.length === 0, 'clock-stamp');
    if (closed) {
      const expected = moment(context.closedAt);
      need(expected.day === context.closedOn, 'clock-calendar');
      need(norm(n.stamps[0]) === 'Closed ' + expected.text, 'clock-value');
    }
    return { awardId: n.awardId, title: norm(n.title), status: norm(n.status), closed: closed ? norm(n.stamps[0]) : null };
  };
  const paidNodes = row => all(row, ':scope > div.gap-x-4 > span').filter(n => /^Paid /.test(norm(n)));
  const select = () => {
    let queue, title, copy, count, rows, summary = {};
    if (grants) {
      queue = one(document, '#grants-reimbursement-triage');
      title = one(queue, ':scope > .module-section-header h2');
      copy = one(queue, ':scope > .module-section-header .module-section-description');
      count = one(queue, ':scope > .module-section-header > [data-slot="badge"]');
      rows = all(queue, '[id^="invoice-record-"]');
      for (const card of all(queue, '.module-summary-card')) {
        const label = one(card, '.module-summary-label');
        const key = norm(label);
        need(!Object.hasOwn(summary, key), 'structure');
        summary[key] = { label, value: one(card, '.module-summary-value'), detail: one(card, '.module-summary-detail') };
      }
    } else {
      const heading = byLabel(document, 'h3', 'Register summary');
      const article = heading.closest('article'); need(article, 'structure');
      const lists = all(article, ':scope > div > ul');
      need(lists.length === 1, 'structure');
      queue = lists[0].parentElement;
      title = one(queue, ':scope > div > div > p:first-child');
      copy = one(queue, ':scope > div > div > p:nth-child(2)');
      count = one(queue, ':scope > div > [data-slot="badge"]');
      rows = all(lists[0], ':scope > li');
    }
    const history = grants ? [] : all(document, 'li[id^="invoice-record-"]');
    return { queue, title, copy, count, rows, summary, history };
  };
  const readRow = row => {
    const head = grants ? one(row, '.module-record-kicker') : one(row, ':scope > div:first-child');
    const number = grants ? one(row, 'h3') : one(head, 'p');
    const link = grants ? null : one(row, 'a[href*="#invoice-record-"]');
    let target = null;
    if (link) {
      const url = new URL(link.href);
      target = { origin: url.origin, path: url.pathname, id: url.hash.slice(1),
        focus: url.searchParams.get('focusInvoiceId'), linkage: url.searchParams.get('linkage'),
        project: url.searchParams.get('projectId') };
    }
    return { id: grants ? row.id : target.id, number: norm(number),
      badges: all(head, '[data-slot="badge"]').map(norm),
      chips: grants ? all(row, '.module-record-chip').map(norm) : [],
      scope: grants ? null : norm(one(row, ':scope > div:nth-child(2) > span:first-child')),
      target, claims: prohibited(row) };
  };
  const read = () => {
    const nodes = select();
    const active = nodes.rows.map(readRow);
    const history = nodes.history.map(row => ({ id: row.id,
      number: norm(one(row, ':scope > div:nth-child(2) > div:first-child > p:first-child')),
      status: norm(one(row, ':scope > div:first-child > [data-slot="badge"]:first-child')),
      scope: norm(one(row, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)')),
      savedAwardValue: one(row, 'select[aria-label="Funding award link"]').value,
      claims: prohibited(row), resubmits: all(row, 'span').map(norm).filter(t => /^Resubmits /.test(t)),
    }));
    const summary = Object.fromEntries(Object.entries(nodes.summary).map(([key, n]) =>
      [key, { value: norm(n.value), detail: norm(n.detail) }]));
    // Do not scan the Grants explanation as a claim. It explicitly describes
    // possible matches in general; this fixture has no project-specific match.
    return { title: norm(nodes.title), copy: norm(nodes.copy), countLabel: norm(nodes.count), queueText: norm(nodes.queue),
      active, history, summary, clearance: prohibited(nodes.queue).clearance };
  };
  const readGeometry = () => {
    const nodes = select(), active = nodes.rows.map(readRow);
    const geometry = { page: { viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth, body: document.body.scrollWidth }, cards: [] };
    for (const [i, row] of nodes.rows.entries()) {
      const id = active[i].id, number = grants ? one(row, 'h3') : one(row, ':scope > div:first-child > p');
      const amount = grants ? one(row, '.module-record-stamp') : one(row, ':scope > div:nth-child(2) > span:nth-child(2)');
      const tokens = [token('number', number), token('amount', amount)];
      if (grants && id !== 'invoice-record-' + context.probeId) {
        tokens.push(token('award-badge', byLabel(row, '[data-slot="badge"]', context.awardTitle)),
          token('award-chip', byLabel(row, '.module-record-chip', 'Award ' + context.awardTitle)));
      }
      geometry.cards.push(card('active:' + id, row, tokens));
    }
    for (const row of nodes.history) {
      const tokens = [token('number', one(row, ':scope > div:nth-child(2) > div:first-child > p:first-child')),
        token('amount', one(row, ':scope > div:nth-child(2) > div:nth-child(2) > p:first-child'))];
      if (row.id !== 'invoice-record-' + context.probeId) tokens.push(token('award-badge', byLabel(row, '[data-slot="badge"]', 'Award ' + context.awardTitle)));
      const request = context.requests.find(r => 'invoice-record-' + r.id === row.id);
      if (request?.number === 'INV-2A') {
        const stamp = one(row, ':scope > div:first-child > p', 'invoice-recorded');
        need(norm(stamp) === 'Recorded ' + moment(context.createdAt).text, 'invoice-recorded');
        tokens.push(token('recorded', stamp));
      }
      const paid = paidNodes(row), isPaid = request?.status === 'paid';
      need(paid.length === (isPaid ? 1 : 0), 'invoice-paid');
      if (isPaid) {
        need(/^\d{4}-\d{2}-\d{2}$/.test(request.paidDate) &&
          norm(paid[0]) === 'Paid ' + request.paidDate, 'invoice-paid');
        tokens.push(token('paid-date', paid[0]));
      }
      geometry.cards.push(card('history:' + row.id, row, tokens));
    }
    let amountSplit = null, guidance = null;
    if (grants) {
      const paragraphs = all(document, 'p').filter(n => /^\d+ projects? needs? reimbursement review\./.test(norm(n)));
      guidance = paragraphs.map(p => ({ text: norm(p) }));
      if (context.point === 'open') for (const [index, p] of paragraphs.entries()) {
        const root = p.parentElement.parentElement.parentElement;
        const heading = one(root, ':scope > div > div > div > p:first-child');
        const link = one(root, ':scope > div > a');
        guidance[index].heading = norm(heading);
        guidance[index].placement = root.closest('#grants-reimbursement-triage') ? 'reimbursement-callout' : root.closest('header') ? 'page-header' : 'other';
        const url = new URL(link.href);
        guidance[index].target = { origin: url.origin, path: url.pathname, focus: url.searchParams.get('focusInvoiceId'),
          project: url.searchParams.get('projectId'), linkage: url.searchParams.get('linkage'), id: url.hash.slice(1) };
        geometry.cards.push(card('guidance', root, [token('copy', p)]));
      }
      for (const [key, n] of Object.entries(nodes.summary)) geometry.cards.push(card('summary:' + key, n.label.parentElement));
      const stack = one(document, '#award-stack-' + context.projectId);
      const chips = all(stack, '.module-record-chip');
      const outstanding = chips.filter(n => /^Outstanding /.test(norm(n))), uninvoiced = chips.filter(n => /^Uninvoiced /.test(norm(n)));
      need(outstanding.length === 1 && uninvoiced.length === 1, 'amount-split');
      amountSplit = { stackId: stack.id, outstanding: norm(outstanding[0]), uninvoiced: norm(uninvoiced[0]) };
      const cn = clockNodes();
      const clockTokens = [token('close-award', cn.title), token('close-state', cn.status)];
      if (context.point === 'closed') clockTokens.push(token('closed', cn.stamps[0]));
      geometry.cards.push(card('award-stack', stack, [token('project', one(stack, 'h3')),
        token('award', byLabel(stack, 'a', 'Conditions: ' + context.awardTitle)),
        token('outstanding', outstanding[0]), token('uninvoiced', uninvoiced[0]), ...clockTokens]));
    }
    const rejectAction = actionFacts(grants ? nodes.rows : nodes.history);
    return { geometry, amountSplit, rejectAction, guidance };
  };
  const verify = f => {
    const open = context.point === 'open';
    const ids = [context.probeId, ...(open ? [context.requests[2].id] : [])].map(id => 'invoice-record-' + id).sort();
    need(f.title === (grants ? 'Reimbursements to review' : 'Invoices to review'), 'title');
    need(f.copy === (grants
      ? 'This list shows up to five invoice follow-ups, including unlinked drafts and possible award matches. Counts cover all invoices loaded for this page. Suggested matches still need a link. Drafts do not count as claims.'
      : 'Up to three follow-ups are shown. Paid and rejected invoices stay in the register.'), 'copy');
    need(f.countLabel === (grants ? (open ? '2 follow-ups shown' : '1 follow-up shown') : (open ? 'Top 2' : 'Top 1')), 'count');
    need(JSON.stringify(f.active.map(r => r.id).sort()) === JSON.stringify(ids), 'active-ids');
    need(f.active.every(r => r.number === (r.id === 'invoice-record-' + context.probeId ? 'PROBE-OVER-CEILING' : 'INV-2A')), 'active-numbers');
    const probe = f.active.find(r => r.id === 'invoice-record-' + context.probeId);
    if (grants) {
      need(probe.badges[0] === 'Draft', 'probe-state');
      need(probe.chips.includes('Project Not linked') && probe.chips.includes('Award Not linked'), 'probe-scope');
      if (open) {
        const active = f.active.find(r => r.id !== probe.id);
        need(active.badges[0] === 'Submitted' && active.badges.includes(context.awardTitle), 'active-state');
        need(active.chips.includes('Project ' + context.projectName) && active.chips.includes('Award ' + context.awardTitle), 'active-scope');
      }
      need(Object.keys(f.summary).length === 5 && f.summary['Award-linked invoices']?.value === '3' &&
        f.summary.Drafting?.value === '0' && f.summary['Awaiting review or payment']?.value === (open ? '1' : '0') &&
        f.summary['Possible award links']?.value === '0', 'summary-counts');
      need(f.summary['Award-linked invoices']?.detail === 'Invoices with a saved award link, including drafts.' &&
        f.summary.Overdue?.detail === 'Linked invoices past their due date.' &&
        f.summary['Awaiting review or payment']?.detail === 'Linked invoices in internal review, submitted or approved for payment.' &&
        f.summary.Drafting?.detail === 'Draft invoices linked to awards. These amounts remain unclaimed.' &&
        f.summary['Possible award links']?.detail === 'Invoices with one possible award on the same project. The link still needs confirmation.', 'summary-copy');
    } else {
      need(probe.badges[0] === 'Draft' && probe.badges.includes('Unlinked') && !probe.badges.includes('Award-linked') && !probe.badges.includes('Outstanding'), 'probe-state');
      need(probe.scope === 'Workspace-level record', 'probe-scope');
      need(f.active.every(r => r.target.origin === 'http://localhost:3590' && r.target.path === '/invoicing' &&
        r.target.focus === r.id.slice('invoice-record-'.length) && r.target.linkage === (r.id === probe.id ? 'unlinked' : 'linked') &&
        r.target.project === (r.id === probe.id ? null : context.projectId)), 'active-links');
      if (open) {
        const active = f.active.find(r => r.id !== probe.id);
        need(active.badges[0] === 'Submitted' && active.badges.includes('Award-linked') && active.badges.includes('Outstanding') && !active.badges.includes('Unlinked'), 'active-state');
        need(active.scope.startsWith('Project ' + context.projectName), 'active-scope');
      }
      const expected = [...context.requests.map(r => 'invoice-record-' + r.id), 'invoice-record-' + context.probeId].sort();
      need(JSON.stringify(f.history.map(r => r.id).sort()) === JSON.stringify(expected), 'history-ids');
      for (const row of f.history) {
        const index = context.requests.findIndex(r => row.id === 'invoice-record-' + r.id);
        need(row.number === (index < 0 ? 'PROBE-OVER-CEILING' : context.requests[index].number), 'history-numbers');
        need(row.status === (index < 0 ? 'Draft' : ['Paid', 'Rejected', open ? 'Submitted' : 'Paid'][index]), 'history-state');
        need(row.savedAwardValue === (index < 0 ? '' : context.awardId), 'history-linkage');
        need(row.scope === (index < 0 ? 'Workspace-level record' : 'Project ' + context.projectName) ||
          (index >= 0 && row.scope.startsWith('Project ' + context.projectName + ' · ')), 'history-scope');
        need(JSON.stringify(row.resubmits) === JSON.stringify(index === 2 ? ['Resubmits INV-2'] : []), 'history-resubmission');
      }
    }
    need([...f.active, ...f.history].every(r => !r.claims.suggestion), 'suggestion');
    need([...f.active, ...f.history].every(r => !r.claims.eligibility), 'eligibility');
    need(!f.clearance && [...f.active, ...f.history].every(r => !r.claims.clearance), 'clearance');
    f.clock = readClock();
    Object.assign(f, readGeometry());
    if (grants) {
      const sentence = `1 project needs reimbursement review. Check ${context.projectName} first. Outstanding requests total $45,000.00. The uninvoiced balance is $95,000.00.`;
      need(open ? f.guidance.length === 1 && f.guidance[0].text === sentence : f.guidance.length === 0, 'guidance-copy');
      if (open) {
        const g = f.guidance[0], target = g.target;
        need((g.placement === 'page-header' && g.heading === 'Where to start') ||
          (g.placement === 'reimbursement-callout' && g.heading === 'Where to start on reimbursements'), 'guidance-place');
        need(target.origin === 'http://localhost:3590' && target.path === '/invoicing' &&
          target.focus === context.requests[2].id && target.id === 'invoice-record-' + context.requests[2].id &&
          target.project === context.projectId && target.linkage === 'linked', 'guidance-place');
      }
    }
    if (grants) need(f.amountSplit.stackId === 'award-stack-' + context.projectId &&
      f.amountSplit.outstanding === (open ? 'Outstanding $45,000.00' : 'Outstanding $0.00') &&
      f.amountSplit.uninvoiced === (open ? 'Uninvoiced $95,000.00' : 'Uninvoiced $0.00'), 'amount-split');
    need(f.geometry.page.viewport > 0 && f.geometry.page.viewport <= context.width && f.geometry.page.document <= f.geometry.page.viewport + 2 &&
      f.geometry.page.body <= f.geometry.page.viewport + 2, 'page-geometry');
    for (const c of f.geometry.cards) {
      witness = {card: c.key.split(':')[0], measured: c.box, text: c.textBox, child: c.descendants, overflow: c.overflow, clip: c.clip};
      for (const t of c.tokens) {
        witness.token = { name: t.key, measured: t.box, text: t.textBox, clip: t.clip };
        need(t.fragments > 0 && inside(t.textBox, t.box) && inside(t.box, c.box) &&
        (!t.clip || margin(t.clip) >= -2), 'text-geometry');
      }
      delete witness.token;
      need(inside(c.descendants, c.box) && inside(c.textBox, c.box) && c.box[0] >= -2 && c.box[2] <= f.geometry.page.viewport + 2 &&
        (!c.clip || margin(c.clip) >= -2) && ['x', 'y'].every(axis => c.overflow[axis] && c.overflow[axis].scroll <= c.overflow[axis].client + 2), 'geometry-fit');
      if (/^(active|history):/.test(c.key)) {
        const id = c.key.split(':')[1].slice('invoice-record-'.length), request = context.requests.find(r => r.id === id);
        const amounts = context.money.find(r => r.id === id);
        need(c.tokens.find(t => t.key === 'number')?.text === (request ? request.number : 'PROBE-OVER-CEILING'), 'geometry-content');
        if (request) {
          need(amounts && /^\d+\.\d{2}$/.test(amounts.gross) && /^\d+\.\d{2}$/.test(amounts.retention), 'journey-money');
          const net = (Math.round(Number(amounts.gross) * 100) - Math.round(Number(amounts.retention) * 100)) / 100;
          need(c.tokens.find(t => t.key === 'amount')?.text === net.toLocaleString('en-US', { style: 'currency', currency: 'USD' }), 'geometry-content');
        }
      }
    }
    return f;
  };
  let witness;
  const safeRead = () => { witness = null; try { return { ok: true, facts: verify(read()) }; }
    catch (e) { return { ok: false, code: e.guardCode || 'unexpected', witness }; } };
  const baseline = safeRead();
  if (!baseline.ok) return { baseline, controls: [], restored: false };
  const nodes = select(), undo = [], controls = [], before = location.href;
  // Private snapshots never leave this closure. Preserve existing node objects,
  // live form properties, focus, selection and scroll as well as serialized DOM.
  const snapshot = () => {
    const elements = [document.documentElement, ...document.querySelectorAll('*')];
    need(elements.length <= 20000, 'restoration-limit');
    const walker = document.createTreeWalker(document, NodeFilter.SHOW_ALL), identities = [];
    let node; while ((node = walker.nextNode())) identities.push(node);
    const selection = document.getSelection();
    return { html: document.documentElement.outerHTML, identities, focus: document.activeElement,
      url: location.href, scroll: [window.scrollX, window.scrollY, ...elements.flatMap(n => [n.scrollLeft, n.scrollTop])],
      positions: elements.map(n => [n, n.scrollLeft, n.scrollTop]),
      properties: elements.filter(n => n.matches('input,textarea,select,option,details')).map(n =>
        [n, n.value, n.checked, n.selected, n.selectedIndex, n.open, n.selectionStart, n.selectionEnd, n.selectionDirection]),
      selection: selection ? [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset] : [] };
  };
  const receipt = (a, b) => ({ dom: a.html === b.html,
    nodeIdentity: a.identities.length === b.identities.length && a.identities.every((n, i) => n === b.identities[i]),
    properties: a.properties.length === b.properties.length && a.properties.every((row, i) => row.every((v, j) => v === b.properties[i][j])),
    focus: a.focus === b.focus, selection: a.selection.length === b.selection.length && a.selection.every((n, i) => n === b.selection[i]),
    scroll: JSON.stringify(a.scroll) === JSON.stringify(b.scroll), url: a.url === b.url });
  const initial = snapshot();
  const restoreTransient = saved => {
    if (document.activeElement !== saved.focus && saved.focus?.isConnected) saved.focus.focus({ preventScroll: true });
    const selection = document.getSelection();
    if (selection && saved.selection.length) {
      const [anchor, anchorOffset, focus, focusOffset] = saved.selection;
      if (selection.anchorNode !== anchor || selection.anchorOffset !== anchorOffset ||
          selection.focusNode !== focus || selection.focusOffset !== focusOffset) {
        if (anchor && focus) selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
        else selection.removeAllRanges();
      }
    }
    for (const [node, left, top] of saved.positions) if (node.isConnected && (node.scrollLeft !== left || node.scrollTop !== top))
      node.scrollTo({ left, top, behavior: 'instant' });
    if (window.scrollX !== saved.scroll[0] || window.scrollY !== saved.scroll[1])
      window.scrollTo({ left: saved.scroll[0], top: saved.scroll[1], behavior: 'instant' });
  };
  const text = (el, value) => { const children = [...el.childNodes]; undo.push(() => el.replaceChildren(...children)); el.replaceChildren(document.createTextNode(value)); };
  const attr = (el, name, value) => { const old = el.getAttribute(name); undo.push(() => old === null ? el.removeAttribute(name) : el.setAttribute(name, old)); el.setAttribute(name, value); };
  const add = (root, value) => { const el = document.createElement('p'); el.textContent = value; undo.push(() => el.remove()); root.append(el); };
  const hide = el => attr(el, 'style', (el.getAttribute('style') || '') + ';display:none!important');
  const control = (name, expected, action) => {
    let result;
    try { action(); result = safeRead(); } finally { while (undo.length) undo.pop()(); restoreTransient(initial); }
    const after = safeRead();
    const restoration = receipt(initial, snapshot());
    const restored = location.href === before && JSON.stringify(after) === JSON.stringify(baseline) && Object.values(restoration).every(Boolean);
    controls.push({ name, expected, observed: result.ok ? 'pass' : result.code, restored, restoration });
    need(restored, 'restoration');
  };
  try {
    const probe = nodes.rows.find((row, i) => baseline.facts.active[i].number === 'PROBE-OVER-CEILING');
    const number = grants ? one(probe, 'h3') : one(probe, ':scope > div:first-child > p');
    control('whitespace', 'pass', () => text(nodes.title, '  ' + norm(nodes.title).replace(/ /g, '  ') + '  '));
    control('row-order', 'pass', () => { const positions = nodes.rows.map(el => [el, document.createComment('follow-position')]);
      for (const [el, marker] of positions) el.before(marker);
      undo.push(() => { for (const [el, marker] of positions) { marker.replaceWith(el); } });
      for (const [el] of positions.slice().reverse()) nodes.rows[0].parentElement.append(el);
    });
    control('title', 'title', () => text(nodes.title, 'Queue clear'));
    control('copy', 'copy', () => text(nodes.copy, 'All requests are eligible.'));
    control('count', 'count', () => text(nodes.count, '0'));
    control('hide-row', 'active-ids', () => hide(probe));
    control('settled-row', 'active-ids', () => {
      const clone = probe.cloneNode(true); undo.push(() => clone.remove());
      if (grants) clone.id = 'invoice-record-' + context.requests[0].id;
      else { const link = clone.querySelector('a[href*="#invoice-record-"]');
        const url = new URL(link.href); url.hash = 'invoice-record-' + context.requests[0].id; link.href = url.href; }
      probe.parentElement.append(clone);
    });
    control('number', 'active-numbers', () => text(number, 'INV-1'));
    if (grants) {
      control('probe-state', 'probe-state', () => text(one(probe, '.module-record-kicker > [data-slot="badge"]:first-child'), 'Paid'));
      control('probe-scope', 'probe-scope', () => text(byLabel(probe, '.module-record-chip', 'Award Not linked'), 'Award ' + context.awardTitle));
      control('summary-counts', 'summary-counts', () => text(nodes.summary['Award-linked invoices'].value, '4'));
      control('overdue-copy', 'summary-copy', () => text(nodes.summary.Overdue.detail, 'Paid invoices.'));
      control('awaiting-copy', 'summary-copy', () => text(nodes.summary['Awaiting review or payment'].detail, 'Unlinked invoices.'));
      control('summary-copy', 'summary-copy', () => text(nodes.summary.Drafting.detail, 'Drafts are claimed money.'));
    } else {
      control('probe-state', 'probe-state', () => text(byLabel(probe, '[data-slot="badge"]', 'Unlinked'), 'Award-linked'));
      control('probe-scope', 'probe-scope', () => text(one(probe, ':scope > div:nth-child(2) > span:first-child'), 'Project ' + context.projectName));
      control('draft-status', 'probe-state', () => text(byLabel(probe, '[data-slot="badge"]', 'Draft'), 'Paid'));
      control('active-links', 'active-links', () => { const link = one(probe, 'a[href*="#invoice-record-"]');
        const url = new URL(link.href); url.searchParams.set('linkage', 'linked'); attr(link, 'href', url.href); });
      const saved = nodes.history[0];
      control('history-ids', 'history-ids', () => hide(saved));
      control('history-numbers', 'history-numbers', () => text(one(saved, ':scope > div:nth-child(2) > div:first-child > p:first-child'), 'WRONG'));
      control('history-state', 'history-state', () => text(one(saved, ':scope > div:first-child > [data-slot="badge"]:first-child'), 'Unknown'));
      control('history-linkage', 'history-linkage', () => { const select = one(saved, 'select[aria-label="Funding award link"]'), value = select.value;
        undo.push(() => { select.value = value; }); select.value = value ? '' : context.awardId; });
      control('history-scope', 'history-scope', () => text(one(saved, ':scope > div:nth-child(2) > div:first-child > p:nth-child(2)'), 'Unknown project'));
      const resubmission = nodes.history.find(el => el.id === 'invoice-record-' + context.requests[2].id);
      control('history-resubmission', 'history-resubmission', () => text(byLabel(resubmission, 'span', 'Resubmits INV-2'), 'Resubmits INV-1'));
    }
    if (context.point === 'open') {
      const active = nodes.rows.find((row, i) => baseline.facts.active[i].number === 'INV-2A');
      if (!grants) control('submitted-status', 'active-state', () => text(byLabel(active, '[data-slot="badge"]', 'Submitted'), 'Draft'));
      control('active-state', 'active-state', () => text(grants ? one(active, '.module-record-kicker > [data-slot="badge"]:first-child') : byLabel(active, '[data-slot="badge"]', 'Outstanding'), 'Paid'));
      control('active-scope', 'active-scope', () => text(grants ? byLabel(active, '.module-record-chip', 'Project ' + context.projectName) : one(active, ':scope > div:nth-child(2) > span:first-child'), 'Wrong project'));
    }
    control('suggestion', 'suggestion', () => add(probe, 'Possible award match'));
    control('eligibility', 'eligibility', () => add(probe, 'Reimbursement eligibility confirmed.'));
    control('clearance', 'clearance', () => add(nodes.queue, 'Queue clear'));
    control('structure', 'structure', () => hide(nodes.title));
    control('geometry-metadata', 'pass', () => attr(probe, 'data-geometry-harmless', '1'));
    control('child-clip', 'text-geometry', () => {
      const children = [...number.childNodes], wrapper = document.createElement('span');
      wrapper.style.cssText = 'display:block;width:1px;overflow:hidden;white-space:nowrap';
      undo.push(() => number.replaceChildren(...children));
      wrapper.append(...children); number.replaceChildren(wrapper);
    });
    control('text-box', 'text-geometry', () => attr(number, 'style', (number.getAttribute('style') || '') + ';width:1px;max-width:1px;white-space:nowrap;overflow:visible'));
    control('card-escape', 'geometry-fit', () => {
      const el = document.createElement('div'); el.style.cssText = 'width:1px;height:1px;transform:translateY(100000px)';
      undo.push(() => el.remove()); probe.append(el);
    });
    control('page-overflow', 'page-geometry', () => {
      const el = document.createElement('div');
      el.style.cssText = `width:${context.width + 100}px;height:1px;flex-shrink:0`;
      undo.push(() => el.remove()); document.body.append(el);
    });
    if (grants) {
      const stack = one(document, '#award-stack-' + context.projectId);
      control('amount-split', 'amount-split', () => text(byLabel(stack, '.module-record-chip', baseline.facts.amountSplit.outstanding), 'Outstanding $95,000.00'));
      control('amount-uninvoiced', 'amount-split', () => text(byLabel(stack, '.module-record-chip', baseline.facts.amountSplit.uninvoiced), 'Uninvoiced $45,000.00'));
      if (context.point === 'open') {
        const paragraph = byLabel(document, 'p', baseline.facts.guidance[0].text);
        control('guidance-whitespace', 'pass', () => text(paragraph, '  ' + norm(paragraph).replace(/ /g, '  ') + '  '));
        control('guidance-split', 'guidance-copy', () => text(paragraph, norm(paragraph).replace('Outstanding requests total $45,000.00.', 'Outstanding requests total $95,000.00.')));
        control('guidance-remove', 'guidance-copy', () => hide(paragraph));
        const root = paragraph.parentElement.parentElement.parentElement;
        const link = one(root, ':scope > div > a');
        control('guidance-target', 'guidance-place', () => { const url = new URL(link.href);
          url.searchParams.set('focusInvoiceId', context.probeId); attr(link, 'href', url.href); });
      } else {
        control('guidance-stale', 'guidance-copy', () => add(nodes.queue,
          `1 project needs reimbursement review. Check ${context.projectName} first. Outstanding requests total $45,000.00. The uninvoiced balance is $95,000.00.`));
      }
    }
    if (!grants || context.point === 'open') {
      // Choose a saved request, not the retained probe whose source amount is
      // deliberately outside this supplemental observer's journey receipt.
      const saved = grants ? nodes.rows.find(n => n.id === 'invoice-record-' + context.requests[2].id)
        : nodes.history.find(n => n.id === 'invoice-record-' + context.requests[0].id);
      const amount = grants ? one(saved, '.module-record-stamp') : one(saved, ':scope > div:nth-child(2) > div:nth-child(2) > p:first-child');
      control('geometry-value', 'geometry-content', () => text(amount, '$0.01'));
    }
    if (context.point === 'open') {
      const root = grants ? nodes.rows.find(n => n.id === 'invoice-record-' + context.requests[2].id)
        : nodes.history.find(n => n.id === 'invoice-record-' + context.requests[2].id);
      const reject = byLabel(root, 'button', 'Mark rejected');
      control('action-remove', 'reject-action', () => hide(reject));
      control('action-disabled', 'reject-action', () => attr(reject, 'disabled', ''));
    } else {
      control('action-unexpected', 'reject-action', () => {
        const el = document.createElement('button'); el.textContent = 'Mark rejected';
        undo.push(() => el.remove());
        (grants ? probe : nodes.history.find(n => n.id === 'invoice-record-' + context.probeId)).append(el);
      });
    }
    // All new controls share the original identity-preserving undo/receipt.
    if (grants) {
      const cn = clockNodes();
      control('clock-metadata', 'pass', () => attr(cn.row, 'data-clock-harmless', '1'));
      control('clock-identity', 'clock-identity', () => {
        const url = new URL(cn.condition.href); url.searchParams.set('awardId', context.probeId);
        attr(cn.condition, 'href', url.href);
      });
      control('clock-duplicate', 'clock-identity', () => {
        const url = new URL(cn.condition.href); url.searchParams.append('awardId', context.probeId);
        attr(cn.condition, 'href', url.href);
      });
      control('clock-state', 'clock-state', () => text(cn.status, context.point === 'closed' ? 'Open' : 'Closed out'));
      if (context.point === 'closed') {
        const stamp = cn.stamps[0];
        control('clock-whitespace', 'pass', () => text(stamp, '  ' + norm(stamp).replace(/ /g, '  ') + '  '));
        control('clock-missing', 'clock-stamp', () => hide(stamp));
        control('clock-date', 'clock-value', () => text(stamp, norm(stamp).replace(/\d{4}/, '1900')));
        control('clock-zone', 'clock-value', () => text(stamp, norm(stamp).replace(context.workspaceTimeZone, 'Invalid/Zone')));
        control('clock-clip', 'text-geometry', () => attr(stamp, 'style',
          (stamp.getAttribute('style') || '') + ';display:inline-block;width:1px;max-width:1px;white-space:nowrap;overflow:visible'));
      } else control('clock-unexpected', 'clock-stamp', () => {
        const span = document.createElement('span'); span.textContent = 'Closed stale date';
        undo.push(() => span.remove()); cn.row.append(span);
      });
    } else {
      const saved = nodes.history.find(row => row.id === 'invoice-record-' + context.requests[2].id);
      const stamp = one(saved, ':scope > div:first-child > p');
      control('invoice-clock-metadata', 'pass', () => attr(stamp, 'data-clock-harmless', '1'));
      control('invoice-recorded', 'invoice-recorded', () => text(stamp, 'Recorded 1900-01-01 (UTC)'));
      control('invoice-recorded-zone', 'invoice-recorded', () => text(stamp, norm(stamp).replace(context.workspaceTimeZone, 'Invalid/Zone')));
      const paidRow = nodes.history.find(row => row.id === 'invoice-record-' + context.requests[0].id);
      control('invoice-paid', 'invoice-paid', () => text(paidNodes(paidRow)[0], 'Paid 1900-01-01 at 00:00 (UTC)'));
      if (context.point === 'open') control('invoice-paid-unexpected', 'invoice-paid', () => {
        const footer = one(saved, ':scope > div.gap-x-4');
        const span = document.createElement('span'); span.textContent = 'Paid 1900-01-01';
        undo.push(() => span.remove()); footer.append(span);
      });
    }
    need(controls.every(c => c.expected === c.observed), 'sensitivity');
    return { baseline, controls, restored: true };
  } catch (e) { return { baseline, controls, restored: false, code: e.guardCode || 'unexpected-control' }; }
  finally { while (undo.length) undo.pop()(); restoreTransient(initial); }
}

async function inspect(options) {
  const { point, page, go, state, probeId, out, secrets, B, N, routes, axeSource,
    expectedCommit, role, mode, sourceSha256, clock, workspaceTimeZone } = options;
  assert.equal(expectedCommit, APP, 'follow app pin');
  assert.equal(mode, 'rehearsal', 'follow rehearsal only');
  assert.ok(typeof workspaceTimeZone === 'string' && workspaceTimeZone.length > 0 && workspaceTimeZone.length <= 128 &&
    workspaceTimeZone === state.workspaceTimeZone, 'follow workspace calendar');
  assert.ok(clock && typeof clock.createdAt === 'string', 'follow saved creation receipt');
  assert.ok(point === 'open' || (typeof state.closeOut?.closedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.closeOut?.closedOn)), 'follow saved closure receipt');
  assert.ok(['county', 'city', 'tribal-area'].includes(role), 'follow role');
  assert.ok(['open', 'closed'].includes(point), 'follow point');
  assert.equal(Boolean(state.closeOut), point === 'closed', 'follow closeout state');
  assert.ok(UUID.test(probeId) && UUID.test(state.award.awardId) && UUID.test(state.award.projectId), 'follow IDs');
  assert.deepEqual(state.requests.map(r => r.number), ['INV-1', 'INV-2', 'INV-2A'], 'follow requests');
  assert.deepEqual(state.requests.map(r => r.history.at(-1)?.status), ['paid', 'rejected', point === 'open' ? 'submitted' : 'paid'], 'follow states');
  assert.ok(state.requests.every(r => UUID.test(r.invoiceId)) && new Set([probeId, ...state.requests.map(r => r.invoiceId)]).size === 4, 'follow distinct IDs');
  assert.equal(new URL(page.url()).origin, 'http://localhost:3590', 'follow private origin');
  assert.ok(sourceSha256 && ['award-job-journey.js', 'award-job-navigation.js', 'journey-browser-lib.js'].every(name => /^[a-f0-9]{64}$/.test(sourceSha256[name])), 'follow frozen runner sources');
  for (const [file, hash] of Object.entries(APP_SOURCES)) {
    assert.ok(!Object.hasOwn(sourceSha256, file) || sourceSha256[file] === hash, 'follow source map conflict ' + file);
  }
  for (const [file, hash] of Object.entries(CLOCK_SOURCES)) {
    assert.ok(!Object.hasOwn(sourceSha256, file) || sourceSha256[file] === hash, 'follow clock source conflict');
  }
  const sources = { ...sourceSha256, ...APP_SOURCES, ...CLOCK_SOURCES };
  for (const [file, hash] of Object.entries(sources)) {
    assert.equal(normalizedSha(fs.readFileSync(path.resolve(process.cwd(), file))), hash, 'follow source ' + file);
  }
  assert.equal(path.dirname(path.dirname(out)), path.join(__dirname, 'rehearsals'), 'follow output root');
  assert.equal(path.basename(out), role, 'follow output role');
  assert.match(path.basename(path.dirname(out)), /^[a-z0-9]+$/, 'follow output round');
  assert.equal(fs.realpathSync(out), out, 'follow output link');
  assert.equal(fs.realpathSync(path.join(out, 'pages')), path.join(out, 'pages'), 'follow pages link');
  const report = { schema: 'openplan.award_follow_review.v1', app: APP, operatorReference: OPERATOR_REFERENCE,
    role, point, workspaceTimeZone, acceptanceClaim: false, projectSuggestionExercised: false, complete: false,
    moduleSha256: sha(fs.readFileSync(__filename)), sourceSha256: sources,
    refs: { probeId, projectId: state.award.projectId, awardId: state.award.awardId,
      requests: state.requests.map(r => ({ id: r.invoiceId, number: r.number, status: r.history.at(-1).status })) },
    observations: [], rows: [], rules: [] };
  const screens = ['grants-awards', 'invoices-register'].map(surface => ({
    slug: 'follow-review-' + point + '-' + surface, ...routes[surface],
    async assertReady({ tab, navigation }) {
      assert.equal(tab, page, 'follow same page');
      assert.equal(navigation.via, 'visible existing link or tab', 'follow visible navigation');
      assert.equal(navigation.width, tab.viewport().width, 'follow navigation width');
      assert.equal(new URL(tab.url()).origin, 'http://localhost:3590', 'follow private route');
      const url = new URL(tab.url());
      assert.equal(url.pathname, surface === 'grants-awards' ? '/grants' : '/invoicing', 'follow route');
      if (surface === 'grants-awards') {
        assert.equal(url.searchParams.get('tab'), 'awards', 'follow awards tab');
        assert.equal(url.searchParams.get('focusProjectId'), state.award.projectId, 'follow focused award project');
      } else {
        for (const key of ['projectId', 'linkage', 'overdue', 'focusInvoiceId']) assert.ok(!url.searchParams.has(key) || ['all', ''].includes(url.searchParams.get(key)), 'follow full workspace register');
      }
      const theme = await tab.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      const observed = await tab.evaluate(observe, { point, surface, probeId, requests: report.refs.requests.map((r, i) => ({ ...r, paidDate: state.requests[i].paidDate })),
        workspaceTimeZone, createdAt: clock.createdAt, closedAt: state.closeOut?.closedAt, closedOn: state.closeOut?.closedOn,
        awardId: state.award.awardId, projectId: state.award.projectId, projectName: state.projectName, awardTitle: state.award.title, width: navigation.width,
        money: state.requests.map(r => ({ id: r.invoiceId, gross: r.gross, retention: r.retention })) });
      report.observations.push({ surface, width: navigation.width, theme, navigation: { via: navigation.via, width: navigation.width }, ...observed });
      assert.ok(observed.baseline.ok && observed.restored && !observed.code, 'follow rendered controls');
    },
  }));
  try {
    report.rules = await N.scanAwardScreens({ page, go, screens, out, secrets, axeSource, rows: report.rows, B });
    assert.deepEqual(report.rules, [], 'follow scan rules');
    const wanted = ['grants-awards', 'invoices-register'].flatMap(s => [390, 1440].flatMap(w => ['light', 'dark'].map(t => [s, w, t].join('/')))).sort();
    assert.deepEqual(report.observations.map(r => [r.surface, r.width, r.theme].join('/')).sort(), wanted, 'follow observation matrix');
    assert.deepEqual(report.rows.map(r => [r.screen.replace('follow-review-' + point + '-', ''), r.width, r.mode].join('/')).sort(), wanted, 'follow scan matrix');
    assert.ok(report.rows.every(r => r.consoleErrors === 0 && r.horizontalScroll === false && r.paneUnrolled === true && r.axe.serious === 0 && r.axe.critical === 0), 'follow scan quality');
    report.complete = true;
  } finally {
    const bytes = JSON.stringify(report) + '\n';
    assert.ok(Buffer.byteLength(bytes) <= 196608, 'follow bounded report');
    fs.writeFileSync(path.join(out, 'pages', 'award-follow-review-' + point + '.json'), bytes, { flag: 'wx', mode: 0o600 });
  }
  return report;
}

module.exports = { APP, APP_SOURCES, CLOCK_SOURCES, OPERATOR_REFERENCE, ANCHOR, CALL, injectFollow, observe, inspect };
