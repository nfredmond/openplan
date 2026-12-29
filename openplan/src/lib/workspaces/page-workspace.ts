/**
 * Which workspace a browser tab is showing, and which one the browser has
 * chosen. Tabs share the choice (a cookie), so a tab left open can still show
 * the one before it. Safe to import in the browser and on the server.
 */

/**
 * The choice shared by every tab. Scripts may read it, so a tab can notice a
 * change without asking the server. It grants nothing: the server checks
 * membership every time it reads it.
 */
export const ACTIVE_WORKSPACE_COOKIE = "openplan_active_workspace";

/** On a request from an app page: the workspace that page is showing. */
export const PAGE_WORKSPACE_HEADER = "x-openplan-page-workspace";

export const LEFT_PAGE_WORKSPACE =
  "You no longer have access to the workspace this page was showing, so nothing was saved. Copy anything you need, then reload the page.";

export function readChosenWorkspaceId(): string | null {
  const prefix = `${ACTIVE_WORKSPACE_COOKIE}=`;
  return document.cookie.split("; ").find((entry) => entry.startsWith(prefix))?.slice(prefix.length) || null;
}

/**
 * Pins the workspace on screen when nothing valid is chosen, so the server's
 * default cannot move under an open tab. It lasts until the browser closes.
 */
export function keepShownWorkspace(workspaceId: string): void {
  document.cookie = `${ACTIVE_WORKSPACE_COOKIE}=${workspaceId}; path=/; samesite=lax`;
}

/** Where this tab is going, until its frame has been read again. Pages asked for meanwhile follow the shared choice. */
let movingTo: string | null = null;
export const isMovingTo = (workspaceId: string) => workspaceId === movingTo;
export const moveTabTo = (workspaceId: string | null) => {
  movingTo = workspaceId;
};

/** Changes the choice for every tab in this browser, and moves this one. */
export async function chooseWorkspace(workspaceId: string): Promise<void> {
  const res = await fetch("/api/workspaces/active", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceId }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? "Could not switch workspace");
  }
  moveTabTo(workspaceId);
}

/**
 * Has every API request and every page opened from a menu say which workspace
 * this tab shows, so neither a save nor a list can come from another one. A
 * refresh that runs by itself keeps the tab where it is too. The app frame
 * carries the id as `data-page-workspace`, so what is sent is what is on
 * screen. Public pages have no frame and send nothing.
 */
export function statePageWorkspaceOnRequests(): void {
  const send = window.fetch;
  window.fetch = (input, init) => {
    const shown = document.querySelector<HTMLElement>("[data-page-workspace]")?.dataset.pageWorkspace;
    const request = input instanceof Request ? input : null;
    const url = new URL(request?.url ?? String(input), window.location.href);
    const headers = new Headers(init?.headers ?? request?.headers);
    // Next.js marks the requests that load a page into an open tab with `rsc`.
    const stated = url.pathname.startsWith("/api/") || (headers.has("rsc") && !movingTo);
    if (!shown || !stated || url.origin !== window.location.origin) return send.call(window, input, init);
    headers.set(PAGE_WORKSPACE_HEADER, shown);
    return send.call(window, input, { ...init, headers });
  };
}
