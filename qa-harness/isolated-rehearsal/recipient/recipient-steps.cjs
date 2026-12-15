'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const S = require('./safeguards.cjs');
const { createScreen, requireProgramDialog } = require('./screen-tools.cjs');
const ORIGIN = 'http://localhost:3590';

// A rule's source stays in the form after save. Select the whole value, even beyond the visible line.
async function replaceField(handle, keyboard, value, selector) {
  await handle.click();
  await keyboard.down('Control');
  try { await keyboard.press('a'); } finally { await keyboard.up('Control'); }
  await handle.press('Backspace');
  assert.equal(await handle.evaluate(el => el.value), '', 'Previous value still present: ' + selector);
  if (value) await handle.type(value);
  assert.equal(await handle.evaluate(el => el.value), value, 'Displayed field did not retain its value: ' + selector);
}

function checkRule({ sent, body }, rule, effective, note) {
  assert.deepEqual([sent.rule, sent.effectiveFrom, sent.adoptedNote], [rule, effective, note], 'Submitted rule differs');
  const saved = body.allocationRule;
  assert.deepEqual([saved.rule, saved.effective_from, saved.adopted_note], [rule, effective, note], 'Saved rule differs');
}

// Every fixture write below uses a displayed product control in the new owner workspace.
async function recipient(ctx) {
  const { page, browser, B, ids, step, go, observations: O, out, scrub, axeSource } = ctx;
  const withBackup = ctx.backup === true;
  const backup = withBackup ? require('./claim-backup-step.cjs') : null;
  O.executor = { agent: 'GitHub Actions Node and Puppeteer', model: null, role: 'scripted synthetic workspace owner', evidence: 'scripted local exercise, no acceptance claim' };
  O.synthetic = { workspaceId: ids.workspaceId, programId: null, measureId: null, recipientId: null, periods: [], claims: [] };
  O.setup = { publicEndpointFallbacks: [], mode: 'All fixture creation uses visible product controls. No direct API setup.' };
  O.limitations.push('One workspace owner acts as filer and reviewer. No independent municipal recipient access or role isolation.', withBackup ? 'One pasted synthetic record, its link, and one stale draft in the same account. No upload, OCR, AI, original bytes, independent checksum or simultaneous write test.' : 'No attached Knowledge Base document is created. The exercise checks the truthful missing-backup state.', 'The annual statement is an HTML response. This exercise covers two recorded purposes in one fiscal year.', 'No public sharing, real payment, expenditure report, output report, reconciliation, RLS, concurrency or screen-reader proof.');
  for (const dir of ['screens', 'pages', 'artifacts']) fs.mkdirSync(path.join(out, dir), { recursive: true });
  const screen = createScreen({ page, B, observations: O, out, scrub, axeSource });
  const label = path.basename(out);
  const title = 'Synthetic recipient periods ' + label;
  const fy = 'Synthetic FY 2026';
  const purposes = { old_streets:'Synthetic prior streets', new_access:'Synthetic later access' };
  const recipientName = 'Synthetic Example Municipality ' + label;
  const root = () => '/api/measures/' + O.synthetic.measureId;
  const route = () => '/programs/' + O.synthetic.programId + '/measure';
  const click = (text, within = 'body') => B.clickText(page, within + ' button', text, { exact: true });

  async function fill(selector, value) {
    const handle = await page.waitForSelector(selector, { visible: true });
    await handle.evaluate(el => el.scrollIntoView({ block: 'center' }));
    if (!await handle.evaluate(el => el.type === 'date')) return replaceField(handle, page.keyboard, value, selector);
    await handle.evaluate((el, text) => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, text); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
    assert.equal(await handle.evaluate(el => el.value), value, 'Displayed field did not retain its value: ' + selector);
  }
  async function labeled(labelText, value, select = false) {
    const handle = await B.controlByLabel(page, labelText, { within: 'dialog[open]' });
    if (select) await handle.select(value); else await handle.type(value);
  }
  async function answer(url, method, action, expected = 201) {
    const pending = page.waitForResponse(r => new URL(r.url()).origin === ORIGIN && new URL(r.url()).pathname === url && r.request().method() === method, { timeout: 45000 });
    const settled = pending.then(response => ({ response }), error => ({ error }));
    await action();
    const { response, error } = await settled;
    assert.ok(!error && response, 'No response from the visible control: ' + method + ' ' + url);
    assert.equal(response.status(), expected, 'Control response differs: ' + url);
    const body = await B.readJson(response);
    const sent = JSON.parse(response.request().postData() || '{}');
    O.responses.push({ kind: 'visible-control', method, route: url, status: response.status(), expectedUpdatedAt: sent.expectedUpdatedAt || null });
    await B.settle(page, 450);
    return { body, sent };
  }
  async function claimCard(reference) {
    const handle = await page.evaluateHandle(S.claimRecord, reference, recipientName);
    assert.ok(handle.asElement(), 'Claim card not displayed: ' + reference);
    return handle.asElement();
  }
  // Wait for layout and hit testing before sending a single native action.
  async function cardButton(card, text, via = 'click') {
    const choices = [];
    for (const button of await card.$$('button')) {
      if (await button.evaluate((el, wanted) => el.innerText.trim() === wanted &&
          el.checkVisibility({ visibilityProperty:true, opacityProperty:true }) && !!el.getClientRects().length, text)) choices.push(button);
    }
    assert.equal(choices.length, 1, 'Missing or duplicate visible button: ' + text);
    const button = choices[0];
    await button.evaluate(el => el.scrollIntoView({ block:'center', inline:'center', behavior:'instant' }));
    const state = await button.evaluateHandle(el => {
      const receipt = { frames:0, activations:0, trusted:0, intended:0, keyboard:0 };
      const track = event => {
        receipt.activations++;
        if (event.isTrusted) receipt.trusted++;
        if (event.composedPath().includes(el)) receipt.intended++;
        if (event.detail === 0) receipt.keyboard++;
      };
      addEventListener('click', track, true);
      return { receipt, close:() => removeEventListener('click', track, true) };
    });
    let point, record;
    try {
      const stable = await page.waitForFunction((el, state) => {
        const r = el.getBoundingClientRect(), x = r.left + r.width/2, y = r.top + r.height/2;
        const hit = el.isConnected && !el.disabled && r.width > 0 && r.height > 0 &&
          el.contains(document.elementFromPoint(x,y)) && el.checkVisibility({ visibilityProperty:true, opacityProperty:true });
        const current = [x,y,r.width,r.height];
        state.receipt.frames = hit && state.previous?.every((v,i) => Math.abs(v-current[i]) < .25)
          ? state.receipt.frames + 1 : 0;
        state.previous = current;
        return state.receipt.frames >= 4 && { x, y };
      }, { timeout:7500, polling:'raf' }, button, state);
      point = await stable.jsonValue();
      if (via === 'Enter') {
        assert.ok(await button.evaluate(el => document.activeElement === el), 'Button did not receive keyboard focus: ' + text);
        await page.keyboard.press('Enter');
      } else {
        assert.equal(via,'click');
        await page.mouse.click(point.x,point.y);
      }
    } finally {
      record = await state.evaluate(s => { s.close(); return s.receipt; });
      await state.dispose();
      O.responses.push({ kind:'visible-action', label:text, via, width:page.viewport().width, ...record });
    }
    assert.deepEqual([record.activations,record.trusted,record.intended,record.keyboard],
      [1,1,1,Number(via==='Enter')], 'Single trusted activation did not reach ' + text);
    return button;
  }
  async function claimText(reference, status, period, category) {
    const card = await claimCard(reference);
    const snapshot = await card.evaluate(S.claimSnapshot);
    const entries = O.synthetic.claims.filter(entry => entry.reference === reference);
    assert.equal(entries.length, 1, 'Wrong source claim count');
    S.validateDisplay(snapshot, { reference, recipient: recipientName, status, period, category, purpose:purposes[category], fy, documentCount:entries[0].documentCount, backupTitle:entries[0].backupTitle, amount: entries[0].amount, paidOn: entries[0].paidOn });
    const { text, buttons, badge } = snapshot;
    O.comparisons.push({ kind: 'claim-display', reference, status, period, category, purpose:purposes[category], text: scrub(text), buttons, badge });
    return text;
  }
  async function ledger(expected) {
    const values = await page.evaluate(() => {
      const section = [...document.querySelectorAll('section')].find(el => [...el.querySelectorAll('h2')].some(h => h.innerText === 'Claims against the fund'));
      if (!section) return null;
      return Object.fromEntries([...section.querySelectorAll('.text-label')].map(el => [el.innerText, el.nextElementSibling?.innerText]));
    });
    S.validateLedger(values, expected);
    O.comparisons.push({ kind: 'ledger', expected, displayed: values });
  }
  async function rule(effective, category, categoryLabel) {
    await click('Write the rule out in full');
    const descriptor = { version: 1, offTheTop: [], reserves: [], categories: [{ id: category, label: categoryLabel, percentOfAllocable: 100, distribution: { kind: 'pooled' } }], basisDefinitions: [] };
    const note = 'Synthetic eligibility change for ' + categoryLabel + '. No ordinance or agency authority is claimed.';
    await fill('#measure-rule', JSON.stringify(descriptor));
    await fill('#measure-rule-effective', effective);
    await fill('#measure-rule-note', note);
    checkRule(await answer(root() + '/allocation-rules', 'POST', () => click('Record this version')), descriptor, effective, note);
    await screen('rule-' + category);
  }
  async function period(name, start, end) {
    await click('Open a period');
    await fill('#period-label', name); await fill('#period-fy', fy);
    await fill('#period-start', start); await fill('#period-end', end);
    const result = await answer(root() + '/periods', 'POST', () => click('Open the period'));
    const id = result.body.period?.id;
    assert.match(id || '', /^[a-f0-9-]{36}$/);
    O.synthetic.periods.push({ id, name, start, end });
    await fill('input[aria-label="Amount received in ' + name + '"]', '1000');
    await fill('input[aria-label="Date received for ' + name + '"]', withBackup && end === '2026-12-31' ? '2026-11-30' : end);
    await fill('input[aria-label="Where the figure for ' + name + ' came from"]', 'Synthetic receipt of 1000 USD. No deposit occurred.');
    const row = await page.evaluateHandle(wanted => [...document.querySelectorAll('tr')].find(el => el.innerText.includes(wanted)), name);
    await answer(root() + '/periods', 'PATCH', () => cardButton(row.asElement(), 'Save'), 200);
    const updatedRow = await page.evaluateHandle(wanted => [...document.querySelectorAll('tr')].find(el => el.innerText.includes(wanted)), name);
    await answer(root() + '/periods/' + id + '/allocate', 'POST', () => cardButton(updatedRow.asElement(), 'Apply the ordinance'), 201);
    return { id, name };
  }
  async function categoryOptions(periodId, expected) {
    await page.select('#claim-period', periodId);
    const actual = await page.$$eval('#claim-category option', options => options.map(el => el.value).filter(Boolean));
    assert.deepEqual(actual, expected, 'Wrong category applicability for the selected period');
    assert.equal(await page.$eval('#claim-category', el => el.value), '', 'Switching period retained a category choice');
    assert.ok((await page.$eval('#claim-category-source', el => el.innerText)).includes('at the start of this period'));
    O.comparisons.push({ kind: 'period-categories', periodId, expected, actual, reset: true });
  }
  async function file(period, category, amount, reference, status = 'submitted') {
    await page.select('#claim-recipient', O.synthetic.recipientId);
    await categoryOptions(period.id, [category]);
    await page.select('#claim-category', category);
    await fill('#claim-amount', String(amount)); await fill('#claim-retention', '10');
    await fill('#claim-reference', reference);
    await fill('#claim-description', withBackup && status === 'draft' ? 'Synthetic draft for the backup check. No work or agency payment occurred.' : 'Synthetic spending record. No work or agency payment occurred. Backup intentionally absent.');
    const result = await answer(root() + '/claims', 'POST', () => click(status === 'draft' ? 'Save as draft' : 'Submit the claim'));
    assert.equal(result.sent.recipientId, O.synthetic.recipientId);
    assert.equal(result.sent.periodId, period.id); assert.equal(result.sent.categoryId, category);
    const record = result.body.claim;
    assert.ok(record?.id && record.updated_at, 'Created claim has no version');
    assert.equal(record.status, status);
    const entry = { id: record.id, reference, period: period.name, category, amount, documentCount:0, updatedAt: record.updated_at };
    O.synthetic.claims.push(entry);
    await claimText(reference, status === 'draft' ? 'Draft' : 'Submitted', period.name, category);
    return entry;
  }
  async function transition(claim, target, status) {
    const [action, confirmation] = {
      submitted:['Submit claim','Confirm submission'], under_review:['Start review','Confirm review'],
      approved:['Approve claim','Confirm approval'], paid:['Mark paid','Confirm payment'], denied:['Deny claim','Confirm denial'],
    }[status];
    const url = root() + '/claims/' + claim.id;
    const writes = [];
    const track = request => {
      const u = new URL(request.url());
      if (u.origin === ORIGIN && u.pathname.startsWith(root() + '/claims') && !['GET','HEAD','OPTIONS'].includes(request.method())) {
        writes.push({ method:request.method(), route:u.pathname });
      }
    };
    page.on('request',track);
    const evidence = { kind:'decision-review', status, openings:[], cancellations:[], writes };
    O.comparisons.push(evidence);
    async function priorFeedbackCleared(card) {
      const state = await card.evaluate(el => ({
        description:el.getAttribute('aria-describedby'),
        oldText:el.textContent.includes('Claim set to '),
        boxes:el.querySelectorAll('[id^="claim-saved-"]').length,
        receipt:el.querySelector('[id^="claim-saved-"]')?.textContent.trim(),
      }));
      S.validateCleared(state);
      return true;
    }
    async function open(via) {
      const card = await claimCard(claim.reference);
      const trigger = await cardButton(card,action,via);
      await page.waitForFunction(el => {
        const region = document.getElementById(el.getAttribute('aria-controls'));
        return el.getAttribute('aria-expanded') === 'true' && region?.getAttribute('role') === 'region' &&
          region.querySelector('[tabindex="-1"]') === document.activeElement;
      }, { timeout:6500 }, trigger);
      const snapshot = await trigger.evaluate(el => {
        const region = document.getElementById(el.getAttribute('aria-controls'));
        const title = document.getElementById(region.getAttribute('aria-labelledby'));
        const summary = document.getElementById(region.getAttribute('aria-describedby'));
        return { heading:title?.innerText, summary:summary?.innerText,
          focused:document.activeElement.contains(title) && document.activeElement.contains(summary),
          scoped:el.closest('article').contains(region) && region.contains(title) && region.contains(summary),
          buttons:[...region.querySelectorAll('button')].filter(b=>b.checkVisibility()).map(b=>b.innerText.trim()) };
      });
      const amounts = claim.amount === 100 ? '$100.00 claimed. $90.00 net.' : '$50.00 claimed. $45.00 net.';
      S.validateReview(snapshot, { action, confirmation, summary:'Claim ' + claim.reference + ' for ' + recipientName + '. ' + amounts + ' ' + purposes[claim.category] + ' · ' + fy + ' · ' + claim.period + '.' });
      assert.deepEqual(writes, [],'Opening a decision changed a claim');
      evidence.openings.push({ width:page.viewport().width, via, focused:snapshot.focused, scoped:snapshot.scoped, action, confirmation,
        purpose:purposes[claim.category], cleared:await priorFeedbackCleared(card) });
      return { card, trigger };
    }
    async function close(review, via) {
      if (via === 'Escape') await page.keyboard.press('Escape');
      else await cardButton(await review.card.$('[role="region"]'), 'Cancel');
      await page.waitForFunction(el => el.getAttribute('aria-expanded') === 'false' &&
          !el.closest('article').querySelector('[role="region"]') && el === document.activeElement,
        { timeout:5000 }, review.trigger);
      assert.deepEqual(writes, [],'Canceling a decision changed a claim');
      evidence.cancellations.push({width:page.viewport().width, via, returned:true, cleared:await priorFeedbackCleared(review.card)});
    }
    try {
      await page.setViewport({width:1440,height:900});
      await close(await open('click'),'Escape');
      await page.setViewport({width:390,height:900});
      await B.settle(page,160);
      const phone = await open('Enter');
      if (status === 'denied') await fill('#deny-reason-' + claim.id, 'Abandoned reason');
      if (status === 'paid') await fill('#payment-ref-' + claim.id, 'Abandoned reference');
      await close(phone,'Cancel');
      const {card} = await open('Enter');
      const region = await card.$('[role="region"]');
      if (status === 'denied' || status === 'paid') {
        const disabled = await region.$$eval('button', (buttons, name) => buttons.find(el => el.innerText.trim() === name)?.disabled,confirmation);
        assert.equal(disabled,true,'Missing reason or payment day must prevent confirmation');
        const abandoned = (status === 'denied' ? '#deny-reason-' : '#payment-ref-') + claim.id;
        assert.equal(await region.$eval(abandoned, el=>el.value),'','Canceled field retained');
      }
      if (status === 'denied') await fill('#deny-reason-' + claim.id, 'Synthetic denial: this expense lacks the requested supporting record.');
      if (status === 'paid') {
        assert.match(claim.submittedOn || '', /^\d{4}-\d{2}-\d{2}$/);
        await fill('#paid-on-' + claim.id, claim.submittedOn);
        await fill('#payment-ref-' + claim.id, 'SYNTHETIC-NO-DISBURSEMENT');
      }
      if (['under_review', 'approved', 'paid', 'denied'].includes(status)) await fill('#decision-note-' + claim.id, 'Private synthetic exercise. No public decision or payment.');
      await screen('decision-' + claim.reference + '-' + status);
      const width = ['submitted','paid','denied'].includes(status) ? 390 : 1440;
      await page.setViewport({ width,height:900 });
      await B.settle(page,350);
      // Walk the real Tab sequence from the summary, including native date subfields.
      const summary = await region.$('[tabindex="-1"]');
      await summary.focus();
      assert.ok(await summary.evaluate(el=>document.activeElement===el));
      let reached = false;
      evidence.tabStops = [];
      for (let step = 0; step < 16; step++) {
        await page.keyboard.press('Tab');
        const stop = await region.evaluate((el, name) => {
          const current = document.activeElement;
          return { inside:el.contains(current), tag:current.tagName, final:current.tagName==='BUTTON' && current.innerText.trim()===name };
        }, confirmation);
        evidence.tabStops.push(stop);
        assert.ok(stop.inside,'Tab left the decision before confirmation');
        if (stop.final) { reached = true; break; }
      }
      assert.ok(reached,'Could not reach the final confirmation by Tab');
      assert.deepEqual(writes, [],'A write occurred before explicit confirmation');
      const result = await answer(url, 'PATCH', () => cardButton(region, confirmation, 'Enter'), 200);
      assert.deepEqual(writes,[{ method:'PATCH',route:url }],'Decision write missing, duplicated or directed at another claim');
      S.validateDecisionRequest(result.sent,{ status,updatedAt:claim.updatedAt });
      assert.equal(result.body.claim?.id, claim.id); assert.equal(result.body.claim?.status, status);
      assert.ok(result.body.claim.updated_at && result.body.claim.updated_at !== claim.updatedAt, 'Decision did not advance the record version');
      claim.updatedAt = result.body.claim.updated_at;
      if (status === 'submitted') {
        claim.submittedOn = result.body.claim.submitted_on;
        assert.match(claim.submittedOn || '', /^\d{4}-\d{2}-\d{2}$/);
      }
      if (status === 'paid') {
        assert.equal(result.sent.paidOn, claim.submittedOn, 'Payment entry differs from the chosen day');
        assert.equal(result.body.claim.paid_on, claim.submittedOn, 'Stored payment day differs');
        claim.paidOn = claim.submittedOn;
      }
      // The saved message can arrive before the refreshed record. Wait for the badge on the original article.
      await page.waitForFunction((el,wanted) => el.isConnected &&
        el.querySelector('[data-slot="badge"][data-tone]')?.innerText.trim() === wanted &&
        !el.querySelector('[id^="claim-confirmation-"][role="region"]'), { timeout:10000 },card,target);
      await claimText(claim.reference,target,claim.period,claim.category);
      async function savedState() {
        return (await claimCard(claim.reference)).evaluate((el,original,feedbackId,name,wanted) => {
          const box = document.getElementById(feedbackId);
          const messages = box?.querySelectorAll('[role="status"]') || [];
          const message = messages[0];
          return {
            tag:document.activeElement.tagName, sameClaim:el === original && el === document.activeElement,
            named:el.getAttribute('aria-label') === name, scoped:el.contains(box) &&
              el.getAttribute('aria-describedby') === feedbackId && document.querySelectorAll('[id="' + feedbackId + '"]').length === 1,
            visible:Boolean(message?.checkVisibility({visibilityProperty:true,opacityProperty:true}) &&
              !message.closest('[hidden],[inert],[aria-hidden="true"]') && message.getClientRects().length),
            feedback:messages.length === 1 && message.innerText.trim() === 'Claim set to ' + wanted + '.',
            badge:el.querySelector('[data-slot="badge"][data-tone]')?.innerText.trim(),
          };
        },card,'claim-saved-' + claim.id,'Claim ' + claim.reference + ' for ' + recipientName,target);
      }
      const refreshed = await savedState();
      await B.settle(page,400);
      const retained = await savedState();
      evidence.after = { ...retained, stable:JSON.stringify(refreshed) === JSON.stringify(retained) };
      assert.deepEqual(evidence.after, { tag:'ARTICLE', sameClaim:true, named:true, scoped:true, visible:true,
        feedback:true, badge:target, stable:true }, 'Saved claim lost focus, identity, status or feedback');
      evidence.confirmedWidth = width;
      await page.setViewport({width:1440,height:1000});
    } catch (error) {
      const width = page.viewport().width;
      if ([390,1440].includes(width)) await page.screenshot({path:path.join(out,'screens','stopped-' + status.replaceAll('_','-') + '-' + width + '-normal.png')}).catch(()=>{});
      throw error;
    } finally {
      page.off('request',track);
    }
  }

  await step('program-visible-create', async () => {
    await go('/programs'); await click('New program');
    await requireProgramDialog(page);
    await labeled('Name', title); await labeled('Which funding cycle?', fy);
    await click('Next', 'dialog[open]'); await labeled('Program type', 'local_measure', true);
    await click('Next', 'dialog[open]'); await click('Next', 'dialog[open]');
    await screen('program-guided-review', page, 'dialog[open]');
    const result = await answer('/api/programs', 'POST', () => click('Create the program', 'dialog[open]'));
    assert.equal(result.sent.programType, 'local_measure');
    O.synthetic.programId = result.body.programId;
    assert.match(O.synthetic.programId || '', /^[a-f0-9-]{36}$/);
    await page.waitForFunction(id => location.pathname === '/programs/' + id, {}, O.synthetic.programId);
    await B.settle(page); await screen('program-detail'); await go(route());
  });
  await step('fund-visible-setup', async () => {
    await page.select('#measure-cadence', 'semiannual'); await fill('#measure-currency', 'USD');
    await fill('#measure-ordinance', 'SYNTHETIC exercise, no adopted ordinance');
    await fill('#measure-effective', '2026-01-01');
    const result = await answer('/api/measures', 'POST', () => click('Set up the fund'));
    O.synthetic.measureId = result.body.measure?.id;
    assert.match(O.synthetic.measureId || '', /^[a-f0-9-]{36}$/);
    await rule('2026-01-01', 'old_streets', 'Synthetic prior streets');
    await page.setViewport({ width: 390, height: 900 });
    await B.settle(page, 300);
    O.keyboardTables = [];
    for (const id of ['measure-receipts', 'measure-apportionment', 'measure-moe']) {
      const region = await page.waitForSelector('[role="region"][aria-labelledby="' + id + '"]', { visible: true });
      const before = await region.evaluate(el => {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        return { name: document.getElementById(el.getAttribute('aria-labelledby'))?.innerText.trim(),
          tabIndex: el.tabIndex, width: el.clientWidth, scrollWidth: el.scrollWidth, left: el.scrollLeft };
      });
      await region.focus();
      assert.ok(await region.evaluate(el => document.activeElement === el), 'Region cannot take focus');
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction((el, left) => el.scrollLeft > left, { timeout: 5000 }, region, before.left);
      const after = await region.evaluate(el => el.scrollLeft);
      await region.evaluate(el => el.scrollTo({ left: 0, behavior: 'instant' }));
      O.keyboardTables.push({ id, ...before, after });
    }
    S.validateTables(O.keyboardTables);
    await page.setViewport({ width: 1440, height: 1000 });
    await B.settle(page, 300);
    await rule('2026-07-01', 'new_access', 'Synthetic later access');
    await fill('#recipient-name', recipientName);
    await page.select('#recipient-kind', 'municipality');
    const recipient = await answer(root() + '/recipients', 'POST', () => click('Add recipient'));
    S.validateCreatedRecipient(recipient.sent, recipient.body.recipient, { name: recipientName, measureId: O.synthetic.measureId });
    O.synthetic.recipientId = recipient.body.recipient?.id;
    assert.match(O.synthetic.recipientId || '', /^[a-f0-9-]{36}$/);
  });
  let early, later, paid, denied, backupCtx;
  await step('periods-visible-create-and-allocate', async () => {
    early = await period('Synthetic first half', '2026-01-01', '2026-06-30');
    later = await period('Synthetic second half', '2026-07-01', '2026-12-31');
    await screen('periods-and-receipts');
    await ledger({ asked: 0, paid: 0, waiting: 0, remaining: 2000 });
  });
  await step('period-category-switch', async () => {
    await categoryOptions(early.id, ['old_streets']); await page.select('#claim-category', 'old_streets');
    await categoryOptions(later.id, ['new_access']); await screen('later-period-categories');
    await page.select('#claim-category', 'new_access'); await categoryOptions(early.id, ['old_streets']);
    await screen('earlier-period-categories');
  });
  await step('draft-visible-file-and-submit', async () => {
    paid = await file(early, 'old_streets', 100, 'PRIOR-' + label, 'draft');
    if (withBackup) await step('draft-backup-create-link-cycle-stale-refusal', async () => {
      await screen('draft-before-backup');
      backupCtx = { origin:ORIGIN, page, B, claim:paid, workspaceId:ids.workspaceId, measureId:O.synthetic.measureId,
        recipientName, documentTitle:'Synthetic backup ' + label,
        documentBody:'Synthetic backup only. No agency, work, expense or disbursement is represented.',
        measurePath:route(), go, screen, openGuardedTab:ctx.openGuardedTab };
      const draft = await backup.attachDraftBackup(backupCtx);
      O.backup = { draft };
      paid.documentCount = draft.documentCount;
      paid.backupTitle = draft.title;
      await claimText(paid.reference,'Draft',early.name,'old_streets');
    });
    await ledger({ asked: 0, paid: 0, waiting: 0, remaining: 2000 }); await screen('draft-claim');
    await transition(paid, 'Submitted', 'submitted');
    if (withBackup) await step('submitted-backup-reload-locked', async () => {
      O.backup.submitted = await backup.verifySubmittedBackup(backupCtx,O.backup.draft);
      await screen('submitted-backup');
    });
    await ledger({ asked: 100, paid: 0, waiting: 90, remaining: 1900 });
  });
  await step('later-visible-file', async () => {
    denied = await file(later, 'new_access', 50, 'LATER-' + label);
    await ledger({ asked: 150, paid: 0, waiting: 135, remaining: 1850 }); await screen('submitted-claims');
  });
  await step('review-approve-pay-visible', async () => {
    await transition(paid, 'Under review', 'under_review');
    await transition(paid, 'Approved', 'approved');
    await ledger({ asked: 150, paid: 0, waiting: 135, remaining: 1850 });
    await transition(paid, 'Paid', 'paid');
    if (withBackup) await step('paid-backup-reload-locked', async () => {
      O.backup.paid = await backup.verifySubmittedBackup(backupCtx,O.backup.draft,'paid');
      await screen('paid-backup');
    });
    await ledger({ asked: 150, paid: 90, waiting: 45, remaining: 1850 });
  });
  await step('deny-visible', async () => {
    await transition(denied, 'Denied', 'denied');
    await claimText(paid.reference, 'Paid', early.name, 'old_streets');
    await claimText(denied.reference, 'Denied', later.name, 'new_access');
    await ledger({ asked: 100, paid: 90, waiting: 0, remaining: 1900 }); await screen('final-ledger');
  });
  await step('statement-visible-open-and-retain', async () => {
    await page.select('select[aria-label="Fiscal year for the annual statement"]', fy);
    const selector = 'a[href^="' + root() + '/statement?"]';
    const link = await page.waitForSelector(selector, { visible: true });
    const href = await link.evaluate(el => el.href);
    assert.equal(href, ORIGIN + root() + '/statement?fiscalYearLabel=' + encodeURIComponent(fy));
    // The noopener tab may have finished its first GET before Puppeteer attaches listeners.
    // Inspect that navigation, then retain a fresh response from the very same tab.
    const context = page.browserContext();
    const prior = new Set(context.targets());
    const [target] = await Promise.all([
      context.waitForTarget(t => !prior.has(t) && t.type() === 'page' && t.url() === href, { timeout: 45000 }),
      (async () => {
        await link.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        assert.equal(await link.evaluate(el => el.target), '_blank');
        await link.focus(); await page.keyboard.press('Enter');
      })(),
    ]);
    const popup = await target.page();
    assert.ok(popup && popup !== page && popup.browserContext() === context);
    try {
      await popup.waitForFunction(() => document.readyState === 'complete' && document.body);
      const first = await popup.evaluate(() => {
        const [nav] = performance.getEntriesByType('navigation');
        return { href: location.href, status: nav.responseStatus, redirects: nav.redirectCount, mime: document.contentType,
          bytes: nav.decodedBodySize, text: document.body.innerText, html: document.documentElement.outerHTML };
      });
      S.validateStatement(first.html, { title, fiscalYear: fy });
      if (withBackup) for (const value of [paid.backupTitle, O.backup.draft.documentId, O.backup.draft.linkId,
        backupCtx.documentBody, 'SYNTHETIC-NO-DISBURSEMENT', 'Synthetic denial: this expense lacks the requested supporting record.'])
        assert.ok(!first.html.includes(value),'Private claim detail appeared in the annual statement');
      assert.equal(scrub(first.html), first.html, 'First statement contains scrubbed secret material');
      const initial = Buffer.from(first.html, 'utf8');
      const firstDom = { file: 'artifacts/first-open-dom.html', bytes: initial.length,
        sha256: crypto.createHash('sha256').update(initial).digest('hex') };
      fs.writeFileSync(path.join(out, firstDom.file), initial, { flag: 'wx' });
      const readPurposes = () => popup.evaluate(() => {
        const tables = [...document.querySelectorAll('table')].filter(table =>
          table.tHead?.rows[0]?.cells[0]?.textContent?.trim() === 'Purpose');
        if (tables.length !== 1) throw new Error('Missing or duplicate purpose table');
        return [...tables[0].tBodies[0].rows].map(row => {
          const heading = row.cells[0], period = heading.querySelector('.period');
          const values = [...row.querySelectorAll('td > .value')];
          const parts = [heading, period, ...values];
          if (row.cells.length !== 4 || values.length !== 3 || parts.some(el =>
              !el?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || !el.getBoundingClientRect().width)) {
            throw new Error('Incomplete or hidden statement purpose');
          }
          const name = [...heading.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join(' ');
          return [period.innerText, name, ...values.map(el => el.innerText)];
        });
      });
      const readPayment = () => popup.evaluate(() => {
        const tables = [...document.querySelectorAll('table')].filter(el =>
          el.tHead?.rows[0]?.cells[1]?.textContent?.trim() === 'Asked for');
        if (tables.length !== 1 || tables[0].tBodies[0].rows.length !== 1) throw Error('Expected one recipient');
        const row = tables[0].tBodies[0].rows[0];
        const entries = [...row.querySelectorAll('td > .value')];
        if (entries.length !== 3 || entries.some(el => !el.checkVisibility({visibilityProperty:true, opacityProperty:true}))) {
          throw Error('Incomplete or hidden payment figures');
        }
        return entries.map(el => el.innerText);
      });
      const payment = await readPayment();
      const checkPayment = values => {
        const [asked, paid, status] = values.map(S.normalize);
        assert.deepEqual(asked.match(/USD [0-9.,]+/g), ['USD 100.00'], 'Gross request');
        assert.deepEqual(paid.match(/USD [0-9.,]+/g), ['USD 90.00', 'USD 10.00'], 'Paid amount and retention');
        assert.match(paid, /USD 10[.]00 recorded as held back on 1 paid claim[.]/, 'Recorded holdback');
        assert.match(status, /No claims waiting on a decision or payment[.]/);
        assert.match(status, /1 not counted/);
        assert.doesNotMatch(status, /USD|Nothing outstanding/);
      };
      checkPayment(payment);
      checkPayment(payment.map(text => '  ' + text));
      assert.throws(() => checkPayment(payment.map(text => text.replace('10.00','10.01'))), /Paid amount and retention/);
      assert.throws(() => checkPayment([payment[0], payment[1], 'Nothing outstanding']), /No claims waiting/);
      const openedPurposes = await readPurposes();
      S.validatePurposeRows(openedPurposes);
      const response = await popup.reload({ waitUntil: 'load', timeout: 45000 });
      assert.ok(response && response.url() === href && response.request().method() === 'GET' && !response.request().redirectChain().length);
      assert.equal(response.status(), 200); assert.match(response.headers()['content-type'] || '', /text\/html/i);
      assert.equal(response.headers()['content-disposition'], 'inline; filename="annual-statement-synthetic-fy-2026.html"');
      assert.match(response.headers()['cache-control'] || '', /\bprivate\b.*\bno-store\b/);
      const bytes = await response.buffer();
      const after = await popup.$eval('body', el => el.innerText);
      const reloaded = await popup.evaluate(() => document.documentElement.outerHTML);
      S.validateOpened(first, { href, text: after, bytes: bytes.length, html: reloaded });
      O.responses.push({ kind: 'statement-in-new-tab', firstStatus: first.status, bytes: first.bytes, sameDisplayedTextAfterReload: true });
      const html = bytes.toString('utf8'); S.validateStatement(html, { title, fiscalYear: fy });
      assert.equal(scrub(html), html, 'Statement contains scrubbed secret material');
      fs.writeFileSync(path.join(out, 'artifacts/annual-statement.html'), bytes, { flag: 'wx' });
      await popup.waitForSelector('body'); await screen('actual-annual-statement', popup, 'body');
      const text = await popup.$eval('body', el => el.innerText);
      assert.ok(text.includes(title) && text.includes(fy));
      const figures = await popup.evaluate(() => [...document.querySelectorAll('section > h2 + .figure')].filter(el =>
        el.checkVisibility({ visibilityProperty: true }) && el.previousElementSibling.checkVisibility({ visibilityProperty: true })
      ).map(el => [el.previousElementSibling.innerText, el.innerText]));
      S.validateFigures(figures);
      const reloadedPayment = await readPayment();
      checkPayment(reloadedPayment);
      assert.deepEqual(reloadedPayment.map(S.normalize), payment.map(S.normalize), 'Payment notes changed on reload');
      O.comparisons.push({ kind: 'recipient-payment', cells: reloadedPayment.map(S.normalize) });
      const retainedPurposes = await readPurposes();
      S.validatePurposeRows(retainedPurposes);
      assert.deepEqual(retainedPurposes, openedPurposes, 'Purpose rows changed on reload');
      O.comparisons.push({ kind: 'two-purpose-amounts', rows: retainedPurposes });
      assert.ok(text.includes('not an audited financial statement'), 'Statement omitted its audit caveat');
      O.comparisons.push({ kind: 'actual-statement-figures', figures });
      fs.writeFileSync(path.join(out, 'artifacts/annual-statement.txt'), scrub(text), { flag: 'wx' });
      O.artifacts.push({ file: 'artifacts/annual-statement.html', firstDom, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, via: 'Existing link in a new tab. First DOM preserved separately. Exact reload response with matching size, DOM and displayed text.', mediaType: response.headers()['content-type'], text: scrub(text) });
    } finally { await popup.close(); }
  });
  await step('phone-visible-navigation', async () => {
    await page.setViewport({ width: 390, height: 900 });
    await go('/programs/' + O.synthetic.programId); await go('/programs'); await go('/programs/' + O.synthetic.programId); await go(route());
    await ledger({ asked: 100, paid: 90, waiting: 0, remaining: 1900 });
    await claimText(paid.reference, 'Paid', early.name, 'old_streets');
    await claimText(denied.reference, 'Denied', later.name, 'new_access');
    // Use the actual category control row. Before the wrap fix the main panel
    // measured 432 px after returning from the project on a 390 px phone.
    const rowCheck = await page.evaluate(() => {
      const main = document.querySelector('main');
      const panel = document.querySelector('[role="group"][aria-label="Category 1"]');
      const remove = [...panel.querySelectorAll('button')].find(el => el.innerText === 'Remove category');
      const row = remove.parentElement;
      const before = row.getAttribute('style');
      const measure = () => {
        const bounds = panel.getBoundingClientRect();
        const buttons = [...row.querySelectorAll('button')].map(el => {
          const rect = el.getBoundingClientRect();
          return { label: el.innerText, inside: rect.width > 0 && rect.height > 0 &&
            rect.left >= bounds.left && rect.right <= bounds.right && rect.left >= 0 && rect.right <= innerWidth &&
            el.checkVisibility({ visibilityProperty: true }) };
        });
        return { buttons, width: main.clientWidth, scroll: main.scrollWidth };
      };
      const normal = measure();
      let harmless, broken;
      try {
        row.style.setProperty('outline-offset', '2px');
        harmless = measure();
        row.style.setProperty('flex-wrap', 'nowrap');
        broken = measure();
      } finally {
        if (before === null) row.removeAttribute('style');
        else row.setAttribute('style', before);
      }
      return { normal, harmless, broken, restored: measure() };
    });
    const fits = row => row.width === 390 && row.scroll <= row.width + 1 &&
      row.buttons.length === 3 && row.buttons.every(button => button.inside);
    assert.deepEqual(rowCheck.normal.buttons.map(b => b.label), ['Move up', 'Move down', 'Remove category']);
    assert.ok(fits(rowCheck.normal), 'Category actions leave the phone panel');
    assert.deepEqual(rowCheck.normal, rowCheck.harmless, 'Outline changed category geometry');
    assert.ok(!fits(rowCheck.broken), 'Phone check missed an unwrapped row');
    assert.deepEqual(rowCheck.normal, rowCheck.restored, 'Category geometry not restored');
    O.comparisons.push({ kind: 'phone-category-actions', ...rowCheck });
    assert.equal(await page.$('[role="group"][aria-label="Categories missing from this version"]'), null, 'No proposed amendment on return');
    // Recheck the received-amount header in view where the full-page scan
    // could not establish its contrast at the edge of the scrollable table.
    await page.evaluate(axeSource);
    const { measureNode } = require('../report/contrast-check.cjs');
    const sharp = require(require.resolve('sharp', { paths:[path.resolve(__dirname,'../../application/openplan')] }));
    for (const label of ['Received', 'Adopted forecast']) {
      const check = await page.evaluate(async label => {
        const region = document.querySelector('[aria-labelledby="measure-receipts"]');
        const headers = [...region.querySelectorAll('th')].filter(el => el.innerText === label);
        if (headers.length !== 1) throw new Error('Missing receipt column');
        const header = headers[0], style = header.getAttribute('style');
        const before = [region.scrollLeft, document.querySelector('main').scrollTop];
        const restore = () => style === null ? header.removeAttribute('style') : header.setAttribute('style', style);
        async function inspect() {
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const box = header.getBoundingClientRect(), panel = region.getBoundingClientRect();
          const visible = header.checkVisibility({visibilityProperty:true, opacityProperty:true}) &&
            box.width > 0 && box.left >= panel.left && box.right <= panel.right &&
            header.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
          const result = await window.axe.run(header, { runOnly: { type: 'rule', values: ['color-contrast'] } });
          return { visible, passes: result.passes.filter(r => r.id==='color-contrast').reduce((n,r) => n+r.nodes.length,0),
            violations: result.violations.length, incomplete: result.incomplete.length };
        }
        try {
          header.scrollIntoView({ block:'center', inline:'center', behavior:'instant' });
          const normal = await inspect();
          header.style.setProperty('outline-offset', '1px');
          const harmless = await inspect();
          header.style.setProperty('color', '#dddddd', 'important');
          header.style.setProperty('background-color', '#ffffff', 'important');
          const broken = await inspect();
          restore();
          return { normal, harmless, broken, restored: await inspect() };
        } finally {
          restore();
          region.scrollTo({ left: before[0], behavior: 'instant' });
          document.querySelector('main').scrollTo({ top:before[1], behavior: 'instant' });
        }
      }, label);
      const header = await page.evaluateHandle(label => [...document.querySelectorAll('[aria-labelledby="measure-receipts"] th')].find(el=>el.innerText===label), label);
      try {
        const paint = await measureNode(page, header, sharp);
        O.comparisons.push({ kind:'receipt-header-contrast', label, ...check, paint });
      } finally { await header.dispose(); }
      const clear = item => item.visible && item.passes > 0 && !item.violations && !item.incomplete;
      assert.ok(clear(check.normal) && clear(check.harmless) && clear(check.restored), 'Inspect ' + label + ' contrast');
      assert.ok(check.broken.visible && check.broken.violations === 1 && !check.broken.incomplete, 'Missed bad contrast for ' + label);
    }
    await screen('phone-navigation-return');
  });
}
module.exports = { recipient, replaceField, checkRule };
