// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";

import { COMING_UP_KIND_LABELS, comingUpFromMyWork } from "@/lib/dashboard/coming-up";
import type { MyWorkItem } from "@/lib/my-work/types";
import { buildDb, idsOf, loadSeededMyWork as load, P1, P_B, WS_A, WS_B, type Db } from "./helpers/fake-my-work-tables";

/**
 * A proposal's written-questions deadline in My Work and Coming up.
 *
 * NOW is 2026-08-11T12:00Z. A deadline that has passed leaves the list, because
 * nothing on the record can answer it.
 */
function opportunity(id: string, overrides: Record<string, unknown>) {
  return {
    id,
    workspace_id: WS_A,
    project_id: P1,
    title: `Opportunity ${id}`,
    opportunity_status: "open",
    decision_state: "monitor",
    pursuit_kind: "proposal",
    has_source_backed_issuance: false,
    closes_at: "2026-09-30T23:00:00+00:00",
    questions_due_at: "2026-09-01T17:00:00+00:00",
    decision_due_at: null,
    agency_name: "City of Fresno",
    ...overrides,
  };
}

function seededDb(): Db {
  const db = buildDb();
  db.funding_opportunities = [
    opportunity("q-watching", {}),
    opportunity("q-pursuing", { decision_state: "pursue", questions_due_at: "2026-08-11T22:00:00+00:00" }),
    opportunity("q-past", { questions_due_at: "2026-08-11T11:00:00+00:00" }),
    opportunity("q-undated", { questions_due_at: null }),
    opportunity("q-skipped", { decision_state: "skip" }),
    opportunity("q-submitted", { decision_state: "under_review" }),
    opportunity("q-archived", { opportunity_status: "archived" }),
    opportunity("q-grant", { pursuit_kind: "grant" }),
    opportunity("q-elsewhere", { workspace_id: WS_B, project_id: P_B }),
  ];
  return db;
}

const questions = (items: MyWorkItem[]) => items.filter((item) => item.sourceId === "proposal_questions_due");

describe("my work, questions deadlines on proposals", () => {
  it("lists only deadlines still ahead on proposals that can still be answered, soonest first", async () => {
    const { result } = await load({ db: seededDb() });
    expect(idsOf(questions(result.items))).toEqual(["q-pursuing", "q-watching"]);
    expect(result.perSource.proposal_questions_due).toEqual({ count: 2, pending: false, failed: false });
  });

  it("names the date and links to the opportunity", async () => {
    const [, item] = questions((await load({ db: seededDb() })).result.items);
    expect(item).toMatchObject({
      badge: { label: "Questions due", tone: "info" },
      detail: "City of Fresno · questions due Sep 1, 2026",
      isOverdue: false,
      href: "/grants?focusOpportunityId=q-watching#funding-opportunity-q-watching",
    });
    expect("assigneeUserId" in item).toBe(false);
  });

  it("keeps passed deadlines from using up the list", async () => {
    const db = seededDb();
    db.funding_opportunities = [
      ...Array.from({ length: 25 }, (_, index) => opportunity(`q-old-${index}`, { questions_due_at: "2026-08-01T17:00:00+00:00" })),
      ...db.funding_opportunities,
    ];
    expect(idsOf(questions((await load({ db })).result.items))).toEqual(["q-pursuing", "q-watching"]);
  });

  it("appears in Coming up beside the closing date", async () => {
    const coming = comingUpFromMyWork(questions((await load({ db: seededDb() })).result.items), "UTC");
    expect(coming.map((entry) => [entry.kind, entry.dueOn])).toEqual([
      ["questions-due", "2026-08-11"],
      ["questions-due", "2026-09-01"],
    ]);
    expect(COMING_UP_KIND_LABELS["questions-due"]).toBe("Questions due");
  });
});
