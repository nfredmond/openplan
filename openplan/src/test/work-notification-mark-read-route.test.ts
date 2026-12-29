import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/work-notifications/read.
 *
 * WHAT IS ACTUALLY AT STAKE HERE is not the button — it is what the product
 * SAYS when the write changes nothing. `work_notifications` carries a
 * restrictive writer gate, so a viewer's update matches zero rows and PostgREST
 * reports that as a SUCCESSFUL statement with `error: null`. A route that read
 * only `.error` would answer 200 over a reminder that is still unread. That is
 * the `runs` defect — a saved map view discarded for every user of every role
 * while the route logged success — reproduced in a new module.
 *
 * MUTATION-VERIFIED (each reverted after): dropping `.select("id")` from the
 * single-row update so the write cannot see its own row count, and answering
 * 200 instead of 404 on zero rows, each fail the zero-row test below.
 */

const getUserMock = vi.fn();
const updateChain = {
  eq: vi.fn(),
  select: vi.fn(),
  maybeSingle: vi.fn(),
};

const supabase = {
  auth: { getUser: () => getUserMock() },
  from: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabase,
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() }),
}));

import { NextRequest } from "next/server";

import { POST } from "@/app/api/work-notifications/read/route";

const USER = "aaaaaaaa-0000-4000-8000-00000000000a";
const NOTIFICATION = "11111111-2222-4333-8444-555555555555";

/** A chain that records what it was asked and answers a configured result. */
function chain(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, unknown]> = [];
  const self: Record<string, unknown> = {
    calls,
    eq(column: string, value: unknown) {
      calls.push([column, value]);
      return self;
    },
    in(column: string, values: string[]) {
      calls.push([column, values]);
      return self;
    },
    lte(column: string, value: unknown) {
      calls.push([`${column} <=`, value]);
      return self;
    },
    select() {
      (self as { selected?: boolean }).selected = true;
      return self;
    },
    maybeSingle: async () => result,
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  return self;
}

function request(body: unknown) {
  return new NextRequest("https://plan.example.gov/api/work-notifications/read", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } });
  updateChain.eq.mockReset();
  updateChain.select.mockReset();
  updateChain.maybeSingle.mockReset();
});

describe("marking a reminder read", () => {
  it("refuses a signed-out caller", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    const response = await POST(request({ markAll: true }));
    expect(response.status).toBe(401);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("refuses a body that names nothing", async () => {
    const response = await POST(request({ workspaceId: "anything" }));
    expect(response.status).toBe(400);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("marks one read and reports it", async () => {
    const update = chain({ data: { id: NOTIFICATION }, error: null });
    supabase.from.mockReturnValue({ update: () => update });

    const response = await POST(request({ notificationId: NOTIFICATION }));

    expect(response.status).toBe(200);
    expect(supabase.from).toHaveBeenCalledWith("work_notifications");
    // Scoped by id alone: the RLS policy supplies the recipient, and a
    // workspace id from the request body would be a claim, not a fact.
    expect((update.calls as Array<[string, unknown]>)).toEqual([["id", NOTIFICATION]]);
    expect((update as { selected?: boolean }).selected).toBe(true);
  });

  it("reads the same call's older application reminder too, for this person only, and no later one", async () => {
    const update = chain({ data: { id: NOTIFICATION, kind: "grant_application_due", subject_id: "grant-1", created_at: "2027-01-01T13:00:00Z" }, error: null });
    supabase.from.mockReturnValue({ update: () => update });

    const response = await POST(request({ notificationId: NOTIFICATION }));

    expect(response.status).toBe(200);
    expect(update.calls).toEqual([
      ["id", NOTIFICATION],
      ["recipient_user_id", USER],
      ["is_read", false],
      ["kind", "grant_application_due"],
      ["subject_id", "grant-1"],
      ["created_at <=", "2027-01-01T13:00:00Z"],
    ]);
  });

  it("answers 404 — not a cheerful 200 — when the write matched nothing", async () => {
    // The viewer case and the someone-else's-reminder case both land here.
    const update = chain({ data: null, error: null });
    supabase.from.mockReturnValue({ update: () => update });

    const response = await POST(request({ notificationId: NOTIFICATION }));
    const body = (await response.json()) as { error?: string };

    expect(response.status).toBe(404);
    expect(String(body.error)).toContain("reminder");
  });

  it("answers 500 for a real database failure, which is a different thing", async () => {
    const update = chain({ data: null, error: { code: "42501", message: "permission denied" } });
    supabase.from.mockReturnValue({ update: () => update });

    const response = await POST(request({ notificationId: NOTIFICATION }));
    expect(response.status).toBe(500);
  });

  it("refuses an unbounded request to clear the inbox", async () => {
    const response = await POST(request({ markAll: true }));
    expect(response.status).toBe(400);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("marks only the caller's listed notices and counts what it changed", async () => {
    const update = chain({ data: [{ id: "n-1" }, { id: "n-2" }], error: null });
    supabase.from.mockReturnValue({ update: () => update });

    const notificationIds = [NOTIFICATION, "11111111-2222-4333-8444-555555555556"];
    const response = await POST(request({ notificationIds }));
    const body = (await response.json()) as { marked?: number };

    expect(response.status).toBe(200);
    expect(body.marked).toBe(2);
    expect(update.calls).toEqual([
      ["recipient_user_id", USER],
      ["is_read", false],
      ["id", notificationIds],
    ]);
  });

  it("clears the hidden older copy of each listed application reminder, and nothing else", async () => {
    const row = (id: string, change: Record<string, unknown> = {}) => ({
      id, recipient_user_id: USER, is_read: false, kind: "grant_application_due", subject_id: "grant-1",
      created_at: "2027-01-02T13:00:00Z", ...change,
    });
    const other = "11111111-2222-4333-8444-555555555556";
    const stored: Array<Record<string, unknown>> = [
      row(NOTIFICATION),
      row(other, { kind: "invoice_due", subject_id: "invoice-1" }),
      row("older copy", { created_at: "2027-01-01T13:00:00Z" }),
      row("stored later", { created_at: "2027-01-03T13:00:00Z" }),
      row("another call", { subject_id: "grant-2", created_at: "2027-01-01T13:00:00Z" }),
      row("another person's", { recipient_user_id: "someone-else", created_at: "2027-01-01T13:00:00Z" }),
      row("another kind", { kind: "grant_decision_due", created_at: "2027-01-01T13:00:00Z" }),
      row("older invoice reminder", { kind: "invoice_due", subject_id: "invoice-1", created_at: "2027-01-01T13:00:00Z" }),
    ];
    supabase.from.mockReturnValue({
      update(patch: Record<string, unknown>) {
        let matched = stored;
        const query = {
          eq(column: string, value: unknown) { matched = matched.filter((entry) => entry[column] === value); return query; },
          in(column: string, values: unknown[]) { matched = matched.filter((entry) => values.includes(entry[column])); return query; },
          lte(column: string, value: string) { matched = matched.filter((entry) => String(entry[column]) <= value); return query; },
          select: async (columns: string) => {
            matched.forEach((entry) => Object.assign(entry, patch));
            return { data: matched.map((entry) => Object.fromEntries(columns.split(", ").map((column) => [column, entry[column]]))), error: null };
          },
        };
        return query;
      },
    });

    const response = await POST(request({ notificationIds: [NOTIFICATION, other] }));

    expect(await response.json()).toEqual({ ok: true, marked: 2 });
    expect(stored.filter((entry) => entry.is_read).map((entry) => entry.id)).toEqual([NOTIFICATION, other, "older copy"]);
  });
});
