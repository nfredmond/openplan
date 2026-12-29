import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PAGE_WORKSPACE_HEADER, moveTabTo, statePageWorkspaceOnRequests } from "@/lib/workspaces/page-workspace";

const CEDAR = "11111111-1111-4111-8111-111111111111";
const WILLOW = "22222222-2222-4222-8222-222222222222";
const LEFT = "33333333-3333-4333-8333-333333333333";

/** The incoming request, as Next.js gives it to server code. */
const incoming = { cookie: null as string | null, page: null as string | null };
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (incoming.cookie ? { value: incoming.cookie } : undefined) }),
  headers: async () => new Headers(incoming.page ? { "x-openplan-page-workspace": incoming.page } : {}),
}));

const roles = { [CEDAR]: "owner", [WILLOW]: "viewer" };
const inserted = vi.fn();
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) =>
      table === "workspace_members"
        ? {
            select: () => ({
              eq: async () => ({
                data: Object.entries(roles).map(([workspace_id, role]) => ({ workspace_id, role, workspaces: { name: workspace_id } })),
                error: null,
              }),
            }),
          }
        : {
            insert: (row: unknown) => {
              inserted(table, row);
              return { select: () => ({ single: async () => ({ data: { id: "project-1", name: "Main Street" }, error: null }) }) };
            },
          },
  }),
}));

import { POST as createProject } from "@/app/api/projects/route";

async function save() {
  const response = await createProject(
    new NextRequest("http://localhost/api/projects", { method: "POST", body: JSON.stringify({ projectName: "Main Street" }) }),
  );
  return { status: response.status, body: await response.json() };
}

describe("a save from a page left on another workspace", () => {
  beforeEach(() => {
    inserted.mockClear();
    incoming.cookie = incoming.page = null;
  });

  it("goes to the workspace on the page, not the one another tab chose", async () => {
    Object.assign(incoming, { cookie: WILLOW, page: CEDAR });
    expect((await save()).status).toBe(201);
    expect(inserted).toHaveBeenCalledWith("projects", expect.objectContaining({ workspace_id: CEDAR }));
  });

  it("is held to the person's role there", async () => {
    Object.assign(incoming, { cookie: CEDAR, page: WILLOW });
    expect((await save()).status).toBe(403);
    expect(inserted).not.toHaveBeenCalled();
  });

  it("is refused in plain words once the person has left it, never moved to another", async () => {
    Object.assign(incoming, { cookie: CEDAR, page: LEFT });
    const { status, body } = await save();
    expect(status).toBeGreaterThanOrEqual(400);
    expect(body.error).toMatch(/no longer have access to the workspace this page was showing, so nothing was saved/);
    expect(inserted).not.toHaveBeenCalled();
  });

  it("uses the shared choice when the request names none, as an integration or an older page does", async () => {
    incoming.cookie = CEDAR;
    expect((await save()).status).toBe(201);
    expect(inserted).toHaveBeenCalledWith("projects", expect.objectContaining({ workspace_id: CEDAR }));
  });
});

describe("requests from an open tab", () => {
  const sent = vi.fn(async (...call: Parameters<typeof fetch>) => (void call, new Response()));
  const statedOn = async (input: string | URL, init?: RequestInit) => {
    sent.mockClear();
    await window.fetch(input, init);
    return new Headers(sent.mock.calls[0][1]?.headers).get(PAGE_WORKSPACE_HEADER);
  };
  beforeEach(() => {
    moveTabTo(null);
    document.body.innerHTML = `<div data-page-workspace="${CEDAR}"></div>`;
    window.fetch = sent;
    statePageWorkspaceOnRequests();
  });

  it("names the workspace on screen for the API and for a page opened from the menu", async () => {
    expect(await statedOn("/api/projects", { method: "POST", headers: { "content-type": "application/json" } })).toBe(CEDAR);
    expect(new Headers(sent.mock.calls[0][1]?.headers).get("content-type")).toBe("application/json");
    expect(await statedOn(new URL("/projects?_rsc=1", window.location.href), { headers: { rsc: "1" } })).toBe(CEDAR);
  });

  it("names none to other sites, or on a page outside the app", async () => {
    expect(await statedOn("https://example.com/api/projects")).toBeNull();
    document.body.innerHTML = "";
    expect(await statedOn("/api/engage/token/submit", { method: "POST" })).toBeNull();
  });

  it("lets the server choose the page while the tab moves, and still names it on saves", async () => {
    moveTabTo(WILLOW);
    expect(await statedOn("/projects", { headers: { rsc: "1" } })).toBeNull();
    expect(await statedOn("/api/projects", { method: "POST" })).toBe(CEDAR);
  });
});

describe("every write that finds its workspace from the shared choice", () => {
  const files = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === "test" ? [] : files(full);
      return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
  const sources = files(path.resolve("src")).map((file) => ({
    name: path.relative(process.cwd(), file).replaceAll("\\", "/"),
    text: fs.readFileSync(file, "utf8"),
  }));

  // These two refuse when the workspace named by their own saved request is not the one resolved, with their own words.
  const OWN_REFUSAL = ["src/app/api/land-use-plans/creation-requests/[commandId]/stop/route.ts", "src/app/api/land-use-plans/route.ts"];

  const FINDERS = ["loadCurrentWorkspaceMembership", "loadWorkspaceContext", "selectActiveWorkspace"];

  /** Counted function by function, so one handler's refusal does not stand in for another's. A local helper may hand its refusal on. */
  function everyWriteRefuses(text: string): boolean {
    const finders = [...FINDERS];
    return text
      .split(/^(?=(?:export )?(?:async function|function|const) )/m)
      .filter((part) => !/^export (async function|const) GET\b/.test(part))
      .every((part) => {
        const finds = part.match(new RegExp(`(?<!^(?:async )?function )\\b(${finders.join("|")})\\(`, "g"))?.length ?? 0;
        if (finds <= (part.match(/refusal \?\? "/g)?.length ?? 0)) return true;
        const helper = /^(?:async )?function (\w+)/.exec(part)?.[1];
        if (!helper || !/\brefusal\b/.test(part)) return false;
        finders.push(helper);
        return true;
      });
  }

  it("is judged one handler at a time", () => {
    const find = "const { membership, refusal } = await loadCurrentWorkspaceMembership(supabase, user.id);";
    const handler = (method: string, body: string) => `export async function ${method}() {\n  ${body}\n}\n`;
    const refuses = `${find} return refusal ?? "No workspace";`;
    expect(everyWriteRefuses(handler("GET", find) + handler("PATCH", refuses) + handler("DELETE", refuses))).toBe(true);
    expect(everyWriteRefuses(handler("PATCH", refuses) + handler("DELETE", find))).toBe(false);
    const helper = `async function find() {\n  ${find} return { membership, refusal };\n}\n`;
    expect(everyWriteRefuses(helper + handler("POST", 'const found = await find(); return found.refusal ?? "No workspace";'))).toBe(true);
    expect(everyWriteRefuses(helper + handler("POST", "const found = await find();"))).toBe(false);
  });

  it("says so when the person has left the workspace on the page", () => {
    const writers = sources.filter(
      ({ name, text }) =>
        /(loadCurrentWorkspaceMembership|loadWorkspaceContext|selectActiveWorkspace)\(/.test(text) &&
        (/write-authorization\.ts$/.test(name) ||
          (name.startsWith("src/app/api/") && /export (async function|const) (POST|PUT|PATCH|DELETE)\b/.test(text))),
    );
    expect(writers.length).toBeGreaterThanOrEqual(18);
    const silent = writers.filter(({ text }) => !everyWriteRefuses(text)).map(({ name }) => name);
    expect(silent.sort()).toEqual(OWN_REFUSAL);
    for (const { name, text } of writers.filter((writer) => OWN_REFUSAL.includes(writer.name))) {
      expect(text, name).toMatch(/get\("x-openplan-expected-workspace"\) !== membership\.workspace_id/);
    }
  });

  it("reads the choice in one place, where the page's workspace comes first", () => {
    const readers = sources.filter(({ text }) => /\breadActiveWorkspaceId\(|openplan_active_workspace/.test(text)).map(({ name }) => name);
    expect(readers.sort()).toEqual([
      "src/lib/workspaces/active-workspace.ts",
      "src/lib/workspaces/current.ts",
      "src/lib/workspaces/page-workspace.ts",
    ]);
  });

  it("changes the choice in one place, which moves this tab with it", () => {
    const changers = sources.filter(({ text }) => /fetch\(\s*["'`]\/api\/workspaces\/active\b/.test(text)).map(({ name }) => name);
    expect(changers).toEqual(["src/lib/workspaces/page-workspace.ts"]);
  });

  it("is sent with fetch, which names the workspace", () => {
    const others = sources.filter(({ text }) => /new XMLHttpRequest|sendBeacon\(/.test(text)).map(({ name }) => name);
    expect(others).toEqual(["src/lib/observability/report-client-error.ts"]);
  });
});
