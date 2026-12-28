// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import React from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { MyWorkBoard } from "@/components/my-work/my-work-board";
import { DEPARTED_ASSIGNEE_SENTENCE } from "@/lib/workspaces/roster";
import type { MyWorkScope } from "@/lib/my-work/types";
import type { ProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import { buildDb, loadSeededMyWork, P1, ROSTER } from "./helpers/fake-my-work-tables";

/**
 * WHAT THE PLANNER ACTUALLY SEES — rendered from items the REAL loader built
 * over the seeded workspace, never from hand-written props.
 *
 * That distinction is this repository's recorded lesson and it is the whole
 * reason this file imports the fake rather than describing five items: a board
 * test fed a described fixture proves the renderer against a workspace the
 * product may not be able to produce. Here, if the loader stops emitting an
 * assignee id, or starts calling a settled invoice open, these assertions
 * change.
 *
 * MUTATION-VERIFIED (2026-08-11), each reverted after: rendering the departed
 * assignee as a blank instead of the shared sentence, dropping the scope
 * toggles from the empty state, and reporting an unreadable block as empty.
 * MUTATION-VERIFIED AGAIN (2026-08-21) for the review queue — see the tail of
 * this file.
 */

async function renderBoard(
  options: {
    scope?: MyWorkScope;
    roster?: ProjectAssigneeRoster;
    failures?: Record<string, string>;
    isViewer?: boolean;
    empty?: boolean;
    otherWorkspaceDecisionPackageWork?: Array<{ workspaceId: string; workspaceName: string }>;
  } = {}
) {
  const { result } = await loadSeededMyWork({
    scope: options.scope,
    roster: options.roster ?? ROSTER,
    failures: options.failures,
    db: options.empty ? emptyDb() : undefined,
    readOnly: options.isViewer,
  });
  render(
    <MyWorkBoard
      scope={result.scope}
      items={result.items}
      perSource={result.perSource}
      limitPerSource={result.limitPerSource}
      readFailureSummary={result.reads.describe()}
      roster={options.roster ?? ROSTER}
      departedIncludedInUnassigned={result.departedIncludedInUnassigned}
      isViewer={options.isViewer ?? false}
      otherWorkspaceDecisionPackageWork={options.otherWorkspaceDecisionPackageWork}
      timeZone="UTC"
    />
  );
  return result;
}

/** The same workspace with its projects but no records at all. */
function emptyDb() {
  const db = buildDb();
  for (const table of Object.keys(db)) {
    if (table !== "projects") db[table] = [];
  }
  return db;
}

function blockNamed(heading: string) {
  const title = screen.getByText(heading);
  const surface = title.closest("article");
  if (!surface) throw new Error(`no surface around "${heading}"`);
  return within(surface);
}

describe("my work — the board", () => {
  it("discloses unreadable plan actions in both dated and undated blocks", async () => {
    await renderBoard({ empty: true, failures: { land_use_plan_implementation_actions: "permission denied" } });
    expect(blockNamed("Work without a due date").getByText(/We could not check all work without a due date/)).toBeVisible();
    expect(blockNamed("Work with due dates").queryByText("Nothing dated is assigned to you right now.")).toBeNull();
  });
  it("names and links directly to decision-package work in another workspace", async () => {
    await renderBoard({
      otherWorkspaceDecisionPackageWork: [{
        workspaceId: "bbbbbbbb-0000-4000-8000-000000000002",
        workspaceName: "Review workspace",
      }],
    });

    expect(screen.getByText("Decision-package work is waiting in another workspace.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open Review workspace" })).toBeVisible();
  });

  it("leads with what is overdue, and says so in words rather than in colour", async () => {
    await renderBoard();
    const dated = blockNamed("Work with due dates");

    expect(dated.getByText("Deliverable overdue")).toBeInTheDocument();
    expect(dated.getByText("Existing conditions memo")).toBeInTheDocument();
    expect(dated.getByText("Submittal due")).toBeInTheDocument();
    // The deep link goes to the record, not just to the project.
    expect(dated.getByText("Authorization packet").closest("a")?.getAttribute("href")).toContain(
      "#project-submittal-s-mine"
    );
  });

  it("names a departed member's work instead of leaving it blank", async () => {
    await renderBoard({ scope: "unassigned" });
    const dated = blockNamed("Work with due dates");

    // The row is present AND it says what happened to its owner. A blank chip
    // here would read as ordinary unassigned work and a stale name would be a
    // lie about the team.
    expect(dated.getByText("Traffic count summary")).toBeInTheDocument();
    expect(dated.getByText(DEPARTED_ASSIGNEE_SENTENCE)).toBeInTheDocument();
  });

  it("refuses to claim anything about assignees when the roster could not be read", async () => {
    await renderBoard({ scope: "all_projects", roster: { ok: false } });

    expect(
      screen.getAllByText("Assignee unavailable: the team roster could not be read").length
    ).toBeGreaterThan(0);
    // And it does not silently narrow "unassigned" without saying so.
    expect(screen.queryByText(DEPARTED_ASSIGNEE_SENTENCE)).toBeNull();
  });

  it("shows workspace deadlines with no owner attached to them", async () => {
    await renderBoard();
    const workspace = blockNamed("Shared deadlines");

    expect(workspace.getByText("Active transportation program call")).toBeInTheDocument();
    expect(workspace.getByText("Decision overdue")).toBeInTheDocument();
    expect(workspace.getByText("Invoice 2026-004")).toBeInTheDocument();
    // Nothing in this block carries an assignee chip of any kind.
    expect(workspace.queryByText(DEPARTED_ASSIGNEE_SENTENCE)).toBeNull();
    expect(workspace.queryByText("planner@example.gov")).toBeNull();
  });

  it("names the blocked project and the gate holding it", async () => {
    await renderBoard();
    const blocked = blockNamed("Blocked projects");
    expect(blocked.getByText(/Everyone in the workspace sees the same holds/)).toBeInTheDocument();

    // Twice: the block's row is titled with the project, and the row's chip
    // links to it — the item IS the project here, not a record inside it.
    expect(blocked.getAllByText("Corridor Rehabilitation").length).toBe(2);
    expect(blocked.getByText(/Environmental \+ CEQA VMT Method Gate/)).toBeInTheDocument();
    expect(blocked.queryByText(/G03_ENVIRONMENTAL/)).toBeNull();
    expect(blocked.getAllByRole("link", { name: "Corridor Rehabilitation" }).map((link) => link.getAttribute("href")))
      .toEqual(["/projects/" + P1 + "#project-governance", "/projects/" + P1]);
    expect(blocked.getByText(/Cultural resources survey outstanding/)).toBeInTheDocument();
  });

  it("withholds a clear status when project holds could not be checked", async () => {
    await renderBoard({ empty: true, failures: { stage_gate_decisions: "Unavailable" } });
    const blocked = blockNamed("Blocked projects");
    expect(blocked.getByText(/could not check for holds/)).toBeInTheDocument();
    expect(blocked.queryByText(/No review step has a recorded hold/)).toBeNull();
  });

  it("offers the other views from the empty state instead of stopping there", async () => {
    await renderBoard({ empty: true });
    const dated = blockNamed("Work with due dates");

    expect(dated.getByText("Nothing dated is assigned to you right now.")).toBeInTheDocument();
    // Nathaniel's decision: the empty state carries the toggles.
    expect(dated.getByText("Unassigned")).toBeInTheDocument();
    expect(dated.getByText("All my projects")).toBeInTheDocument();
    expect(dated.getByText("Unassigned").closest("a")?.getAttribute("href")).toBe(
      "/my-work?scope=unassigned"
    );
  });

  it("tells a viewer why their list is empty rather than leaving a blank panel", async () => {
    await renderBoard({ empty: true, isViewer: true });

    expect(
      screen.getByText(
        /Viewers can read everything here but are not given project work/
      )
    ).toBeInTheDocument();
    // A viewer still gets the workspace's deadlines block — it is the part of
    // this page a read-only role can act on.
    expect(screen.getByText("Shared deadlines")).toBeInTheDocument();
  });

  it("leaves out for a viewer the reviews only an editor can clear, and says so", async () => {
    const reviews = () => screen.getByTestId("my-work-needs-review");
    await renderBoard({ scope: "all_projects" });
    expect(within(reviews()).getAllByText("Awaiting review").length).toBeGreaterThan(0);
    cleanup();

    await renderBoard({ scope: "all_projects", isViewer: true });
    expect(within(reviews()).queryByText("Awaiting review")).toBeNull();
    expect(within(reviews()).queryByText("Run failed")).toBeNull();
    expect(within(reviews()).getByText(/listed only for people who can edit/)).toBeInTheDocument();
    // Dated work and holds are facts a viewer may read.
    expect(screen.getByText("Existing conditions memo")).toBeInTheDocument();
    expect(blockNamed("Blocked projects").getAllByText("Corridor Rehabilitation").length).toBe(2);
  });

  it("says a block is unavailable rather than empty when its read failed", async () => {
    await renderBoard({
      empty: false,
      failures: {
        project_deliverables: "permission denied",
        active_project_milestones: "permission denied",
        active_project_submittals: "permission denied",
      },
    });
    const dated = blockNamed("Work with due dates");

    expect(
      dated.getByText(/We could not check all due dates. You may still have work due/)
    ).toBeInTheDocument();
    expect(dated.queryByText("Nothing dated is assigned to you right now.")).toBeNull();
    // And the disclosure names the lanes, so the reader knows what to disbelieve.
    expect(screen.getByText(/could not read project deliverables/)).toBeInTheDocument();
  });

  it.each(["funding_awards", "land_use_plan_process_records", "land_use_plan_review_releases"])(
    "does not rule out deadlines when %s is unreadable",
    async (table) => {
      await renderBoard({ empty: true, failures: { [table]: "permission denied" } });
      const shared = blockNamed("Shared deadlines");
      expect(shared.getByText(/We could not check all shared deadlines/)).toBeInTheDocument();
      expect(shared.queryByText(/No shared deadlines are listed/)).toBeNull();
    }
  );

  it("checks both lists when work program reviews cannot be read", async () => {
    await renderBoard({ empty: true, failures: { program_work_program_reviews: "permission denied" } });
    expect(blockNamed("Work with due dates").getByText(/We could not check all due dates/)).toBeVisible();
    expect(blockNamed("Work without a due date").getByText(/We could not check all work/)).toBeVisible();
  });

  it("keeps a missing work program period separate from dated reviews", async () => {
    await renderBoard({ empty: true, failures: { work_program_reporting_periods: "permission denied" } });
    expect(blockNamed("Work with due dates").getByText("Nothing dated is assigned to you right now.")).toBeInTheDocument();
    expect(blockNamed("Work without a due date").getByText(/We could not check all work/)).toBeVisible();
  });

  it("shows incomplete deadlines alongside records that still loaded", async () => {
    await renderBoard({
      failures: {
        program_work_program_reviews: "permission denied",
        land_use_plan_review_releases: "permission denied",
      },
    });
    expect(blockNamed("Work with due dates").getByText("Some due dates are unavailable.")).toBeVisible();
    expect(blockNamed("Work without a due date").getByText("Some work without a due date is unavailable.")).toBeVisible();
    const shared = blockNamed("Shared deadlines");
    expect(shared.getByText("Some shared deadlines are unavailable.")).toBeVisible();
    expect(shared.getByText("Invoice 2026-004")).toBeInTheDocument();
  });

  it("names the migration when the assignee column is not deployed yet", async () => {
    await renderBoard({
      failures: {
        project_deliverables: "column project_deliverables.assignee_user_id does not exist",
      },
    });

    expect(screen.getByText(/20260811000006/)).toBeInTheDocument();
    // A pending migration is not an outage: it does not join the read-failure
    // sentence.
    expect(screen.queryByText(/could not read project deliverables/)).toBeNull();
  });
});

/**
 * THE REVIEW QUEUE, RENDERED. Mutation-verified 2026-08-21, each reverted after:
 * reporting the block empty while a lane was unreadable (1 failure), and
 * collapsing the three lane labels into one generic "this block" sentence (1).
 */
describe("my work — the review queue on screen", () => {
  it("shows what is waiting on a person, from three different modules", async () => {
    await renderBoard();
    const waiting = blockNamed("Pending reviews and decisions");

    // One comment, one failed run, one draft — the three lanes, side by side,
    // which is the whole point of the block.
    expect(waiting.getByText(/The crossing at 4th and Main/)).toBeInTheDocument();
    expect(waiting.getByText("Corridor screening — build alternative")).toBeInTheDocument();
    expect(waiting.getByText("Draft narrative: Existing conditions")).toBeInTheDocument();
    // Nothing here is presented as belonging to anyone.
    expect(waiting.queryByText(DEPARTED_ASSIGNEE_SENTENCE)).toBeNull();
    expect(waiting.getByText("Flagged")).toBeInTheDocument();
    // Both failed runs, including the one whose worker died without writing a
    // cause — which says so rather than reading as though it were fine.
    expect(waiting.getAllByText("Run failed")).toHaveLength(2);
    expect(waiting.getByText(/No cause recorded/)).toBeInTheDocument();
  });

  it("names the lane that could not be read instead of calling the block empty", async () => {
    await renderBoard({
      empty: true,
      failures: { engagement_items: "permission denied for table engagement_items" },
    });
    const waiting = blockNamed("Pending reviews and decisions");

    // The lane is NAMED: three modules feed this block, and "could not be read"
    // without saying which one is a sentence nobody can act on.
    expect(waiting.getByText(/comments to moderate could not be read/)).toBeInTheDocument();
    expect(waiting.getByText(/we could not check for pending reviews/)).toBeInTheDocument();
    expect(waiting.queryByText(/No items are listed for review/)).toBeNull();
  });

  it.each([
    ["reports", "report packets"],
    ["funding_opportunity_safety_seeds", "SS4A applications with linked safety evidence"],
  ])("keeps the review list open when %s cannot be checked", async (table, label) => {
    await renderBoard({ empty: true, failures: { [table]: "permission denied" } });
    const reviews = blockNamed("Pending reviews and decisions");
    expect(reviews.getByTestId("my-work-needs-review-unreadable")).toHaveTextContent(label);
    expect(reviews.queryByText(/No items are listed for review/)).toBeNull();
  });

  it("keeps other reviews visible when comments are unavailable", async () => {
    await renderBoard({ failures: { engagement_items: "permission denied" } });
    const waiting = blockNamed("Pending reviews and decisions");
    expect(waiting.getByText(/comments to moderate could not be read, so this list is incomplete/)).toBeInTheDocument();
    expect(waiting.getByText("Draft narrative: Existing conditions")).toBeInTheDocument();
    expect(waiting.queryByText(/No items are listed for review/)).toBeNull();
  });

  it("says the queue is clear only when all sources read clear", async () => {
    await renderBoard({ empty: true });
    const waiting = blockNamed("Pending reviews and decisions");

    expect(waiting.getByText(/No items are listed for review/)).toHaveTextContent("Failed model runs appear here for 30 days.");
    expect(blockNamed("Blocked projects").getByText("No review step has a recorded hold in effect.")).toBeInTheDocument();
    expect(blockNamed("Shared deadlines").getByText("No shared deadlines are listed.")).toBeInTheDocument();
  });
});

it.each(["contract_work_reviews","contract_pending_reviews"])("does not claim an empty contract review section when %s fails",async(source)=>{
 await renderBoard({empty:true,failures:{[source==="contract_work_reviews"?"contract_delivery_my_work":"contract_pending_my_work"]:"Synthetic missing review lane"}});const block=screen.getByTestId("my-work-needs-review");expect(within(block).getByTestId("my-work-needs-review-unreadable")).toHaveTextContent("we could not check for pending reviews");expect(within(block).queryByText(/No items are listed/)).toBeNull();
});
