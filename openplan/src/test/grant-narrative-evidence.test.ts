import { deposit, invalidHistories } from "./helpers/request-receipt-rows";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { afterEach, describe, expect, it } from "vitest";
import {
  assembleOpportunityEvidence,
  buildOpportunityFactList,
  type NarrativeEvidenceOpportunity,
} from "@/lib/grants/narrative-evidence";

/**
 * A FAILED EVIDENCE READ IS NOT AN EMPTY EVIDENCE FAMILY.
 *
 * `assembleOpportunityEvidence` fans out eleven reads (plus dependent RTP
 * cycle/band reads exercised in grant-narrative-rtp-programming.test.ts) and
 * hands the result to the
 * grant-drafting prompts, which turn an empty family into a literal order to the
 * model — "Do not reference community input, public comments, or outreach
 * results." Every one of those reads answers a failure with the same empty value
 * it answers a genuine absence with, so unless the failure is REPORTED, the
 * prompt cannot tell "this agency ran no outreach" from "this query failed" and
 * states the first as fact inside a competitive federal grant application.
 *
 * WHY THE HARNESS RESOLVES ON `(table, columns)` RATHER THAN TABLE ALONE. A
 * mocked Supabase client hands back its fixture whatever the code asked for,
 * which is exactly why this defect class shipped undetected — a test that cannot
 * FAIL A NAMED READ never reaches the failure path and proves nothing. Two of
 * the ten reads are both `from("projects")` (the linked project, and the
 * workspace's completed-projects history for a proposal pursuit), so keying on
 * the table alone would fail them together and could not tell which subject the
 * loader named.
 */

type ReadResult = { data: unknown; error: { message: string } | null; count?: number | null };

const OPPORTUNITY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const REPORT_ID = "66666666-6666-4666-8666-666666666666";

function opportunity(
  overrides: Partial<NarrativeEvidenceOpportunity> = {}
): NarrativeEvidenceOpportunity {
  return {
    id: OPPORTUNITY_ID,
    workspace_id: WORKSPACE_ID,
    program_id: null,
    project_id: PROJECT_ID,
    title: "2027 ATP countywide active transportation call",
    opportunity_status: "open",
    decision_state: "pursue",
    agency_name: "CTC / Caltrans",
    expected_award_amount: 750000,
    summary: "Countywide ATP package opportunity.",
    ...overrides,
  };
}

/** The one read every failure case is measured against: everything succeeds, empty. */
function succeeding(table: string, columns: string): ReadResult {
  if (table === "projects" && !columns.includes("updated_at")) {
    return { data: { id: PROJECT_ID, name: "Main St Bridge" }, error: null };
  }
  if (table === "project_funding_profiles") return { data: null, error: null };
  // Reports must return a row, or the report_artifacts read never happens and
  // the artifacts lane below could not be exercised at all.
  if (table === "reports") {
    return {
      data: [
        {
          id: REPORT_ID,
          project_id: PROJECT_ID,
          title: "Corridor screening",
          updated_at: "2026-07-01T00:00:00.000Z",
          generated_at: "2026-07-01T00:00:00.000Z",
          latest_artifact_kind: null,
        },
      ],
      error: null,
    };
  }
  return { data: [], error: null };
}

/**
 * Every read the loader performs, with the subject it must report the failure
 * under. `matches` is what tells the two `projects` reads apart.
 */
const READS: ReadonlyArray<{
  subject: string;
  table: string;
  matches?: (columns: string) => boolean;
  proposalOnly?: boolean;
}> = [
  { subject: "the linked project", table: "projects", matches: (c) => !c.includes("updated_at") },
  { subject: "the project's funding profile", table: "project_funding_profiles" },
  { subject: "the project's funding awards", table: "funding_awards" },
  { subject: "the project's other funding opportunities", table: "funding_opportunities" },
  { subject: "the project's grant invoices", table: "billing_invoice_records" },
  { subject: "the project's reports", table: "reports" },
  { subject: "the project's benefit-cost screenings", table: "project_bca_screenings" },
  { subject: "the project's engagement campaigns", table: "engagement_campaigns" },
  { subject: "the project's report artifacts", table: "report_artifacts" },
  { subject: "the project's RTP programming record", table: "project_rtp_cycle_links" },
  {
    subject: "the workspace's completed projects",
    table: "projects",
    matches: (c) => c.includes("updated_at"),
    proposalOnly: true,
  },
];

function clientResolving(resolve: (table: string, columns: string) => ReadResult) {
  const readCalls: Array<{ table: string; columns: string; count?: "exact"; filters: Array<[string, unknown]> }> = [];
  return {
    readCalls,
    from(table: string) {
      let columns = "";
      let exactCount = false;
      const filters: Array<[string, unknown]> = [];
      const answer = (): ReadResult => {
        const result = resolve(table, columns);
        return exactCount && Array.isArray(result.data) && !Object.hasOwn(result, "count")
          ? { ...result, count: result.data.length }
          : result;
      };
      const chain: Record<string, unknown> = {
        select: (cols: string, options?: { count?: "exact" }) => {
          columns = cols;
          exactCount = options?.count === "exact";
          readCalls.push({ table, columns: cols, count: options?.count, filters });
          return chain;
        },
        maybeSingle: () => Promise.resolve(answer()),
        then: (ok: (value: unknown) => unknown, err?: (reason: unknown) => unknown) =>
          Promise.resolve(answer()).then(ok, err),
      };
      chain.eq = (column: string, value: unknown) => {
        filters.push([column, value]);
        return chain;
      };
      for (const method of ["neq", "not", "in", "order", "limit"]) {
        chain[method] = () => chain;
      }
      return chain;
    },
    // Knowledge Base retrieval swallows by contract; the crash-proximity read
    // does NOT, so it is dispatched by name and answered by `rpcResolver`.
    // The crash-proximity read pages, so its result also answers `.order` and
    // `.range`; a range answers its slice, at most 1,000 rows, as PostgREST does.
    rpc: (name: string) => {
      const result = Promise.resolve(
        name === "engagement_items_with_nearby_crashes"
          ? rpcResolver(name)
          : { data: [], error: null }
      );
      const chain = {
        order: () => chain,
        range: (from: number, toInclusive: number) =>
          result.then((read) =>
            Array.isArray(read.data)
              ? { ...read, data: read.data.slice(from, from + Math.min(toInclusive - from + 1, 1000)) }
              : read
          ),
        then: <T>(resolve: (value: ReadResult) => T, reject?: (reason: unknown) => unknown) => result.then(resolve, reject),
      };
      return chain;
    },
  };
}

/** What the crash-proximity RPC answers. Swapped per test; reset by default. */
let rpcResolver: (name: string) => ReadResult = () => ({ data: [], error: null });

/** One campaign on the linked project, so the lead-campaign read actually happens. */
function withLeadCampaign(table: string, columns: string): ReadResult {
  if (table === "engagement_campaigns") {
    return {
      data: [
        {
          id: "campaign-1",
          project_id: PROJECT_ID,
          title: "Ridge Road Listening Campaign",
          status: "active",
          updated_at: "2026-08-01T00:00:00.000Z",
          ai_synthesis_json: null,
          ai_synthesized_at: null,
          representativeness_json: null,
          representativeness_computed_at: null,
        },
      ],
      error: null,
    };
  }
  return succeeding(table, columns);
}

/** Every read succeeds except the one named — the only way to reach the failure path. */
function clientFailing(read: (typeof READS)[number], message: string) {
  return clientResolving((table, columns) => {
    const isSubject = table === read.table && (read.matches ? read.matches(columns) : true);
    return isSubject ? { data: null, error: { message } } : succeeding(table, columns);
  });
}

describe("assembleOpportunityEvidence — a failed read is reported, never answered as absence", () => {
  it.each([
    ["funding_awards", "id, awarded_amount, match_amount, match_posture, risk_flag, obligation_due_at, obligated_on, updated_at, created_at, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at, funding_opportunity_id, current_terms:funding_award_handoff_revisions!funding_awards_current_handoff_revision_id_id_project_id_w_fkey(state:terms->issuanceDisposition->>state)"],
    ["funding_opportunities", "id, expected_award_amount, decision_state, opportunity_status, closes_at, updated_at, created_at, has_source_backed_issuance"],
    ["billing_invoice_records", `id, funding_award_id, status, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, ${REQUEST_RECEIPT_COLUMNS}`],
  ])("requests the complete project-scoped funding projection from %s", async (table, columns) => {
    const client = clientResolving(succeeding);
    await assembleOpportunityEvidence(client, opportunity());
    const selected = client.readCalls.filter((read) => read.table === table).map((read) => ({
      ...read, columns: read.columns.split(",").map((column) => column.trim()).sort(),
    }));
    expect(selected).toEqual([
      { table, columns: columns.split(",").map((column) => column.trim()).sort(), count: "exact", filters: [["project_id", PROJECT_ID]] },
    ]);
  });

  it.each(["funding_awards", "funding_opportunities", "billing_invoice_records"].flatMap(
    (table) => [null, 1].map((count) => ({ table, count }))
  ))("refuses a missing or incomplete exact funding count for $table: $count", async ({ table: fundingTable, count }) => {
    const client = clientResolving((table, columns) => table === fundingTable
      ? { data: [], error: null, count }
      : succeeding(table, columns));
    await expect(assembleOpportunityEvidence(client, opportunity())).rejects.toThrow("Complete funding currency/version source sets are unavailable");
  });

  const paid = { id: "paid", funding_award_id: "award", status: "paid", amount: 1000,
    retention_percent: 0, retention_amount: 0, net_amount: 1000, due_date: null };
  function readInvoices(fields: object) {
    return assembleOpportunityEvidence(clientResolving((table, columns) => {
      if (table === "funding_awards") return { data: [{ id: "award", awarded_amount: 1000, match_amount: 0 }], error: null };
      if (table === "billing_invoice_records") return { data: [
        { ...paid, id: "first", status: "draft", request_receipts: [] }, { ...paid, ...fields },
      ], count: 2, error: null };
      return succeeding(table, columns);
    }), opportunity());
  }

  it.each(invalidHistories)("refuses grant evidence for $problem history on a later invoice", async ({ fields }) => {
    await expect(readInvoices(fields)).rejects.toThrow(/incomplete/i);
  });

  it("distinguishes a disallowance from an empty legacy payment history", async () => {
    expect((await readInvoices({ request_receipts: [deposit] })).fundingSummary?.paidReimbursementAmount).toBe(980);
    expect((await readInvoices({ request_receipts: [] })).fundingSummary?.paidReimbursementAmount).toBe(1000);
  });

  it("keeps the missing match count with the amount in grant evidence", async () => {
    const client = clientResolving((table, columns) => table === "funding_awards" ? { data: [
      { awarded_amount: 100, match_amount: 0, match_posture: "partial" },
      { awarded_amount: 500, match_amount: 120, currency_code: "CAD", current_handoff_revision_id: "revision" },
    ], error: null } : succeeding(table, columns));
    const bundle = await assembleOpportunityEvidence(client, opportunity());
    expect(buildOpportunityFactList(bundle).map(fact => fact.claim_text).join(" "))
      .toContain("120 CAD; 1 award left out of match: zero or not entered");
  });

  it("reports no failures when every read succeeds and genuinely finds nothing", async () => {
    const bundle = await assembleOpportunityEvidence(clientResolving(succeeding), opportunity());

    expect(bundle.readFailures).toEqual([]);
    // The evidence families really are empty — which is what makes the prompt's
    // "do not reference community input" instruction honest in THIS case, and
    // only in this case.
    expect(bundle.engagementEvidence).toBeNull();
    expect(bundle.bcaScreening).toBeNull();
  });

  it("reports a failed engagement-campaigns read, which is otherwise indistinguishable from no outreach", async () => {
    const read = READS.find((entry) => entry.table === "engagement_campaigns")!;
    const bundle = await assembleOpportunityEvidence(
      clientFailing(read, "permission denied for table engagement_campaigns"),
      opportunity()
    );

    expect(bundle.readFailures).toEqual([
      {
        subject: "the project's engagement campaigns",
        message: "permission denied for table engagement_campaigns",
      },
    ]);
    // THE POINT OF THE FIELD: the evidence itself looks exactly like an agency
    // that ran no outreach. Only `readFailures` separates the two.
    expect(bundle.engagementEvidence).toBeNull();
  });

  it.each(READS.filter((read) => !read.proposalOnly).map((read) => [read.subject, read] as const))(
    "reports a failed read of %s",
    async (subject, read) => {
      const pending = assembleOpportunityEvidence(clientFailing(read, `could not read ${read.table}`), opportunity());
      const bundle = await pending;

      expect(bundle.readFailures.map((failure) => failure.subject)).toEqual([subject]);
      expect(bundle.readFailures[0].message).toBe(`could not read ${read.table}`);
    }
  );

  it("reports a failed completed-projects read on a proposal pursuit", async () => {
    const read = READS.find((entry) => entry.proposalOnly)!;
    const bundle = await assembleOpportunityEvidence(
      clientFailing(read, "could not read the completed-projects history"),
      opportunity({ pursuit_kind: "proposal" })
    );

    expect(bundle.readFailures).toEqual([
      {
        subject: "the workspace's completed projects",
        message: "could not read the completed-projects history",
      },
    ]);
    // Null past performance and a failed read are the same value; the list is
    // what stops "this firm has completed nothing" being written into a proposal.
    expect(bundle.completedProjects).toBeNull();
  });

  it("names an error with no message rather than dropping the failure", async () => {
    const read = READS.find((entry) => entry.table === "engagement_campaigns")!;
    const bundle = await assembleOpportunityEvidence(clientFailing(read, "   "), opportunity());

    expect(bundle.readFailures).toEqual([
      { subject: "the project's engagement campaigns", message: "no message reported" },
    ]);
  });

  it("attempts no project reads, and so reports no failures, when no project is linked", async () => {
    const bundle = await assembleOpportunityEvidence(
      clientResolving(() => ({ data: null, error: { message: "should never be read" } })),
      opportunity({ project_id: null })
    );

    expect(bundle.readFailures).toEqual([]);
  });
});

describe("assembleOpportunityEvidence — the crash-proximity reading", () => {
  const CRASH_SUBJECT = "reported collisions near the lead engagement campaign's mapped comments";

  afterEach(() => {
    rpcResolver = () => ({ data: [], error: null });
  });

  it("reports a failed crash read instead of drafting as though nothing was near", async () => {
    // The whole point of the seam: an error and an empty campaign look
    // identical downstream. A drafter that cannot tell them apart writes a
    // federal application asserting a clean collision history it never read.
    rpcResolver = () => ({ data: null, error: { message: "permission denied for safety_crashes" } });

    const bundle = await assembleOpportunityEvidence(clientResolving(withLeadCampaign), opportunity());

    expect(bundle.readFailures.map((failure) => failure.subject)).toContain(CRASH_SUBJECT);
    expect(bundle.engagementEvidence?.leadCampaign.crashCorroboration).toBeNull();
  });

  it("attaches the reading when the crash read succeeds, and reports no failure", async () => {
    rpcResolver = () => ({
      data: [
        {
          id: "item-1",
          campaign_id: "campaign-1",
          category_id: null,
          title: null,
          body: "the crossing here is dangerous",
          latitude: 38.5968,
          longitude: -121.49,
          votes_count: 0,
          covered_by_ingest: true,
          coverage_years: [2024, 2025],
          coverage_severity_completeness: ["kabco_full"],
          crash_total: 5,
          fatal_count: 0,
          severe_injury_count: 1,
          injury_count: 2,
          pdo_count: 2,
          killed_total: 0,
          injured_total: 3,
          pedestrian_crashes: 1,
          bicyclist_crashes: 0,
          nearest_crash_meters: 12.4,
          earliest_crash_year: 2024,
          latest_crash_year: 2025,
        },
      ],
      error: null,
    });

    const bundle = await assembleOpportunityEvidence(clientResolving(withLeadCampaign), opportunity());

    expect(bundle.readFailures.map((failure) => failure.subject)).not.toContain(CRASH_SUBJECT);
    const corroboration = bundle.engagementEvidence?.leadCampaign.crashCorroboration;
    expect(corroboration?.coveredTotal).toBe(1);
    expect(corroboration?.withAnyCrash).toBe(1);
    // The radius is fixed for a citable fact and travels with the reading.
    expect(corroboration?.radiusMeters).toBe(100);
  });

  it("does not break grant drafting on a deployment that has not applied the migration", async () => {
    // THE DEFECT THIS PREVENTS, and it was live until the gate caught it.
    // PostgREST answers a missing function with "Could not find the function
    // … in the schema cache". This route REFUSES TO DRAFT when any read failed,
    // so classifying that as a failure would 500 every grant narrative on every
    // deployment during its migrate window — to protect an evidence family that
    // deployment cannot possibly have.
    rpcResolver = () => ({
      data: null,
      error: {
        message:
          "Could not find the function public.engagement_items_with_nearby_crashes(p_campaign_id, p_from_year, p_radius_meters, p_to_year, p_workspace_id) in the schema cache",
      },
    });

    const bundle = await assembleOpportunityEvidence(clientResolving(withLeadCampaign), opportunity());

    // No failure reported: this is a named operator step, not an outage.
    expect(bundle.readFailures).toEqual([]);
    // And no reading invented from it — nothing false is stated, exactly as for
    // a workspace that has acquired no crash data.
    expect(bundle.engagementEvidence?.leadCampaign.crashCorroboration).toBeNull();
  });

  it("reports a client that cannot make the call at all, rather than throwing through the bundle", async () => {
    // The assembler's contract is NEVER THROWS AND NEVER SWALLOWS. A throw here
    // would take every other evidence family down with it.
    const client = clientResolving(withLeadCampaign) as Record<string, unknown>;
    client.rpc = () => {
      throw new Error("rpc unavailable");
    };

    const bundle = await assembleOpportunityEvidence(client, opportunity());

    expect(bundle.readFailures.map((failure) => failure.subject)).toContain(CRASH_SUBJECT);
    expect(bundle.engagementEvidence?.leadCampaign.crashCorroboration).toBeNull();
    // The rest of the bundle survived.
    expect(bundle.engagementEvidence?.leadCampaign.title).toBe("Ridge Road Listening Campaign");
  });

  it("attempts no crash read at all when the project has no engagement campaign", async () => {
    const names: string[] = [];
    rpcResolver = (name) => {
      names.push(name);
      return { data: [], error: null };
    };

    const bundle = await assembleOpportunityEvidence(clientResolving(succeeding), opportunity());

    expect(bundle.engagementEvidence).toBeNull();
    expect(names).toEqual([]);
    expect(bundle.readFailures).toEqual([]);
  });
});
