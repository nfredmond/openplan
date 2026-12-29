import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
const createClientMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));

import AwardConditionsPage from "@/app/(app)/grants/award-conditions/page";
import { ProjectFundingAwardCreator } from "@/components/projects/project-funding-award-creator";
import { comingUpFromMyWork } from "@/lib/dashboard/coming-up";
import { loadMyWork } from "@/lib/my-work/query";
import { buildDb, createFakeSupabase, ME, P1, ROSTER, WS_A } from "./helpers/fake-my-work-tables";
import { PACIFIC_CALENDAR } from "./helpers/workspace-calendar";

/**
 * The create form is where an award could be born already closed.
 *
 * "Fully spent" sat in the spending-status dropdown and was written straight
 * into the row, so one click skipped the entire close-out contract — no invoice
 * coverage check, no close-out milestone, no RTP posture rebuild — and, before
 * PATCH existed, permanently, because the close-out route answers
 * `already_closed` to every subsequent attempt.
 *
 * These pin both halves of the fix: the value is gone from the dropdown, and the
 * legitimate need it was serving (a workspace importing awards that closed years
 * ago) has an explicit path that says what it is.
 *
 * UPDATED 2026-08-22: the creator is a guided flow. Every assertion below is
 * the one it always made — the helpers reach the step holding the field first,
 * and the closure basis now lives on a step that appears only when the box is
 * ticked. Nothing was weakened to make it pass.
 */

/** As an owner or admin by default; `false` is a member (awards.close). */
function renderCreator(canRecordClosure = true) {
  return render(
    <ProjectFundingAwardCreator
      projectId="44444444-4444-4444-8444-444444444444"
      opportunityOptions={[]}
      canRecordClosure={canRecordClosure}
      calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
    />
  );
}

/** A caller that passes no permission at all. */
function renderCreatorWithNoPermissionProp() {
  return render(<ProjectFundingAwardCreator projectId="44444444-4444-4444-8444-444444444444" opportunityOptions={[]} calendar={null} />);
}

function next() {
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
}

/** Open the flow, answer the required name, and land on the spending step. */
function openToSpending() {
  fireEvent.click(screen.getByTestId("funding-award-creator-open"));
  fireEvent.change(screen.getByLabelText("Award name"), {
    target: { value: "Historic ATP award" },
  });
  fireEvent.change(screen.getByLabelText("Awarded amount"), { target: { value: "$500,000" } });
  next();
}

/** From the spending step to the last one, where the submit lives. */
function advanceToEnd(throughClosure: boolean) {
  next();
  if (throughClosure) next();
}

function submit() {
  fireEvent.click(screen.getByRole("button", { name: "Save the award" }));
}

describe("the award form on the award conditions page", () => {
  // 20:00 UTC on December 28 is already December 29 in Guam and still the 28th in California.
  it.each([
    ["Pacific/Guam", "2026-12-29"],
    ["America/Los_Angeles", "2026-12-28"],
  ])("takes today from the workspace calendar in %s", async (zone, today) => {
    vi.useFakeTimers({ now: new Date("2026-12-28T20:00:00Z"), toFake: ["Date"] });
    try {
      const answers: Record<string, unknown> = {
        funding_opportunities: { id: "opp-1", workspace_id: WS_A, project_id: P1, program_id: null, title: "2027 call", pursuit_kind: "grant", expected_award_amount: null },
        funding_awards: [],
        workspace_members: { role: "member" },
        workspaces: { time_zone: zone, home_country_code: "US" },
      };
      createClientMock.mockResolvedValue({
        auth: { getUser: async () => ({ data: { user: { id: ME } } }) },
        from: (table: string) => {
          const query = {
            select: () => query,
            eq: () => query,
            order: async () => ({ data: answers[table], count: 0, error: null }),
            maybeSingle: async () => ({ data: answers[table], error: null }),
          };
          return query;
        },
      });
      render(await AwardConditionsPage({ searchParams: Promise.resolve({ opportunityId: "opp-1" }) }));
      openToSpending();
      advanceToEnd(false);
      expect(screen.getByLabelText("Obligated on")).toHaveAttribute("max", today);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ProjectFundingAwardCreator", () => {
  beforeEach(() => {
    refreshMock.mockReset();
    vi.restoreAllMocks();
  });

  it.each([
    ["a member", () => renderCreator(false)],
    ["a caller that passes no permission", renderCreatorWithNoPermissionProp],
  ] as const)("hides the already-closed option from %s and says who may use it (review 95)", (_who, renderIt) => {
    renderIt();
    openToSpending();
    expect(screen.queryByLabelText(/This award closed before it was recorded here/)).toBeNull();
    expect(screen.getByText("Only an owner or admin can mark an award as already closed.")).toBeInTheDocument();
  });

  it("offers no way to create an award already closed from the status dropdown", () => {
    renderCreator();
    openToSpending();

    const statusOptions = Array.from(
      (screen.getByLabelText("Spending status") as HTMLSelectElement).options
    ).map((option) => option.value);

    expect(statusOptions).toEqual(["not_started", "active", "delayed"]);
    expect(statusOptions).not.toContain("fully_spent");
  });

  it("sends a named import-closure intent, never a bare closed status", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ awardId: "award-1", closureBasis: "recorded_on_import" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCreator();
    openToSpending();
    fireEvent.click(screen.getByLabelText(/This award closed before it was recorded here/));
    // Ticking the box opens a step that an ordinary award never sees.
    next();
    fireEvent.change(screen.getByLabelText("Basis for the closure (required)"), {
      target: { value: "Closed by the county in FY22; final invoice held by the sponsor." },
    });
    next();
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));

    expect(body.recordClosedOnImport).toEqual({
      note: "Closed by the county in FY22; final invoice held by the sponsor.",
    });
    // The two are mutually exclusive at the API — sending both is a 400, because
    // they are two statements about the same field.
    expect(body.spendingStatus).toBeUndefined();

    // The confirmation must not borrow the words an earned close-out uses.
    expect(
      await screen.findByText(/recorded as closed on your statement/i)
    ).toBeTruthy();
    expect(screen.getByText(/No invoice coverage was checked/)).toBeTruthy();
  });

  it("offers both award deadlines, and sends the lapse date it was given", async () => {
    /**
     * THE ONLY PLACE A LAPSE DATE CAN BE ENTERED, so this is the test that says
     * the column is reachable at all. A capability no planner can get to is
     * this repository's most-repeated defect, and a reminder about a date
     * nobody can type in is exactly that shape.
     *
     * The two fields are asserted TOGETHER and given different values: a form
     * that wired the new input to the obligation state — or that posted the
     * same string twice — passes a single-field fixture and fails this one.
     *
     * MUTATION-VERIFIED: pointing `expenditureDeadlineAt` at the obligation
     * state fails on the obligation assertion; dropping the field from the POST
     * body fails on the lapse one.
     *
     * The lapse date is a day, sent as midnight UTC of the day typed, whatever
     * the browser's time zone. As a date and time it was stored as an instant:
     * 5 p.m. Pacific on June 30 became midnight UTC on July 1, and My Work, the
     * project page and the reminder all showed July 1. With the old
     * datetime-local field this test fails: the field refuses a plain date.
     */
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ awardId: "award-1", closureBasis: null }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCreator();
    openToSpending();
    advanceToEnd(false);
    fireEvent.change(screen.getByLabelText("Obligation due (America/Chicago)"), {
      target: { value: "2026-09-30T00:00" },
    });
    const lapseDate = screen.getByLabelText(/Expenditure deadline/) as HTMLInputElement;
    expect(lapseDate.type).toBe("date");
    fireEvent.change(lapseDate, { target: { value: "2028-06-30" } });

    // Asserted BEFORE submitting: the flow closes on success, so the sentence
    // explaining what a lapse date is must be checked while the step carrying
    // it is on screen — the only moment a planner reads it. Checked against the
    // step's own text rather than with `getByText`, which matches per element
    // and could not see this hint beside its field.
    expect(document.querySelector("dialog")?.textContent ?? "").toContain(
      "funds must be spent by"
    );

    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));

    // Midnight on the workspace's clock, whatever zone the browser is in.
    expect(body.obligationDueAt).toBe("2026-09-30T05:00:00.000Z");
    expect(body.expenditureDeadlineAt).toBe("2028-06-30T00:00:00.000Z");
  });

  it("puts an award recorded with June 30 on June 30 in a Pacific workspace", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ awardId: "award-1", closureBasis: null }),
    });
    vi.stubGlobal("fetch", fetchMock);

    // Typed in a Pacific browser: the day must not move with the browser's zone.
    const originalZone = process.env.TZ;
    let body: Record<string, unknown>;
    try {
      process.env.TZ = "America/Los_Angeles";
      renderCreator();
      openToSpending();
      advanceToEnd(false);
      fireEvent.change(screen.getByLabelText(/Expenditure deadline/), { target: { value: "2027-06-30" } });
      submit();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    } finally {
      if (originalZone === undefined) delete process.env.TZ;
      else process.env.TZ = originalZone;
    }
    expect(body.expenditureDeadlineAt).toBe("2027-06-30T00:00:00.000Z");

    // The route stores the posted value as it is; My Work reads it back.
    const db = buildDb();
    db.funding_awards = [
      {
        id: "a-june-30",
        workspace_id: WS_A,
        project_id: P1,
        title: body.title,
        obligation_due_at: null,
        expenditure_deadline_at: body.expenditureDeadlineAt,
        spending_status: body.spendingStatus,
        risk_flag: body.riskFlag,
      },
    ];
    const spendByAt = async (now: string) => {
      const result = await loadMyWork(createFakeSupabase(db).client, {
        workspaceId: WS_A,
        userId: ME,
        roster: ROSTER,
        now: new Date(now),
        calendar: PACIFIC_CALENDAR,
      });
      return result.items.filter((item) => item.sourceId === "award_expenditures");
    };

    // 5:30 p.m. Pacific on June 30: the day is not over.
    const onTheDay = await spendByAt("2027-07-01T00:30:00Z");
    expect(onTheDay.map((item) => [item.id, item.detail, item.isOverdue])).toEqual([
      ["a-june-30", "Funds must be spent by Jun 30, 2027", false],
    ]);
    expect(comingUpFromMyWork(onTheDay, "America/Los_Angeles").map((entry) => [entry.dueOn, entry.overdue])).toEqual([
      ["2027-06-30", false],
    ]);
    // Once June 30 has ended everywhere, it is overdue.
    expect((await spendByAt("2027-07-01T12:00:00Z")).map((item) => item.isOverdue)).toEqual([true]);
  });

  it("sends no lapse date when the field is left blank", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ awardId: "award-1", closureBasis: null }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCreator();
    openToSpending();
    advanceToEnd(false);
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.expenditureDeadlineAt).toBeUndefined();
  });

  it("will not send an import closure with no stated basis", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    renderCreator();
    openToSpending();
    fireEvent.click(screen.getByLabelText(/This award closed before it was recorded here/));
    // The closure step opens; leaving its basis blank must stop the flow there.
    next();
    next();

    expect(await screen.findAllByText(/needs a written basis/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's specific reason rather than a bare headline when a create is refused", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        error: "An award cannot be created already closed by choosing a spending status",
        details: "…send a `recordClosedOnImport` intent with a written basis.",
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCreator();
    openToSpending();
    advanceToEnd(false);
    submit();

    // The API's `details` carries the way through; dropping it would leave the
    // planner with a refusal and no next step.
    expect(await screen.findByText(/recordClosedOnImport/)).toBeTruthy();
  });

  it("keeps a planned obligation out of the actual date", () => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    try {
      renderCreator();
      openToSpending();
      advanceToEnd(false);
      const actual = screen.getByLabelText("Obligated on");
      fireEvent.change(actual, { target: { value: "2099-01-01" } });
      submit();
      expect(actual).toHaveValue("2099-01-01");
      expect(send).not.toHaveBeenCalled();
      expect(screen.getAllByText(/today or earlier/).length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps an ordinary open award free of any closure claim", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ awardId: "award-1", closureBasis: null }),
    });
    vi.stubGlobal("fetch", fetchMock);

    renderCreator();
    openToSpending();
    advanceToEnd(false);
    submit();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body));

    expect(body.spendingStatus).toBe("not_started");
    expect(body.recordClosedOnImport).toBeUndefined();
    expect(await screen.findByText("Historic ATP award saved.")).toBeTruthy();
  });
});
