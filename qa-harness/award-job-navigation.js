// Award-only navigation. Other journeys keep their existing browser helpers.
const fs = require('fs');
const path = require('path');
const lib = require('./award-job-journey-lib');
const first = require('./first-job-journey-lib');

/** Follow a rendered link with Puppeteer's pointer, never a scripted redirect.
 * Offscreen links may be scrolled into view; hidden and inert links cannot win. */
async function clickAwardLink(page, matches, selector = 'a[href]') {
  for (const link of await page.$$(selector)) {
    const info = await link.evaluate((el) => ({ href: el.href,
      visible: el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        && el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0
        && !el.closest('[inert], [aria-hidden="true"]') && el.getAttribute('aria-disabled') !== 'true',
      target: el.getAttribute('target'), download: el.hasAttribute('download') }));
    if (!info.visible || info.download || info.target && info.target !== '_self' || !matches(info.href)) continue;
    await link.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center' }));
    await link.click();
    return true;
  }
  return false;
}

/** Read identities from the rendered record containers, not from page-wide text. */
function awardNavigationIdentity({ award, requests, readyFor }) {
  const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el) => el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    && el.getClientRects().length > 0 && !el.closest('[inert], [aria-hidden="true"]');
  const selected = [...document.querySelectorAll('a[aria-current="page"]')].filter(visible);
  const selectedTab = selected.find((el) => el.hasAttribute('data-page-tab'))?.getAttribute('data-page-tab')
    ?? selected.find((el) => el.closest('nav[aria-label="Invoicing direction"]') && new URL(el.href).searchParams.get('direction') !== 'receivables')?.textContent;
  const row = award && document.getElementById(`award-stack-${award.projectId}`);
  const grantsAward = row && [...row.querySelectorAll('a[href]')].find((el) => visible(el)
    && new URL(el.href).pathname === '/grants/award-conditions'
    && new URL(el.href).searchParams.get('awardId') === award.awardId && norm(el.innerText) === norm(`Conditions: ${award.title}`));
  const fundingRows = award ? [...document.querySelectorAll('.module-record-row')].filter((el) => visible(el)
    && [...el.querySelectorAll('p, h3, h4')].some((heading) => norm(heading.innerText) === norm(award.title))
    && /Claim progress/.test(el.innerText)
    && [...el.querySelectorAll('a[href]')].some((link) => visible(link) && new URL(link.href).pathname === '/grants/award-conditions'
      && new URL(link.href).searchParams.get('awardId') === award.awardId)) : [];
  const identity = {
    selectedTab: selectedTab === 'Funder reimbursements' ? 'reimbursement' : selectedTab,
    projectName: [...document.querySelectorAll('h1')].filter(visible).map((el) => el.innerText).join(' '),
    awardMatches: location.pathname === '/grants' ? (visible(row) && grantsAward ? 1 : 0) : fundingRows.length,
    awardId: grantsAward ? award.awardId : null,
    requests: requests.flatMap((request) => {
      const el = document.getElementById(`invoice-record-${request.invoiceId}`);
      const number = el?.querySelector('p.font-semibold, p.text-sm.font-semibold')?.innerText;
      return visible(el) ? [{ id: el.id.slice('invoice-record-'.length), number: norm(number) }] : [];
    }),
  };
  if (!readyFor) return identity;
  if (readyFor.tab && identity.selectedTab !== readyFor.tab) return false;
  if (readyFor.project && !identity.projectName) return false;
  if (readyFor.award && identity.awardMatches === 0) return false;
  if (readyFor.invoices && identity.requests.length !== requests.length) return false;
  return true;
}

async function readAwardNavigationIdentity(page, state) {
  return page.evaluate(awardNavigationIdentity, { award: state.award ?? null, requests: state.requests });
}

/** Every owner route is reached through existing links, including phone More.
 * A missing link stops the journey. No address-bar or history fallback exists. */
function createAwardNavigator({ page, origin, ids, state, B, observations }) {
  const parse = (route) => lib.awardNavigationTarget(route, origin, ids.projectId, state.requests.map((request) => request.invoiceId));
  const safeMatch = (predicate) => (href) => {
    try { return predicate(parse(href)); } catch { return false; }
  };
  async function follow(predicate, wanted, { menu = false, selector = 'a[href]' } = {}) {
    let clicked = await clickAwardLink(page, safeMatch(predicate), selector);
    if (!clicked && menu) {
      const more = await page.$('button.op-cart-rail__more');
      if (more && await more.evaluate((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.disabled)) {
        await more.click();
        await page.waitForSelector('dialog[open][aria-labelledby="nav-sheet-title"]', { visible: true });
        clicked = await clickAwardLink(page, safeMatch(predicate), 'dialog[open][aria-labelledby="nav-sheet-title"] a[href]');
      }
    }
    if (!clicked) throw new Error('No visible existing link reaches the requested award screen.');
    await page.waitForFunction((target) => {
      const actual = new URL(location.href);
      const expected = new URL(target);
      return actual.origin === expected.origin && actual.pathname === expected.pathname
        && [...expected.searchParams].every(([key, value]) => actual.searchParams.get(key) === value);
    }, { timeout: 60000 }, wanted.href);
    await B.settle(page, 300);
  }
  async function go(route) {
    const wanted = parse(route);
    const current = parse(page.url());
    if (current.pathname === '/invoicing' && current.searchParams.has('resubmit')) {
      // Resubmit is an existing record link. Leave its prefilled composer by
      // following the register's plain navigation link, never erasing history.
      await follow((url) => url.pathname === '/invoicing' && !url.search, new URL('/invoicing', origin), { menu: true });
    }
    if (wanted.pathname === '/grants' && (current.pathname !== '/grants'
        || current.searchParams.get('focusProjectId') !== ids.projectId)) {
      // The project's existing crosslink carries its identity into Grants.
      await go(`/projects/${ids.projectId}?tab=overview`);
      const entry = new URL(`/grants?focusProjectId=${ids.projectId}`, origin);
      await follow((url) => url.pathname === '/grants' && url.searchParams.get('focusProjectId') === ids.projectId, entry);
    } else if (current.pathname !== wanted.pathname) {
      if (wanted.pathname === `/projects/${ids.projectId}`) await go('/projects');
      const entry = new URL(wanted.pathname, origin);
      await follow((url) => url.pathname === wanted.pathname, entry, { menu: true });
    } else if (!wanted.searchParams.has('tab') && wanted.pathname !== '/invoicing') {
      await follow((url) => url.pathname === wanted.pathname, wanted, { menu: true });
    }
    const tab = wanted.searchParams.get('tab');
    if (tab) {
      // A project creation can change the address while the prior view is
      // still on screen. Wait for the requested record's link before clicking.
      try {
        await page.waitForFunction((target) => {
          const expected = new URL(target);
          return [...document.querySelectorAll('a[data-page-tab]')].some((link) => {
            const url = new URL(link.href);
            return url.origin === expected.origin && url.pathname === expected.pathname
              && [...expected.searchParams].every(([key, value]) => url.searchParams.get(key) === value)
              && link.checkVisibility({ visibilityProperty: true, opacityProperty: true })
              && link.getClientRects().length > 0 && !link.closest('[inert], [aria-hidden="true"]');
          });
        }, { timeout: 30000 }, wanted.href);
      } catch {
        throw new Error('No visible existing link reached the requested record and tab before the timeout.');
      }
      await follow((url) => url.pathname === wanted.pathname && url.searchParams.get('tab') === tab
        && (wanted.pathname !== '/grants' || url.searchParams.get('focusProjectId') === ids.projectId), wanted, { selector: 'a[data-page-tab]' });
    } else if (wanted.pathname === '/invoicing') {
      const direction = new URL('/invoicing', origin);
      await follow((url) => url.pathname === '/invoicing' && !url.searchParams.has('resubmit')
        && url.searchParams.get('direction') !== 'receivables', direction, { selector: 'nav[aria-label="Invoicing direction"] a[href]' });
    }
    // A matching URL can precede streamed controls and records. Wait for them.
    try {
      await page.waitForFunction(awardNavigationIdentity, { timeout: 30000 }, {
        award: state.award ?? null, requests: state.requests,
        readyFor: { tab: tab ?? (wanted.pathname === '/invoicing' ? 'reimbursement' : null),
          project: wanted.pathname === `/projects/${ids.projectId}`,
          award: Boolean(state.award) && (wanted.pathname === `/projects/${ids.projectId}` && tab === 'funding'
            || wanted.pathname === '/grants' && tab === 'awards'),
          invoices: wanted.pathname === '/invoicing' },
      });
    } catch {
      // Keep identity-specific refusals; omit timeout diagnostics containing URLs.
      const identity = await readAwardNavigationIdentity(page, state);
      lib.assertAwardNavigation({ actualUrl: page.url(), expectedUrl: wanted.href, origin,
        projectId: ids.projectId, selectedTab: identity.selectedTab, identity, state });
      throw new Error('Award screen controls and saved records did not become ready.');
    }
    const identity = await readAwardNavigationIdentity(page, state);
    lib.assertAwardNavigation({ actualUrl: page.url(), expectedUrl: wanted.href, origin,
      projectId: ids.projectId, selectedTab: identity.selectedTab, identity, state });
    const receipt = { path: wanted.pathname, tab: tab ?? (wanted.pathname === '/invoicing' ? 'reimbursement' : null),
      projectId: wanted.pathname === '/grants' || wanted.pathname.startsWith('/projects/') ? ids.projectId : null,
      width: page.viewport().width, via: 'visible existing link or tab' };
    observations.push(receipt);
    return receipt;
  }
  return go;
}

/** Reuse whole-screen/axe readers on the owner's real navigation at each size.
 * No fresh tab is deep-linked, and no synthetic HTTP status is recorded. */
async function scanAwardScreens({ page, go, screens, out, secrets, axeSource, rows, B }) {
  const rules = [];
  const viewport = page.viewport();
  try {
    for (const screen of screens) for (const width of first.SCREEN_WIDTHS) for (const mode of first.SCREEN_MODES) {
      const name = `${screen.slug}-${width}-${mode}`;
      const errors = [];
      const onConsole = (message) => { if (message.type() === 'error') errors.push(message.text()); };
      const onError = (error) => errors.push(String(error?.message ?? error));
      page.on('console', onConsole);
      page.on('pageerror', onError);
      try {
        await page.setViewport({ width, height: 900 });
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: mode }]);
        const navigation = await go(screen.route);
        const applied = await page.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');
        if (applied !== mode) throw new Error('Award screen rendered the wrong color mode.');
        await screen.assertReady({ tab: page, navigation, expectedUrl: new URL(screen.route, page.url()).href });
        const { results, horizontalScroll } = await B.readWholeScreen(page, { width, height: 900, axeSource,
          tags: first.AXE_TAGS, screenshotPath: path.join(out, 'screens', `${name}.png`), restoreLayout: true });
        const summary = first.summarizeAxe(results);
        rows.push({ screen: screen.slug, width, mode, axe: summary.axe, consoleErrors: errors.length, horizontalScroll, paneUnrolled: true });
        if (summary.rules.length) rules.push({ screen: screen.slug, width, mode, rules: summary.rules });
      } finally {
        try {
          fs.writeFileSync(path.join(out, 'console', `${name}.txt`), errors.map((line) => first.scrubText(line, secrets)).join('\n'));
        } finally {
          page.off('console', onConsole);
          page.off('pageerror', onError);
        }
      }
    }
  } finally {
    try { await page.setViewport(viewport); }
    finally { await page.emulateMediaFeatures([]); }
  }
  return rules;
}

module.exports = { clickAwardLink, readAwardNavigationIdentity, createAwardNavigator, scanAwardScreens };
