import * as React from "react";

import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { cn } from "@/lib/utils";

/**
 * A MAP THAT CANNOT DRAW BECAUSE NO MAP KEY IS SET.
 *
 * Six staff maps printed `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` in the sentence a
 * planner reads (two-month review, October 12, 2026, finding 2). The Safety
 * map already had the right shape: what is off, what still works, who can fix
 * it, and the variable folded away for that person. This is that shape, shared.
 */

/** The planner's line. The second sentence is the move they can make. */
export const MAP_UNAVAILABLE_SENTENCE =
  "This site has no map key set up. Ask whoever runs OpenPlan to set up the map.";

/** The planner's line when the map is set up but this browser could not start it. */
export const MAP_CANNOT_START_SENTENCE = "This browser could not start the map.";

/** The line over a map that is on its way. */
export const MAP_LOADING_SENTENCE = "Loading the map…";

/**
 * Why there is no map. `not_set_up`: no key and no open style. `cannot_start`:
 * the library failed in this browser, usually for want of WebGL, or has not
 * arrived. `loading`: it is on its way, so only one line lies over the map's
 * box, which must be positioned.
 */
export type MapUnavailableCause = "not_set_up" | "cannot_start" | "loading";

// The button unmounts during a retry. Its map ref survives even on pages
// that replace the whole canvas with a failure notice.
const retryingMaps = new WeakSet<React.RefObject<HTMLElement | null>>();

/**
 * The button goes away when it is pressed, and when a slow map arrives, so
 * keyboard focus moves to the map's own box, `mapRef`, instead of the top of
 * the page.
 */
export function MapRetryButton({
  onRetry,
  mapRef,
  label = "Try again",
}: {
  onRetry: () => void;
  mapRef: React.RefObject<HTMLElement | null>;
  label?: string;
}) {
  const button = React.useRef<HTMLButtonElement>(null);
  // After the commit, when the map's box is back on the page and not inert.
  const focusMapSoon = React.useCallback(() => {
    window.setTimeout(() => {
      const box = mapRef.current;
      if (document.activeElement !== document.body && document.activeElement !== box) return;
      if (box && !box.hasAttribute("tabindex")) box.tabIndex = -1;
      box?.focus();
    });
  }, [mapRef]);
  React.useLayoutEffect(() => {
    const shown = button.current;
    return () => {
      if (shown && document.activeElement === shown && !retryingMaps.has(mapRef)) focusMapSoon();
    };
  }, [mapRef, focusMapSoon]);
  React.useEffect(() => {
    if (!retryingMaps.delete(mapRef)) return;
    // Leave focus alone if the user moved on while the map was starting.
    if (document.activeElement === document.body || mapRef.current?.contains(document.activeElement)) {
      button.current?.focus();
    }
  }, [mapRef]);

  const retry = () => {
    retryingMaps.add(mapRef);
    onRetry();
    focusMapSoon();
  };
  return (
    <button ref={button} type="button" className="block min-h-11 font-medium text-foreground underline" onClick={retry}>
      {label}
    </button>
  );
}

/**
 * `stillWorks` says what on the page is unaffected, so an empty map is not
 * read as missing data. `children` carries any further planner line a surface
 * needs (for example, how many records would be drawn).
 */
export function MapUnavailableNotice({
  title = "Map unavailable",
  id,
  residentMessage,
  stillWorks,
  unusableToken = false,
  cause = "not_set_up",
  className,
  testId,
  children,
}: {
  title?: string;
  id?: string;
  /** Public pages supply resident copy and omit staff setup instructions. */
  residentMessage?: string;
  stillWorks?: string;
  unusableToken?: boolean;
  cause?: MapUnavailableCause;
  className?: string;
  testId?: string;
  children?: React.ReactNode;
}) {
  if (cause === "loading") {
    return (
      <p
        role="status"
        className={cn(
          "pointer-events-none absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-muted-foreground",
          className
        )}
      >
        {residentMessage ?? MAP_LOADING_SENTENCE}
      </p>
    );
  }
  return (
    <div
      className={cn(
        "rounded-[0.5rem] border border-dashed border-border/70 bg-muted/20 px-4 py-4 text-sm text-muted-foreground",
        className
      )}
      id={id}
      role="status"
      data-testid={testId}
    >
      <p className="font-medium text-foreground">{title}</p>
      <p className="mt-1.5">
        {residentMessage ?? (cause === "cannot_start" ? MAP_CANNOT_START_SENTENCE : MAP_UNAVAILABLE_SENTENCE)}
        {stillWorks ? ` ${stillWorks}` : ""}
      </p>
      {children}
      {residentMessage === undefined ? (
        <OperatorDetail summary="Details for the site administrator">
          {/* Written inline, inside the disclosure, so the build-notes guard can
              see that this is where the variable name lives. */}
          {cause === "cannot_start" ? (
            <p>
              The map library did not arrive or did not start in this browser. MapLibre needs WebGL2 and Mapbox needs
              WebGL; either may be turned off or unsupported. The browser console holds the exact error.
            </p>
          ) : (
            <p>
              {unusableToken
                ? "A Mapbox token is set but is not a public key. Set NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN to a token beginning with pk. and rebuild. A secret sk. token is refused rather than sent to the browser."
                : "Set NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN to a public Mapbox token (it begins with pk.) and rebuild."}{" "}
              {/* Only maps built through src/lib/maps/map-engine.ts can use the open style. */}
              Maps that can draw without a key use a MapLibre style named in
              NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL instead; see docs/SELF_HOSTING.md.
            </p>
          )}
        </OperatorDetail>
      ) : null}
    </div>
  );
}
