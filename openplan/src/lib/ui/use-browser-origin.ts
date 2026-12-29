"use client";

import { useSyncExternalStore } from "react";

// The origin never changes within a page's lifetime.
const subscribeToNothing = () => () => {};

/**
 * This site's address (`https://example.org`), for showing a whole public link.
 *
 * Empty on the server and in the browser's first render, then filled in. A
 * component that reads `window.location.origin` while rendering puts different
 * text on the server and in the browser, and React throws error 418.
 */
export function useBrowserOrigin(): string {
  return useSyncExternalStore(
    subscribeToNothing,
    () => window.location.origin,
    () => ""
  );
}
