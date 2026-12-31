import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ts from "typescript";
import { collectSupabaseSelectSites, type SupabaseSelectSite } from "./supabase-call-sites";
import { loadSchemaInventory } from "./migrations/schema-inventory";
import { MODEL_LINK_TARGETS } from "@/lib/models/link-targets";
import { PROJECT_JURISDICTION_COLUMNS } from "@/lib/projects/project-jurisdiction";
import { blankComments, readMigration, splitTopLevel } from "./migrations/read-migrations";
import { CHAT_PROJECTION } from "@/lib/assistant/provider-chat-task";

/**
 * REGRESSION GUARD — a query may not name a column the table might not have.
 *
 * THE DEFECT. The project-delete precondition counted references with
 * `.select("id", { count: "exact", head: true })` over a DYNAMIC table name.
 * Naming a column there asserts that every table the expression can produce has
 * it, and two of the 33 relations referencing `projects` do not:
 * `data_dataset_project_links` is a pure join table, `aerial_project_posture` is
 * keyed by `project_id`. PostgREST answered 42703, the route's
 * unreadable-relation branch tripped, and EVERY project delete answered 503.
 *
 * Nothing in the suite could see it. Supabase clients here are deliberately
 * untyped, so `.select()` strings are never checked against the schema, and a
 * mocked client returns whatever column it is asked for — the mock agreed with
 * the code, and both were wrong.
 *
 * WHAT REPLACED THE OLD CHECK. `project-delete-preconditions.test.ts` used to
 * assert that one route file CONTAINED the literal string
 * `.select("*", { count: "exact", head: true })`. That broke the moment the
 * projection moved into `src/lib/api/reference-counts.ts` — as it should, since
 * it was testing a substring rather than a property — and it said nothing about
 * any other query in the codebase. This asks the structural question of all
 * 1,100+ of them.
 *
 * NOT ASSERTED: columns inside PostgREST embedded resources
 * (`stages:model_run_stages(id, status)`), and computed imported projections.
 * Direct named exports of fixed strings and templates are checked. The skipped counts are
 * pinned so the skipped set cannot quietly grow into the whole codebase. The
 * two award handoff views have direct source/reader assertions below. Other views
 * remain outside the column inventory because
 * `schema-inventory` does not parse view column lists, on purpose; the nightly
 * `migration-schema-drift` check covers them against information_schema.
 */

const schema = loadSchemaInventory();
const selectSites = collectSupabaseSelectSites();

/**
 * Sites whose `.from()` takes a variable, with a projection naming columns.
 *
 * A dynamic table means the projection has to hold for EVERY table the
 * expression can produce, and `"*"` is the only projection that always does. The
 * alternative is to say which tables it can produce — so each entry lists them,
 * and the test below checks the schema for the named columns. That converts
 * "safe today because every candidate happens to have an id" into an assertion
 * that fails when a candidate without one is added.
 */
const DYNAMIC_TABLE_PROJECTIONS: Record<string, { tables: string[]; reason: string }> = {
  "src/app/api/projects/[projectId]/records/[recordId]/route.ts": {
    tables: ["project_milestones", "project_submittals"],
    reason: "The origin read's table conditional has exactly these two literal branches, asserted below.",
  },
  "src/lib/config/run-cap.ts": {
    tables: ["model_runs", "runs"],
    reason: "checkMonthlyRunCap(tableName) — the two run tables its six call sites pass.",
  },
  "src/app/(app)/models/_components/network-packages-panel.tsx": {
    tables: ["network_zones", "network_corridors", "network_connectors"],
    reason: "countByVersion(table) is called with exactly these three, immediately below it.",
  },
  "src/lib/assistant/chat-tools.ts": {
    tables: [
      "billing_invoice_records",
      "county_runs",
      "funding_awards",
      "funding_opportunities",
      "gtfs_feeds",
      "programs",
      "projects",
      "reports",
      "rtp_cycles",
    ],
    reason: "check.table comes from PROPOSAL_REFERENCE_CHECKS, whose entries are these.",
  },
  "src/lib/document-library/query.ts": {
    tables: [
      "aerial_artifact_custody",
      "aerial_imagery",
      "client_invoices",
      "funding_opportunity_application_exports",
      "kb_documents",
      "model_run_artifacts",
      "report_artifacts",
    ],
    reason: "source.table comes from DOCUMENT_LIBRARY_SOURCES, whose entries are these.",
  },
  "src/components/workspaces/linked-record-workspace.tsx": {
    tables: ["aerial_missions", "programs", "rtp_cycles"],
    reason: "The table parameter's type is the union of exactly these three names.",
  },
  "src/lib/api/public-share-token.ts": {
    tables: ["measure_funds", "rtp_cycles"],
    reason: "replacePublicShareToken's `table` parameter is typed as exactly these two, one per share-token route.",
  },
  "src/lib/api/link-changes.ts": {
    tables: ["model_links", "plan_links", "program_links"],
    reason: "LINK_OWNERS, whose three entries name the link tables of the models, plans and programs routes.",
  },
  "src/lib/stage-gates/project-runs.ts": {
    tables: ["runs", "model_runs", "county_runs"],
    reason:
      "RUN_CITATION_TABLES — a gate decision may cite one run, and OpenPlan has three run tables; " +
      "the route verifies the cited one belongs to the workspace and project before writing.",
  },
};

/**
 * Shared readers that take their columns from the caller. Their own `.select()`
 * holds a parameter, so the columns are checked at every call instead.
 */
const COLUMN_PARAMETER_READERS_FILE = "src/lib/rtp/plan-reads.ts";
const COLUMN_PARAMETER_READERS: Record<string, string> = {
  readPlanProjectLinks: "project_rtp_cycle_links",
  readPlanCampaigns: "engagement_campaigns",
};

/** Each const in a file by name. A name declared twice is null, because this does not follow scopes. */
function fileConstants(source: ts.SourceFile): Map<string, ts.Expression | null> {
  const constants = new Map<string, ts.Expression | null>();
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const constant = node.initializer && node.parent.flags & ts.NodeFlags.Const ? node.initializer : null;
      constants.set(node.name.text, constants.has(node.name.text) ? null : constant);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return constants;
}

// A `.ts` generic arrow read as TSX turns the rest of its file into text, which would hide the calls below it.
const parseSource = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

/** Every string this expression can be: literals, consts here or imported from "@/", joins, choices and fixed slices. Null when unknown. */
function possibleStrings(node: ts.Expression | null | undefined, source: ts.SourceFile): string[] | null {
  if (!node) return null;
  if (ts.isStringLiteral(node)) return [node.text];
  if (ts.isConditionalExpression(node)) {
    const [yes, no] = [node.whenTrue, node.whenFalse].map((side) => possibleStrings(side, source));
    return yes && no && [...yes, ...no];
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [left, right] = [node.left, node.right].map((side) => possibleStrings(side, source));
    return left && right && left.flatMap((start) => right.map((end) => start + end));
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "slice") {
    const limits = node.arguments.map((argument) => Number(argument.getText(source)));
    return limits.every(Number.isInteger) ? possibleStrings(node.expression.expression, source)?.map((text) => text.slice(...limits)) ?? null : null;
  }
  if (!ts.isIdentifier(node)) return null;
  const constants = fileConstants(source);
  if (constants.has(node.text)) return possibleStrings(constants.get(node.text), source);
  const from = source.statements.find((statement): statement is ts.ImportDeclaration => {
    const names = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined;
    return !!names && ts.isNamedImports(names) && names.elements.some((name) => name.name.text === node.text && !name.propertyName);
  })?.moduleSpecifier;
  if (!from || !ts.isStringLiteral(from) || !from.text.startsWith("@/")) return null;
  const file = [".ts", ".tsx"].map((extension) => from.text.replace("@/", "src/") + extension).find((name) => existsSync(name));
  if (!file) return null;
  const imported = parseSource(file, readFileSync(file, "utf8"));
  return possibleStrings(fileConstants(imported).get(node.text), imported);
}

/** The columns each call passes: every string its last argument can be, or one null when that is not known. */
function callerProjections(file: string, text: string): Array<{ site: string; table: string; projection: string | null }> {
  const source = parseSource(file, text);
  const calls: Array<{ site: string; table: string; projection: string | null }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text in COLUMN_PARAMETER_READERS) {
      const site = `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
      const table = COLUMN_PARAMETER_READERS[node.expression.text];
      for (const projection of possibleStrings(node.arguments.at(-1), source) ?? [null]) calls.push({ site, table, projection });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

/**
 * Column names a projection asks for, ignoring what this guard cannot check.
 * Casts retain the underlying column; aliases only rename the output.
 *
 * Skipped on purpose: embedded resources (`stages:model_run_stages(id)`), which
 * name columns of a DIFFERENT table; JSON path operators; and `*`.
 */
export function projectionColumns(projection: string): string[] {
  return splitTopLevel(projection, ",")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !part.includes("(") && part !== "*")
    .map((part) => part.split("::")[0])
    .map((part) => part.split(":").pop() ?? part)
    .map((part) => part.replace(/!.*$/, "").replace(/->.*$/, "").trim())
    .filter((part) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part));
}

function checkableSites(): SupabaseSelectSite[] {
  return selectSites.filter(
    (site) => site.table !== null && site.projection !== null && !schema.isView(site.table)
  );
}

// PostgREST exposes a scalar function taking the whole row as a computed
// field. Keep this separate from physical columns and from writable fields.
const computedFields = [
  {
    table: "billing_invoice_records", column: "request_receipt_history",
    sql: readMigration("20261230000700_request_receipts.sql"),
    options: "security invoker set search_path=''",
    revoke: "public, anon", grant: "authenticated, service_role",
  },
  {
    table: "report_artifacts", column: "report_delivery_identity",
    sql: readMigration("20261230000300_report_deliveries.sql"),
    // Invoker is the default. Delivery identity is for signed-in users only.
    options: "set search_path = '' set timezone = 'utc'",
    revoke: "public, anon, service_role", grant: "authenticated",
  },
];

function declaresComputedField(field: typeof computedFields[number], sql: string): boolean {
  const source = blankComments(sql).toLowerCase().replace(/\s+/g, " ");
  const signature = `public.${field.column}(public.${field.table})`;
  const header = `create function ${signature} returns jsonb language sql stable ${field.options} as $$`;
  const permissions = source.split(";").map((statement) => statement.trim())
    .filter((statement) => /^(grant|revoke) /.test(statement) && statement.includes(signature));
  return source.includes(header) && permissions.length === 2
    && permissions[0] === `revoke all on function ${signature} from ${field.revoke}`
    && permissions[1] === `grant execute on function ${signature} to ${field.grant}`;
}

const availableFields = computedFields.filter((field) => declaresComputedField(field, field.sql));
function hasProjectionField(table: string, column: string) {
  return schema.hasColumn(table, column) ||
    availableFields.some((field) => field.table === table && field.column === column);
}

function missingProjectionColumns(tables: readonly string[], projection: string): string[] {
  return tables.flatMap((table) => projectionColumns(projection)
    .filter((column) => !hasProjectionField(table, column))
    .map((column) => `${table}.${column}`));
}

function undefinedViewColumns(columns: readonly string[], projection: string): string[] {
  return projectionColumns(projection).filter((column) => !columns.includes(column));
}

describe("reference count projections", () => {
  it("pins the record origin reader to its exact two literal table branches", () => {
    const file = "src/app/api/projects/[projectId]/records/[recordId]/route.ts";
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const declarations: ts.VariableDeclaration[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText(source) === "table") declarations.push(node);
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(declarations).toHaveLength(1);
    const declaration = declarations[0];
    expect((declaration.parent as ts.VariableDeclarationList).flags & ts.NodeFlags.Const).toBeTruthy();
    const initializer = declaration.initializer;
    if (!initializer || !ts.isConditionalExpression(initializer)) throw new Error("Origin table must be a fixed conditional");
    expect(initializer.condition.getText(source).replace(/\s+/g, "")).toBe('parsed.data.recordType==="milestone"');
    if (!ts.isStringLiteral(initializer.whenTrue) || !ts.isStringLiteral(initializer.whenFalse)) throw new Error("Origin targets must be literals");
    const tables = [initializer.whenTrue.text, initializer.whenFalse.text];
    expect(tables).toEqual(["project_milestones", "project_submittals"]);
    expect(DYNAMIC_TABLE_PROJECTIONS[file].tables).toEqual(tables);
    let enclosing: ts.Node | undefined = declaration.parent;
    while (enclosing && !ts.isIfStatement(enclosing)) enclosing = enclosing.parent;
    if (!enclosing || !ts.isIfStatement(enclosing)) throw new Error("Origin read must retain its record-type guard");
    expect(enclosing.expression.getText(source).replace(/\s+/g, "")).toBe('parsed.data.recordType==="milestone"||parsed.data.recordType==="submittal"');
    const sites = selectSites.filter((site) => site.file === file && site.table === null);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ tableExpression: "table", projection: "id, project_id, funding_award_id, handoff_origin_revision_id" });
    expect(missingProjectionColumns(tables, sites[0].projection as string)).toEqual([]);
    expect(missingProjectionColumns(tables, "id, project_id, funding_award_id, handoff_origin_revision_idx")).toEqual([
      "project_milestones.handoff_origin_revision_idx", "project_submittals.handoff_origin_revision_idx",
    ]);
  });

  it("checks both handoff views' defined columns and every consuming projection", () => {
    const sql = blankComments(readFileSync("supabase/migrations/20261018000003_award_condition_handoff.sql", "utf8"));
    const normalize = (text: string) => text.replace(/\s+/g, " ").trim();
    // This upstream view supplies o.* to fulfillment. Its source stays explicit.
    expect(normalize(sql)).toContain(normalize(`CREATE VIEW public.current_award_handoff_records WITH(security_invoker=true) AS
      SELECT o.*,r.terms FROM public.funding_award_handoff_occurrences o JOIN public.funding_awards a ON a.current_handoff_revision_id=o.revision_id JOIN public.funding_award_handoff_revisions r ON r.id=o.revision_id
      WHERE o.requirement->>'disposition'<>'withdraw';`));
    const contracts: Array<{
      view: string; definition: string; columns: string[]; sources: Record<string, string>;
      readers: Array<{ file: string; projection: string }>; wrongColumn: string;
    }> = [
      {
        view: "funding_award_handoff_fulfillment",
        definition: `SELECT o.id,o.award_id,o.revision_id,o.condition_key,o.occurrence_key,o.submittal_id,o.milestone_id,o.requirement,
          s.status AS submittal_status,s.submitted_at,coalesce(s.notes,m.notes) AS fulfillment_evidence,m.status AS milestone_status,m.actual_date
          FROM public.current_award_handoff_records o LEFT JOIN public.project_submittals s ON s.id=o.submittal_id LEFT JOIN public.project_milestones m ON m.id=o.milestone_id`,
        columns: ["id", "award_id", "revision_id", "condition_key", "occurrence_key", "submittal_id", "milestone_id", "requirement", "submittal_status", "submitted_at", "fulfillment_evidence", "milestone_status", "actual_date"],
        sources: { o: "funding_award_handoff_occurrences", s: "project_submittals", m: "project_milestones" },
        wrongColumn: "fulfillment_evidence_typo",
        readers: [
          { file: "src/app/(app)/invoicing/_components/reimbursement-lane.tsx", projection: "award_id, revision_id, submittal_status, submitted_at, fulfillment_evidence, milestone_status, actual_date" },
          { file: "src/app/api/funding-awards/[awardId]/handoff/route.ts", projection: "id, condition_key, occurrence_key, requirement, submittal_id, milestone_id, submittal_status, submitted_at, fulfillment_evidence, milestone_status, actual_date" },
        ],
      },
      {
        view: "funding_opportunity_issuance",
        definition: `SELECT r.opportunity_id,r.workspace_id,count(DISTINCT r.award_id) AS source_backed_award_count,
          array_agg(DISTINCT r.award_id) AS award_ids
          FROM public.funding_award_handoff_revisions r WHERE r.terms->>'issued'='true' GROUP BY r.opportunity_id,r.workspace_id`,
        columns: ["opportunity_id", "workspace_id", "source_backed_award_count", "award_ids"],
        sources: { r: "funding_award_handoff_revisions" },
        wrongColumn: "source_backed_revision_count",
        readers: [
          { file: "src/app/api/funding-awards/[awardId]/handoff/route.ts", projection: "opportunity_id, source_backed_award_count, award_ids" },
        ],
      },
    ];
    for (const contract of contracts) {
      const definitions = [...sql.matchAll(new RegExp(`CREATE VIEW public\\.${contract.view} WITH\\(security_invoker=true\\) AS\\s*([\\s\\S]*?);`, "g"))];
      expect(definitions, contract.view).toHaveLength(1);
      const definition = definitions[0][1];
      expect(normalize(definition)).toBe(normalize(contract.definition));
      const selectList = definition.match(/^SELECT\s+([\s\S]*?)\s+FROM\s/i)?.[1];
      if (!selectList) throw new Error(`Missing select list for ${contract.view}`);
      const columns = splitTopLevel(selectList, ",").map((expression) => {
        const column = expression.trim().match(/\s+AS\s+([a-z_]+)$/i)?.[1]
          ?? expression.trim().match(/^[a-z]+\.([a-z_]+)$/i)?.[1];
        if (!column) throw new Error(`Unexamined view expression: ${expression}`);
        return column;
      });
      expect(columns).toEqual(contract.columns);
      for (const [alias, table] of Object.entries(contract.sources)) {
        for (const match of definition.matchAll(new RegExp(`\\b${alias}\\.([a-z_]+)`, "g"))) {
          expect(schema.hasColumn(table, match[1]), `${table}.${match[1]}`).toBe(true);
        }
      }
      const readers = selectSites.filter((site) => site.table === contract.view);
      expect(readers.map(({ file, projection }) => ({ file, projection })).sort((a, b) => a.file.localeCompare(b.file))).toEqual(contract.readers);
      for (const reader of readers) {
        expect(reader.projection).not.toBeNull();
        expect(projectionColumns(reader.projection as string).length).toBeGreaterThan(0);
        expect(undefinedViewColumns(columns, reader.projection as string)).toEqual([]);
      }
      expect(undefinedViewColumns(columns, `${columns[0]}, ${contract.wrongColumn}`)).toEqual([contract.wrongColumn]);
    }
  });

  it.each([["active_project_milestones", "project_milestones"], ["active_project_submittals", "project_submittals"]])(
    "checks every projection over %s against the table it selects whole",
    (view, table) => {
      const sql = readFileSync("supabase/migrations/20261018000003_award_condition_handoff.sql", "utf8");
      expect(sql).toMatch(new RegExp(`CREATE VIEW public\\.${view} WITH\\(security_invoker=true\\) AS\\s+SELECT ([sm])\\.\\* FROM public\\.${table} \\1 `));
      const sites = selectSites.filter((site) => site.table === view);
      expect(sites.length).toBeGreaterThan(0);
      for (const site of sites) expect(missingProjectionColumns([table], site.projection as string), site.file).toEqual([]);
    }
  );

  it.each([
    "estimated_cost_amount::text",
    "estimated_cost_amount_exact:estimated_cost_amount::text",
  ])("checks the underlying column of %s", (projection) => {
    const columns = projectionColumns(projection);
    expect(columns).toEqual(["estimated_cost_amount"]);
    expect(columns.filter((column) => !schema.hasColumn("projects", column))).toEqual([]);
  });

  it.each([
    "estimated_cost_amunt::text",
    "estimated_cost_amount_exact:estimated_cost_amunt::text",
  ])("exposes a nonexistent underlying column in %s", (projection) => {
    const missing = projectionColumns(projection)
      .filter((column) => !schema.hasColumn("projects", column))
      .map((column) => `projects.${column} does not exist`);
    expect(missing).toEqual(["projects.estimated_cost_amunt does not exist"]);
  });

  it("checks every saved-chat frozen projection at its actual table and expression", () => {
    const sites = selectSites.filter(site => site.file === "src/lib/assistant/provider-chat-projection.ts");
    expect(sites.map(({ table, projectionExpression, projection }) => ({ table, projectionExpression, projection }))).toEqual([
      { table: "workspace_members", projectionExpression: "CHAT_PROJECTION.membership", projection: CHAT_PROJECTION.membership },
      { table: "workspaces", projectionExpression: "CHAT_PROJECTION.workspace", projection: CHAT_PROJECTION.workspace },
      { table: "projects", projectionExpression: "CHAT_PROJECTION.project", projection: CHAT_PROJECTION.project },
      { table: "projects", projectionExpression: "CHAT_PROJECTION.index", projection: CHAT_PROJECTION.index },
    ]);
    for (const site of sites) {
      expect(site.projection).not.toBeNull();
      expect(projectionColumns(site.projection!).filter(column => !schema.hasColumn(site.table!, column))).toEqual([]);
    }
  });

  it("resolves imported frozen literal properties but keeps mutable and computed properties unknown", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "openplan-frozen-projection-"));
    const file = path.join(directory, "reader.ts");
    try {
      writeFileSync(path.join(directory, "columns.ts"), `
        export const FROZEN = Object.freeze({ project: "id, workspace_id", computed: makeColumns() });
        export const MUTABLE = { project: "id" };
        export const SPREAD = Object.freeze({ project: "id", ...other });
        export const GETTER = Object.freeze({ get project() { return "id"; } });
      `);
      writeFileSync(file, `
        import { FROZEN, MUTABLE, SPREAD, GETTER } from "./columns";
        db.from("projects").select(FROZEN.project);
        db.from("projects").select(FROZEN.computed);
        db.from("projects").select(FROZEN.missing);
        db.from("projects").select(MUTABLE.project);
        db.from("projects").select(SPREAD.project);
        db.from("projects").select(GETTER.project);
      `);
      expect(collectSupabaseSelectSites({ files: [file] }).map(site => site.projection)).toEqual(["id, workspace_id", null, null, null, null, null]);
      writeFileSync(file, `import { FROZEN } from "./columns"; function read(FROZEN) { db.from("projects").select(FROZEN.project); }`);
      expect(collectSupabaseSelectSites({ files: [file] }).map(site => site.projection)).toEqual([null]);
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it("resolves the Safety seed's complete acquisition projection against the schema", () => {
    const sites = selectSites.filter((site) =>
      site.file === "src/app/api/funding-opportunities/[opportunityId]/application/safety-seed/route.ts" &&
      site.table === "safety_crash_ingests"
    );
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({
      projectionExpression: "SS4A_ACQUISITION_PROJECTION",
      projection: "id, project_id, min_lon, min_lat, max_lon, max_lat, status, source_id, source_label, attribution, severity_completeness, crash_count, geocoded_count, stored_count, truncated, years_requested, created_at, dimension_coverage, party_completeness, party_count, involvement_basis, published_through, published_through_provenance, evidence_revision",
    });
    expect(projectionColumns(sites[0].projection as string).every((column) => schema.hasColumn("safety_crash_ingests", column))).toBe(true);
    // The evidence fence compares the project's place (KI-2026-11-02-022).
    const project = selectSites.filter((site) =>
      site.file === "src/app/api/funding-opportunities/[opportunityId]/application/safety-seed/route.ts" && site.table === "projects");
    expect(project).toHaveLength(1);
    expect(project[0].projectionExpression).toBe("SS4A_PROJECT_PROJECTION");
    expect(projectionColumns(project[0].projection as string)).toContain("place_set_at");
    expect(projectionColumns(project[0].projection as string).every((column) => schema.hasColumn("projects", column))).toBe(true);
  });

  it("checks the new project jurisdiction reader's imported literal against the schema", () => {
    const sites = selectSites.filter((site) => site.file === "src/app/api/projects/[projectId]/jurisdiction-readiness/route.ts");
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ table: "projects", projection: PROJECT_JURISDICTION_COLUMNS });
    expect(projectionColumns(sites[0].projection as string)).toEqual([
      "id", "updated_at", "jurisdiction_context", "place_label", "place_country_code", "place_subdivision_code",
    ]);
    expect(projectionColumns(sites[0].projection as string).every((column) => schema.hasColumn("projects", column))).toBe(true);
  });

  it("checks columns across concatenated strings only when every part is fixed", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "openplan-concat-"));
    const file = path.join(directory, "reader.ts");
    try {
      writeFileSync(file, `
        const columns = "id, " + "camera_key_typo, " + "mission_id";
        const dynamic = "id, " + chooseColumn() + ", mission_id";
        db.from("aerial_flight_plans").select(columns);
        db.from("aerial_flight_plans").select(dynamic);
        db.from("aerial_flight_plans").select("id, " + ("camera_" + "key"));
      `);
      const projections = collectSupabaseSelectSites({ files: [file] }).map((site) => site.projection);
      expect(projections).toEqual(["id, camera_key_typo, mission_id", null, "id, camera_key"]);
      expect(missingProjectionColumns(["aerial_flight_plans"], projections[0]!)).toEqual(["aerial_flight_plans.camera_key_typo"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("resolves fixed templates in their declaring scope and applies only literal replacements", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "openplan-template-"));
    const file = path.join(directory, "reader.ts");
    try {
      writeFileSync(path.join(directory, "columns.ts"), [
        'const LINK = "funding_opportunity_id";',
        'export const AWARD = `id, ${LINK}`;',
        'let mutable = "id";',
        'export const UNKNOWN = `id, ${mutable}`;',
      ].join("\n"));
      writeFileSync(file, [
        'import { AWARD as columns, UNKNOWN } from "./columns";',
        'const LINK = "wrong_scope";',
        'const changed = columns.replace("funding_opportunity_id", "title");',
        'const dynamic = columns.replace("id", compute());',
        'let local = "id"; local = compute();',
        'db.from("funding_awards").select(`project_id, ${columns}`);',
        'db.from("funding_awards").select(changed);',
        'db.from("funding_awards").select(dynamic);',
        'db.from("funding_awards").select(UNKNOWN);',
        'db.from("funding_awards").select(local);',
      ].join("\n"));
      expect(collectSupabaseSelectSites({ files: [file] }).map((site) => site.projection)).toEqual([
        "project_id, id, funding_opportunity_id", "id, title", null, null, null,
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("resolves direct imported literals while retaining computed, mutable and shadowed unknowns", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "openplan-projection-"));
    const file = path.join(directory, "reader.ts");
    try {
      writeFileSync(path.join(directory, "columns.ts"), `
        export const COLUMNS = "id, jurisdiction_context";
        export const COMPUTED = chooseColumns();
        export const TEMPLATE = \`id, \${extra}\`;
        export let MUTABLE = "id";
        const PRIVATE = "id";
      `);
      writeFileSync(file, `
        import { COLUMNS as literal, COLUMNS as renamed, COLUMNS as parameter, COLUMNS as beforeInit, COMPUTED, TEMPLATE, MUTABLE, PRIVATE } from "./columns";
        import { MISSING } from "./absent";
        import { EXTERNAL } from "package";
        import { PROJECT_JURISDICTION_COLUMNS } from "@/lib/projects/project-jurisdiction";
        db.from("projects").select(literal);
        db.from("projects").select(PROJECT_JURISDICTION_COLUMNS);
        db.from("projects").select(COMPUTED);
        db.from("projects").select(TEMPLATE);
        db.from("projects").select(MUTABLE);
        db.from("projects").select(PRIVATE);
        db.from("projects").select(MISSING);
        db.from("projects").select(EXTERNAL);
        { const renamed = dynamicColumns(); db.from("projects").select(renamed); }
        db.from("projects").select(\`id, \${literal}\`);
        db.from("projects").select(\`id, \${COMPUTED}\`);
        const LOCAL = \`\${literal}, name\`; db.from("projects").select(LOCAL);
        function read(parameter) { db.from("projects").select(parameter); }
        { db.from("projects").select(beforeInit); let beforeInit; }
      `);
      const sites = collectSupabaseSelectSites({ files: [file] });
      expect(sites.map((site) => site.projection)).toEqual([
        "id, jurisdiction_context", PROJECT_JURISDICTION_COLUMNS, null, null, null, null, null, null, null,
        "id, id, jurisdiction_context", null, "id, jurisdiction_context, name", null, null,
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([
    { kind: "function", expression: 'function COLUMNS() { db.from("projects").select(COLUMNS); }' },
    { kind: "class", expression: 'class COLUMNS { read() { db.from("projects").select(COLUMNS); } }' },
  ])("keeps a named $kind expression's self-binding unknown", ({ expression }) => {
    const directory = mkdtempSync(path.join(tmpdir(), "openplan-projection-shadow-"));
    const file = path.join(directory, "reader.ts");
    try {
      writeFileSync(path.join(directory, "columns.ts"), 'export const COLUMNS = "id, jurisdiction_context";');
      writeFileSync(file, `
        import { COLUMNS } from "./columns";
        const read = ${expression};
      `);
      const sites = collectSupabaseSelectSites({ files: [file] });
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({ table: "projects", projectionExpression: "COLUMNS", projection: null });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("checks the columns every caller hands a shared plan reader", () => {
    const own = selectSites.filter((site) => site.file === COLUMN_PARAMETER_READERS_FILE && site.projection === null);
    expect(own.map((site) => site.table).sort()).toEqual(Object.values(COLUMN_PARAMETER_READERS).sort());

    const calls = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((name) => `src/${name.replaceAll("\\", "/")}`)
      .filter((name) => /\.tsx?$/.test(name) && !name.startsWith("src/test/"))
      .flatMap((name) => {
        const text = readFileSync(name, "utf8");
        return Object.keys(COLUMN_PARAMETER_READERS).some((reader) => text.includes(reader)) ? callerProjections(name, text) : [];
      });
    expect(calls.length).toBeGreaterThanOrEqual(10);
    expect(calls.filter((call) => call.projection === null).map((call) => call.site)).toEqual([]);
    expect(calls.flatMap((call) => missingProjectionColumns([call.table], call.projection as string).map((column) => `${call.site} ${column}`))).toEqual([]);

    // A wrong column is caught, and columns this cannot read are not taken as fine.
    const [wrong, unknown] = callerProjections("reader.ts",
      'readPlanProjectLinks(db, ids, "id, estimated_costs"); readPlanCampaigns(db, plan, makeColumns());');
    expect(missingProjectionColumns([wrong.table], wrong.projection as string)).toEqual(["project_rtp_cycle_links.estimated_costs"]);
    expect(unknown.projection).toBeNull();
    // Columns joined or chosen below a generic arrow in a `.ts` file are read too.
    expect(callerProjections("reader.ts", 'const each = <Row>(rows: Row[]) => rows; const columns = wide ? "id, wide" : "id, slim";'
      + ' readPlanProjectLinks(db, ids, columns + ", updated_at");').map((call) => call.projection))
      .toEqual(["id, wide, updated_at", "id, slim, updated_at"]);
    expect(new Set(calls.filter((call) => call.site.startsWith("src/lib/reports/rtp-packet-plan-reads.ts")).map((call) => call.site)).size).toBe(2);
  });

  it.each(computedFields)("accepts $column only on $table with caller permissions", (field) => {
    const { sql, table, column } = field;
    expect(declaresComputedField(field, sql)).toBe(true);
    expect(declaresComputedField(field, sql.replace(/returns jsonb/i, "RETURNS   JSONB"))).toBe(true);
    const signature = `public.${column}(public.${table})`;
    const source = sql.toLowerCase().replace(/\s+/g, " ");
    for (const broken of [
      source.replace(signature, `public.${column}(public.projects)`),
      source.replace(`${signature} returns jsonb`, `${signature} returns setof jsonb`),
      source.replace("stable " + field.options, "volatile " + field.options),
      source.replace(field.options, "security definer"),
      source.replace(`${signature} from ${field.revoke};`, `${signature} from public;`),
      source.replace(`revoke all on function ${signature}`, ""),
      source.replace(`grant execute on function ${signature}`, "revoke execute"),
      source + `grant execute on function ${signature} to anon;`,
    ]) {
      expect(declaresComputedField(field, broken)).toBe(false);
    }
    expect(missingProjectionColumns([table, "projects"], `alias:${column}`)).toEqual([`projects.${column}`]);
    expect(missingProjectionColumns([table], `${column}_typo`)).toEqual([`${table}.${column}_typo`]);
  });

  it("never names a column on a table it cannot see", () => {
    const missing = checkableSites().flatMap((site) =>
      projectionColumns(site.projection as string)
        .filter((column) => !hasProjectionField(site.table as string, column))
        .map((column) => `${site.file}:${site.line} → ${site.table}.${column} does not exist`)
    );

    expect(
      missing.sort(),
      "This query names a column the migrations do not declare on that table. PostgREST answers " +
        "42703 / HTTP 400, and because Supabase clients here are untyped nothing catches it at " +
        "build time — `data_datasets.geometry_scope` (the column is geography_scope) made the " +
        "model detail page render '0 linked datasets' over models that had several."
    ).toEqual([]);
  });

  it("never counts over a dynamic table with a projection it cannot guarantee", () => {
    const unregistered = selectSites
      .filter((site) => site.table === null && site.projection !== null && site.projection !== "*")
      .filter((site) => !(site.file in DYNAMIC_TABLE_PROJECTIONS))
      .map((site) => `${site.file}:${site.line} → .select(${JSON.stringify(site.projection)}) over ${site.tableExpression}`);

    expect(
      unregistered.sort(),
      "The table here is a variable, so this projection must hold for EVERY table the expression " +
        'can produce. Either use "*" — with `head: true` it costs nothing — or register the file ' +
        "in DYNAMIC_TABLE_PROJECTIONS with the tables it can produce, which this suite will then " +
        "check against the schema."
    ).toEqual([]);
  });

  it("proves each registered dynamic target really has the columns", () => {
    const broken: string[] = [];

    for (const [file, entry] of Object.entries(DYNAMIC_TABLE_PROJECTIONS)) {
      const projections = selectSites
        .filter((site) => site.file === file && site.table === null && site.projection)
        .map((site) => site.projection as string);

      expect(projections.length, `${file} no longer has a dynamic-table select; remove its entry`).toBeGreaterThan(0);

      for (const projection of projections) {
        broken.push(...missingProjectionColumns(entry.tables, projection).map((missing) => `${file}: ${missing} does not exist`));
      }
    }

    expect(
      broken.sort(),
      "A table this call site can produce does not have the column the projection names. This is " +
        "the exact shape that made every project delete answer 503."
    ).toEqual([]);
  });

  it("checks the model link-target projections, which no call site spells out", () => {
    // This registry is the one place a projection is chosen for a table that
    // `.select()` only ever receives as `config.detailSelect` — a property of an
    // imported map, which the call-site scanner cannot resolve. It is also
    // exactly where the geometry_scope typo lived, so it is checked directly.
    const wrong: string[] = [];

    for (const [linkType, target] of Object.entries(MODEL_LINK_TARGETS)) {
      for (const [variant, projection] of [
        ["identitySelect", target.identitySelect],
        ["detailSelect", target.detailSelect],
      ] as const) {
        for (const column of projectionColumns(projection)) {
          if (!schema.hasColumn(target.table, column)) {
            wrong.push(`${linkType}.${variant}: ${target.table} has no ${column}`);
          }
        }
      }
    }

    expect(wrong.sort()).toEqual([]);
  });

  it("routes the project-delete precondition through the shared helper", () => {
    const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), "utf8");

    // The delegation chain, followed rather than assumed. Since 2026-08-12 the
    // counting sits behind `readProjectDeleteOutcome`, because TWO surfaces now
    // need the same answer: the DELETE route, and the pre-flight the delete
    // dialog calls so a planner learns what is attached BEFORE reaching for an
    // irreversible action. A second copy of the counting would let the question
    // and the enforcement disagree, which is worse than not asking at all.
    const deleteRoute = read("src/app/api/projects/[projectId]/route.ts");
    const preflightRoute = read("src/app/api/projects/[projectId]/delete-preflight/route.ts");
    const sharedReader = read("src/lib/projects/project-delete-outcome.ts");

    // The CALL, not the import. A guard that matched `import { countReferences }`
    // stayed green with the call replaced — the same failure recorded in
    // CLAUDE.md, reproduced by mutation while writing this.
    expect(deleteRoute).toMatch(/await readProjectDeleteOutcome\(/);
    expect(preflightRoute).toMatch(/await readProjectDeleteOutcome\(/);
    expect(sharedReader).toMatch(/await countReferences\(/);
    expect(sharedReader).toMatch(/await countConstrainedCostedPlacements\(/);

    // Behavioural, not textual: neither route, nor the reader between them, may
    // own a count of its own — that is what keeps the projection decision in
    // one home.
    expect(
      selectSites.filter(
        (site) =>
          site.isCount &&
          (site.file.includes("projects/[projectId]/route.ts") ||
            site.file.includes("projects/[projectId]/delete-preflight/route.ts") ||
            site.file === "src/lib/projects/project-delete-outcome.ts")
      )
    ).toEqual([]);

    // TWO counts in the helper as of 2026-08-10: the dynamic-table reference
    // sweep, and the constrained-and-costed placement filter the delete
    // refusal's severity rule reads. Both keep the `"*"` + head-only shape —
    // the property this guard exists for is that the projection decision has
    // ONE home, and both live in it.
    const helper = selectSites.filter((site) => site.file === "src/lib/api/reference-counts.ts");
    expect(helper).toHaveLength(2);
    for (const site of helper) {
      expect(site).toMatchObject({ projection: "*", isCount: true, headOnly: true });
    }
    expect(helper.map((site) => site.table).sort()).toEqual([null, "project_rtp_cycle_links"]);
  });

  it("guards the guard", () => {
    // A scanner that matched nothing would make all of the above vacuous.
    expect(selectSites.length).toBeGreaterThan(1000);
    expect(checkableSites().length).toBeGreaterThan(600);
    expect(selectSites.filter((site) => site.isCount).length).toBeGreaterThanOrEqual(20);

    // What is deliberately not checked, pinned so the skipped set cannot grow
    // into the whole codebase without someone noticing.
    // Fixed concatenations, imported templates and literal replacements count as checked.
    // The shared plan readers' parameter is checked at each call, above.
    expect(selectSites.filter((site) => site.projection === null && site.file !== COLUMN_PARAMETER_READERS_FILE).length).toBeLessThan(163);
    // Reads of a VIEW are not column-checked, because the schema inventory is
    // built from CREATE TABLE. The list is pinned so that exemption cannot grow
    // quietly: a new entry means a new unchecked projection, and it should only
    // ever be added by someone who looked at it. `gtfs_stops_map` was added
    // 2026-08-06 with the transit map layer — the view exists because
    // supabase-js cannot read a PostGIS geometry, and its projection is asserted
    // by name in `transit-map-layer.test.ts` instead of here.
    // `project_decision_package_my_work` is a security-invoker caller queue;
    // its exact projection and workspace isolation are covered by the My Work
    // unit tests and `decision-package-rls-live.test.ts`.
    // engagement_public_items projections are executed against the installed view
    // under service_role in engagement-public-copy-privacy-rls.test.ts.
    // The two active record views select every column of their base table, and
    // each projection over them is checked against that table above.
    // The two award handoff entries have complete definition, column and reader
    // assertions above. Their addition does not grant a general view exemption.
    expect(
      [...new Set(selectSites.filter((site) => site.table && schema.isView(site.table)).map((site) => site.table))].sort()
    ).toEqual([
      "active_project_milestones",
      "active_project_submittals",
      "census_tracts_map",
      "contract_participant_my_work",
      "engagement_public_items",
      "funding_award_handoff_fulfillment",
      "funding_opportunity_issuance",
      "gtfs_stops_map",
      "project_bca_screenings_latest",
      "project_decision_package_my_work",
      // Exact numeric text and place matching are exercised by measure-observations-rls.
      "rtp_measure_results",
      "safety_crashes_latest",
      "scenario_comparison_summary",
    ]);

    // The parser itself.
    expect(projectionColumns("id, workspace_id, name")).toEqual(["id", "workspace_id", "name"]);
    expect(projectionColumns("*")).toEqual([]);
    expect(projectionColumns("id, stages:model_run_stages(id, status)")).toEqual(["id"]);
    expect(projectionColumns("id, engagement_campaigns!inner(id)")).toEqual(["id"]);
    expect(projectionColumns("alias:real_column")).toEqual(["real_column"]);
    expect(projectionColumns("id, total:estimated_cost_amount.sum()")).toEqual(["id"]);

    // The two defects this guard exists for, as direct schema questions.
    expect(schema.hasColumn("data_dataset_project_links", "id")).toBe(false);
    expect(schema.hasColumn("aerial_project_posture", "id")).toBe(false);
    expect(schema.hasColumn("data_datasets", "geometry_scope")).toBe(false);
    expect(schema.hasColumn("data_datasets", "geography_scope")).toBe(true);
  });
});
