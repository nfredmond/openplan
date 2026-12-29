import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectPortfolioImporter } from "@/components/projects/project-portfolio-importer";
import { jsonAnswer, stagedUploadFetch } from "./helpers/staged-upload-fetch";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));
const WORKSPACE_ID = "550e8400-e29b-41d4-a716-446655440000";
const SOURCE_ID = "660e8400-e29b-41d4-a716-446655440000";
const PREVIEW_HASH = "a".repeat(64);

const cell = (display: string) => ({ type: display ? "text" : "blank", value: display || null, display, formula: false, formulaHash: null, formulaResult: "none" });
const inspection = {
  format: "xlsx", sourceHash: "b".repeat(64), byteLength: 1000,
  worksheets: [
    { index: 0, name: "North", visibility: "visible", rowCount: 3, columnCount: 3, sampleRows: [{ rowNumber: 1, cells: [cell("ID"), cell("Project"), cell("Cost")] }, { rowNumber: 2, cells: [cell("N-1"), cell("Clean project"), cell("10")] }] },
    { index: 1, name: "South", visibility: "hidden", rowCount: 3, columnCount: 3, sampleRows: [{ rowNumber: 1, cells: [cell(" id "), cell("PROJECT"), cell("Cost")] }, { rowNumber: 2, cells: [cell("S-1"), cell("Formula project"), cell("20")] }] },
    { index: 2, name: "Notes", visibility: "visible", rowCount: 2, columnCount: 2, sampleRows: [{ rowNumber: 1, cells: [cell("Topic"), cell("Text")] }] },
  ],
};

function reviewed(rows: Array<Record<string, unknown>>) {
  const rowByKey = new Map(rows.map((row) => [`${row.worksheetIndex}:${row.rowNumber}`, row]));
  const cleanInput = rowByKey.get("0:2");
  const formulaInput = rowByKey.get("1:2");
  const cleanDecision = cleanInput?.decision === "create" ? "create" : "skip";
  const formulaDecision = formulaInput?.decision === "create" ? "create" : "skip";
  const formulaConfirmed = Boolean(formulaInput?.confirmFormula);
  return {
    version: 2, format: "xlsx", sourceHash: "b".repeat(64), previewHash: PREVIEW_HASH, byteLength: 1000,
    worksheets: inspection.worksheets,
    configurations: [],
    sheets: [
      { worksheetIndex: 0, worksheetName: "North", headerRow: 1, headers: ["ID", "Project", "Cost"], duplicateHeaders: [] },
      { worksheetIndex: 1, worksheetName: "South", headerRow: 1, headers: [" id ", "PROJECT", "Cost"], duplicateHeaders: [] },
      { worksheetIndex: 2, worksheetName: "Notes", headerRow: 1, headers: ["Topic", "Text"], duplicateHeaders: [] },
    ],
    rows: [
      {
        worksheetIndex: 0, worksheetName: "North", headerRow: 1, rowNumber: 2, fingerprint: "c".repeat(64),
        name: "Clean project", sourceId: "N-1", description: null, sourceLocationText: "North district", estimatedCost: null,
        planType: "capital_program", status: "draft", deliveryPhase: "programming", decision: cleanDecision,
        confirmNameMatch: false, confirmFormula: false, formulaFields: [], state: "clean", canCreate: true,
        errors: [], warnings: [], matchingProjectIds: [], matchingBatchRows: [], previouslyCreatedProjectId: null,
      },
      {
        worksheetIndex: 1, worksheetName: "South", headerRow: 1, rowNumber: 2, fingerprint: "d".repeat(64),
        name: "Formula project", sourceId: "S-1", description: null, sourceLocationText: null,
        estimatedCost: { amount: "20", currency: "USD", priceYear: null }, planType: "capital_program",
        status: "draft", deliveryPhase: "programming", decision: formulaDecision, confirmNameMatch: false,
        confirmFormula: formulaConfirmed, formulaFields: ["estimatedCost"], state: "warning",
        canCreate: formulaDecision === "skip" || formulaConfirmed, errors: [],
        warnings: [{ code: "formula_value", message: "Mapped formula fields use cached workbook values: estimatedCost." }],
        matchingProjectIds: [], matchingBatchRows: [], previouslyCreatedProjectId: null,
      },
    ],
    formulaWarnings: [{ worksheetIndex: 1, rowNumber: 2, fields: ["estimatedCost"] }],
    counts: { rows: 2, selectedForCreate: (cleanDecision === "create" ? 1 : 0) + (formulaDecision === "create" && formulaConfirmed ? 1 : 0), skipped: (cleanDecision === "skip" ? 1 : 0) + (formulaDecision === "skip" ? 1 : 0), conflicted: 0, invalid: 0, previouslyCreated: 0 },
  };
}

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

describe("ProjectPortfolioImporter", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores a workbook, selects several sheets, copies exact-header setup, confirms a formula row, and commits", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    // The workbook goes through Storage; the import calls go to `other`.
    const staged = stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: SOURCE_ID, title: "portfolio.xlsx" } }, 201),
      other: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.push({ url, body });
      if (body.mode === "inspect") return jsonResponse({ source: { id: SOURCE_ID, format: "xlsx" }, inspection });
      const rows = (body.rowReviews ?? []) as Array<Record<string, unknown>>;
      if (body.mode === "commit") return jsonResponse({ review: reviewed(rows), committed: { batchId: "batch", created: 2, skipped: 0, conflicted: 0, invalid: 0, previouslyCreated: 0, projectIds: ["one", "two"] } }, 201);
      return jsonResponse({ review: reviewed(rows) });
      },
    });
    vi.stubGlobal("fetch", staged.fetch);

    render(<ProjectPortfolioImporter workspaceId={WORKSPACE_ID} recentImports={[]} historyReadFailed={false} />);
    const file = new File(["workbook bytes"], "portfolio.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    fireEvent.change(screen.getByLabelText(/Project list, up to/i), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: /Store source and inspect worksheets/i }));

    expect(await screen.findByText(/No worksheet is selected automatically/i)).toBeInTheDocument();
    expect(staged.uploads).toHaveLength(1);
    expect(staged.uploads[0].start).toMatchObject({
      workspaceId: WORKSPACE_ID,
      title: "portfolio.xlsx",
      filename: "portfolio.xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    expect(staged.uploads[0].putBody).toBe(file);
    expect(requests[0]?.body).toMatchObject({ mode: "inspect", sourceDocumentId: SOURCE_ID });
    expect(screen.getByText(/Location text stays with the import; it is not a verified project location/i)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Select worksheet North"));
    fireEvent.click(screen.getByLabelText("Select worksheet South"));
    fireEvent.click(screen.getByLabelText("Select worksheet Notes"));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Copy setup to exact-header matches/i })).toHaveLength(3));
    fireEvent.change(screen.getByLabelText("Project name for North"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Source ID for North"), { target: { value: "0" } });
    await waitFor(() => expect(screen.getByLabelText("Source ID for North")).toHaveValue("0"));
    fireEvent.click(screen.getAllByRole("button", { name: /Copy setup to exact-header matches/i })[0]);
    expect(await screen.findByRole("status")).toHaveTextContent("Headers did not match: Notes");
    expect(screen.getByLabelText("Project name for South")).toHaveValue("1");
    fireEvent.change(screen.getByLabelText("Estimated cost for South"), { target: { value: "2" } });
    const year = screen.getByRole("spinbutton", { name: "Price year (optional)" });
    expect(year).toHaveValue(null);
    fireEvent.change(year, { target: { value: "2023" } });
    expect(year).toHaveValue(2023);
    fireEvent.change(year, { target: { value: "" } });
    expect(year).toHaveValue(null);

    fireEvent.click(screen.getByRole("button", { name: "Preview selected worksheets" }));
    expect(await screen.findByText("Clean project")).toBeInTheDocument();
    expect(screen.getAllByText("Formula project").length).toBeGreaterThan(0);
    expect(screen.getByText("20 USD, price year unknown")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create all clean rows" }));
    fireEvent.change(screen.getByLabelText("Decision for South row 2"), { target: { value: "create" } });
    fireEvent.click(screen.getByLabelText(/Use cached formula values for estimatedCost/i));
    expect(screen.getByRole("button", { name: /Confirm and create/i })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Review selections" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Confirm and create 2" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Confirm and create 2" }));
    expect(await screen.findByText(/Created 2, skipped 0/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open created project 1" })).toHaveAttribute("href", "/projects/one");
    expect(refreshMock).toHaveBeenCalled();

    const commit = requests.find((entry) => entry.body?.mode === "commit")?.body;
    const configurations = commit?.configurations as Array<Record<string, unknown>>;
    expect(configurations.map((config) => config.worksheetIndex)).toEqual([0, 1, 2]);
    expect(configurations[1]).toMatchObject({
      mapping: { name: 1, sourceId: 0, estimatedCost: 2 },
      defaults: { cost: { currency: "USD", scale: "ones", priceYear: null } },
    });
    expect((commit?.rowReviews as Array<Record<string, unknown>>)).toEqual(expect.arrayContaining([
      expect.objectContaining({ worksheetIndex: 0, rowNumber: 2, decision: "create" }),
      expect.objectContaining({ worksheetIndex: 1, rowNumber: 2, decision: "create", confirmFormula: true }),
    ]));
  });

  it("lets staff correct a blocked phase before deciding to create", async () => {
    vi.stubGlobal("fetch", stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: SOURCE_ID, title: "list.xlsx" } }, 201),
      other: async (_input, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.mode === "inspect") return jsonResponse({ source: { id: SOURCE_ID, format: "xlsx" }, inspection });
        const review = reviewed(body.rowReviews);
        if (body.rowReviews[0]?.deliveryPhase !== "programming") {
          Object.assign(review.rows[0], {
            state: "blocked", deliveryPhase: "Concept study", canCreate: false,
            errors: [{ code: "invalid_delivery_phase", message: "Choose a supported OpenPlan delivery phase." }],
          });
        }
        Object.assign(review.rows[1], { state: "created_before", matchingProjectIds: ["s-1"] });
        return jsonResponse({ review });
      },
    }).fetch);
    render(<ProjectPortfolioImporter workspaceId={WORKSPACE_ID} recentImports={[]} historyReadFailed={false} />);
    fireEvent.change(screen.getByLabelText(/Project list, up to/i), {
      target: { files: [new File(["bytes"], "list.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: /Store source and inspect worksheets/i }));
    fireEvent.click(await screen.findByLabelText("Select worksheet North"));
    fireEvent.change(screen.getByLabelText("Project name for North"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview selected worksheets" }));
    const phase = await screen.findByLabelText("Phase for North row 2");
    expect(phase).toBeEnabled();
    expect(phase).toHaveDisplayValue("Choose a phase");
    expect(screen.getByText(/Concept study/)).toBeInTheDocument();
    expect(screen.getByLabelText("Decision for North row 2")).toBeDisabled();
    expect(screen.getByLabelText("Phase for South row 2")).toBeDisabled();
    // A new tab, so comparing the two records does not discard this review.
    const existing = screen.getByRole("link", { name: "Open existing project in a new tab" });
    expect(existing).toHaveAttribute("href", "/projects/s-1");
    expect(existing).toHaveAttribute("target", "_blank");
    fireEvent.change(phase, { target: { value: "programming" } });
    fireEvent.click(screen.getByRole("button", { name: "Review selections" }));
    await waitFor(() => expect(screen.getByLabelText("Decision for North row 2")).toBeEnabled());
    expect(screen.queryByText(/Concept study/)).toBeNull();
  });

  it("lets staff correct an unsupported status to Draft, the first option", async () => {
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: SOURCE_ID, title: "list.xlsx" } }, 201),
      other: async (_input, init) => {
        const body = JSON.parse(String(init?.body));
        if (body.mode === "inspect") return jsonResponse({ source: { id: SOURCE_ID, format: "xlsx" }, inspection });
        sent.push(body.rowReviews[0] ?? {});
        const review = reviewed(body.rowReviews);
        if (body.rowReviews[0]?.status !== "draft") {
          Object.assign(review.rows[0], {
            state: "blocked", status: "Shelved", canCreate: false,
            errors: [{ code: "invalid_status", message: "Choose a supported OpenPlan project status." }],
          });
        }
        return jsonResponse({ review });
      },
    }).fetch);
    render(<ProjectPortfolioImporter workspaceId={WORKSPACE_ID} recentImports={[]} historyReadFailed={false} />);
    fireEvent.change(screen.getByLabelText(/Project list, up to/i), {
      target: { files: [new File(["bytes"], "list.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: /Store source and inspect worksheets/i }));
    fireEvent.click(await screen.findByLabelText("Select worksheet North"));
    fireEvent.change(screen.getByLabelText("Project name for North"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview selected worksheets" }));
    const status = await screen.findByLabelText("Status for North row 2");
    expect(status).toBeEnabled();
    // Not "Draft": nothing is chosen yet, and the source's own word is shown.
    expect(status).toHaveDisplayValue("Choose a status");
    expect(screen.getByText("Source status: Shelved")).toBeInTheDocument();
    expect(screen.getByLabelText("Phase for North row 2")).toHaveDisplayValue("Programming");
    fireEvent.change(status, { target: { value: "draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Review selections" }));
    await waitFor(() => expect(screen.getByLabelText("Decision for North row 2")).toBeEnabled());
    expect(sent.at(-1)).toMatchObject({ status: "draft" });
    expect(screen.getByLabelText("Status for North row 2")).toHaveDisplayValue("Draft");
    expect(screen.queryByText(/Shelved/)).toBeNull();
  });

  it("lets a planner inspect every worksheet row before selecting it", async () => {
    const sampleRows = Array.from({ length: 12 }, (_, index) => ({
      rowNumber: index + 1,
      cells: [cell(index === 0 ? "ID" : `${index}`), cell(index === 0 ? "Project" : `Project ${index}`)],
    }));
    const initialInspection = {
      format: "xlsx" as const,
      sourceHash: "b".repeat(64),
      byteLength: 1000,
      worksheets: [{ index: 0, name: "Long list", visibility: "visible" as const, rowCount: 13, columnCount: 2, sampleRows }],
    };
    const completeInspection = {
      ...initialInspection,
      worksheets: [{
        ...initialInspection.worksheets[0],
        sampleRows: [...sampleRows, { rowNumber: 13, cells: [cell("12"), cell("Thirteenth visible project")] }],
      }],
    };
    vi.stubGlobal("fetch", stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: SOURCE_ID, title: "long.xlsx" } }, 201),
      other: async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return jsonResponse({
          source: { id: SOURCE_ID, format: "xlsx" },
          inspection: body.worksheetIndex === 0 ? completeInspection : initialInspection,
        });
      },
    }).fetch);

    render(<ProjectPortfolioImporter workspaceId={WORKSPACE_ID} recentImports={[]} historyReadFailed={false} />);
    fireEvent.change(screen.getByLabelText(/Project list, up to/i), {
      target: { files: [new File(["workbook bytes"], "long.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: /Store source and inspect worksheets/i }));

    expect(await screen.findByText("Showing the first 12 of 13 rows.")).toBeInTheDocument();
    expect(screen.queryByText("Thirteenth visible project")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Inspect all 13 rows" }));
    expect(await screen.findByText("Thirteenth visible project")).toBeInTheDocument();
    expect(screen.getByText("All 13 rows available for inspection.")).toBeInTheDocument();
    expect(screen.getByLabelText("Select worksheet Long list")).not.toBeChecked();
  });

  it("shows a source-review failure and an honest history-read failure", async () => {
    vi.stubGlobal("fetch", stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: SOURCE_ID, title: "bad.xlsx" } }, 201),
      other: () => jsonResponse({ error: "The workbook archive is malformed." }, 400),
    }).fetch);
    render(<ProjectPortfolioImporter workspaceId={WORKSPACE_ID} recentImports={[]} historyReadFailed />);
    fireEvent.change(screen.getByLabelText(/Project list, up to/i), { target: { files: [new File(["bad"], "bad.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })] } });
    fireEvent.click(screen.getByRole("button", { name: /Store source and inspect worksheets/i }));
    expect(await screen.findByRole("status")).toHaveTextContent("archive is malformed");
    const history = screen.getByRole("heading", { name: "Recent imports" }).parentElement;
    expect(within(history as HTMLElement).getByText(/Import history could not be read/i)).toBeInTheDocument();
    expect(within(history as HTMLElement).queryByText(/No reviewed portfolio imports/i)).toBeNull();
  });
});
