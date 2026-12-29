"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { focusAnchor } from "@/lib/ui/focus-anchor";
import { PAGE_TAB_QUERY_KEY, pageTabForAnchor, type PageTabDefinition } from "@/lib/ui/page-tabs";

/**
 * Sends a fragment to the tab that contains it.
 *
 * A URL fragment is never transmitted to the server, so a tabbed page cannot
 * resolve `#project-invoices` while it renders — it can only find out on the
 * client, after landing on whichever tab the query string asked for. This
 * listens for that: on mount and on every later hash change, it resolves the
 * fragment against the page's own tab definitions and, when the anchor lives in
 * a different tab, navigates there with the fragment intact.
 *
 * On arrival it assigns `location`, which hands the scroll back to the browser
 * for the freshly rendered panel. The same-tab branch has to do that itself,
 * because the browser already tried and failed before React had mounted the
 * target.
 *
 * A CLICK IS SETTLED BEFORE IT NAVIGATES. A Next link to `#project-invoices`
 * changes the address without a `hashchange`, so waiting for one left the
 * reader on the open tab with the row hidden. Any link on this page to an
 * anchor in another tab is caught as it is clicked, by mouse or by keyboard,
 * and sent through the router: Back returns to the tab the reader left, and
 * what they typed there is kept.
 *
 * FOCUS FOLLOWS A CLICK, NOT A PAGE LOAD. A link clicked here moves focus to the
 * record it opens. Arriving at a URL with a fragment, or a refresh, only scrolls.
 */

/** The anchor a clicked link is opening in another tab. Kept here because the tab change may remount the router. */
let openedByLink: string | null = null;
// Next can restore the fragment from an earlier visit to this tab, even for a hashless link.
let selectedTab: string | null = null;

export function PageTabAnchorRouter<Key extends string>({
  tabs,
  activeKey,
  pageAnchors,
  stripId,
}: {
  tabs: readonly PageTabDefinition<Key>[];
  activeKey: Key;
  /**
   * Anchors on the page's always-visible chrome — anything rendered above the
   * tab strip. They belong to no tab, so a link to one scrolls and leaves the
   * reader on the tab they asked for.
   */
  pageAnchors?: readonly string[];
  stripId?: string;
}) {
  const router = useRouter();
  const arrived = React.useRef(false);
  React.useEffect(() => {
    if (arrived.current || !stripId) return;
    arrived.current = true;
    const url = new URL(window.location.href);
    if (!url.hash && selectedTab !== url.href && url.searchParams.get(PAGE_TAB_QUERY_KEY) === activeKey) {
      document.getElementById(stripId)?.scrollIntoView?.({ block: "start" });
    }
  }, [activeKey, stripId]);

  React.useEffect(() => {
    function clearSelection() {
      selectedTab = null;
    }
    function openTabForLink(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      clearSelection();
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self")) return;

      const url = new URL(link.href);
      const here = new URL(window.location.href);
      if (url.origin !== here.origin || url.pathname !== here.pathname) return;
      if (link.hasAttribute("data-page-tab") && !url.hash && url.href !== here.href) {
        openedByLink = null;
        selectedTab = url.href;
        return;
      }
      const target = pageTabForAnchor(tabs, url.hash, pageAnchors);
      if (!target) return;
      const id = url.hash.slice(1);
      if (target === activeKey && url.search === here.search) {
        const opened = document.getElementById(id);
        if (opened) focusAnchor(opened);
        return;
      }
      openedByLink = id;
      // A link that names its tab has already answered the question.
      if (url.searchParams.has(PAGE_TAB_QUERY_KEY) && url.search !== here.search) return;

      event.preventDefault();
      url.searchParams.set(PAGE_TAB_QUERY_KEY, target);
      router.push(`${url.pathname}${url.search}${url.hash}`);
    }

    // Captured, so it runs before the link's own click handler.
    document.addEventListener("click", openTabForLink, true);
    window.addEventListener("popstate", clearSelection);
    window.addEventListener("hashchange", clearSelection);
    return () => {
      document.removeEventListener("click", openTabForLink, true);
      window.removeEventListener("popstate", clearSelection);
      window.removeEventListener("hashchange", clearSelection);
    };
  }, [tabs, activeKey, pageAnchors, router]);

  React.useEffect(() => {
    function settleHash() {
      const hash = window.location.hash.slice(1);
      if (!hash) return;

      const target = pageTabForAnchor(tabs, hash, pageAnchors);
      if (target && target !== activeKey) {
        const url = new URL(window.location.href);
        url.searchParams.set(PAGE_TAB_QUERY_KEY, target);
        url.hash = hash;
        window.location.replace(url.toString());
        return;
      }

      const opened = document.getElementById(hash);
      if (openedByLink === hash) {
        openedByLink = null;
        if (opened) focusAnchor(opened);
      }
      // jsdom has no scrollIntoView; a browser always does.
      opened?.scrollIntoView?.({ block: "start" });
    }

    const url = new URL(window.location.href);
    url.hash = "";
    if (selectedTab === url.href && url.searchParams.get(PAGE_TAB_QUERY_KEY) === activeKey) {
      selectedTab = null;
      if (window.location.hash) window.history.replaceState(window.history.state, "", url.href);
    } else settleHash();
    window.addEventListener("hashchange", settleHash);
    return () => window.removeEventListener("hashchange", settleHash);
  }, [tabs, activeKey, pageAnchors]);

  return null;
}
