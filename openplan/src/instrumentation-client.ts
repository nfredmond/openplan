import { announceNavigationStart } from "@/lib/navigation/navigation-progress";

/**
 * Next.js calls this when a link, `router.push` or Back and Forward starts a
 * move to another page. It only tells the loading line in the app frame; see
 * `components/nav/navigation-progress.tsx` for why the line can never stick.
 */
export function onRouterTransitionStart(): void {
  announceNavigationStart();
}
