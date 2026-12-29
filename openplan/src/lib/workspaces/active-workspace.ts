/**
 * The ACTIVE WORKSPACE selection — which of a user's workspaces they are
 * currently working in, persisted across requests and modules.
 *
 * A user can belong to more than one workspace: their own, plus any they were
 * invited to. This cookie is their choice: the workspace switcher writes it,
 * invitation acceptance writes it, and loadWorkspaceContext
 * (src/lib/workspaces/current.ts) reads it. It lives in one browser. When it is
 * unset or stale (points at a workspace the user no longer belongs to), the
 * caller falls back to the workspace they joined last, so a new browser or a
 * bad cookie is never a dead end.
 *
 * The cookie is not httpOnly: an open tab reads it to notice that another tab
 * changed it (`page-workspace.ts`). It is an id the page already shows, and it
 * grants nothing.
 */

import { cookies, headers } from "next/headers";
import { isUuid } from "@/lib/uuid";
import { ACTIVE_WORKSPACE_COOKIE, PAGE_WORKSPACE_HEADER } from "./page-workspace";

/** One year — a selection should survive well beyond a session. */
const ACTIVE_WORKSPACE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/**
 * The selected workspace id from the cookie, or null.
 *
 * Safe to call outside a request scope (unit tests, non-request server code):
 * `cookies()` throws there, and this returns null rather than propagating —
 * null simply means "no selection", which the caller already handles. A value
 * that is not a UUID is treated as absent rather than trusted.
 */
export async function readActiveWorkspaceId(): Promise<string | null> {
  try {
    const store = await cookies();
    const value = store.get(ACTIVE_WORKSPACE_COOKIE)?.value?.trim();
    return value && isUuid(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * The workspace the open tab behind this request is showing, or null when the
 * request does not say: a full page load, an integration, or a page opened
 * before this was sent. It is the client's word, so only a membership may act
 * on it.
 */
export async function readPageWorkspaceId(): Promise<string | null> {
  try {
    return (await headers()).get(PAGE_WORKSPACE_HEADER);
  } catch {
    return null;
  }
}

/**
 * Persist the selected workspace. Callable only from a route handler or server
 * action (where the cookie store is writable); in a server component the store
 * is read-only and this throws — deliberately, because a page render must not
 * mutate the selection as a side effect.
 */
export async function writeActiveWorkspaceId(workspaceId: string): Promise<void> {
  const store = await cookies();
  store.set(ACTIVE_WORKSPACE_COOKIE, workspaceId, {
    httpOnly: false,
    sameSite: "lax",
    path: "/",
    maxAge: ACTIVE_WORKSPACE_MAX_AGE_SECONDS,
  });
}
