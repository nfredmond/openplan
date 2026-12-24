"use client";

import { useEffect, useOptimistic, useState } from "react";

import { onNavigationStart } from "@/lib/navigation/navigation-progress";

/** The page panel in the app frame (`CartographicOverviewSurface`). */
const PAGE_SURFACE_ID = "op-cart-surface";
const ANNOUNCE_AFTER_MS = 400;

/** Says "Loading" to a screen reader only when the page is taking a while. */
function SlowLoadingAnnouncement() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), ANNOUNCE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return slow ? "Loading" : null;
}

/**
 * A thin line across the top of the window while the next page loads, so a
 * click on Projects or Reports answers at once instead of leaving the old page
 * sitting there.
 *
 * WHY IT CANNOT STICK. Next.js calls the start hook inside the same React
 * transition that carries the navigation, so the `true` set here is an
 * optimistic value belonging to that transition. React drops it when the
 * transition ends, however it ends: the page arrives, an error or not-found
 * page arrives, a redirect lands back on the same address, or a second click
 * replaces the first. There is no "finished" event to miss and no timer to
 * guess with. `navigation-progress.test.tsx` checks the installed router still
 * calls the hook from inside its transition.
 *
 * The stylesheet waits 120 ms before showing the line, so a move within the
 * page or to a page already in memory shows nothing.
 */
export function NavigationProgress() {
  const [loading, showLoading] = useOptimistic(false);

  useEffect(() => onNavigationStart(() => showLoading(true)), [showLoading]);

  useEffect(() => {
    if (!loading) return;
    const surface = document.getElementById(PAGE_SURFACE_ID);
    surface?.setAttribute("aria-busy", "true");
    return () => surface?.removeAttribute("aria-busy");
  }, [loading]);

  return (
    <>
      {loading ? <div className="op-nav-progress" aria-hidden="true" /> : null}
      <span role="status" className="sr-only">
        {loading ? <SlowLoadingAnnouncement /> : null}
      </span>
    </>
  );
}
