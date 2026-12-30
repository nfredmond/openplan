import { announceNavigationStart } from "@/lib/navigation/navigation-progress";
import { statePageWorkspaceOnRequests } from "@/lib/workspaces/page-workspace";

// Zod compiles object schemas with `new Function` unless it is told not to, and
// the page security policy reports that as a blocked eval. This file runs before
// any page code. Setting Zod's shared config here, rather than importing Zod,
// keeps the library out of the script every page loads.
const zodGlobal = globalThis as { __zod_globalConfig?: { jitless?: boolean } };
(zodGlobal.__zod_globalConfig ??= {}).jitless = true;

statePageWorkspaceOnRequests();

/**
 * Next.js calls this when a link, `router.push` or Back and Forward starts a
 * move to another page. It only tells the loading line in the app frame; see
 * `components/nav/navigation-progress.tsx` for why the line can never stick.
 */
export function onRouterTransitionStart(): void {
  announceNavigationStart();
}
