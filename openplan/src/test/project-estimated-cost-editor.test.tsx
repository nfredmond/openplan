import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectEstimatedCostEditor } from "@/components/projects/project-estimated-cost-editor";
import type { DocumentLibraryEntry, LinkedDocumentLibraryEntry } from "@/lib/document-library/types";
import { jsonAnswer, stagedUploadFetch } from "./helpers/staged-upload-fetch";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const savedProject = {
  id: "33333333-3333-4333-8333-333333333333",
  workspace_id: "11111111-1111-4111-8111-111111111111",
  estimated_cost_amount: "4200000",
  estimated_cost_currency: "USD",
  estimated_cost_basis_year: null,
  estimated_cost_source_document_id: "22222222-2222-4222-8222-222222222222",
};

const savedSource: DocumentLibraryEntry = {
  sourceId: "knowledge_base",
  id: savedProject.estimated_cost_source_document_id,
  title: "projects.csv",
  projectId: savedProject.id,
  createdAt: "2026-10-01",
  byteSize: 250,
  hasBytes: true,
  downloadHref: `/api/knowledge-base/documents/${savedProject.estimated_cost_source_document_id}/download`,
  badge: { label: "Citable", tone: "positive" },
  detail: null,
  groundable: true,
};

describe("ProjectEstimatedCostEditor", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("labels project cost as distinct and sends the selected source", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ project: { id: "p1" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <ProjectEstimatedCostEditor
        project={{
          id: "33333333-3333-4333-8333-333333333333",
          workspace_id: "11111111-1111-4111-8111-111111111111",
          estimated_cost_amount: null,
          estimated_cost_currency: null,
          estimated_cost_basis_year: null,
          estimated_cost_source_document_id: null,
        }}
        canWrite
        estimateSource={{ status: "unlinked", entry: null }}
        documents={[{
          sourceId: "knowledge_base",
          id: "22222222-2222-4222-8222-222222222222",
          title: "projects.csv",
          projectId: "33333333-3333-4333-8333-333333333333",
        }]}
      />
    );

    expect(screen.getByText(/^Separate from the funding need, awards and project budget[.]$/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Planning-level cost estimate/i }).closest("article")).toHaveClass("min-w-0", "max-w-full");
    expect(screen.getByLabelText(/Project candidates CSV/i)).toHaveClass("min-w-0", "max-w-full");
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "1200000" } });
    fireEvent.change(screen.getByLabelText("Currency"), { target: { value: "CAD" } });
    fireEvent.change(screen.getByLabelText(/Price year/i), { target: { value: "2026" } });
    fireEvent.change(screen.getByLabelText(/Source document/i), { target: { value: "22222222-2222-4222-8222-222222222222" } });
    fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(request.body))).toEqual({
      estimatedCost: {
        amount: "1200000.00",
        currency: "CAD",
        basisYear: 2026,
        sourceDocumentId: "22222222-2222-4222-8222-222222222222",
      },
    });
  });

  it("stores a CSV, reviews one candidate, and saves its cost and source without renaming the project", async () => {
    const documentId = "22222222-2222-4222-8222-222222222222";
    // The CSV goes through Storage; `fetchMock` sees only the project save.
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ project: { id: "33333333-3333-4333-8333-333333333333" } }), { status: 200 }));
    const staged = stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: documentId, title: "projects.csv" } }, 201),
      other: fetchMock,
    });
    vi.stubGlobal("fetch", staged.fetch);
    render(
      <ProjectEstimatedCostEditor
        project={{
          id: "33333333-3333-4333-8333-333333333333",
          workspace_id: "11111111-1111-4111-8111-111111111111",
          estimated_cost_amount: null,
          estimated_cost_currency: null,
          estimated_cost_basis_year: null,
          estimated_cost_source_document_id: null,
        }}
        canWrite
        estimateSource={{ status: "unlinked", entry: null }}
        documents={[]}
      />
    );

    const csv = [
      "name,description,cost_usd,phase",
      'Example Corridor Complete Street,"Sidewalks, lighting and crossings","$4,200,000",planning',
      "Example Signal Upgrade,Replace four signals,1150000,design",
    ].join("\n");
    const file = new File([csv], "projects.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    fireEvent.change(screen.getByLabelText(/Project candidates CSV/i), { target: { files: [file] } });

    await screen.findByText(/stored and indexed/i);
    expect(screen.getByRole("cell", { name: "Example Corridor Complete Street" })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: /Use this candidate/i })[0]);
    expect(screen.getByLabelText("Amount")).toHaveValue("4200000.00");
    expect(screen.getByLabelText("Currency")).toHaveValue("USD");
    fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(staged.uploads).toHaveLength(1);
    const [upload] = staged.uploads;
    expect(upload.startUrl).toBe("/api/knowledge-base/documents/upload/start");
    expect(upload.start).toMatchObject({
      workspaceId: "11111111-1111-4111-8111-111111111111",
      projectId: "33333333-3333-4333-8333-333333333333",
      docKind: "other",
      filename: "projects.csv",
      byteSize: file.size,
      contentType: "text/csv",
    });
    // The file itself goes only to Storage, then complete names the object.
    expect(upload.putBody).toBe(file);
    expect(upload.complete).toMatchObject({ ...upload.start, objectPath: "staged-object-1" });
    const patchRequest = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(patchRequest.body))).toEqual({
      estimatedCost: {
        amount: "4200000.00",
        currency: "USD",
        basisYear: null,
        sourceDocumentId: documentId,
      },
    });
  });

  it.each([true, false])("opens a saved source beyond 20 entries and retains the missing price year (canWrite=%s)", (canWrite) => {
    const documents = Array.from({ length: 20 }, (_, index) => ({
      sourceId: "knowledge_base" as const,
      id: `recent-${index}`,
      title: `Recent source ${index}`,
      projectId: savedProject.id,
    }));
    render(<ProjectEstimatedCostEditor
      project={savedProject} canWrite={canWrite} documents={documents}
      estimateSource={{ status: "readable", entry: savedSource }}
    />);
    expect(screen.getByText(/Price year not entered\. Source: projects\.csv\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open supporting cost estimate" }))
      .toHaveAttribute("href", savedSource.downloadHref);
    if (canWrite) {
      expect(screen.getByLabelText(/Source document/)).toHaveValue(savedSource.id);
      expect(screen.getByRole("option", { name: "projects.csv" })).toHaveValue(savedSource.id);
      expect(screen.getByLabelText(/Price year/)).toHaveValue(null);
    } else {
      expect(screen.queryByRole("button", { name: "Save estimated cost" })).not.toBeInTheDocument();
    }
  });

  it("offers the normal in-list source once and opens the same owning route", () => {
    render(<ProjectEstimatedCostEditor
      project={{ ...savedProject, estimated_cost_basis_year: 2026 }} canWrite documents={[savedSource]}
      estimateSource={{ status: "readable", entry: savedSource }}
    />);
    expect(screen.getByText(/Price year 2026\. Source: projects\.csv\./)).toBeInTheDocument();
    expect(screen.getAllByRole("option", { name: "projects.csv" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Open supporting cost estimate" }))
      .toHaveAttribute("href", savedSource.downloadHref);
  });

  it.each([
    ["unreadable", "missing or is not readable for this project"],
    ["pending", "document schema is pending"],
    ["failed", "could not be checked"],
  ] as const)("discloses %s without falling back to a library link", (status, disclosure) => {
    render(<ProjectEstimatedCostEditor
      project={savedProject} canWrite={false} documents={[savedSource]}
      estimateSource={{ status, entry: null }}
    />);
    expect(screen.getByText(new RegExp(disclosure))).toBeInTheDocument();
    expect(screen.getByText(/Price year not entered/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open supporting cost estimate" })).not.toBeInTheDocument();
  });

  it("names a readable source with no stored original without offering a download", () => {
    render(<ProjectEstimatedCostEditor
      project={savedProject} canWrite={false} documents={[]}
      estimateSource={{ status: "readable", entry: { ...savedSource, hasBytes: false, downloadHref: null } }}
    />);
    expect(screen.getByText(/Price year not entered\. Source: projects\.csv\./)).toBeInTheDocument();
    expect(screen.getByText(/no stored original file to open/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open supporting cost estimate" })).not.toBeInTheDocument();
  });

  it("preserves an unavailable saved source and missing year on an ordinary save", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ project: { id: savedProject.id } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const estimateSource: LinkedDocumentLibraryEntry = { status: "unreadable", entry: null };
    render(<ProjectEstimatedCostEditor
      project={savedProject} canWrite documents={[]} estimateSource={estimateSource}
    />);
    expect(screen.getByLabelText(/Source document/)).toHaveValue(savedSource.id);
    expect(screen.getByRole("option", { name: "Linked source unavailable" })).toHaveValue(savedSource.id);
    fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ estimatedCost: {
      amount: "4200000.00", currency: "USD", basisYear: null, sourceDocumentId: savedSource.id,
    } });
  });

  it("displays and submits unusual large exact cents with an unknown year", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ProjectEstimatedCostEditor project={{ ...savedProject, estimated_cost_amount: "999999999999999.99" }} canWrite documents={[]} estimateSource={{ status: "unlinked", entry: null }} />);
    expect(screen.getByText(/999,999,999,999,999\.99/)).toBeInTheDocument();
    expect(screen.getByText(/Price year not entered/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "$999,999,999,999,999.99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).estimatedCost).toMatchObject({ amount: "999999999999999.99", basisYear: null });
  });

  it.each(["", " ", "12junk", "1e3", "$$25", "1,00", "1 000", "0", "-1", "1.001", "1000000000000000.01"])("refuses manual input %s without sending a request", value => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<ProjectEstimatedCostEditor project={savedProject} canWrite documents={[]} estimateSource={{ status: "unlinked", entry: null }} />);
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value } });
    fireEvent.submit(screen.getByRole("button", { name: "Save estimated cost" }).closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent(/decimal|fractional cents|greater than|dollars and cents|less than zero/);
  });

  it("renames the project only when the planner ticks the box, and only for that save", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }));
    const staged = stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: savedSource.id, title: "estimate.csv" } }, 201),
      other: fetchMock,
    });
    vi.stubGlobal("fetch", staged.fetch);
    render(<ProjectEstimatedCostEditor project={savedProject} canWrite documents={[]} estimateSource={{ status: "unlinked", entry: null }} />);
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    const csv = "name,cost_usd\nOak Street Bikeway,450000\nElm Street Crossing,90000";
    const file = new File([csv], "estimate.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    fireEvent.change(screen.getByLabelText(/Project candidates CSV/), { target: { files: [file] } });
    await screen.findByText(/stored and indexed/);

    // A tick for one row does not carry to the next row.
    fireEvent.click(screen.getAllByRole("button", { name: "Use this candidate" })[1]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Also rename this project to Elm Street Crossing" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Use this candidate" })[0]);
    const rename = screen.getByRole("checkbox", { name: "Also rename this project to Oak Street Bikeway" });
    expect(rename).not.toBeChecked();
    fireEvent.click(rename);
    fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));
    await screen.findByText("Estimated cost and project name saved.");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toMatchObject({
      name: "Oak Street Bikeway", estimatedCost: { amount: "450000.00" },
    });

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).not.toHaveProperty("name");
  });

  it.each([
    ["", null], ["0", null], ["-5", null], ["1e3", null], ["12junk", null], ["1 000", null], ["1,00", null],
    ["$1.2M", null], ["1.001", null], ["1000000000000000.01", null],
    ["$12", "12.00"], ["1,000", "1000.00"], ["$450,000", "450000.00"], ["$ 1,234,567.8", "1234567.80"],
    ["999999999999999.99", "999999999999999.99"],
  ])("reads CSV amount %s as %s, exactly or not at all", async (value, amount) => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }));
    const staged = stagedUploadFetch({
      complete: () => jsonAnswer({ document: { id: savedSource.id, title: "estimate.csv" } }, 201),
      other: fetchMock,
    });
    vi.stubGlobal("fetch", staged.fetch);
    render(<ProjectEstimatedCostEditor project={savedProject} canWrite documents={[]} estimateSource={{ status: "unlinked", entry: null }} />);
    const csv = `name,cost_usd\nCandidate,"${value}"`;
    const file = new File([csv], "estimate.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });
    fireEvent.change(screen.getByLabelText(/Project candidates CSV/), { target: { files: [file] } });
    await screen.findByText(/stored and indexed/);
    expect(staged.uploads[0].putBody).toBe(file);
    fireEvent.click(screen.getByRole("button", { name: "Use this candidate" }));
    const action = screen.getByRole("button", { name: "Use this candidate" });
    expect(action.parentElement).toContainElement(screen.getByRole("status"));
    expect(screen.getByRole("status")).toHaveTextContent("Candidate");
    if (amount) {
      expect(screen.getByLabelText("Amount")).toHaveValue(amount);
      fireEvent.click(screen.getByRole("button", { name: "Save estimated cost" }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).estimatedCost).toMatchObject({ amount, basisYear: null, sourceDocumentId: savedSource.id });
    } else {
      expect(screen.getByRole("status")).toHaveTextContent(/dollars and cents|to the cent|less than zero|greater than zero/);
      // The saved amount stays in the field.
      expect(screen.getByLabelText("Amount")).toHaveValue(savedProject.estimated_cost_amount);
      // Only the upload ran; nothing was saved to the project.
      expect(staged.uploads).toHaveLength(1);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it("sends a coherent null clear independently of an invalid draft", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ProjectEstimatedCostEditor project={savedProject} canWrite documents={[]} estimateSource={{ status: "unlinked", entry: null }} />);
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "junk" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear estimate" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ estimatedCost: null });
  });
});
