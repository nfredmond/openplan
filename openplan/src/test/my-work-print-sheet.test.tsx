// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import React from "react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { MyWorkBoard } from "@/components/my-work/my-work-board";
import { MyWorkPrintSheet } from "@/components/my-work/my-work-print-sheet";
import { buildWeekAhead } from "@/lib/my-work/week-ahead";
import type { MyWorkScope } from "@/lib/my-work/types";
import type { ProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import type { LoadedWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { DEPARTED_ASSIGNEE_SENTENCE } from "@/lib/workspaces/roster";

import { buildDb, loadSeededMyWork, ME, P1, ROSTER, WS_A, type Db } from "./helpers/fake-my-work-tables";

/**
 * THE WEEK-AHEAD SHEET, BUILT FROM THE QUEUE THE REAL LOADER READ.
 *
 * The seeded clock is noon UTC on August 11, 2026. Three things can make a
 * printed sheet wrong without anyone noticing: an item filed under the wrong
 * heading because its day was read in UTC, a sheet that looks complete when a
 * source stopped at its cap, and a sheet that prints one clipped screen
 * because it sits inside the fixed app surface.
 */

const TODAY = "2026-08-11";
const LA = "America/Los_Angeles";
const TOKYO = "Asia/Tokyo";

function deliverable(id: string, title: string, dueDate: string) {
  return { id, project_id: P1, title, summary: null, status: "not_started", due_date: dueDate, owner_label: null, assignee_user_id: ME };
}

function withWindowRows(): Db {
  const db = buildDb();
  db.project_deliverables.push(
    deliverable("d-today", "Due today", "2026-08-11"),
    deliverable("d-10", "Due in ten days", "2026-08-21"),
    deliverable("d-14", "Due on the last day", "2026-08-25"),
    deliverable("d-15", "Due a day past the window", "2026-08-26"),
    deliverable("d-30", "Due in thirty days", "2026-09-10")
  );
  return db;
}

async function sheetFor(options: { db?: Db; scope?: MyWorkScope; limitPerSource?: number; today?: string; now?: Date; timeZone?: string; calendar?: Partial<LoadedWorkspaceCalendar>; roster?: ProjectAssigneeRoster; failures?: Record<string, string> } = {}) {
  const timeZone = options.timeZone ?? "UTC";
  const { result } = await loadSeededMyWork({ ...options, timeZone });
  return { result, sheet: buildWeekAhead(result, {
    today: options.today ?? TODAY,
    calendar: {
      timeZone,
      source: "workspace_setting",
      setting: timeZone,
      fallback: { timeZone: "UTC", source: "utc_fallback" },
      readError: null,
      ...options.calendar,
    },
    roster: options.roster ?? ROSTER,
  }) };
}

const titles = (rows: ReadonlyArray<{ title: string }>) => rows.map((row) => row.title);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the week-ahead sheet's lists", () => {
  it("files dated work as overdue or due in the next 14 days, and leaves later work out", async () => {
    const { sheet } = await sheetFor({ db: withWindowRows() });
    expect(titles(sheet.overdue)).toContain("Existing conditions memo");
    expect(titles(sheet.overdue)).not.toContain("Due today");
    expect(titles(sheet.dueSoon)).toEqual(expect.arrayContaining(["Due today", "Due in ten days", "Due on the last day"]));
    for (const later of ["Due a day past the window", "Due in thirty days"]) {
      expect(titles(sheet.dueSoon)).not.toContain(later);
      expect(titles(sheet.overdue)).not.toContain(later);
    }
    expect(sheet.today).toBe("Aug 11, 2026");
    expect(sheet.mayBeMissing).toBeNull();
    expect(sheet.sourceUnavailable).toBe(false);
  });

  it("lists holds and reviews, which have no date", async () => {
    const { result, sheet } = await sheetFor();
    expect(titles(sheet.blocked)).toEqual(titles(result.items.filter((item) => item.block === "blocked_projects")));
    expect(titles(sheet.reviews)).toEqual(titles(result.items.filter((item) => item.block === "needs_review")));
    expect(sheet.blocked.length).toBeGreaterThan(0);
    expect(sheet.reviews.length).toBeGreaterThan(0);
    expect(sheet.blocked[0].due).toBeNull();
  });

  it("lists open work without a deadline, and says what state it is in", async () => {
    const db = buildDb();
    Object.assign(db.project_submittals.find((row) => row.id === "s-mine")!, { status: "revise_and_resubmit" });
    const { result, sheet } = await sheetFor({ db });
    const undated = result.items.filter((item) => item.block === "undated");
    expect(titles(sheet.undated)).toEqual(titles(undated));
    const packet = undated.find((item) => item.id === "s-mine")!;
    expect(sheet.undated.find((row) => row.title === packet.title)).toMatchObject({
      about: expect.stringMatching(/^Returned for revision · /), project: "Corridor Rehabilitation", who: expect.stringContaining("@"), due: null,
    });
    // One more open issue than the list holds is said, like any other capped source.
    db.project_issues.push({ ...db.project_issues.find((row) => row.id === "i-mine")!, id: "i-two" });
    expect((await sheetFor({ db, limitPerSource: 1 })).sheet.mayBeMissing).toContain("issues");
  });

  it("calls an invoice's date what My Work calls it", async () => {
    const { result, sheet } = await sheetFor({ scope: "all_projects" });
    const invoices = result.items.filter((item) => item.sourceId === "invoice_windows" && item.block === "workspace_deadlines");
    const printed = [...sheet.overdue, ...sheet.dueSoon].filter((row) => titles(invoices).includes(row.title));
    expect(printed.length).toBeGreaterThan(0);
    expect(new Set(printed.map((row) => row.about))).toEqual(new Set(["Invoice due"]));
  });

  it("lists each group by day, whatever kind of work it is, and says what kind of date each is", async () => {
    const db = withWindowRows();
    const call = (id: string, title: string, fields: Record<string, unknown>) => ({
      id, workspace_id: WS_A, project_id: P1, title, opportunity_status: "open", decision_state: "pursue", agency_name: null,
      closes_at: null, decision_due_at: null, has_source_backed_issuance: false, ...fields,
    });
    db.funding_opportunities.push(
      call("f-old", "Oldest call", { closes_at: "2026-01-05T18:00:00+00:00" }),
      call("f-questions", "Sidewalk proposal", { pursuit_kind: "proposal", questions_due_at: "2026-08-19T18:00:00+00:00", closes_at: "2026-08-24T18:00:00+00:00" })
    );
    const { sheet } = await sheetFor({ db, scope: "all_projects" });
    for (const rows of [sheet.overdue, sheet.dueSoon]) {
      const days = rows.map((row) => Date.parse(row.due as string));
      expect(days.length).toBeGreaterThan(2);
      expect(days).toEqual([...days].sort((left, right) => left - right));
    }
    expect(sheet.overdue[0]).toMatchObject({ title: "Oldest call", about: "Application due" });
    expect(sheet.dueSoon.filter((row) => row.title === "Sidewalk proposal").map((row) => row.about)).toEqual(["Questions due", "Application due"]);
  });

  it("gives the reason beside a blocked project, and says what a comment is", async () => {
    const { result, sheet } = await sheetFor();
    const hold = result.items.find((item) => item.block === "blocked_projects");
    expect(hold?.detail).toBeTruthy();
    expect(sheet.blocked[0].about).toBe(hold?.detail);
    const comment = result.items.find((item) => item.sourceId === "engagement_moderation");
    expect(sheet.reviews.find((row) => row.title === comment?.title)?.about).toBe(`${comment?.badge.label} · ${comment?.detail}`);
  });

  it("places a call closing at 8 p.m. Pacific on its Pacific day", async () => {
    const db = buildDb();
    db.funding_opportunities.push({
      id: "f-evening",
      workspace_id: WS_A,
      project_id: P1,
      title: "Evening call",
      opportunity_status: "open",
      decision_state: "pursue",
      // 8 p.m. Pacific on August 11: the 12th in UTC and in Tokyo.
      closes_at: "2026-08-12T03:00:00+00:00",
      decision_due_at: null,
      agency_name: null,
    });
    // Noon in Los Angeles on the 12th, the day after it closed.
    const pacific = await sheetFor({ db, timeZone: LA, today: "2026-08-12", now: new Date("2026-08-12T19:00:00Z") });
    expect(titles(pacific.sheet.overdue)).toContain("Evening call");
    expect(pacific.sheet.overdue.find((row) => row.title === "Evening call")?.due).toBe("Aug 11, 2026");

    // 5 a.m. in Tokyo on the 12th: it closes at noon there.
    const tokyo = await sheetFor({ db, timeZone: TOKYO, today: "2026-08-12", now: new Date("2026-08-11T20:00:00Z") });
    expect(titles(tokyo.sheet.overdue)).not.toContain("Evening call");
    expect(titles(tokyo.sheet.dueSoon)).toContain("Evening call");
  });

  it("says who holds each item: the assignee, a departed assignee, and a recorded owner", async () => {
    const { sheet } = await sheetFor({ scope: "all_projects" });
    const who = (title: string) => [...sheet.overdue, ...sheet.dueSoon].find((row) => row.title === title)?.who;
    const me = ROSTER.ok ? ROSTER.members.find((member) => member.userId === ME)?.email : null;
    expect(me).toBeTruthy();
    expect(who("Existing conditions memo")).toBe(me);
    expect(who("Traffic count summary")).toBe(DEPARTED_ASSIGNEE_SENTENCE);
    expect(who("Public meeting materials")).toBe("Owner: Outside design consultant");
    expect(sheet.overdue.find((row) => row.title === "Existing conditions memo")?.project).toBe("Corridor Rehabilitation");
  });

  it("says there may be more when a source returned its full cap, and only then", async () => {
    const capped = await sheetFor({ db: withWindowRows(), limitPerSource: 2 });
    expect(capped.sheet.mayBeMissing).toMatch(/^There may be more than this sheet lists\. It stops at 2 of each of these: .*deliverables.*\.$/);
    // My Work stops at the same number, so the paper does not send the reader back to it.
    expect(capped.sheet.mayBeMissing).not.toContain("My Work");
    // The cap really did hold back work due soon: the overdue rows came first.
    expect(titles(capped.sheet.dueSoon)).not.toContain("Due in ten days");

    // A hold history longer than the cap is not a capped list of holds.
    const db = buildDb();
    const longHistory = Array.from({ length: 30 }, (_, index) => ({
      ...db.stage_gate_decisions[0],
      id: `g-old-${String(index).padStart(2, "0")}`,
      decided_at: `2026-07-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
    }));
    db.stage_gate_decisions.push(...longHistory);
    expect((await sheetFor({ db })).sheet.mayBeMissing).toBeNull();
  });
});

describe("the printed sheet", () => {
  async function renderSheet(options: Parameters<typeof sheetFor>[0] & { readFailureSummary?: string | null } = {}) {
    const { sheet, result } = await sheetFor(options);
    const view = render(
      <MyWorkPrintSheet
        sheet={sheet}
        workspaceName="River Valley Council"
        scopeLabel="Assigned to me"
        readFailureSummary={options.readFailureSummary ?? result.reads.describe()}
      />
    );
    return { view, paper: screen.getByTestId("my-work-print-sheet") };
  }

  it("sits straight under the body, outside the page, so the app surface cannot clip it", async () => {
    const { view, paper } = await renderSheet({ db: withWindowRows() });
    expect(paper.parentElement).toBe(document.body);
    expect(view.container.contains(paper)).toBe(false);
    // The button is on the page; nothing on the paper is a control.
    expect(within(view.container).getByRole("button", { name: "Print" })).toBeTruthy();
    expect(paper.querySelector("button, a, nav")).toBeNull();
  });

  it("prints the workspace, the day, the view and the five lists as tables", async () => {
    const { paper } = await renderSheet({ db: withWindowRows() });
    expect(paper.textContent).toContain("River Valley Council · Aug 11, 2026 · Assigned to me");
    expect(within(paper).getByRole("heading", { level: 1 }).textContent).toBe("Next 14 days");
    const blocked = within(paper).getByRole("heading", { name: "Blocked projects" }).parentElement as HTMLElement;
    expect(within(blocked).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Project", "Reason"]);
    expect(within(paper).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual([
      "Overdue",
      "Due in the next 14 days",
      "Work without a due date",
      "Blocked projects",
      "Pending reviews and decisions",
    ]);
    const dueSoon = within(paper).getByRole("heading", { name: "Due in the next 14 days" }).parentElement as HTMLElement;
    expect(within(dueSoon).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Item", "Date for", "Project", "Who", "Due"]);
    const row = within(dueSoon).getByText("Due in ten days").closest("tr") as HTMLElement;
    expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "Due in ten days",
      "Deliverable",
      "Corridor Rehabilitation",
      expect.stringContaining("@"),
      "Aug 21, 2026",
    ]);
    expect(within(dueSoon).queryByText("Due in thirty days")).toBeNull();
    expect(paper.textContent).not.toContain("There may be more");
  });

  it("says beside the date when the workspace's calendar was not the one used", async () => {
    const unset = await sheetFor({ calendar: { source: "utc_fallback", setting: null } });
    expect(unset.sheet.today).toBe("Aug 11, 2026 (UTC, no workspace time zone set)");
    const unread = await sheetFor({ calendar: { source: "utc_fallback", setting: null, readError: "connection reset" } });
    expect(unread.sheet.today).toBe("Aug 11, 2026 (UTC, workspace calendar unavailable)");
  });

  it("prints the cap sentence and the read-failure sentence, so the paper never reads as complete", async () => {
    const { paper } = await renderSheet({ db: withWindowRows(), limitPerSource: 2, failures: { funding_opportunities: "connection reset" } });
    expect(paper.textContent).toMatch(/There may be more than this sheet lists\. It stops at 2 of each of these: .*deliverables/);
    expect(paper.textContent).toContain("grant opportunities");
  });

  it("says when the Unassigned view leaves out work left by people who have gone", async () => {
    const sentence = "Work left by people who have left the team is not listed.";
    const noRoster: ProjectAssigneeRoster = { ok: false };
    expect((await renderSheet({ scope: "unassigned", roster: noRoster })).paper.textContent).toContain(sentence);
    cleanup();
    expect((await renderSheet({ scope: "unassigned" })).paper.textContent).not.toContain(sentence);
    cleanup();
    expect((await renderSheet({ scope: "assigned", roster: noRoster })).paper.textContent).not.toContain(sentence);
  });

  it("says None listed under an empty heading", async () => {
    const db = buildDb();
    for (const table of Object.keys(db)) db[table] = [];
    const { paper } = await renderSheet({ db });
    expect(within(paper).getAllByText("None listed.")).toHaveLength(5);
    expect(paper.querySelector("table")).toBeNull();
  });

  it("opens the print dialog from the button", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    await renderSheet();
    fireEvent.click(screen.getByRole("button", { name: "Print" }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("is on My Work when the page hands the board a sheet, in every view", async () => {
    for (const scope of ["assigned", "unassigned", "all_projects"] as const) {
      const { result, sheet } = await sheetFor({ scope });
      const props = {
        scope: result.scope,
        items: result.items,
        perSource: result.perSource,
        limitPerSource: result.limitPerSource,
        readFailureSummary: null,
        roster: ROSTER,
        departedIncludedInUnassigned: true,
        isViewer: false,
        timeZone: "UTC",
      };
      render(<MyWorkBoard {...props} weekAhead={sheet} workspaceName="River Valley Council" />);
      expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
      expect(screen.getByTestId("my-work-print-sheet").textContent).toContain("River Valley Council");
      cleanup();
      render(<MyWorkBoard {...props} />);
      expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
      expect(screen.queryByTestId("my-work-print-sheet")).toBeNull();
      cleanup();
    }
  });
});

describe("the sheet's print rules", () => {
  const css = readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");
  const [screenRules, printRules = ""] = css
    .slice(css.indexOf("My Work print sheet"), css.indexOf(":root {"))
    .split("@media print");

  it("hides the sheet on screen, and on paper hides everything else under the body", () => {
    expect(screenRules.replace(/\s+/g, " ")).toContain(".my-work-print-sheet { display: none; }");
    const paper = printRules.replace(/\s+/g, " ");
    expect(paper).toContain("body:has(> .my-work-print-sheet) > :not(.my-work-print-sheet) { display: none !important; }");
    expect(paper).toContain(".my-work-print-sheet { display: block;");
    // A page that fills the screen must let the sheet run onto a second page.
    expect(paper).toMatch(/body:has\(> \.my-work-print-sheet\) \{ height: auto !important; overflow: visible !important;/);
  });
});
