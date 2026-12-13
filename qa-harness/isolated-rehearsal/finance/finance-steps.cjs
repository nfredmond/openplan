'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const ORIGIN = 'http://localhost:3590';
const NOTE = 'PRIVATE-ORDINARY-NOTE-FINANCE-ONLY: Synthetic internal scheduling discussion, excluded from every worksheet.';
const EXCEPTION_AWARD_TITLE = 'Synthetic ordinary award for pedestrian inventory, public meeting records, scope reconciliation and written amendment review with retained quantities';
const normalize = (value) => String(value).replace(/\s+/g, ' ').trim();
const ensure = (value, label) => assert.ok(value, label);
const EXPLANATION = (() => {
  const start = 'EXCEPTION-BEGIN. The $1,200 request exceeds this synthetic $1,000 award by $200. Field staff flag these items for review before the funder decides on the amendment. Keep a field sheet for each location.';
  const middle = Array.from({ length: 48 }, (_, i) => `Item ${String(i+1).padStart(2,'0')}. Check ramp quantities.`);
  const end = 'The recorded ceiling remains $1,000. Staff will keep the $200 difference visible until the funder acts. This exercise gives no authority to spend. EXCEPTION-END.';
  return [start, ...middle, end].join('\n');
})();

async function clickLink(page, predicate) {
  const links = await page.$$('a[href]');
  for (const link of links) {
    const info = await link.evaluate((el) => ({ href: el.href, visible: el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0 }));
    if (info.visible && predicate(new URL(info.href))) {
      await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await link.click();
      return true;
    }
  }
  return false;
}

// No post-authentication goto or history mutation. Follow existing links and tabs.
async function navigate({ page, route, ids, B, observations }) {
  const wanted = new URL(route, ORIGIN);
  assert.equal(wanted.origin, ORIGIN);
  const samePath = (url) => url.origin === ORIGIN && url.pathname === wanted.pathname;
  async function follow(predicate, label) {
    ensure(await clickLink(page, predicate), 'No visible navigation link for ' + label);
    await page.waitForFunction((target) => location.pathname === target, { timeout: 60000 }, wanted.pathname);
    await B.settle(page, 300);
  }
  if (new URL(page.url()).pathname !== wanted.pathname) {
    if (wanted.pathname.startsWith('/projects/')) {
      await navigate({ page, route: '/projects', ids, B, observations });
    }
    await follow(samePath, wanted.pathname);
  }
  const tab = wanted.searchParams.get('tab');
  if (tab && new URL(page.url()).searchParams.get('tab') !== tab) {
    const trigger = await page.waitForSelector(`a[data-page-tab="${tab}"]`, { visible: true, timeout: 60000 });
    ensure(trigger, 'Requested tab has no visible control');
    await trigger.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await trigger.click();
    await B.settle(page, 300);
  }
  assert.equal(new URL(page.url()).pathname, wanted.pathname, 'Navigation did not reach the requested screen');
  if (tab) {
    await page.waitForFunction((key) => new URL(location.href).searchParams.get('tab') === key
      && document.querySelector(`a[data-page-tab="${key}"][aria-current="page"]`)?.getClientRects().length > 0,
      { timeout: 60000 }, tab);
    assert.equal(new URL(page.url()).searchParams.get('tab'), tab, 'Tab did not open');
  }
  observations.responses.push({ kind: 'navigation', path: wanted.pathname, tab, via: 'visible existing link or tab' });
}

function validateRetention(body) {
  assert.equal(body.code, 'retention_held');
  assert.equal(body.error, 'Close-out is blocked by held retention on paid requests');
  assert.equal(Number(body.retentionHeld), 40);
  assert.equal(Number(body.coverage?.awardedAmount), 1000);
  assert.equal(Number(body.coverage?.paidAmount), 360);
  assert.equal(Number(body.coverage?.retentionHeld), 40);
  ensure(/The gross claim already includes this money\./.test(body.details) && /cannot yet record a later retention payment/.test(body.details), 'Refusal must distinguish retained money from unclaimed balance');
}

function validatePdfText({ text, kind, explanation = EXPLANATION, note = NOTE }) {
  const whole = normalize(text);
  ensure(!whole.includes(normalize(note)) && !whole.includes('PRIVATE-ORDINARY-NOTE-FINANCE-ONLY'), 'An ordinary private note leaked into the PDF');
  const pages = text.split('\f').filter((part) => part.trim());
  if (kind === 'exception') {
    ensure(whole.includes('Over-ceiling explanation for FIN-OVER-1'), 'The PDF lacks the request-specific explanation label');
    ensure(whole.includes('(continued)'), 'The actual PDF did not render the continued explanation rows');
    const pageNumbers = new Set();
    const lines = explanation.split('\n');
    // This input has exactly 50 short, unique lines. Verify each labeled row on
    // its own page, in document order, with no invisible loss or duplicated row.
    assert.equal(lines.length, 50);
    let position = -1;
    const label = 'Over-ceiling explanation for FIN-OVER-1';
    ensure(whole.split(label).length === 6, 'The explanation lost or changed a row label');
    for (let offset = 0; offset < lines.length; offset += 10) {
      const text = normalize(lines.slice(offset, offset + 10).join(' '));
      const segment = label + (offset ? ' (continued)' : '') + ': ' + text;
      const next = whole.indexOf(segment);
      ensure(next > position && next === whole.lastIndexOf(segment), 'The actual PDF lost or changed an explanation segment');
      position = next;
      const page = pages.findIndex((part) => normalize(part).includes(segment));
      ensure(page >= 0, 'An explanation row was split across PDF pages or lost');
      pageNumbers.add(page + 1);
    }
    ensure(pageNumbers.size >= 2, 'The explanation did not exercise continuation across actual PDF pages');
    ensure(whole.includes('EXCEPTION-BEGIN.') && whole.includes('EXCEPTION-END.'), 'The explanation endpoints were lost');
    return { pages: pages.length, explanationPages: [...pageNumbers], explanationCharacters: explanation.length };
  }
  for (const [label, amount] of [['Recorded award ceiling', '$1,000.00'], ['Claimed to date (gross)', '$400.00'], ['Paid to date (net of retention)', '$360.00'], ['Retention withheld on paid invoices', '$40.00'], ['Remaining against recorded award ceiling', '$600.00']]) {
    ensure(whole.includes('Keep the award open while the funder holds retention.'), 'Held retention disclosure missing');
    ensure(whole.includes(label + ' ' + amount), 'Retention worksheet figure differs: ' + label);
  }
  return { pages: pages.length };
}

function reviewRefusals(expectedFailures, logs, errors, origin) {
  const expected = expectedFailures.map(x => x.route + ' ' + x.status).sort();
  assert.equal(expected.length, 5, 'Expected exactly five UI refusals');
  assert.deepEqual(expectedFailures.map(e => e.status).sort(), [409, 422, 422, 422, 422]);
  const unused = [...expected];
  const unexpected = logs.filter(entry => {
    if (entry.kind === 'warning' || entry.kind === 'warn') return false;
    const match = /^Failed to load resource: the server responded with a status of (409|422) \([^)]*\)$/.exec(entry.message);
    const index = match && entry.kind === 'error' ? unused.indexOf(entry.route + ' ' + match[1]) : -1;
    if (index < 0) return true;
    unused.splice(index, 1);
    return false;
  });
  assert.ok(errors.every(entry => entry.origin === origin), 'A failed resource came from another origin');
  assert.deepEqual(errors.map(x => x.route + ' ' + x.status).sort(), expected, 'HTTP refusal count or route differs');
  assert.equal(unexpected.length, 0, 'Unexplained console errors');
  return { expectedUiRefusals: expectedFailures, unexpectedErrors: unexpected, unexpectedHttpErrors: [], warningCount: logs.filter(entry => ['warning', 'warn'].includes(entry.kind)).length, limitation: 'Resource messages may be absent. Only verified UI refusal routes, counts and statuses qualify.' };
}

async function finance(ctx) {
  const { page, B, ids, inputs, state, step, go, typeDate, downloads, observations: O, out, axeSource, scrub } = ctx;
  const retained = { id: state.award.awardId, title: inputs.awardTitle };
  const exception = { title: EXCEPTION_AWARD_TITLE };
  fs.mkdirSync(path.join(out, 'pdf-renderings'));
  O.synthetic = { workspaceId: ids.workspaceId, projectId: ids.projectId, retainedAwardId: retained.id, explanation: EXPLANATION, ordinaryPrivateNote: NOTE };
  O.harness = ctx.harness;
  O.originalInputsSha256 = ctx.loadedInputs.sha256;
  O.customizedSetup = { organization: inputs.organization, projectName: inputs.projectName, projectSummary: inputs.projectSummary, awardTitle: inputs.awardTitle, award: inputs.award, place: state.place, workspacePlace: ids.workspacePlace };
  const expectedFailures = [];

  async function answer(route, method, action, status) {
    const pending = page.waitForResponse((response) => new URL(response.url()).origin === ORIGIN && new URL(response.url()).pathname === route && response.request().method() === method, { timeout: 60000 });
    O.responses.push({kind:'waiting-for-ui', route, method});
    await action();
    const response = await pending.catch(async (error) => {
      const reason = await page.evaluate(() => [...document.querySelectorAll('dialog[open] [role="alert"], dialog[open] :invalid, [role="alert"]')].map(el=>el.validationMessage||el.innerText).filter(Boolean).slice(0,5));
      throw Error('No ' + method + ' answer for ' + route + '. ' + scrub(reason.join(' / ')||error.message));
    });
    const body = await B.readJson(response);
    O.responses.push({ kind: 'ui-response', route, method, status: response.status(), code: body?.code ?? null });
    assert.equal(response.status(), status, 'A UI action answered an unexpected status');
    ensure(body, 'UI action returned no JSON');
    if (status >= 400) expectedFailures.push({ route, status });
    return { body, response };
  }
  async function clickScoped(selector, label) {
    await B.clickText(page, selector + ' button, ' + selector + ' a', label, { exact: true });
  }
  const row = (request) => `[id="invoice-record-${request.id}"]`;
  async function readRow(request) {
    await go('/invoicing');
    await page.waitForSelector(row(request), { visible: true });
    return page.$eval(row(request), (el) => el.innerText);
  }
  function invoiceSnapshot(invoice) {
    return Object.fromEntries(['id', 'funding_award_id', 'invoice_number', 'status', 'amount', 'retention_amount', 'net_amount', 'paid_date', 'over_ceiling_note'].map((key) => [key, invoice[key] ?? null]));
  }

  async function createRequest(award, number, gross, retention) {
    O.responses.push({kind:'enter-request', number});
    await go('/invoicing');
    await page.waitForSelector('[data-testid="invoice-record-composer-open"]',{visible:true});
    await page.click('[data-testid="invoice-record-composer-open"]');
    await page.waitForSelector('#log-invoice-record-invoiceNumber', { visible: true });
    await B.typeInto(await page.$('#log-invoice-record-invoiceNumber'), number);
    await B.typeInto(await page.$('#log-invoice-record-consultantName'), inputs.consultantName);
    await clickScoped('dialog[open]', 'Next');
    await page.waitForSelector('#log-invoice-record-projectId', { visible: true });
    await page.select('#log-invoice-record-projectId', ids.projectId);
    await B.settle(page, 300);
    const selected = await page.select('#log-invoice-record-fundingAwardId', award.id);
    assert.deepEqual(selected, [award.id], 'The expected award was absent from the selected project.');
    await B.settle(page, 1200);
    await clickScoped('dialog[open]', 'Next');
    O.responses.push({kind:'award-selected',number});
    await page.waitForSelector('#log-invoice-record-amount', { visible: true });
    await B.typeInto(await page.$('#log-invoice-record-amount'), gross);
    await B.typeInto(await page.$('#log-invoice-record-retentionPercent'), retention);
    await clickScoped('dialog[open]', 'Next');
    O.responses.push({kind:'amount-entered',number});
    await page.waitForSelector('#log-invoice-record-notes', { visible: true });
    await page.waitForFunction(() => document.querySelector('dialog[open]')?.innerText.includes('No retained award conditions are recorded.'), {timeout: 15000});
    await B.typeInto(await page.$('#log-invoice-record-notes'), NOTE);
    const { body } = await answer('/api/invoicing/invoices', 'POST', () => clickScoped('dialog[open]', 'Save the invoice record'), 201);
    const invoice = body.invoice;
    ensure(invoice?.id && invoice.invoice_number === number && invoice.status === 'draft' && invoice.funding_award_id === award.id, 'Composer did not save this draft on this award');
    assert.equal(Number(invoice.amount), Number(gross));
    O.responses.push({ kind: 'created-request', ...invoiceSnapshot(invoice) });
    await B.settle(page, 300);
    return { id: invoice.id, number, awardId: award.id };
  }

  async function move(request, label, status) {
    await readRow(request);
    const route = '/api/invoicing/invoices/' + request.id;
    if (status === 'paid') {
      await clickScoped(row(request), label);
      const input = await page.waitForSelector('#paid-date-' + request.id, { visible: true });
      ensure(/^\d{4}-\d{2}-\d{2}$/.test(await input.evaluate((el) => el.value)), 'Mark paid has no date');
    }
    const { body } = await answer(route, 'PATCH', () => clickScoped(row(request), label), 200);
    ensure(body.invoice?.id === request.id && body.invoice.status === status, 'Status move returned a different invoice or status');
    if (request.number === 'FIN-RET-1') {
      assert.equal(Number(body.invoice.amount), 400);
      assert.equal(Number(body.invoice.retention_amount), 40);
      assert.equal(Number(body.invoice.net_amount), 360);
    }
    O.responses.push({ kind: 'status-readback', ...invoiceSnapshot(body.invoice) });
    await B.settle(page, 300);
    return body.invoice;
  }

  async function awardSnapshot(award) {
    const read = await B.appRequest(page, '/api/funding-awards?projectId=' + ids.projectId);
    assert.equal(read.status, 200);
    const matches = JSON.parse(read.text).awards?.filter((entry) => entry.id === award.id);
    assert.equal(matches?.length, 1, 'Award readback must identify exactly one award');
    const record = matches[0];
    const history = await B.appRequest(page, '/api/funding-awards/' + award.id + '/closure-history');
    assert.equal(history.status, 200, 'History read failed');
    const receipts = JSON.parse(history.text).receipts;
    ensure(Array.isArray(receipts), 'History read omitted receipts');
    return { award: Object.fromEntries(['id', 'spending_status', 'closure_basis', 'closed_at', 'closure_note', 'closure_released_amount'].map((key) => [key, record[key] ?? null])), receiptIds: receipts.map((receipt) => receipt.id) };
  }

  async function markAward(award, kind) {
    const match = await page.evaluate((title, operation) => {
      const wanted = operation === 'download' ? 'Download worksheet (PDF)' : 'Close out award';
      const buttons = [...document.querySelectorAll('button')].filter((el) => el.innerText.trim() === wanted && el.getBoundingClientRect().width > 0);
      const hits = buttons.filter((button) => {
        const parent = operation === 'download' ? button.closest('.module-record-row') : button.closest('li');
        return parent && parent.innerText.includes(title);
      });
      if (hits.length !== 1) return false;
      const parent = operation === 'download' ? hits[0].closest('.module-record-row') : hits[0].closest('li');
      parent.setAttribute('data-finance-award', operation);
      return true;
    }, award.title, kind);
    ensure(match, 'No unique visible award control for ' + kind);
    return `[data-finance-award="${kind}"]`;
  }

  // Capture normal viewport geometry first. The helper's later unroll is labeled.
  async function capture(slug, selectors = [], title) {
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: 900 });
      await B.settle(page, 250);
      await page.evaluate((target) => {
        const node = document.querySelector(target);
        if (!node) throw Error('No visible subject available for this screenshot');
        const focus = node.querySelector('[role="alert"], textarea, [data-testid="over-ceiling-note"], strong') ?? node;
        focus.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      }, selectors[0]);
      await B.sleep(180);
      const geometry = await page.evaluate((sels, awardTitle) => {
        const records = sels.map((sel) => {
          const element = document.querySelector(sel);
          if (!element) return { selector: sel, missing: true };
          const rect = element.getBoundingClientRect();
          return { selector: sel, clientWidth: element.clientWidth, scrollWidth: element.scrollWidth, left: rect.left, right: rect.right, text: element.innerText ?? element.value };
        });
        const labels = [];
        if (awardTitle) {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          while (walker.nextNode()) {
            const node = walker.currentNode;
            if (!node.textContent.includes(awardTitle) || !node.parentElement.getBoundingClientRect().width) continue;
            const range = document.createRange();
            const offset = node.textContent.indexOf(awardTitle);
            range.setStart(node, offset); range.setEnd(node, offset + awardTitle.length);
            const rects = [...range.getClientRects()].map((rect) => ({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }));
            labels.push({ tag: node.parentElement.tagName, css: node.parentElement.className, lines: new Set(rects.map((r) => Math.round(r.top))).size, rects, whiteSpace: getComputedStyle(node.parentElement).whiteSpace });
          }
        }
        return { viewportWidth: innerWidth, appliedMode: document.documentElement.classList.contains('dark') ? 'dark' : 'light', horizontalScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, records, labels };
      }, selectors, title ?? null);
      await page.screenshot({ path: path.join(out, 'screens', `${slug}-${width}-viewport.png`), fullPage: false });
      // Keep the normal app layout between readings on this same live tab.
      // The inherited one-shot helper leaves inline styles on fixed scrollers.
      await page.evaluate(() => {
        delete window.__openplanUnrollSeen;
        window.__financeStyles = [...document.querySelectorAll('*')].map(el => [el,el.getAttribute('style')]);
      });
      let result;
      try {
        result = await B.readWholeScreen(page, { width, height: 900, axeSource, tags: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'], screenshotPath: path.join(out, 'screens', `${slug}-${width}-unrolled.png`) });
        const bounds = await page.evaluate((target) => {
          const rect = document.querySelector(target).getBoundingClientRect();
          return { top: rect.top, bottom: rect.bottom, height: innerHeight };
        }, selectors[0]);
        ensure(bounds.top >= -1 && bounds.bottom <= bounds.height + 1, 'Unrolled screenshot missed part of the subject');
      } finally {
        await page.evaluate(() => {
          for (const [el,style] of window.__financeStyles) {
            if (!el.isConnected || el.getAttribute('style') === style) continue;
            if (style === null) el.removeAttribute('style');
            else el.setAttribute('style', style);
          }
          delete window.__openplanUnrollSeen;
          delete window.__financeStyles;
        });
        await page.setViewport({ width, height: 900 });
      }
      const violations = result.results.violations.map((violation) => ({ id: violation.id, impact: violation.impact, description: violation.description, nodes: violation.nodes.map((node) => ({ target: node.target, failureSummary: node.failureSummary })) }));
      const observation = { screen: slug, width, mode: geometry.appliedMode, path: new URL(page.url()).pathname, geometry, unrolledForAxe: true, axeEngine: result.results.testEngine, axeTimestamp: result.results.timestamp, axeIncompleteRules: result.results.incomplete.map((rule) => rule.id), violations };
      O.screens.push(observation);
      fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}.json`), scrub(JSON.stringify(observation, null, 2)));
      fs.writeFileSync(path.join(out, 'pages', `${slug}-${width}-axe.json`), scrub(JSON.stringify(result.results, null, 2)));
      const flag = (condition, issue) => { if (!condition) O.findings.push({ screen: slug, width, issue }); };
      flag(geometry.appliedMode === 'light', 'The requested light appearance was not applied');
      flag(!geometry.horizontalScroll, 'The normal viewport scrolls horizontally');
      for (const record of geometry.records) flag(!record.missing && record.scrollWidth <= record.clientWidth + 1, 'A required visible financial field is missing or clips horizontally');
      if (title) {
        flag(geometry.labels.length > 0, 'The long award label is absent');
        for (const label of geometry.labels) {
          flag(label.rects.every((rect) => rect.left >= -1 && rect.right <= width + 1), 'The long award label overflows the viewport');
          if (width === 390) flag(label.lines > 1, 'The long award label did not wrap at 390px');
        }
      }
      flag(!violations.some((entry) => ['serious', 'critical'].includes(entry.impact)), 'Serious or critical axe findings require review');
    }
    await page.setViewport({ width: 1440, height: 1000 });
  }

  async function download(award, kind) {
    await go(`/projects/${ids.projectId}?tab=funding`);
    const scope = await markAward(award, 'download');
    const before = new Set(fs.readdirSync(downloads));
    const route = '/api/funding-awards/' + award.id + '/drawdown-worksheet';
    const pending = page.waitForResponse((r) => new URL(r.url()).origin === ORIGIN && new URL(r.url()).pathname === route && r.request().method() === 'GET', { timeout: 120000 });
    await clickScoped(scope, 'Download worksheet (PDF)');
    const response = await pending;
    assert.equal(response.status(), 200, 'Actual worksheet download failed');
    assert.equal(response.headers()['x-openplan-pdf-engine'], 'chrome', 'Actual worksheet must use Chrome PDF rendering');
    const file = await B.waitForDownload(downloads, before);
    ensure(file.endsWith('.pdf'), 'The browser did not download a PDF');
    const target = path.join(downloads, kind + '.pdf');
    fs.renameSync(file, target);
    const bytes = fs.readFileSync(target);
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-', 'Downloaded artifact is not PDF');
    const text = execFileSync('pdftotext', ['-layout', target, '-'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    fs.writeFileSync(path.join(out, 'pages', kind + '-pdf.txt'), scrub(text));
    let facts = { pages: text.split('\f').filter((part) => part.trim()).length };
    try { facts = validatePdfText({ text, kind }); }
    catch (error) { O.findings.push({ pdf: kind, issue: scrub(error.message).split('\n')[0] }); }
    O.pdfs.push({ file: path.relative(out, target), bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), engine: 'chrome', ...facts });
    // Retain page images for the lead's visual review. No screenshot is a claim.
    execFileSync('pdftoppm', ['-png', '-r', '85', '-f', '1', '-l', String(Math.min(facts.pages, 8)), target, path.join(out, 'pdf-renderings', kind)], { timeout: 30000, windowsHide: true, stdio: 'ignore' });
    ensure(facts.pages <= 8, 'PDF exceeded the bounded visual review set');
  }

  let heldRequest;
  await step('retained-request-created-on-screen', async () => { heldRequest = await createRequest(retained, 'FIN-RET-1', '400.00', '10'); });
  for (const [label, status] of [['Move to internal review', 'internal_review'], ['Mark submitted', 'submitted'], ['Mark approved for payment', 'approved_for_payment'], ['Mark paid', 'paid']]) {
    await step('retained-request-' + status, () => move(heldRequest, label, status));
  }
  await step('retention-closeout-refused-on-screen', async () => {
    const before = await awardSnapshot(retained);
    ensure(before.award.spending_status !== 'fully_spent' && before.award.closure_released_amount === null && before.receiptIds.length === 0, 'Synthetic retained award is already closed or has a release/history');
    await go('/grants?tab=awards');
    const scope = await markAward(retained, 'close');
    await clickScoped(scope, 'Close out award');
    await page.waitForSelector('#closeout-note-' + retained.id, { visible: true });
    await page.evaluate((id) => {
      const radios = [...document.querySelectorAll(`input[name="closeout-basis-${id}"]`)];
      const radio = radios.find((input) => /Under the ceiling/.test(input.parentElement.innerText));
      if (!radio) throw Error('Reconciled closeout control absent');
      radio.click();
    }, retained.id);
    await B.typeInto(await page.$('#closeout-note-' + retained.id), 'Synthetic refusal exercise. Held retention must keep this award open; no balance release is authorized.');
    const { body } = await answer('/api/funding-awards/' + retained.id + '/closeout', 'POST', () => clickScoped(scope, 'Confirm close-out'), 422);
    validateRetention(body);
    await B.settle(page, 300);
    const shown = await page.$eval(scope, (el) => el.innerText);
    ensure(shown.includes(body.error) && shown.includes('$40') && /retention/.test(shown), 'The visible refusal did not disclose the held retention');
    O.responses.push({ kind: 'retention-refusal', error: body.error, details: body.details, retentionHeld: body.retentionHeld, coverage: body.coverage });
    await capture('held-closeout-refusal', [scope], retained.title);
    const after = await awardSnapshot(retained);
    assert.deepEqual(after, before, 'Refused closeout changed the award or closure history');
    O.responses.push({ kind: 'retained-award-unchanged', before, after });
    const text = await readRow(heldRequest);
    ensure(text.includes('FIN-RET-1') && text.includes('$360.00') && /Gross \$400\.00/.test(text) && /Retention \$40\.00/.test(text) && /Paid/.test(text), 'Paid retention row must distinguish gross, retention and net');
    await capture('held-paid-register', [row(heldRequest)], retained.title);
    await download(retained, 'retained');
  });

  await step('separate-ordinary-award-created-on-screen', async () => {
    await go(`/projects/${ids.projectId}?tab=funding`);
    await page.click('[data-testid="funding-award-creator-open"]');
    await page.waitForSelector('#record-funding-award-title', { visible: true });
    await B.typeInto(await page.$('#record-funding-award-title'), exception.title);
    await B.typeInto(await page.$('#record-funding-award-awardedAmount'), '1000.00');
    await B.typeInto(await page.$('#record-funding-award-matchAmount'), '0');
    await page.select('#record-funding-award-matchPosture', 'not_required');
    await clickScoped('dialog[open]', 'Next');
    await page.waitForSelector('#record-funding-award-spendingStatus', { visible: true });
    await page.select('#record-funding-award-spendingStatus', 'active');
    await clickScoped('dialog[open]', 'Next');
    await typeDate('#record-funding-award-obligatedOn', inputs.award.obligatedOn);
    const { body } = await answer('/api/funding-awards', 'POST', () => clickScoped('dialog[open]', 'Save the award'), 201);
    ensure(body.award?.id && body.award.project_id === ids.projectId && Number(body.award.awarded_amount) === 1000 && !body.award.current_handoff_revision_id && !body.award.latest_handoff_revision_id, 'The exception fixture must be a separate ordinary award');
    exception.id = body.award.id;
    ensure(exception.id !== retained.id, 'The exception and held-retention awards must differ');
    O.synthetic.exceptionAwardId = exception.id;
    await B.settle(page, 300);
  });
  let overRequest;
  await step('exception-request-created-on-screen', async () => { overRequest = await createRequest(exception, 'FIN-OVER-1', '1200.00', '0'); });
  await step('exception-reviewed-and-saved-on-screen', async () => {
    const shown = await readRow(overRequest);
    ensure(shown.includes(NOTE), 'The ordinary note is not on the request before the explanation review');
    const route = '/api/invoicing/invoices/' + overRequest.id;
    const { body } = await answer(route, 'PATCH', () => clickScoped(row(overRequest), 'Move to internal review'), 422);
    assert.equal(body.code, 'over_award_ceiling');
    assert.deepEqual(body.overCeilingReview, { requestId: overRequest.id, awardId: exception.id, gross: 1200, ceiling: 1000, claimedAfter: 1200 });
    const selector = '#over-ceiling-note-' + overRequest.id;
    const input = await page.waitForSelector(selector, { visible: true });
    const limit = await input.evaluate((el) => el.maxLength);
    ensure(limit >= EXPLANATION.length && EXPLANATION.length === 1900 && limit <= 2000, 'Explanation must exercise continuation within the real UI limit');
    const why = await page.$eval(row(overRequest), (el) => el.innerText);
    ensure(/Why claim above the award/.test(why) && /worksheet/.test(why) && why.includes('$1,000') && why.includes('$1,200'), 'The review must visibly state the ceiling and proposed gross claims');
    await B.typeInto(input, EXPLANATION);
    await capture('exception-review-before-save', [row(overRequest)], exception.title);
    const saved = await answer(route, 'PATCH', () => clickScoped(row(overRequest), 'Save with note'), 200);
    assert.equal(saved.body.invoice?.status, 'internal_review');
    assert.equal(saved.body.invoice?.over_ceiling_note, EXPLANATION);
    assert.equal(saved.body.invoice?.notes, NOTE, 'The explanation overwrote the ordinary private note');
    const invoice = saved.body.invoice;
    ensure(invoice.id === overRequest.id && invoice.funding_award_id === exception.id, 'Explanation saved to a different request or award');
    O.responses.push({ kind: 'saved-exception', ...invoiceSnapshot(invoice) });
    await B.settle(page, 300);
    const reread = await readRow(overRequest);
    ensure(reread.includes(EXPLANATION) && reread.includes('Over-ceiling explanation:') && reread.includes(NOTE), 'The reloaded register did not preserve the distinct explanation and ordinary note');
    await capture('exception-saved-register', [row(overRequest)], exception.title);
    await go(`/projects/${ids.projectId}?tab=funding`);
    const projectRow = '#project-invoice-' + overRequest.id;
    await page.waitForSelector(projectRow, { visible: true });
    const projectText = await page.$eval(projectRow, (el) => el.innerText);
    ensure(projectText.includes(EXPLANATION), 'The project register did not project the saved explanation');
    await capture('exception-project-funding', [projectRow], exception.title);
    await download(exception, 'exception');
  });
  // Both worksheets are retained before changing the claims behind the first award.
  await step('changed-total-on-an-open-review', async () => {
    const delta = await createRequest(retained, 'FIN-DELTA-10', '10.00', '0');
    const proposed = await createRequest(retained, 'FIN-SCREEN-700', '700.00', '0');
    ensure(new Set([heldRequest.id, delta.id, proposed.id]).size === 3, 'Request identity reused');
    const selector = '#over-ceiling-note-' + proposed.id;
    const endpoint = '/api/invoicing/invoices/' + proposed.id;
    const note = 'Stale test only. This explanation must never persist.';
    async function openReview(amount) {
      const initial = await readRow(proposed);
      ensure(initial.includes('Move to internal review') && !initial.includes(note), 'Old note or non-draft state on screen');
      const { body } = await answer(endpoint, 'PATCH', () => clickScoped(row(proposed), 'Move to internal review'), 422);
      assert.equal(body.code, 'over_award_ceiling');
      assert.deepEqual(body.overCeilingReview, { requestId: proposed.id, awardId: retained.id, gross: 700, ceiling: 1000, claimedAfter: amount });
      const input = await page.waitForSelector(selector, { visible: true });
      assert.equal(await input.evaluate(el => el.value), '', 'A previous explanation was carried over');
      const text = await page.$eval(row(proposed), el => el.innerText);
      ensure(text.includes(amount === 1100 ? '$1,100.00' : '$1,110.00'), 'The updated review does not show the actual gross');
      O.responses.push({ kind: 'current-award-review', review: body.overCeilingReview });
      return input;
    }
    await B.typeInto(await openReview(1100), note);
    // Same owner, same synthetic workspace. Only the intervening change uses the application API.
    const changed = await B.appRequest(page, '/api/invoicing/invoices/' + delta.id, {
      method: 'PATCH', body: { workspaceId: ids.workspaceId, status: 'internal_review' },
    });
    assert.equal(changed.status, 200);
    const invoice = JSON.parse(changed.text).invoice;
    ensure(invoice.id === delta.id && invoice.funding_award_id === retained.id && invoice.status === 'internal_review' &&
      Number(invoice.amount) === 10 && invoice.invoice_number === 'FIN-DELTA-10', 'The intervening application update was not the expected $10');
    O.responses.push({ kind: 'intervening-owner-api-update', ...invoiceSnapshot(invoice) });
    const rejected = await answer(endpoint, 'PATCH', () => clickScoped(row(proposed), 'Save with note'), 409);
    assert.equal(rejected.body.error, 'The request or the award has changed. Review the current claim before recording an explanation.');
    await page.waitForFunction((s, error) => document.querySelector(s)?.innerText.includes(error), { timeout: 15000 }, row(proposed), rejected.body.error);
    assert.equal(await page.$(selector), null, 'The old amount can still be submitted after refusal');
    await capture('changed-total-refusal', [row(proposed)], retained.title);
    await go('/grants?tab=awards');
    await openReview(1110);
    await capture('changed-total-fresh-review', [row(proposed)], retained.title);
    await clickScoped(row(proposed), 'Cancel');
  });
  await step('console-and-boundary-review', async () => {
    O.consoleReview = reviewRefusals(expectedFailures, O.console, O.httpErrors, ORIGIN);
    ensure(!O.blockedRequests.length, 'The browser attempted a request outside the fixed local boundary');
    ensure(!O.findings.length, 'Visual, accessibility or actual PDF findings remain; inspect the private artifacts');
  });
}

module.exports = { navigate, finance, EXPLANATION, NOTE, EXCEPTION_AWARD_TITLE, normalize, validateRetention, validatePdfText, reviewRefusals };
