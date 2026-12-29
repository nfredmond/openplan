import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { blankComments } from "./migrations/read-migrations";
import { describe, expect, it } from "vitest";
import {
  assessProjectDelete,
  PROJECT_DELETE_CACHES,
  PROJECT_DELETE_RELATIONS,
} from "@/lib/projects/project-delete-preconditions";

const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations");

/**
 * Every table that declares a foreign key to `projects`, read from the
 * migrations rather than from a list someone remembered to update.
 */
function tablesReferencingProjects(): Set<string> {
  const referencing = new Set<string>();

  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(".sql"))) {
    const sql = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");

    // Inline column definitions: `project_id uuid REFERENCES public.projects(id)`,
    // and the ALTER form used when a link is added to an existing table.
    for (const match of sql.matchAll(
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?([a-z0-9_]+)"?\s*\(([\s\S]*?)\n\);/gi
    )) {
      const [, table, body] = match;
      if (/REFERENCES\s+(?:public\.)?projects\s*\(/i.test(body)) referencing.add(table);
    }

    for (const match of sql.matchAll(
      /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?"?([a-z0-9_]+)"?([\s\S]*?);/gi
    )) {
      const [, table, body] = match;
      if (/REFERENCES\s+(?:public\.)?projects\s*\(/i.test(body)) referencing.add(table);
    }
  }

  referencing.delete("projects");
  return referencing;
}

describe("project delete preconditions", () => {
  it("knows about every table that references projects", () => {
    const known = new Set([...PROJECT_DELETE_RELATIONS.map((relation) => relation.table), ...PROJECT_DELETE_CACHES]);
    const missing = [...tablesReferencingProjects()].filter((table) => !known.has(table)).sort();

    expect(
      missing,
      "These tables hold a foreign key to projects but are absent from PROJECT_DELETE_RELATIONS, " +
        "so a project delete would destroy or orphan their rows without the refusal ever mentioning " +
        "them. Add each one with the severity and cascade behaviour its foreign key declares."
    ).toEqual([]);
  });

  it("keeps the inventory honest — no relation that is not a real foreign key", () => {
    const real = tablesReferencingProjects();
    const stale = PROJECT_DELETE_RELATIONS.map((relation) => relation.table)
      .filter((table) => !real.has(table))
      .sort();

    expect(stale, "Listed as referencing projects but no migration declares that foreign key.").toEqual([]);
  });

  // Opening Safety fills this table. It must never count as project content.
  it("lets a project go when it holds only looked-up roads, and takes them with it", () => {
    expect(PROJECT_DELETE_CACHES).toEqual(["safety_road_cells"]);
    expect(PROJECT_DELETE_RELATIONS.map((relation) => relation.table)).not.toContain("safety_road_cells");
    expect(assessProjectDelete({ safety_road_cells: 400 }, { projectId: "p1" }).deletable).toBe(true);
    const sql = readFileSync(path.join(MIGRATIONS_DIR, "20261229010000_safety_road_cells.sql"), "utf8");
    expect(sql).toMatch(/project_id uuid NOT NULL REFERENCES public\.projects\(id\) ON DELETE CASCADE/);
  });

  it("allows deleting a project that carries nothing", () => {
    const assessment = assessProjectDelete({}, { projectId: "p1" });

    expect(assessment.deletable).toBe(true);
    expect(assessment.blockers).toEqual([]);
    expect(assessment.hasCommitments).toBe(false);
  });

  it("preserves immutable BCA versions without suggesting removal of their history", () => {
    const assessment = assessProjectDelete({ project_bca_versions: 2 }, { projectId: "p1" });
    expect(assessment.deletable).toBe(false);
    expect(assessment.blockers[0]).toMatchObject({
      table: "project_bca_versions", count: 2, behavior: "cascade", href: "/grants/bca/p1",
    });
    expect(assessment.alternative).toContain("Saved benefit-cost analyses stay intact");
    expect(assessment.alternative).not.toContain("remove the attached records");
  });

  it("preserves immutable Safety generation custody and names the inherited cascade", () => {
    const assessment = assessProjectDelete(
      { report_safety_snapshot_persistence: 1, reports: 10 }, { projectId: "p1" }
    );
    expect(assessment.deletable).toBe(false);
    expect(assessment.hasCommitments).toBe(true);
    expect(assessment.blockers[0]).toMatchObject({
      table: "report_safety_snapshot_persistence", column: "project_id", count: 1,
      severity: "blocking", behavior: "cascade", href: "/reports",
    });
    expect(assessment.blockers[0].reason).toContain("would be destroyed along with the project");
    expect(assessment.blockers[0].reason).toContain("snapshot hash and source revisions");
    expect(assessment.headline).toContain("retained Safety evidence");
    expect(assessment.alternative).toContain("status to complete");
    expect(assessment.alternative).toContain("immutable Safety generation custody stay intact");
    expect(assessment.alternative).not.toContain("remove the attached records");
  });

  it("preserves immutable award handoff revisions under the direct NO ACTION project FK", () => {
    const sql = blankComments(readFileSync(path.join(MIGRATIONS_DIR, "20261018000003_award_condition_handoff.sql"), "utf8"));
    const revisions = sql.match(/CREATE TABLE public\.funding_award_handoff_revisions\s*\(([\s\S]*?)\n\);/)?.[1];
    expect(revisions).toMatch(/project_id uuid NOT NULL REFERENCES public\.projects\(id\),/);
    const assessment = assessProjectDelete({ funding_award_handoff_revisions: 2 }, { projectId: "p1" });
    expect(assessment.deletable).toBe(false);
    expect(assessment.hasCommitments).toBe(true);
    expect(assessment.blockers).toHaveLength(1);
    expect(assessment.blockers[0]).toMatchObject({
      table: "funding_award_handoff_revisions", column: "project_id", count: 2,
      severity: "blocking", behavior: "restrict", href: "/grants",
    });
    expect(assessment.blockers[0].reason).toContain("immutable history preserves reviewed award terms and receipts");
    expect(assessment.alternative).toContain("status to complete");
    expect(assessment.alternative).toContain("immutable award handoff history stays intact and attributable");
    expect(assessment.alternative).not.toContain("remove the attached records");
  });

  it("preserves Safety comparison revisions and names their non-cascading project reference", () => {
    const assessment = assessProjectDelete({ report_safety_comparison_revisions: 1 }, { projectId: "p1" });
    expect(assessment.deletable).toBe(false);
    expect(assessment.hasCommitments).toBe(true);
    expect(assessment.blockers[0]).toMatchObject({
      table: "report_safety_comparison_revisions", column: "project_id", count: 1,
      severity: "blocking", behavior: "restrict", href: "/reports",
    });
    expect(assessment.blockers[0].reason).toContain("prevent project deletion");
    expect(assessment.blockers[0].reason).not.toContain("would be destroyed");
    expect(assessment.alternative).toContain("Saved Safety input comparisons stay intact");
    expect(assessment.alternative).not.toContain("funding and invoicing history");
  });

  it("refuses a project that carries work, and says where it lives", () => {
    const assessment = assessProjectDelete({ reports: 2, model_runs: 5 }, { projectId: "p1" });

    expect(assessment.deletable).toBe(false);
    expect(assessment.blockers.map((blocker) => blocker.table)).toEqual(["model_runs", "reports"]);
    expect(assessment.blockers.every((blocker) => blocker.href.length > 0)).toBe(true);
    expect(assessment.alternative).toContain("status to complete");
  });

  it.each(["assistant_provider_connections", "assistant_provider_turns"])("preserves %s without suggesting the history can be deleted", table => {
    const outcome = assessProjectDelete({[table]:1}, {projectId:"p1"});
    expect(outcome.deletable).toBe(false);expect(outcome.alternative).toContain("private Planner Agent history stay intact");
    expect(outcome.alternative).not.toContain("remove the attached records");
  });

  it("distinguishes work that would be destroyed from work that would be orphaned", () => {
    const assessment = assessProjectDelete({ reports: 1, model_runs: 1 }, { projectId: "p1" });

    const reports = assessment.blockers.find((blocker) => blocker.table === "reports");
    const runs = assessment.blockers.find((blocker) => blocker.table === "model_runs");

    expect(reports?.behavior).toBe("cascade");
    expect(reports?.reason).toContain("deleted along with the project");
    expect(runs?.behavior).toBe("orphan");
    expect(runs?.reason).toContain("stop being attributed");
  });

  it("treats funder-facing money as a commitment, ranked first and answered differently", () => {
    const assessment = assessProjectDelete(
      { reports: 9, billing_invoice_records: 1 },
      { projectId: "p1" }
    );

    expect(assessment.hasCommitments).toBe(true);
    // Commitments outrank a larger pile of ordinary evidence.
    expect(assessment.blockers[0]?.table).toBe("billing_invoice_records");
    expect(assessment.headline).toContain("meant to outlive");
    // "Delete the children first" is not honest advice for an invoice already
    // sent to a funder, so that sentence must not appear.
    expect(assessment.alternative).not.toContain("remove the attached records");
  });

  it("counts a funding award as a commitment even though its rows would cascade", () => {
    const assessment = assessProjectDelete({ funding_awards: 1 }, { projectId: "p1" });

    expect(assessment.hasCommitments).toBe(true);
    expect(assessment.blockers[0]?.behavior).toBe("cascade");
    expect(assessment.blockers[0]?.reason).toContain("destroyed");
  });

  it("substitutes the project id into module links", () => {
    const assessment = assessProjectDelete({ project_spend_entries: 1 }, { projectId: "abc" });
    expect(assessment.blockers[0]?.href).toBe("/projects/abc");
  });

  it("reads a zero count as empty and a missing count as empty only when told", () => {
    // A relation explicitly counted at zero is not a blocker.
    expect(assessProjectDelete({ reports: 0 }, { projectId: "p1" }).deletable).toBe(true);
    // The route refuses outright when a relation could not be COUNTED at all;
    // that path never reaches this function, which is why absence reads as zero.
    expect(assessProjectDelete({}, { projectId: "p1" }).deletable).toBe(true);
  });

  // The projection question — that counting these relations must not name a
  // column two of them do not have — moved to
  // `reference-count-projection-guard.test.ts`. It used to live here as an
  // assertion that this one route file CONTAINED a particular literal string,
  // which broke as soon as the projection moved into a shared helper (as it
  // should have: it tested a substring, not a property) and which said nothing
  // about the other 1,100 queries in the codebase.

  it("upgrades a constrained-and-costed RTP placement to a commitment", () => {
    /**
     * The 2026-08-05 decision record's rule, implemented 2026-08-10:
     * "blocking only when the placement is constrained AND costed". A priced
     * line item in a fiscally constrained programme has standing beyond the
     * project — deleting the project removes it from a financial element a
     * board may already have adopted — so the refusal must say THAT, not the
     * generic evidence sentence.
     */
    const upgraded = assessProjectDelete(
      { project_rtp_cycle_links: 2 },
      { projectId: "p1", constrainedCostedPlacementCount: 1 }
    );
    expect(upgraded.deletable).toBe(false);
    expect(upgraded.hasCommitments).toBe(true);
    const blocker = upgraded.blockers.find((entry) => entry.table === "project_rtp_cycle_links");
    expect(blocker?.severity).toBe("blocking");
    expect(blocker?.reason).toContain("constrained AND costed");
    expect(blocker?.reason).toContain("1 RTP portfolio placement of this project's 2 RTP portfolio placements");
    // Commitments sort first even when another relation has a larger count.
    const mixed = assessProjectDelete(
      { project_rtp_cycle_links: 1, reports: 10 },
      { projectId: "p1", constrainedCostedPlacementCount: 1 }
    );
    expect(mixed.blockers[0]?.table).toBe("project_rtp_cycle_links");
  });

  it("keeps uncosted or unconstrained placements as evidence — candidates stay deletable-shaped", () => {
    // Blanket blocking was refused deliberately: it would make every project
    // linked to any cycle read as a funding commitment, including uncosted
    // candidates, which is most of them.
    for (const filteredCount of [0, null, undefined]) {
      const assessment = assessProjectDelete(
        { project_rtp_cycle_links: 3 },
        { projectId: "p1", constrainedCostedPlacementCount: filteredCount }
      );
      const blocker = assessment.blockers.find((entry) => entry.table === "project_rtp_cycle_links");
      expect(blocker?.severity, String(filteredCount)).toBe("evidence");
      expect(assessment.hasCommitments, String(filteredCount)).toBe(false);
    }
  });

  it("guards the guard — the inventory covers both cascade behaviours and both severities", () => {
    expect(PROJECT_DELETE_RELATIONS.length).toBeGreaterThanOrEqual(30);
    expect(PROJECT_DELETE_RELATIONS.some((r) => r.behavior === "cascade")).toBe(true);
    expect(PROJECT_DELETE_RELATIONS.some((r) => r.behavior === "orphan")).toBe(true);
    expect(PROJECT_DELETE_RELATIONS.some((r) => r.severity === "blocking")).toBe(true);
    expect(PROJECT_DELETE_RELATIONS.some((r) => r.severity === "evidence")).toBe(true);
    // Every relation must be actionable: a blocker a planner cannot navigate to
    // is a dead end.
    expect(PROJECT_DELETE_RELATIONS.every((r) => r.href.startsWith("/"))).toBe(true);
  });
});
