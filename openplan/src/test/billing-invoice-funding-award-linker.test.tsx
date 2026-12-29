import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

import { readInvoiceAwardTerms } from "@/components/invoicing/invoice-award-terms";
import { InvoiceFundingAwardLinker } from "@/components/invoicing/invoice-funding-award-linker";
import { awardTermsFixture, handoffId } from "./fixtures/grants/award-handoff";

const openAward = { id: "award-1", title: "ATP 2026", projectId: "project-1", spendingStatus: "active", managed: false };
const otherAward = { ...openAward, id: "award-2", title: "SS4A 2026" };
const baseProps = { invoiceId: "invoice-1", workspaceId: "workspace-1", projectId: "project-1", fundingAwards: [openAward], canWrite: true };

function handoff(revision: string | null = null, currency: string | null = null, awardId = "award-1", projectId: string | null = "project-1") {
  const terms = awardTermsFixture();
  terms.ceiling = "1200.35";
  terms.scope = "Sidewalk construction";
  if (currency) terms.currency.code = currency;
  return {
    award: { id: awardId, workspace_id: "workspace-1", project_id: projectId, current_handoff_revision_id: revision, latest_handoff_revision_id: revision, currency_code: currency },
    history: revision ? [{ id: revision, sequence: revision === "revision-2" ? 2 : 1, terms }] : [],
  };
}

function mockHandoffs() {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/handoff")) return { ok: true, json: async () => handoff(null, null, url.split("/")[3]) };
    return { ok: true, json: async () => ({ invoice: { id: "invoice-1" } }) };
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function invalidHandoff(kind: string) {
  const data = handoff("revision-1", "USD");
  switch (kind) {
    case "missing response": return {};
    case "missing award identity": delete (data.award as Partial<typeof data.award>).id; break;
    case "foreign award": data.award.id = "another-award"; break;
    case "foreign workspace": data.award.workspace_id = "another-workspace"; break;
    case "foreign project": data.award.project_id = "another-project"; break;
    case "missing project identity": delete (data.award as Partial<typeof data.award>).project_id; break;
    case "missing version identity": delete (data.award as Partial<typeof data.award>).latest_handoff_revision_id; break;
    case "empty version identity": data.award.current_handoff_revision_id = ""; break;
    case "incomplete history": return { ...data, history: [{ id: "revision-1" }] };
    case "duplicate versions": data.history.push({ ...data.history[0], terms: { ...data.history[0].terms, scope: "Conflicting scope" } }); break;
    case "missing latest version": data.award.latest_handoff_revision_id = "unavailable"; break;
    case "inconsistent version pointers": data.award.latest_handoff_revision_id = null; break;
    case "missing current version": data.award.current_handoff_revision_id = "unavailable"; break;
    case "incomplete current terms": delete (data.history[0].terms as Partial<ReturnType<typeof awardTermsFixture>>).recipient; break;
    case "ineffective current terms": data.history[0].terms.effective = false; break;
    case "wrong currency": data.history[0].terms.currency.code = "CAD"; break;
    case "missing currency": data.award.currency_code = null; break;
    case "malformed currency": data.award.currency_code = "not a currency"; break;
    case "managed downgrade": return handoff();
    case "issuance downgrade": return { ...handoff(), award: { ...handoff().award, has_source_backed_issuance: true } };
    default: throw new Error(`Unknown invalid fixture ${kind}`);
  }
  return data;
}

function invalidTermsMessage(kind: string): string {
  if (kind === "missing response") return "Award terms response is unavailable.";
  if (["missing award identity", "foreign award", "foreign workspace", "foreign project", "missing project identity"].includes(kind)) return "Award terms do not match the selected workspace and project.";
  if (["missing version identity", "empty version identity"].includes(kind)) return "Award terms identity is incomplete.";
  if (kind === "incomplete history") return "Award history is incomplete.";
  if (kind === "duplicate versions") return "Award history contains ambiguous versions. Reload before reviewing.";
  if (kind === "missing latest version") return "Latest retained terms are unavailable.";
  if (kind === "inconsistent version pointers") return "Award terms pointers are inconsistent.";
  if (kind === "malformed currency") return "Award currency is unavailable.";
  if (["managed downgrade", "issuance downgrade"].includes(kind)) return "Retained conditions for this managed award are unavailable. Reload before saving.";
  return "Current award version or currency is unavailable.";
}

describe("InvoiceFundingAwardLinker", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    refreshMock.mockReset();
    vi.restoreAllMocks();
  });

  it("describes the complete manual award name even when a different award is suggested or saved", async () => {
    const title = "Regional rail access and safe crossings through downtown, continuation phase 2";
    const choices = [openAward, { ...otherAward, title }];
    const input = { ...baseProps, fundingAwards: choices, exactMatchFundingAwardId: openAward.id };
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true, json: async () => handoff(null, "USD", url.split("/")[3]),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<InvoiceFundingAwardLinker {...input} />);
    const select = screen.getByRole("combobox", { name: "Funding award link" });
    const choose = (id: string) => fireEvent.change(select, { target: { value: id } });
    const description = () => document.getElementById(select.getAttribute("aria-describedby") ?? "");
    expect(select).not.toHaveAttribute("aria-describedby");
    choose(otherAward.id);
    await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.");
    expect(description()).toBeVisible();
    expect(description()).toHaveTextContent("Selected award: " + title);
    expect(select).toHaveAccessibleDescription("Selected award: " + title);
    expect(screen.getByText(/^Suggested award: ATP/)).toBeVisible();
    choose(openAward.id);
    expect(select).toHaveAccessibleDescription(/^Suggested award selected: ATP 2026\./);
    expect(screen.queryByText(/^Selected award:/)).toBeNull();
    await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.");
    rerender(<InvoiceFundingAwardLinker {...input} currentFundingAwardId={openAward.id} />);
    await waitFor(() => expect(select).toHaveAccessibleDescription("Saved award: ATP 2026."));
    choose(otherAward.id);
    await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.");
    expect(select).toHaveAccessibleDescription("Selected award: " + title);
    expect(screen.getByText("Saved award: ATP 2026.")).toBeVisible();
    choose("");
    expect(select).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText(/^Selected award:/)).toBeNull();
    expect(fetchMock.mock.calls.every(([url]) => url.endsWith("/handoff"))).toBe(true);
  });

  it("does not talk about saved changes when award conditions cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} exactMatchFundingAwardId={openAward.id} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Funding award link" }), { target: { value: otherAward.id } });
    expect(await screen.findByText("Could not load the award conditions. Check your connection and try again.")).toBeInTheDocument();
  });

  it("keeps a stale invoice on the conflict notice until its saved link is refreshed", async () => {
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/handoff")
      ? { ok: true, json: async () => handoff(null, "USD", url.split("/")[3]) }
      : { ok: false, status: 409, json: async () => ({ error: "This link has changed." }) });
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} exactMatchFundingAwardId={openAward.id} />);
    const select = screen.getByRole("combobox", { name: "Funding award link" });
    fireEvent.change(select, { target: { value: otherAward.id } });
    const save = screen.getByRole("button", { name: "Save funding link" });
    await waitFor(() => expect(save).toBeEnabled());
    save.focus();
    fireEvent.click(save);
    const conflict = await screen.findByRole("alert");
    await waitFor(() => expect(conflict).toHaveFocus());
    expect(conflict).toHaveTextContent("This link has changed.");
    expect(conflict).toHaveAccessibleDescription("Reload the invoice and review the saved link before trying again.");
    const suggestion = screen.getByRole("button", { name: "Use suggested award" });
    expect(select).toBeDisabled();
    expect(suggestion).toBeDisabled();
    fireEvent.click(suggestion);
    fireEvent.change(select, { target: { value: openAward.id } });
    expect(select).toHaveValue(otherAward.id);
    expect(save).toBeDisabled();
    expect(conflict).toHaveFocus();
    fireEvent.click(save);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("rejects a confirmed award project that conflicts with the invoice project", () => {
    const terms = handoff("revision-1", "USD");
    const selection = { fundingAwardId: openAward.id, awardProjectId: "project-1", projectId: "project-1" };
    expect(readInvoiceAwardTerms(terms, "workspace-1", selection).effectiveTerms?.currency.code).toBe("USD");
    expect(() => readInvoiceAwardTerms(terms, "workspace-1", { ...selection, projectId: "project-2" }))
      .toThrow("Award terms do not match the selected workspace and project.");
    expect(() => readInvoiceAwardTerms(terms, "workspace-1", { ...selection, projectId: null, awardProjectId: "project-2" }))
      .toThrow("Award terms do not match the selected workspace and project.");
  });

  it.each([false, true])("can assign the selected award’s project to a projectless invoice (managed %s)", async (managed) => {
    const data = managed ? handoff("revision-1", "USD") : handoff();
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => url.endsWith("/handoff") ? data : { invoice: { id: "invoice-1", project_id: "project-1" } },
    }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} projectId={null} fundingAwards={[{ ...openAward, managed }]} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: openAward.id } });
    await screen.findByText("Saving this link will also assign this invoice to the award’s project.");
    const save = screen.getByRole("button", { name: "Save funding link" });
    if (managed) {
      expect(save).toBeDisabled();
      fireEvent.click(screen.getByText("Review current award conditions"));
      fireEvent.click(screen.getByLabelText("I reviewed the current award conditions and currency."));
    }
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/funding-awards/award-1/handoff", "/api/invoicing/invoices/invoice-1",
    ]);
    expect(fetchMock.mock.calls[1][1]?.method).toBe("PATCH");
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({
      workspaceId: "workspace-1", fundingAwardId: "award-1",
      reviewedLink: { projectId: null, fundingAwardId: null, awardProjectId: "project-1" },
      ...(managed ? { awardHandoffRevisionId: "revision-1", currencyCode: "USD" } : {}),
    });
  });

  it.each(["other-project", null])("blocks an unexpected award project %s even when the invoice has none", async (returnedProject) => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => handoff(null, null, openAward.id, returnedProject) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} projectId={null} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: openAward.id } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Award terms do not match the selected workspace and project.");
    const save = screen.getByRole("button", { name: "Save funding link" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it.each([
    ["draft", "A request made under recorded terms cannot be unlinked or moved to another award."],
    ["approved_for_payment", "This request is approved for payment, so it stays on its award."],
    ["paid", "This request is paid, so it stays on its award."],
  ])("holds a %s request on its saved award", async (requestStatus, message) => {
    const fetchMock = mockHandoffs();
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} currentFundingAwardId={openAward.id} requestStatus={requestStatus} hasRecordedTerms={requestStatus === "draft"} />);

    const select = screen.getByLabelText("Funding award link");
    expect(select).toBeDisabled();
    expect(select).toHaveValue(openAward.id);
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/This award is closed/)).toBeNull();

    fireEvent.change(select, { target: { value: "" } });
    expect(select).toHaveValue(openAward.id);
    const save = screen.getByRole("button", { name: "Save funding link" });
    expect(save).toBeDisabled();
    fireEvent.click(save);
    expect(fetchMock.mock.calls.filter(([url]) => !String(url).endsWith("/handoff"))).toEqual([]);
  });

  it.each([
    ["submitted", openAward.id],
    ["paid", null],
  ])("leaves the award choice open for a %s request on award %s", async (requestStatus, currentFundingAwardId) => {
    mockHandoffs();
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} currentFundingAwardId={currentFundingAwardId} requestStatus={requestStatus} />);

    expect(screen.getByLabelText("Funding award link")).toBeEnabled();
    expect(screen.queryByText(/so it stays on its award/)).toBeNull();
  });

  it("is given the request's status where a linked request can be shown", async () => {
    const { readFileSync } = await import("node:fs");
    const lane = readFileSync("src/app/(app)/invoicing/_components/reimbursement-lane.tsx", "utf8");
    const call = lane.slice(lane.indexOf("<InvoiceFundingAwardLinker"));
    expect(call.slice(0, call.indexOf("/>"))).toContain("requestStatus={invoice.status}");
  });

  it("filters award options to the linked project and patches the invoice link", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/funding-awards/award-1/handoff") return {
        ok: true,
        json: async () => ({ ...handoff("revision-1", "USD"), award: { ...handoff("revision-1", "USD").award, latest_handoff_revision_id: "pending-2" }, history: [...handoff("revision-1", "USD").history, { id: "pending-2", terms: { ...awardTermsFixture(), ceiling: "1500.00", effective: false } }] }),
      };
      if (url === "/api/invoicing/invoices/invoice-1") return { ok: true, json: async () => ({ invoice: { id: "invoice-1" } }) };
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <InvoiceFundingAwardLinker
        invoiceId="invoice-1"
        workspaceId="workspace-1"
        projectId="project-1"
        currentFundingAwardId={null}
        fundingAwards={[
          { id: "award-1", title: "ATP 2026", projectId: "project-1", spendingStatus: "active", managed: false },
          { id: "award-2", title: "RAISE 2027", projectId: "project-2", spendingStatus: "active", managed: false },
        ]}
        canWrite
      />
    );

    const select = screen.getByLabelText("Funding award link") as HTMLSelectElement;
    expect(screen.getByRole("option", { name: "ATP 2026" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "RAISE 2027" })).not.toBeInTheDocument();

    fireEvent.change(select, { target: { value: "award-1" } });
    const review = await screen.findByLabelText("I reviewed the current award conditions and currency.");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/funding-awards/award-1/handoff"]);
    fireEvent.click(review);
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("/api/invoicing/invoices/invoice-1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId: "workspace-1", fundingAwardId: "award-1", reviewedLink: { projectId: "project-1", fundingAwardId: null, awardProjectId: "project-1" }, awardHandoffRevisionId: "revision-1", currencyCode: "USD" }),
      });
      expect(refreshMock).toHaveBeenCalled();
    });
  });
  it("asks why when a relink passes the new award's ceiling, then saves the link with the note (review 95)", async () => {
    const review = { requestId: "invoice-1", awardId: "award-2", gross: 15000, ceiling: 100000, claimedAfter: 105000 };
    const patches: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string, init?: { body?: string }) => {
      if (url === "/api/funding-awards/award-2/handoff") return {
        ok: true,
        json: async () => handoff(null, null, "award-2"),
      };
      if (url === "/api/invoicing/invoices/invoice-1") {
        const body = JSON.parse(init?.body ?? "{}");
        patches.push(body);
        return body.overCeilingNote
          ? { ok: true, status: 200, json: async () => ({ invoice: { id: "invoice-1" } }) }
          : {
              ok: false,
              status: 422,
              json: async () => ({
                code: "over_award_ceiling",
                overCeilingReview: review,
                error: "This would bring claims on the award to $105,000.00, $5,000.00 above its $100,000.00 ceiling. Add a note saying why to claim above the award.",
              }),
            };
      }
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <InvoiceFundingAwardLinker
        invoiceId="invoice-1"
        workspaceId="workspace-1"
        projectId="project-1"
        currentFundingAwardId="award-1"
        fundingAwards={[
          { id: "award-1", title: "ATP 2026", projectId: "project-1", spendingStatus: "active", managed: false },
          { id: "award-2", title: "SS4A 2026", projectId: "project-1", spendingStatus: "active", managed: false },
        ]}
        canWrite
      />
    );

    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-2" } });
    expect(await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save funding link" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));

    expect(await screen.findByText(/\$5,000\.00 above its \$100,000\.00 ceiling/)).toBeInTheDocument();
    expect(screen.getByLabelText("Funding award link")).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Why claim above the award .*appears on the worksheet/), { target: { value: "Moved to the award that funds this phase." } });
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));

    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(patches).toHaveLength(2);
    expect(patches[0]).toEqual({ workspaceId: "workspace-1", fundingAwardId: "award-2", reviewedLink: { projectId: "project-1", fundingAwardId: "award-1", awardProjectId: "project-1" } });
    expect(patches[1]).toEqual({ ...patches[0], overCeilingReview: review, overCeilingNote: "Moved to the award that funds this phase." });
  });

  it("marks a rescinded award, never lets it be chosen, and keeps a link already saved to it readable", async () => {
    const fetchMock = mockHandoffs();
    const fundingAwards = [{ ...openAward, rescinded: true }, { ...openAward, id: "award-2", title: "Other award" }];
    const { rerender } = render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={fundingAwards} exactMatchFundingAwardId="award-1" autoSelectExactMatch isFocusedRow />);
    const select = screen.getByLabelText("Funding award link");
    const option = screen.getByRole("option", { name: `${openAward.title} (rescinded)` });
    expect(option).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Use suggested award" })).toBeNull();
    fireEvent.change(select, { target: { value: "award-1" } });
    expect(select).toHaveValue("");
    expect(fetchMock).not.toHaveBeenCalled();

    rerender(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={fundingAwards} currentFundingAwardId="award-1" />);
    expect(screen.getByText(`Saved award: ${openAward.title} (rescinded).`)).toBeInTheDocument();
    expect(select).toHaveValue("award-1");
    fireEvent.change(select, { target: { value: "award-2" } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save funding link" })).toBeEnabled());
  });

  it("offers a suggested award without inferring eligibility or saving it", async () => {
    const fetchMock = mockHandoffs();
    const { rerender } = render(<InvoiceFundingAwardLinker {...baseProps} exactMatchFundingAwardId="award-1" />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.getByText("Choose an award, review its conditions, then save the link. A project match does not establish reimbursement eligibility.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /exact match/i })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use suggested award" }));
    expect(await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use suggested award" }));
    expect(screen.getByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.")).toBeInTheDocument();
    expect(screen.queryByText("Loading award conditions.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeEnabled();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/funding-awards/award-1/handoff"]);
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/invoicing/invoices/invoice-1", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "workspace-1", fundingAwardId: "award-1", reviewedLink: { projectId: "project-1", fundingAwardId: null, awardProjectId: "project-1" } }),
    });
    expect(new URL(window.location.href).searchParams.get("focusInvoiceId")).toBe("invoice-1");
    expect(new URL(window.location.href).searchParams.get("relinkedInvoiceId")).toBe("invoice-1");
    expect(window.location.hash).toBe("#invoice-record-invoice-1");
    rerender(<InvoiceFundingAwardLinker {...baseProps} currentFundingAwardId="award-1" exactMatchFundingAwardId="award-1" />);
    expect(screen.getByText("Funding link saved. This invoice is now attached to ATP 2026.")).toBeInTheDocument();
    expect(screen.getByText("Saved award: ATP 2026.")).toBeInTheDocument();
  });

  it.each(["active", "not_started", "delayed"])("preselects a known open %s suggestion only on a focused invoice", async (spendingStatus) => {
    const fetchMock = mockHandoffs();
    const props = { ...baseProps, fundingAwards: [{ ...openAward, spendingStatus }], exactMatchFundingAwardId: "award-1", autoSelectExactMatch: true };
    const { rerender } = render(<InvoiceFundingAwardLinker {...props} />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<InvoiceFundingAwardLinker {...props} isFocusedRow />);
    await waitFor(() => expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/funding-awards/award-1/handoff"]);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it.each([
    ["closed", "fully_spent"], ["unknown", "unrecognized"], ["missing", undefined],
  ] as const)("does not suggest or preselect a %s award even when passed as an exact match", (label, spendingStatus) => {
    const fetchMock = mockHandoffs();
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[{ ...openAward, spendingStatus }]} exactMatchFundingAwardId="award-1" autoSelectExactMatch isFocusedRow />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Use suggested award" })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("option", { name: label === "closed" ? "ATP 2026 (closed)" : "ATP 2026 (spending status unknown)" })).toBeInTheDocument();
  });

  it("requires a supplied suggestion and never falls back to the sole closed award", () => {
    const fetchMock = mockHandoffs();
    const { rerender } = render(<InvoiceFundingAwardLinker {...baseProps} autoSelectExactMatch isFocusedRow />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    rerender(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[{ ...openAward, spendingStatus: "fully_spent", closureBasis: "earned_coverage" }]} autoSelectExactMatch isFocusedRow />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.getByRole("option", { name: "ATP 2026 (closed)" })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["earned", { closureBasis: "earned_coverage", managed: false }],
    ["reconciled", { closureBasis: "reconciled_with_balance", managed: false }],
    ["managed", { closureBasis: "recorded_on_import", managed: true }],
    ["unrecorded basis", { closureBasis: null, managed: false }],
    ["unrecorded management", { closureBasis: "recorded_on_import", managed: undefined }],
  ] as const)("blocks new selection and changes to an attached %s closed award", (_label, closure) => {
    const fetchMock = mockHandoffs();
    const closed = { ...openAward, ...closure, spendingStatus: "fully_spent" };
    const props = { ...baseProps, fundingAwards: [closed, otherAward], autoSelectExactMatch: true, exactMatchFundingAwardId: "award-1", isFocusedRow: true };
    const { rerender } = render(<InvoiceFundingAwardLinker {...props} />);
    expect(screen.getByRole("option", { name: "ATP 2026 (closed)" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    rerender(<InvoiceFundingAwardLinker {...props} currentFundingAwardId="award-1" />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1");
    expect(screen.getByLabelText("Funding award link")).toBeDisabled();
    expect(screen.getByText("Saved award: ATP 2026 (closed).")).toBeInTheDocument();
    expect(screen.getByText("This award is closed. Reopen it before changing the funding link.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1");
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "" } });
    expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it.each(["recorded_on_import", "unrecorded_legacy"])("allows manual historical linking for unmanaged %s closure without suggesting it", async (closureBasis) => {
    const fetchMock = mockHandoffs();
    const closed = { ...openAward, spendingStatus: "fully_spent", closureBasis, managed: false };
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[closed]} exactMatchFundingAwardId="award-1" autoSelectExactMatch isFocusedRow />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Use suggested award" })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "ATP 2026 (closed; historical entry)" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.")).toBeInTheDocument();
    expect(screen.getByText("This award is closed. Use this link only to record historical invoices.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/invoicing/invoices/invoice-1", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "workspace-1", fundingAwardId: "award-1", reviewedLink: { projectId: "project-1", fundingAwardId: null, awardProjectId: "project-1" } }),
    });
  });

  it.each(["recorded_on_import", "unrecorded_legacy"])("allows detaching an unmanaged %s historical link", async (closureBasis) => {
    const fetchMock = mockHandoffs();
    render(<InvoiceFundingAwardLinker {...baseProps} currentFundingAwardId="award-1" fundingAwards={[{ ...openAward, spendingStatus: "fully_spent", closureBasis, managed: false }]} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/invoicing/invoices/invoice-1", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "workspace-1", fundingAwardId: null, reviewedLink: { projectId: "project-1", fundingAwardId: "award-1", awardProjectId: null } }),
    });
  });

  it("retains a protected saved award label outside the current project filter", () => {
    mockHandoffs();
    render(<InvoiceFundingAwardLinker {...baseProps} currentFundingAwardId="award-1" fundingAwards={[{ ...openAward, projectId: "another-project", spendingStatus: "fully_spent", closureBasis: "earned_coverage" }, otherAward]} />);
    expect(screen.getByText("Saved award: ATP 2026 (closed).")).toBeInTheDocument();
    expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1");
    expect(screen.getByLabelText("Funding award link")).toBeDisabled();
  });

  it("retains a missing saved award as unavailable and blocks changes", () => {
    const fetchMock = mockHandoffs();
    render(<InvoiceFundingAwardLinker {...baseProps} currentFundingAwardId="missing-award" />);
    expect(screen.getByRole("option", { name: "Saved award details unavailable" })).toBeInTheDocument();
    expect(screen.getByText("Saved award: details unavailable.")).toBeInTheDocument();
    expect(screen.getByLabelText("Funding award link")).toHaveValue("missing-award");
    expect(screen.getByLabelText("Funding award link")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(screen.getByLabelText("Funding award link")).toHaveValue("missing-award");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("clears an automatic selection when its suggestion disappears and respects a manual empty choice", async () => {
    const fetchMock = mockHandoffs();
    const props = { ...baseProps, exactMatchFundingAwardId: "award-1", autoSelectExactMatch: true, isFocusedRow: true };
    const { rerender } = render(<InvoiceFundingAwardLinker {...props} />);
    await waitFor(() => expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1"));
    rerender(<InvoiceFundingAwardLinker {...props} exactMatchFundingAwardId={null} />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    rerender(<InvoiceFundingAwardLinker {...props} />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("award-1");
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "" } });
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(fetchMock.mock.calls.every(([url]) => url.endsWith("/handoff"))).toBe(true);
  });

  it("clears a selected award if it closes before saving", async () => {
    const fetchMock = mockHandoffs();
    const { rerender } = render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    rerender(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[{ ...openAward, spendingStatus: "fully_spent", closureBasis: "earned_coverage" }]} />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("discards earlier terms and review when a new selection is still loading", async () => {
    let resolveSecond!: (response: { ok: boolean; json: () => Promise<ReturnType<typeof handoff>> }) => void;
    const secondResponse = new Promise<{ ok: boolean; json: () => Promise<ReturnType<typeof handoff>> }>((resolve) => { resolveSecond = resolve; });
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/funding-awards/award-1/handoff") return { ok: true, json: async () => handoff("revision-1", "USD") };
      if (url === "/api/funding-awards/award-2/handoff") return secondResponse;
      return { ok: true, json: async () => ({ invoice: { id: "invoice-1" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    fireEvent.click(await screen.findByLabelText("I reviewed the current award conditions and currency."));
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-2" } });
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/funding-awards/award-1/handoff", "/api/funding-awards/award-2/handoff"]);
    await act(async () => { resolveSecond({ ok: true, json: async () => handoff("revision-2", "CAD", "award-2") }); });
    const review = await screen.findByLabelText("I reviewed the current award conditions and currency.");
    expect(review).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain("/api/invoicing/invoices/invoice-1");
    fireEvent.click(review);
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith("/api/invoicing/invoices/invoice-1", {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: "workspace-1", fundingAwardId: "award-2", reviewedLink: { projectId: "project-1", fundingAwardId: null, awardProjectId: "project-1" }, awardHandoffRevisionId: "revision-2", currencyCode: "CAD" }),
    });
  });

  it("ignores a late handoff response for an earlier selection", async () => {
    let resolveFirst!: (response: { ok: boolean; json: () => Promise<ReturnType<typeof handoff>> }) => void;
    const firstResponse = new Promise<{ ok: boolean; json: () => Promise<ReturnType<typeof handoff>> }>((resolve) => { resolveFirst = resolve; });
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/funding-awards/award-1/handoff") return firstResponse;
      return { ok: true, json: async () => handoff("revision-2", "CAD", "award-2") };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-2" } });
    expect(await screen.findByText("Currency: CAD.")).toBeInTheDocument();
    await act(async () => { resolveFirst({ ok: true, json: async () => handoff("revision-1", "USD") }); });
    expect(screen.getByText("Currency: CAD.")).toBeInTheDocument();
    expect(screen.queryByText("Currency: USD.")).not.toBeInTheDocument();
  });

  it.each(["invoiceId", "workspaceId", "projectId"])("resets local selection and review when %s changes", async (field) => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => handoff("revision-1", "USD", "award-1", null) }));
    vi.stubGlobal("fetch", fetchMock);
    const props = { ...baseProps, fundingAwards: [{ ...openAward, projectId: null }] };
    const { rerender } = render(<InvoiceFundingAwardLinker {...props} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    fireEvent.click(await screen.findByLabelText("I reviewed the current award conditions and currency."));
    expect(screen.getByLabelText("I reviewed the current award conditions and currency.")).toBeChecked();
    rerender(<InvoiceFundingAwardLinker {...props} {...{ [field]: `another-${field}` }} />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    expect(screen.queryByLabelText("I reviewed the current award conditions and currency.")).not.toBeInTheDocument();
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("shows only current terms and records missing currency without inventing it", async () => {
    const effective = handoff("revision-2", "USD");
    effective.history[0].terms.scope = "Current sidewalk scope";
    let missingCurrency = false;
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({
      award: { ...effective.award, latest_handoff_revision_id: "revision-3", currency_code: missingCurrency ? null : "USD" },
      history: [
        { id: "revision-1", terms: { ...awardTermsFixture(), scope: "Superseded terms must not appear" } },
        ...effective.history,
        { id: "revision-3", terms: { ...awardTermsFixture(), scope: "Pending amendment must not appear", effective: false } },
      ],
    }) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByText("Currency: USD.")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Review current award conditions"));
    expect(screen.getByText("Scope: Current sidewalk scope")).toBeInTheDocument();
    expect(screen.getByText("Current version: revision 2.")).toBeInTheDocument();
    expect(screen.queryByText(/Superseded terms must not appear/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Pending amendment must not appear/)).not.toBeInTheDocument();
    missingCurrency = true;
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Current award version or currency is unavailable.");
    expect(screen.queryByText("Currency: USD.")).not.toBeInTheDocument();
    expect(screen.queryByText("Scope: Current sidewalk scope")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("I reviewed the current award conditions and currency.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
  });

  it("retains the review requirement when no effective version exists", async () => {
    const pending = handoff("pending-1", "USD");
    pending.award.current_handoff_revision_id = null;
    pending.history[0].terms.effective = false;
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => pending }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("No effective award terms are available.");
    expect(screen.queryByLabelText("I reviewed the current award conditions and currency.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("lets staff choose another award when the invoice number is already used", async () => {
    let saves = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/handoff")) return { ok: true, json: async () => handoff(null, "USD", url.split("/")[3]) };
      saves += 1;
      return saves === 1
        ? { ok: false, status: 409, json: async () => ({ error: "Another request on that award already uses this number.", code: "duplicate_invoice_number" }) }
        : { ok: true, status: 200, json: async () => ({ invoice: {} }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[openAward, otherAward]} />);
    const select = screen.getByLabelText("Funding award link");
    const save = screen.getByRole("button", { name: "Save funding link" });
    fireEvent.change(select, { target: { value: openAward.id } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    expect(await screen.findByText("Another request on that award already uses this number.")).toBeInTheDocument();
    expect(screen.queryByText("Reload the invoice and review the saved link before trying again.")).toBeNull();
    expect(select).toBeEnabled();
    fireEvent.change(select, { target: { value: otherAward.id } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(saves).toBe(2);
  });

  it("reports handoff and save failures without successful link reporting", async () => {
    let loadFails = true;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/handoff")) return loadFails
        ? { ok: false, json: async () => ({ error: "Conditions unavailable" }) }
        : { ok: true, json: async () => handoff() };
      return { ok: false, status: 409, json: async () => ({ error: "Award changed. Reload and review." }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const replaceState = vi.spyOn(window.history, "replaceState");
    render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByText("Conditions unavailable")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    loadFails = false;
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(await screen.findByText("Award changed. Reload and review.")).toBeInTheDocument();
    expect(screen.getByText("Reload the invoice and review the saved link before trying again.")).toBeInTheDocument();
    const staleSave = screen.getByRole("button", { name: "Save funding link" });
    expect(staleSave).toBeDisabled();
    fireEvent.click(staleSave);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(refreshMock).not.toHaveBeenCalled();
    expect(replaceState).not.toHaveBeenCalled();
    expect(screen.queryByText(/Funding link saved/)).not.toBeInTheDocument();
  });

  it("clears a rejected review and binds the next choice to the newly saved link", async () => {
    const writes: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/handoff")) {
        const id = url.split("/")[3];
        return { ok: true, json: async () => id === openAward.id
          ? handoff("revision-1", "USD") : handoff(null, "USD", otherAward.id) };
      }
      writes.push(JSON.parse(String(init?.body)));
      return { ok: false, status: 409, json: async () => ({ error: "Link changed while you were reviewing." }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    const input = { ...baseProps, fundingAwards: [openAward, otherAward] };
    const { rerender } = render(<InvoiceFundingAwardLinker {...input} />);
    const select = screen.getByLabelText("Funding award link");
    const save = screen.getByRole("button", { name: "Save funding link" });
    fireEvent.change(select, { target: { value: openAward.id } });
    const reviewed = await screen.findByLabelText("I reviewed the current award conditions and currency.");
    fireEvent.click(reviewed);
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("Link changed while you were reviewing.");
    expect(reviewed).not.toBeChecked();
    expect(reviewed).toBeDisabled();
    expect(save).toBeDisabled();
    fireEvent.click(reviewed);
    fireEvent.click(save);
    expect(writes).toHaveLength(1);
    expect(writes[0].reviewedLink).toEqual({ projectId: "project-1", fundingAwardId: null, awardProjectId: "project-1" });
    rerender(<InvoiceFundingAwardLinker {...input} currentFundingAwardId={openAward.id} />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    fireEvent.change(select, { target: { value: otherAward.id } });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByRole("alert");
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual({
      workspaceId: "workspace-1", fundingAwardId: otherAward.id,
      reviewedLink: { projectId: "project-1", fundingAwardId: openAward.id, awardProjectId: "project-1" },
    });
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("renders no write controls without permission", () => {
    const fetchMock = mockHandoffs();
    const { container } = render(<InvoiceFundingAwardLinker {...baseProps} canWrite={false} exactMatchFundingAwardId="award-1" />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });


  it("keeps the save label and disables duplicate writes while saving", async () => {
    let resolveSave!: (response: { ok: boolean; json: () => Promise<{ invoice: { id: string } }> }) => void;
    const saveResponse = new Promise<{ ok: boolean; json: () => Promise<{ invoice: { id: string } }> }>((resolve) => { resolveSave = resolve; });
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/handoff")
      ? { ok: true, json: async () => handoff() }
      : saveResponse);
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save funding link" })).toHaveAttribute("aria-busy", "true");
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/funding-awards/award-1/handoff", "/api/invoicing/invoices/invoice-1"]);
    await act(async () => { resolveSave({ ok: true, json: async () => ({ invoice: { id: "invoice-1" } }) }); });
    expect(refreshMock).toHaveBeenCalledOnce();
  });

  it("resets selection after write permission is removed and restored", async () => {
    const fetchMock = mockHandoffs();
    const { rerender, container } = render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    rerender(<InvoiceFundingAwardLinker {...baseProps} canWrite={false} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<InvoiceFundingAwardLinker {...baseProps} />);
    expect(screen.getByLabelText("Funding award link")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
  });

  it.each([
    "missing response", "missing award identity", "foreign award", "foreign workspace", "foreign project",
    "missing project identity", "missing version identity", "empty version identity", "incomplete history",
    "duplicate versions", "missing latest version", "inconsistent version pointers", "missing current version",
    "incomplete current terms", "ineffective current terms", "wrong currency", "missing currency", "malformed currency",
    "managed downgrade", "issuance downgrade",
  ])("blocks %s before offering acknowledgement or enabling the funding save", async (kind) => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => invalidHandoff(kind) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[{ ...openAward, managed: kind === "managed downgrade" }]} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    expect(await screen.findByRole("alert")).toHaveTextContent(invalidTermsMessage(kind));
    expect(screen.queryByLabelText("I reviewed the current award conditions and currency.")).not.toBeInTheDocument();
    expect(screen.queryByText(/No award conditions are recorded/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Save funding link" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("invalidates the review when an ordinary option becomes known managed", async () => {
    mockHandoffs();
    const { rerender } = render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    await screen.findByText("No award conditions are recorded. Reimbursement eligibility remains unassessed.");
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeEnabled();
    rerender(<InvoiceFundingAwardLinker {...baseProps} fundingAwards={[{ ...openAward, managed: true }]} />);
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    expect(await screen.findByRole("alert")).toHaveTextContent("Retained conditions for this managed award are unavailable.");
  });

  it("shows the complete effective terms in planner language before acknowledging", async () => {
    const data = handoff("revision-1", "USD");
    const t = data.history[0].terms;
    t.ceiling = "1200.35"; t.match = "240.07";
    t.issuanceDisposition = { state: "corrected", evidence: "Corrected notice, page 1", priorRevisionId: handoffId(21) };
    t.acceptance = "accepted"; t.acceptanceEvidence = "Signed acceptance, page 3"; t.acceptanceSourceId = handoffId(9);
    t.authorization = { state: "authorized", amount: "950.45", amountCurrencyCode: "EUR", unknownReason: "Separate authorization uses EUR", sourceId: handoffId(9), authority: "City Council", scope: "Design only", period: "2026-12-01 through 2027-06-30", evidence: "Resolution 42, section 2" };
    t.sources.push({ family: "application_pdf", id: handoffId(22), version: "Application v2", sourceDate: "2026-09-01", citation: "Application page 4" });
    t.invoiceApplicability = [{ invoiceId: handoffId(23), reason: "Applies to the revised design invoice" }];
    const first = t.occurrences[0];
    t.occurrences = ["new", "carry", "reschedule", "replace", "reopen", "withdraw", "adopt_legacy"].map((choice, index) => ({
      ...first, occurrenceKey: `item-${index}`, disposition: choice as typeof first.disposition,
      kind: choice === "adopt_legacy" ? "obligation" as const : first.kind,
      priorOccurrenceId: index > 0 && index < 6 ? handoffId(30 + index) : null,
      legacyObligationId: choice === "adopt_legacy" ? handoffId(40) : null,
      fulfillmentStillApplies: choice === "adopt_legacy", distinctSourceIdentity: `Notice section ${index + 1}`,
      clock: index === 1 ? { kind: "instant" as const, value: "2027-01-15T09:30:00-08:00", sourceZone: "America/Los_Angeles", calendarDate: "2027-01-15", calendarDateBasis: "Printed local due date" } : index === 2 ? { kind: "unresolved_trigger" as const, trigger: "Thirty days after notice to proceed" } : first.clock,
    }));
    data.history[0].sequence = 2;
    data.history.push({ id: handoffId(21), sequence: 1, terms: awardTermsFixture() });
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({
      ...data, invoices: [{ id: handoffId(23), invoice_number: "INV-12" }],
      legacyObligations: [{ id: handoffId(40), title: "First obligation" }],
      occurrences: t.occurrences.map((o, index) => ({ id: handoffId(30 + index), requirement: { requirement: "Earlier item " + index } })),
    }) }));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    await screen.findByLabelText("I reviewed the current award conditions and currency.");
    fireEvent.click(screen.getByText("Review current award conditions"));
    for (const text of [
      "Current version: revision 2.",
      "Recorded award ceiling: $1,200.35. Required match: $240.07.",
      "Currency: USD. Basis: Synthetic notice currency provision",
      "Recipient: Synthetic recipient. Funder: Synthetic funder.",
      "Scope: Sidewalk construction", "Differences from the application: Source confirms proposal scope",
      "Commitments: Two source-confirmed reports", "Award applicability: Unresolved, no geographic default",
      "Submission and receipt evidence: External receipt not recorded",
      "Issuance decision: Award corrected. Corrected notice, page 1",
      `Prior issuance version: revision 1.`, "Recipient acceptance: accepted. Evidence: Signed acceptance, page 3",
      "Acceptance document: Synthetic notice v1, Page 1, conditions.", "Spending authorization: authorized.",
      "Authorized amount: €950.45.", "Authorization amount basis and limits: Separate authorization uses EUR",
      "Authorizing body or official: City Council. Authorized scope: Design only. Authorization period: 2026-12-01 through 2027-06-30.",
      "Authorization evidence: Resolution 42, section 2", "Authorization document: Synthetic notice v1, Page 1, conditions.",
      "In effect. Synthetic actual notice effective provision",
      "Schedule coverage and limits: Two dates only; further reports unresolved", "Award notice: Synthetic notice v1, Page 1, conditions.",
      "Uploaded PDF. Version: Synthetic notice v1. Source date: 2026-10-18. Citation: Page 1, conditions.",
      "Application PDF. Version: Application v2. Source date: 2026-09-01. Citation: Application page 4.",
      "Scheduled time: 2027-01-15T09:30:00-08:00. Source time zone: America/Los_Angeles. Calendar date: 2027-01-15. Calendar date basis: Printed local due date.",
      "Date awaits a trigger: Thirty days after notice to proceed", "Prior fulfillment still applies.",
      `Existing obligation: First obligation.`,
      `Invoice: INV-12. Reason: Applies to the revised design invoice`,
    ]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getAllByText("Report: Report actual outputs")).toHaveLength(6);
    expect(screen.getByText("Obligation: Report actual outputs")).toBeInTheDocument();
    expect(screen.getAllByText("Responsible party: Recipient reporting officer. Citation: Page 2, report 1.")).toHaveLength(7);
    expect(screen.getAllByText("Calendar date: 2027-01-15.")).toHaveLength(5);
    expect(screen.getAllByText("Prior fulfillment does not carry forward.")).toHaveLength(6);
    for (const [index, choice] of ["Add a new requirement", "Carry the prior requirement forward", "Change the scheduled date", "Replace the prior requirement", "Reopen the prior requirement", "Withdraw the prior requirement", "Bring an existing obligation into the award conditions"].entries()) {
      expect(screen.getByText(`Recorded choice: ${choice}. Reason: New actual requirement`)).toBeInTheDocument();
      expect(screen.getByText(`Requirement code: report. Date code: item-${index}. Set apart in the notice by: Notice section ${index + 1}.`)).toBeInTheDocument();
      if (index > 0 && index < 6) expect(screen.getByText(`Earlier requirement: Earlier item ${index}.`)).toBeInTheDocument();
    }
    expect(container.querySelector("pre")).toBeNull();
    expect(container.textContent).not.toMatch(/"(?:effectiveEvidence|currency_code|priorOccurrenceId|invoiceApplicability)"/);
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("I reviewed the current award conditions and currency."));
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeEnabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("remembers retained managed terms after clearing and reselecting the award", async () => {
    let reads = 0;
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ++reads === 1 ? handoff("revision-1", "USD") : handoff() }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    await screen.findByLabelText("I reviewed the current award conditions and currency.");
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Retained conditions for this managed award are unavailable.");
    expect(screen.queryByText(/No award conditions are recorded/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save funding link" })).toBeDisabled();
  });

  it("shows recorded negative decisions and an empty schedule without inventing authorization", async () => {
    const data = handoff("revision-1", "USD");
    const t = data.history[0].terms;
    t.issuanceDisposition = { state: "rescinded", evidence: "Rescission notice, page 1", priorRevisionId: handoffId(21) };
    t.acceptance = "declined"; t.acceptanceEvidence = "Decline letter, page 1"; t.acceptanceSourceId = handoffId(9);
    t.authorization = { state: "not_authorized", amount: null, amountCurrencyCode: null, unknownReason: "No authorization amount stated", sourceId: handoffId(9), authority: "City Council", scope: "Design", period: "2027", evidence: "No spending permitted under resolution 42" };
    t.occurrences = [];
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => data })));
    render(<InvoiceFundingAwardLinker {...baseProps} />);
    fireEvent.change(screen.getByLabelText("Funding award link"), { target: { value: "award-1" } });
    await screen.findByLabelText("I reviewed the current award conditions and currency.");
    fireEvent.click(screen.getByText("Review current award conditions"));
    for (const text of [
      "Issuance decision: Award rescinded. Rescission notice, page 1",
      "Recipient acceptance: declined. Evidence: Decline letter, page 1",
      "Spending authorization: not authorized.",
      "Authorization amount not recorded.", "Authorization amount basis and limits: No authorization amount stated",
      "No scheduled requirements are recorded in this version.",
      "No existing invoices are named for this version.",
    ]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/Independently sourced authorization amount:/)).not.toBeInTheDocument();
  });

});
