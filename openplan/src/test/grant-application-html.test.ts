import { SAFETY_SEED_CAVEAT } from "@/lib/grants/safety-seed-origin";
import { describe, expect, it } from "vitest";

import {
  APPLICATION_EXPORT_STANDING_CAVEATS,
  applicableStandingCaveats,
  buildGrantApplicationHtml,
  type GrantApplicationExportData,
  type GrantApplicationExportSection,
} from "@/lib/grants/application-html";
import { countOutstandingRequiredAttachments } from "@/lib/grants/application-draft-stamps";
import { GRANT_MODELING_PLANNING_CAVEAT } from "@/lib/grants/modeling-evidence";
import { BCA_NARRATIVE_CAVEAT } from "@/lib/bca/parameters";
import { ENGAGEMENT_NARRATIVE_CAVEAT } from "@/lib/grants/engagement-evidence";
import { KB_NARRATIVE_CAVEAT } from "@/lib/grants/kb-evidence";
import { APPLICATION_SECTION_STATUS_LABELS, type ApplicationAttachmentRow, type ApplicationSectionRow } from "@/lib/grants/application";
import type { EvidenceAppendix } from "@/lib/grants/evidence-appendices";

const OPPORTUNITY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";

function section(overrides: Partial<ApplicationSectionRow> = {}): ApplicationSectionRow {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    workspace_id: WORKSPACE_ID,
    opportunity_id: OPPORTUNITY_ID,
    section_key: "project-narrative",
    title: "Project description and scope",
    guidance: null,
    sort_order: 0,
    source: "catalog",
    suggested_evidence: [],
    ai_drafting_enabled: true,
    status: "final",
    final_markdown: "This corridor **matters** to the region. [fact:fact_1]",
    finalized_from_draft_id: null,
    finalized_by: "22222222-2222-4222-8222-222222222222",
    finalized_at: "2026-07-27T02:00:00.000Z",
    updated_by: "22222222-2222-4222-8222-222222222222",
    created_at: "2026-07-27T00:00:00.000Z",
    updated_at: "2026-07-27T02:00:00.000Z",
    ...overrides,
  };
}

function exportSection(
  overrides: Partial<ApplicationSectionRow> = {},
  provenance: Partial<GrantApplicationExportSection["provenance"]> = {}
): GrantApplicationExportSection {
  return {
    section: section(overrides),
    provenance: {
      origin: "operator_authored",
      model: null,
      groundedSentenceCount: null,
      totalSentenceCount: null,
      finalizedBy: "Workspace admin",
      finalizedAt: "2026-07-27T02:00:00.000Z",
      ...provenance,
    },
  };
}

function attachment(overrides: Partial<ApplicationAttachmentRow> = {}): ApplicationAttachmentRow {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    workspace_id: WORKSPACE_ID,
    opportunity_id: OPPORTUNITY_ID,
    attachment_key: "letters-of-support",
    title: "Letters of support",
    guidance: null,
    required: true,
    status: "missing",
    kb_document_id: null,
    report_artifact_id: null,
    note: null,
    sort_order: 0,
    updated_by: null,
    created_at: "2026-07-27T00:00:00.000Z",
    updated_at: "2026-07-27T00:00:00.000Z",
    ...overrides,
  };
}

function exportData(overrides: Partial<GrantApplicationExportData> = {}): GrantApplicationExportData {
  return {
    opportunity: {
      id: OPPORTUNITY_ID,
      title: "Corridor safety package",
      agency_name: "State transportation commission",
      summary: "A grant application assembled from workspace evidence.",
      expected_award_amount: 500000,
      closes_at: "2026-09-30T00:00:00.000Z",
      opportunity_status: "open",
      decision_state: "pursue",
    },
    programTitle: "Active Transportation Program",
    sections: [exportSection()],
    attachments: [attachment()],
    generatedAt: "2026-07-27T03:00:00.000Z",
    ...overrides,
  };
}

describe("buildGrantApplicationHtml", () => {
  it("renders a complete self-contained document: cover, sections, checklist, provenance", () => {
    const html = buildGrantApplicationHtml(exportData());

    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Corridor safety package");
    expect(html).toContain("State transportation commission");
    expect(html).toContain("Active Transportation Program");
    expect(html).toContain("$500,000");
    // Final markdown renders through the chapter renderer, citation tokens stripped.
    expect(html).toContain("<strong>matters</strong>");
    expect(html).not.toContain("[fact:");
    // Checklist table and provenance appendix are present.
    expect(html).toContain("Attachment checklist");
    expect(html).toContain("Letters of support");
    expect(html).toContain("Provenance appendix");
    expect(html).toContain("Typed or pasted into OpenPlan");
    expect(html).toContain("No OpenPlan AI draft linked");
    expect(html).not.toMatch(/Operator-authored|No model/);
    // The finalizer prints as the role the route resolved, never the stored user id.
    expect(html).toContain('<td><span class="nowrap">Workspace admin</span></td>');
    expect(html).not.toContain("22222222-2222-4222-8222-222222222222");
    // No external assets — a strict offline document.
    expect(html).not.toMatch(/src="http/);
    expect(html).not.toMatch(/href="http/);
  });

  it("names a status as the screen does and says a draft changed without saying who changed it", () => {
    const html = buildGrantApplicationHtml(exportData({
      sections: [
        exportSection({ final_markdown: "Edited text." }, { origin: "ai_draft_edited" }),
        exportSection({ id: "56565656-5656-4656-8656-565656565656", sort_order: 1 }, { origin: "safety_seed_operator_edited" }),
        exportSection(
          { id: "57575757-5757-4757-8757-575757575757", status: "operator_review", final_markdown: null, sort_order: 2 },
          { origin: "none", finalizedBy: null, finalizedAt: null }
        ),
      ],
    }));
    // One map serves the workspace and the export (the workspace test reads the same words on screen).
    expect(APPLICATION_SECTION_STATUS_LABELS.operator_review).toBe("Staff review");
    expect(html).toContain("<td>Staff review</td>");
    expect(html).toContain("AI draft, changed before it was finalized");
    expect(html).toContain("Safety plan draft (no AI), changed before it was finalized");
    // OpenPlan knows the final text differs from the linked draft, not who changed it or where.
    expect(html).not.toMatch(/Operator review|operator-edited|edited by (staff|the operator)|written by|authored by/i);
  });

  it("prints every time on the workspace calendar with its zone named (KI-2026-11-02-047)", () => {
    const html = buildGrantApplicationHtml(
      exportData({ calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" } })
    );

    // 00:00 UTC on September 30 is the evening of September 29 in Los Angeles.
    expect(html).toContain("<dt>Closes</dt><dd>September 29, 2026 at 17:00 (America/Los_Angeles)</dd>");
    expect(html).toContain("<dt>Assembled</dt><dd>July 26, 2026 at 20:00 (America/Los_Angeles)</dd>");
    // The provenance table's short form: the same day and time, the zone still named in the cell.
    expect(html).toContain('<td><span class="nowrap">Jul 26, 2026,</span> <span class="nowrap">19:00</span> (America/<wbr>Los_Angeles)</td>');
    // No server-locale shape survives anywhere.
    expect(html).not.toMatch(/\d{1,2}\/\d{1,2}\/2026/);
  });

  it("says UTC out loud when the workspace has no time zone, and keeps a date-only close date a day", () => {
    const html = buildGrantApplicationHtml(
      exportData({ opportunity: { ...exportData().opportunity, closes_at: "2026-09-30" } })
    );

    expect(html).toContain("<dt>Assembled</dt><dd>July 27, 2026 at 03:00 (UTC, no workspace time zone set)</dd>");
    expect(html).toContain("<dt>Closes</dt><dd>September 30, 2026</dd>");
  });

  it("escapes hostile values instead of letting them into the markup", () => {
    const html = buildGrantApplicationHtml(
      exportData({
        opportunity: {
          ...exportData().opportunity,
          title: 'Corridor <script>alert("x")</script> package',
          agency_name: '<img src="x" onerror="steal()">',
        },
        attachments: [attachment({ note: "<script>document.cookie</script>" })],
      })
    );

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=");
    expect(html).toContain("&lt;script&gt;");
  });

  it("keeps the standing caveats in cover order", () => {
    expect(APPLICATION_EXPORT_STANDING_CAVEATS).toEqual([
      GRANT_MODELING_PLANNING_CAVEAT,
      BCA_NARRATIVE_CAVEAT,
      ENGAGEMENT_NARRATIVE_CAVEAT,
      KB_NARRATIVE_CAVEAT,
      SAFETY_SEED_CAVEAT,
    ]);
  });

  it("lists no standing caveat for an operator-written application that cites no OpenPlan evidence (KI-2026-11-02-047)", () => {
    const html = buildGrantApplicationHtml(exportData());

    expect(applicableStandingCaveats(exportData())).toEqual([]);
    expect(html).not.toContain("Standing caveats.");
    for (const caveat of APPLICATION_EXPORT_STANDING_CAVEATS) {
      expect(html).not.toContain(caveat);
    }
  });

  it("lists the caveat of each kind of evidence the document carries, verbatim and only those", () => {
    const appendix = (key: string, status: EvidenceAppendix["status"]): EvidenceAppendix => ({
      key, letter: "A", title: key, status, statusNote: null, source: null, facts: [], table: null, figureSvg: null, notes: [],
    });
    const data = exportData({
      sections: [
        // An AI draft quoted the modeling caveat; the operator then cut it from the final text.
        exportSection({ final_markdown: "Edited text." }, { origin: "ai_draft_edited", sourceDraftText: `Model text. ${GRANT_MODELING_PLANNING_CAVEAT} [fact:fact_2]` }),
        // A section that is not final contributes nothing, even if its text quotes a caveat.
        exportSection(
          { id: "56565656-5656-4656-8656-565656565656", status: "drafting", final_markdown: KB_NARRATIVE_CAVEAT, sort_order: 1 },
          { origin: "none", finalizedBy: null, finalizedAt: null }
        ),
      ],
      evidenceAppendices: [appendix("bca", "included"), appendix("engagement", "missing")],
    });

    expect(applicableStandingCaveats(data)).toEqual([GRANT_MODELING_PLANNING_CAVEAT, BCA_NARRATIVE_CAVEAT]);
    const html = buildGrantApplicationHtml(data);
    const cover = html.slice(0, html.indexOf("</header>"));
    expect(cover).toContain("Standing caveats.");
    expect(cover).toContain(GRANT_MODELING_PLANNING_CAVEAT);
    expect(cover).toContain(BCA_NARRATIVE_CAVEAT);
    expect(cover).not.toContain(ENGAGEMENT_NARRATIVE_CAVEAT);
    expect(cover).not.toContain(KB_NARRATIVE_CAVEAT);
    expect(cover).not.toContain(SAFETY_SEED_CAVEAT);

    // Final text that quotes a caveat, and an included engagement appendix, each carry theirs.
    expect(
      applicableStandingCaveats(
        exportData({
          sections: [exportSection({ final_markdown: `Quoted. ${KB_NARRATIVE_CAVEAT}` })],
          evidenceAppendices: [appendix("engagement", "included")],
        })
      )
    ).toEqual([ENGAGEMENT_NARRATIVE_CAVEAT, KB_NARRATIVE_CAVEAT]);
  });

  it("stamps the document DRAFT when required attachments are outstanding", () => {
    const html = buildGrantApplicationHtml(
      exportData({
        attachments: [
          attachment(),
          attachment({ id: "67676767-6767-4767-8767-676767676767", attachment_key: "site-plan", title: "Site plan", status: "in_progress" }),
        ],
      })
    );

    expect(html).toContain("DRAFT: 2 required attachment(s) outstanding");
  });

  it("does not stamp DRAFT when every required item is attached or not applicable", () => {
    const html = buildGrantApplicationHtml(
      exportData({
        attachments: [
          attachment({ status: "attached", kb_document_id: "77777777-7777-4777-8777-777777777777" }),
          attachment({
            id: "67676767-6767-4767-8767-676767676767",
            attachment_key: "site-plan",
            title: "Site plan",
            status: "not_applicable",
          }),
        ],
      })
    );

    expect(html).not.toContain("DRAFT:");
  });

  it("renders a non-final section as a disclosed outstanding item, never as prose", () => {
    const html = buildGrantApplicationHtml(
      exportData({
        sections: [
          exportSection(),
          exportSection(
            {
              id: "56565656-5656-4656-8656-565656565656",
              section_key: "community-engagement",
              title: "Community engagement",
              status: "drafting",
              final_markdown: null,
              sort_order: 1,
            },
            { origin: "none", finalizedBy: null, finalizedAt: null }
          ),
        ],
      })
    );

    expect(html).toContain("Community engagement");
    expect(html).toContain("Not finalized");
    expect(html).toContain("no approved text exists for it yet");
  });

  it("keys the cover on pursuit kind: a proposal packet leads with the solicitation", () => {
    const html = buildGrantApplicationHtml(
      exportData({
        opportunity: {
          ...exportData().opportunity,
          pursuit_kind: "proposal",
          solicitation_number: "RFP-2026-014",
        },
      })
    );

    expect(html).toContain("Proposal packet");
    expect(html).toContain("Solicitation number");
    expect(html).toContain("RFP-2026-014");
    expect(html).toContain("Issuing agency");
    expect(html).toContain("Proposals due");
    // Grant framing does not leak onto a proposal cover.
    expect(html).not.toContain("Expected award");
    expect(html).not.toContain("Application packet");
  });

  it("keeps the grant cover for rows without a pursuit kind (pre-migration deployments)", () => {
    const html = buildGrantApplicationHtml(exportData());

    expect(html).toContain("Application packet");
    expect(html).toContain("Funder / agency");
    expect(html).not.toContain("Proposal packet");
    expect(html).not.toContain("Solicitation number");
  });

  it("discloses AI-draft provenance with model and grounding verdict", () => {
    const html = buildGrantApplicationHtml(
      exportData({
        sections: [
          exportSection(
            {},
            {
              origin: "ai_draft_unedited",
              model: "claude-opus-4-8",
              groundedSentenceCount: 4,
              totalSentenceCount: 4,
            }
          ),
        ],
      })
    );

    expect(html).toContain("AI draft, finalized unedited after its facts were checked");
    expect(html).toContain("claude-opus-4-8");
    expect(html).toContain("4 of 4 sentences grounded");
  });
});

describe("countOutstandingRequiredAttachments", () => {
  it("counts required items that are neither attached nor not-applicable", () => {
    expect(
      countOutstandingRequiredAttachments([
        attachment({ status: "missing" }),
        attachment({ status: "in_progress" }),
        attachment({ status: "attached" }),
        attachment({ status: "not_applicable" }),
        attachment({ required: false, status: "missing" }),
      ])
    ).toBe(2);
  });
});
