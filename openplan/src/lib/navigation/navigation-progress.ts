/**
 * The moment a planner starts moving to another page.
 *
 * `src/instrumentation-client.ts` calls `announceNavigationStart` from the
 * router's own start hook, and the loading line in the app frame listens. Kept
 * to a list of listeners so the hook stays tiny on pages that have no line.
 */

type NavigationStartListener = () => void;

const listeners = new Set<NavigationStartListener>();

export function onNavigationStart(listener: NavigationStartListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announceNavigationStart(): void {
  for (const listener of [...listeners]) listener();
}
