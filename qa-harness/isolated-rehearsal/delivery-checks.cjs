'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { verify, compileJourney, inspectRows } = require('./follow.cjs');
const { readDisclosure, sourceNavigation } = require('./report/report-steps.cjs');
const origin = 'http://localhost:3590';
const root = process.cwd();
const file = path.join(root, 'qa-harness/award-job-journey.js');
const local = createRequire(path.join(root, 'openplan/package.json'));
const { JSDOM } = local('jsdom');
const source = fs.readFileSync(file, 'utf8');
assert.equal(typeof compileJourney(source, file), 'function');
assert.throws(() => compileJourney(source + ' ', file), /Unexpected award journey/);
const counts = { ordinary: 0, harmless: 0, faults: 0 };

function markup(html, surface) {
  const { window } = new JSDOM(html, { url: origin });
  try {
    // A layout-free fixture exercises extraction only. Chrome must check actual visibility.
    const proto = window.HTMLElement.prototype;
    Object.defineProperty(proto, 'innerText', { get() { return this.textContent; } });
    proto.getClientRects = function () { return this.hidden ? [] : [1]; };
    proto.checkVisibility = function () { return !this.hidden; };
    global.document = window.document;
    return surface === 'source' ? sourceNavigation() : inspectRows(surface);
  } finally { delete global.document; window.close(); }
}
for (const point of ['open', 'closed']) {
  const open = point === 'open';
  const requests = ['INV-1','INV-2','INV-2A'].map((number, i) => ({ number,
    invoiceId: 'aaaaaaaa-1000-4000-8000-00000000000' + i, history: [{ status: ['paid','rejected',open ? 'submitted' : 'paid'][i] }] }));
  const probeId = 'aaaaaaaa-1000-4000-8000-000000000003';
  const stored = [...requests, { number: 'PROBE-OVER-CEILING', invoiceId: probeId }];
  const id = i => 'invoice-record-' + stored[i].invoiceId;
  const history = stored.map((r, i) => '<li id="' + id(i) + '"><p>Record</p><p>' + r.number + '</p></li>');
  const row = i => '<li><div><p>' + stored[i].number + '</p></div><a href="/invoicing#' + id(i) + '">Review</a></li>';
  const grant = i => '<div id="' + id(i) + '"><h3>' + stored[i].number + '</h3></div>';
  for (const surface of ['grants-awards', 'invoices-register']) {
    const render = (list, cards = history) => surface === 'grants-awards'
      ? '<article id="grants-reimbursement-triage"><span>' + (open ? '2 active follow-ups' : '1 active follow-ups') + '</span> ' +
          (list.length ? list.map(grant).join('') : '<div>No reimbursement triage items right now</div>') + '</article>'
      : (list.length ? '<div><div><div><p>Priority cleanup queue</p></div></div><ul>' + list.map(row).join('') + '</ul></div>' : '') +
          '<ul>' + cards.join('') + '</ul>';
    const check = html => verify(point, surface, requests, markup(html, surface), probeId);
    const list = open ? [2,3] : [3];
    check(render(list)); counts.ordinary++;
    check('\n<!-- harmless -->\n' + render(list.slice().reverse(), history.slice().reverse())); counts.harmless++;
    for (const wrong of [[...list,0], [...list,1], [0,1,2,3], [2,2,3], open ? [3] : [2,3], open ? [2] : []]) {
      assert.throws(() => check(render(wrong)), /Wrong requests/); counts.faults++;
    }
    if (open) {
      assert.throws(() => check(render(list).replace(id(2), id(0))), /Wrong requests/); counts.faults++;
    }
    if (surface === 'invoices-register') {
      assert.throws(() => check(render(list, history.slice(0,2))), /history/); counts.faults++;
    } else {
      const words = open ? '2 active follow-ups' : '1 active follow-ups';
      assert.throws(() => check(render(list).replace(words, 'Unknown')), /Grants/); counts.faults++;
    }
  }
}
const sourceLinks = '<nav aria-label="Source code and license"><a href="https://github.com/nfredmond/openplan">Source repository</a><a href="https://github.com/nfredmond/openplan/blob/main/LICENSE">Apache-2.0 license text</a></nav>';
const checkLinks = html => markup(html, 'source');
assert.equal(checkLinks(sourceLinks).length, 2); counts.ordinary++;
assert.deepEqual(checkLinks('<!-- Comment -->' + sourceLinks), checkLinks(sourceLinks)); counts.harmless++;
for (const broken of [
  sourceLinks.replaceAll('nav', 'div'), sourceLinks.replace('license"', 'licenses"'), sourceLinks + sourceLinks,
  sourceLinks.replace('<nav','<nav hidden'), sourceLinks.replace('<a','<a aria-hidden="true"'),
  sourceLinks.replace('<a','<a tabindex="-1"'), sourceLinks.replace('/LICENSE','/MISSING'),
  sourceLinks.replace('Source repository','Source'), sourceLinks.replace('<nav','<nav role="presentation"'),
]) {
  assert.throws(() => checkLinks(broken), /source navigation|source links/); counts.faults++;
}
const example = 'Nevada County screening run on 2026-03-24 had a maximum absolute percent error of 237.62%, the largest in the published examples. The comparison used modeled traffic volumes from the AequilibraE screening runtime and Caltrans 2023 priority counts (five-station subset). The run remains “internal prototype only”. This sample sets no error bound for another run.';
const cases = {
  landing: 'A screening result can guide a closer look. It cannot establish a forecast, an engineering design or a CEQA determination. Coverage varies by source and place. Missing data do not mean that no crashes, trips or other events occurred.',
  legal: example + ' OpenPlan has not established nationwide accuracy for AequilibraE or ActivitySim. Agreement between the two models does not establish accuracy.',
  help: example,
};
for (const [surface, raw] of Object.entries(cases)) {
  const observed = readDisclosure(surface, raw);
  assert.equal(observed.length, { landing: 4, legal: 7, help: 5 }[surface]); counts.ordinary++;
  assert.deepEqual(readDisclosure(surface, raw.replaceAll(' ', '\n  ')), observed); counts.harmless++;
  for (const phrase of observed) {
    assert.throws(() => readDisclosure(surface, raw.replace(phrase, '')), /Missing visible/); counts.faults++;
  }
}
assert.deepEqual(counts, { ordinary: 8, harmless: 8, faults: 55 });
console.log('Queue and disclosure fixtures ' + JSON.stringify(counts));
