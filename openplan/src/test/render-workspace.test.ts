import { AsyncLocalStorage } from "node:async_hooks";
import { expect, it, vi } from "vitest";
import AppLayout from "@/app/(app)/layout";
import { loadProjectRecordForRequest } from "@/app/(app)/projects/[projectId]/_components/project-record-for-request";
import { getRenderWorkspace } from "@/lib/workspaces/render";

// Model React's render lifetime, including concurrent requests. Each function
// here is called with a single set of arguments per render.
const requests = new AsyncLocalStorage<{ id: string; values: Map<unknown, unknown> }>();
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  cache: (fn: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
    const { values } = requests.getStore()!;
    if (!values.has(fn)) values.set(fn, fn(...args));
    return values.get(fn);
  },
}));
vi.mock("@/components/cartographic/cartographic-shell", () => ({ CartographicShell: () => null }));
const verify = vi.fn(async () => ({ data: { user: { id: requests.getStore()!.id } } }));
const memberships = vi.fn(async (column: string, id: string) => {
  expect([column, id]).toEqual(["user_id", requests.getStore()!.id]);
  return { data: [], error: null };
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: verify },
    from: () => ({ select: () => ({ eq: memberships }) }),
  }),
}));

it("verifies once for shell and project, and starts over for every render", async () => {
  const render = (id: string) => requests.run({ id, values: new Map() }, async () => {
    const [layout, record] = await Promise.all([AppLayout({ children: null }), loadProjectRecordForRequest("p")]);
    expect(record.user?.id).toBe(id);
    expect(layout.props.user.id).toBe(id);
    const workspace = await getRenderWorkspace(layout.props.supabase, id);
    expect(workspace.membership).toBeUndefined();
    expect(record.projectResult).toBeNull();
  });
  await Promise.all([render("a"), render("b")]);
  await render("a");
  expect(verify).toHaveBeenCalledTimes(3);
  expect(memberships).toHaveBeenCalledTimes(3);
});
