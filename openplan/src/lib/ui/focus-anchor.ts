/**
 * Puts keyboard focus on the record a link opened. The router and the browser
 * scroll to a fragment but leave focus on the link, or at the top of the page
 * when the link has gone. The caller scrolls.
 */
export function focusAnchor(target: HTMLElement) {
  // A row inside a closed "Show all" list cannot take focus.
  for (let list = target.parentElement?.closest("details"); list; list = list.parentElement?.closest("details")) {
    list.open = true;
  }
  // A row is not focusable until it is given a tab index.
  if (target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}
