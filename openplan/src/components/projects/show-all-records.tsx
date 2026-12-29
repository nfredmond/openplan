"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";

/**
 * The rest of a list, closed until asked for. Open, its control reads
 * "Show fewer".
 *
 * The rows are in the page, so a link to one still has somewhere to land: this
 * opens itself when the URL fragment names a row inside it, on arrival and on
 * later hash changes. An in-page link moved by the router changes the URL
 * without a `hashchange`, so a click on any link whose fragment names a row in
 * here opens it too, before the router scrolls.
 */
export function ShowAllRecords({ label, children }: { label: string; children: ReactNode }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function openFor(id: string, scroll: boolean) {
      const details = detailsRef.current;
      if (!details || !id) return;
      const target = document.getElementById(id);
      if (!target || !details.contains(target)) return;
      details.open = true;
      // jsdom has no scrollIntoView; a browser always does.
      if (scroll) target.scrollIntoView?.({ block: "start" });
    }
    function fragmentOf(hash: string) {
      try {
        return decodeURIComponent(hash.slice(1));
      } catch {
        return "";
      }
    }
    function openForHash() {
      openFor(fragmentOf(window.location.hash), true);
    }
    function openForLink(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link instanceof HTMLAnchorElement) openFor(fragmentOf(link.hash), false);
    }

    openForHash();
    window.addEventListener("hashchange", openForHash);
    document.addEventListener("click", openForLink);
    return () => {
      window.removeEventListener("hashchange", openForHash);
      document.removeEventListener("click", openForLink);
    };
  }, []);

  return (
    <details ref={detailsRef} className="group mt-3">
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition group-open:rotate-90" />
        <span className="group-open:hidden">{label}</span>
        <span className="hidden group-open:inline">Show fewer</span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}
