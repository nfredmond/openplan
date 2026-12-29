import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

import { InvoiceRecordComposer } from "@/components/invoicing/invoice-record-composer";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";
import { awardTermsFixture, handoffId } from "./fixtures/grants/award-handoff";

function resolvedBinding() {
  const resolution = resolveReimbursementProfile({
    workspaceJurisdiction: { country: "US", subdivision: "CA" },
  });
  if (resolution.kind !== "resolved") {
    throw new Error("expected the built-in registry to resolve a binding");
  }
  return resolution.binding;
}

/** The nationwide generic profile, as a Texas workspace's geography resolves it. */
function genericBinding() {
  const resolution = resolveReimbursementProfile({
    workspaceJurisdiction: { country: "US", subdivision: "TX" },
  });
  if (resolution.kind !== "resolved") {
    throw new Error("expected the built-in registry to resolve the nationwide generic binding");
  }
  return resolution.binding;
}


/**
 * Open the flow and reach the money step, where the preview and the posture
 * controls live. Added 2026-08-22 when this composer became a guided flow: the
 * assertions below are unchanged, they only had to be reached.
 */
function openToMoney() {
  fireEvent.click(screen.getByTestId("invoice-record-composer-open"));
  fireEvent.change(screen.getByLabelText("Invoice number"), { target: { value: "OP-2026-001" } });
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
}

const reviewProps = {
  workspaceId: handoffId(1), workspaceCalendar: { timeZone: "UTC", source: "utc_fallback" as const },
  projects: [{ id: handoffId(2), name: "Synthetic corridor" }],
  fundingAwards: [{ id: handoffId(3), projectId: handoffId(2), title: "Synthetic award" }],
  defaultProjectId: handoffId(2), defaultFundingAwardId: handoffId(3), defaultInvoiceNumber: "TEST-1", defaultAmount: "100.01", canWrite: true,
};
function composerHandoff() {
  return {
    award: { id: handoffId(3), workspace_id: handoffId(1), project_id: handoffId(2), current_handoff_revision_id: handoffId(11) as string | null, latest_handoff_revision_id: handoffId(11) as string | null, currency_code: "USD" as string | null },
    history: [{ id: handoffId(11), terms: awardTermsFixture() }],
  };
}
function openReview() {
  fireEvent.click(screen.getByTestId("invoice-record-composer-open"));
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
}
function finishReviewForm() {
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));
}
function invalidComposerHandoff(kind: string) {
  const data = composerHandoff();
  switch (kind) {
    case "missing response": return {};
    case "missing award identity": delete (data.award as Partial<typeof data.award>).id; break;
    case "foreign award": data.award.id = handoffId(50); break;
    case "foreign workspace": data.award.workspace_id = handoffId(50); break;
    case "foreign project": data.award.project_id = handoffId(50); break;
    case "missing project identity": delete (data.award as Partial<typeof data.award>).project_id; break;
    case "missing version identity": delete (data.award as Partial<typeof data.award>).latest_handoff_revision_id; break;
    case "empty version identity": data.award.current_handoff_revision_id = ""; break;
    case "incomplete history": return { ...data, history: [{ id: handoffId(11) }] };
    case "duplicate versions": data.history.push({ ...data.history[0], terms: { ...data.history[0].terms, scope: "Conflicting scope" } }); break;
    case "missing latest version": data.award.latest_handoff_revision_id = handoffId(50); break;
    case "inconsistent version pointers": data.award.latest_handoff_revision_id = null; break;
    case "missing current version": data.award.current_handoff_revision_id = handoffId(50); break;
    case "incomplete current terms": delete (data.history[0].terms as Partial<ReturnType<typeof awardTermsFixture>>).recipient; break;
    case "ineffective current terms": data.history[0].terms.effective = false; break;
    case "wrong currency": data.history[0].terms.currency.code = "EUR"; break;
    case "missing currency": data.award.currency_code = null; break;
    case "malformed currency": data.award.currency_code = "invalid"; break;
    case "managed downgrade": return { ...data, award: { ...data.award, current_handoff_revision_id: null, latest_handoff_revision_id: null, currency_code: null }, history: [] };
    case "issuance downgrade": return { ...data, award: { ...data.award, current_handoff_revision_id: null, latest_handoff_revision_id: null, has_source_backed_issuance: true }, history: [] };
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

describe("InvoiceRecordComposer", () => {
  beforeEach(() => {
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("guides agency staff to record document status and prepare funder forms separately", () => {
    render(<InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} workspaceId="w1" canWrite projects={[]} reimbursementProfile={resolvedBinding()} />);
    expect(screen.getByText("Record an invoice amount, retention, supporting document status and its project or funding award.")).toBeInTheDocument();
    openToMoney();
    expect(screen.getByText("Check the workspace, project and reimbursement process before saving. Staff prepare any required funder forms and certifications separately.")).toBeInTheDocument();
    expect(screen.getByText("Record the status of supporting documents. Confirm separately which files the funder requires with the claim or retained by the agency.")).toBeInTheDocument();
    expect(screen.getByLabelText("Backup documents")).toHaveValue("pending");
  });

  it("lets a long button label wrap inside a narrow box", () => {
    render(<InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} workspaceId="w1" canWrite projects={[]} reimbursementProfile={resolvedBinding()} />);
    expect(screen.getByTestId("invoice-record-composer-open")).toHaveClass("h-auto", "max-w-full", "whitespace-normal");
    expect(screen.getByTestId("invoice-record-composer-open")).not.toHaveClass("whitespace-nowrap");
  });

  it("breaks a long award or project name in the description instead of running past the box", () => {
    const name = "FY2027_Regional_Active_Transportation_Award_Agreement_Final.pdf";
    render(<InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} workspaceId="w1" canWrite projects={[]} description={name} reimbursementProfile={resolvedBinding()} />);
    expect(screen.getByText(name)).toHaveClass("[overflow-wrap:anywhere]");
    expect(screen.getByText(name).parentElement).toHaveClass("min-w-0");
  });

  it("explains read-only access without offering invoice entry", () => {
    render(<InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} workspaceId="w1" canWrite={false} projects={[]} />);
    expect(screen.getByText("Read-only invoice access")).toBeInTheDocument();
    expect(screen.getByText("You can review the invoice register. Only owners and administrators can add or change invoices.")).toBeInTheDocument();
    expect(screen.queryByTestId("invoice-record-composer-open")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("updates the net request preview live from gross amount and retention", () => {
    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[{ id: "project-1", name: "Nevada County ATP" }]}
      />
    );
    openToMoney();

    const grossAmountInput = screen.getByLabelText("Gross amount");
    const retentionPercentInput = screen.getByLabelText("Retention %");
    const previewCard = screen.getByText("Net request preview").closest("aside");

    expect(previewCard).not.toBeNull();
    const preview = within(previewCard as HTMLElement);
    expect(preview.getByText("Gross amount")).toBeInTheDocument();
    expect(preview.getByText("Retention (0%)")).toBeInTheDocument();
    expect(preview.getAllByText("Not recorded")).toHaveLength(3);
    expect(preview.queryByText("$0.00")).not.toBeInTheDocument();

    fireEvent.change(grossAmountInput, { target: { value: "12500" } });
    fireEvent.change(retentionPercentInput, { target: { value: "5" } });

    expect(preview.getByText("Retention (5%)")).toBeInTheDocument();
    expect(preview.getByText("$12,500.00")).toBeInTheDocument();
    expect(preview.getByText("$625.00")).toBeInTheDocument();
    expect(preview.getByText("$11,875.00")).toBeInTheDocument();
  });

  it("shows gross as net when retention is zero", () => {
    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[]}
      />
    );
    openToMoney();

    fireEvent.change(screen.getByLabelText("Gross amount"), { target: { value: "3200" } });

    expect(screen.getByText("Retention (0%)")).toBeInTheDocument();
    expect(screen.getAllByText("$3,200.00")).toHaveLength(2);
  });

  it("drives the posture select and submitted-to hint from the resolved profile", () => {
    const binding = resolvedBinding();

    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[]}
        reimbursementProfile={binding}
      />
    );
    openToMoney();

    const postureSelect = screen.getByLabelText(
      `Reimbursement stage: ${binding.profileName}`
    ) as HTMLSelectElement;
    expect(postureSelect.value).toBe(binding.defaultPostureId);
    expect(Array.from(postureSelect.options).map((option) => option.value)).toEqual(
      binding.postureOptions.map((option) => option.postureId)
    );
    expect(Array.from(postureSelect.options).map((option) => option.textContent)).toEqual(
      binding.postureOptions.map((option) => option.label)
    );
    expect(screen.getByLabelText("Submitted to")).toHaveAttribute(
      "placeholder",
      binding.submittedToHint ?? ""
    );
  });

  it("submits the chosen posture but never a profile id — provenance belongs to the server", async () => {
    // If the composer echoed the page-resolved profile id back, the server
    // would stamp the row `explicitly_requested` — an explicit choice nobody
    // made. The UI payload carries the posture only; the server re-resolves
    // the profile from workspace geography and records the true selection.
    const binding = resolvedBinding();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({}),
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[]}
        reimbursementProfile={binding}
      />
    );
    // `openToMoney` already answers the invoice number on the first step.
    openToMoney();

    fireEvent.change(screen.getByLabelText("Gross amount"), { target: { value: "1000" } });
    // The submit lives on the last step of the flow.
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, requestInit] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    const payload = JSON.parse(requestInit.body) as Record<string, unknown>;
    expect(payload.reimbursementPosture).toBe(binding.defaultPostureId);
    expect(payload).not.toHaveProperty("reimbursementProfileId");
  });

  it("renders the generic profile's framing note and documentation checklist", () => {
    // The nationwide profile's honesty line — the executed agreement wins —
    // and its pre-submission checklist must be visible where the draw is
    // being logged, because that is where a wrong assumption becomes a claim.
    const binding = genericBinding();
    if (!binding.framingNote || !binding.documentationChecklist) {
      throw new Error("expected the generic profile to carry a framing note and checklist");
    }

    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[]}
        reimbursementProfile={binding}
      />
    );
    openToMoney();

    expect(screen.getByText(binding.framingNote)).toBeInTheDocument();
    expect(screen.getByText("Before submitting a reimbursement packet")).toBeInTheDocument();
    for (const item of binding.documentationChecklist) {
      expect(screen.getByText(`${item.label}.`)).toBeInTheDocument();
    }
    // The generic profile has no funder office to hint, so the neutral
    // placeholder stands.
    expect(screen.getByLabelText("Submitted to")).toHaveAttribute(
      "placeholder",
      "Funder or program office"
    );
  });

  it("renders no framing note or checklist for a profile that declares none", () => {
    // The LAPM profile carries neither field; its rendering is unchanged.
    const binding = resolvedBinding();
    expect(binding.framingNote).toBeNull();
    expect(binding.documentationChecklist).toBeNull();

    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[]}
        reimbursementProfile={binding}
      />
    );
    openToMoney();

    expect(screen.queryByText("Before submitting a reimbursement packet")).toBeNull();
    expect(screen.queryByText(/executed funding agreement controls/)).toBeNull();
  });

  it("omits the posture select and shows a neutral hint when no profile is resolved", () => {
    render(
      <InvoiceRecordComposer workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }}
        workspaceId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        canWrite
        projects={[]}
      />
    );
    openToMoney();

    expect(screen.queryByLabelText(/Reimbursement stage/)).toBeNull();
    expect(screen.getByLabelText("Submitted to")).toHaveAttribute(
      "placeholder",
      "Funder or program office"
    );
  });
  it.each([
    "missing response", "missing award identity", "foreign award", "foreign workspace", "foreign project",
    "missing project identity", "missing version identity", "empty version identity", "incomplete history",
    "duplicate versions", "missing latest version", "inconsistent version pointers", "missing current version",
    "incomplete current terms", "ineffective current terms", "wrong currency", "missing currency", "malformed currency",
    "managed downgrade", "issuance downgrade",
  ])("refuses %s without offering a review or posting the invoice", async (kind) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => invalidComposerHandoff(kind) }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} fundingAwards={[{ ...reviewProps.fundingAwards[0], managed: kind === "managed downgrade" }]} />);
    openReview();
    expect(await screen.findByRole("alert")).toHaveTextContent(invalidTermsMessage(kind));
    expect(screen.queryByLabelText(/I reviewed this exact current terms version/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No retained award conditions are recorded/)).not.toBeInTheDocument();
    finishReviewForm();
    expect(await screen.findByText("Load and review award terms before saving.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/invoicing/invoices")).toHaveLength(0);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("reviews readable effective terms and posts their exact version and currency", async () => {
    const data = composerHandoff();
    const pending = { id: handoffId(12), terms: { ...awardTermsFixture(), scope: "Pending widening must not appear", effective: false } };
    data.award.latest_handoff_revision_id = pending.id;
    data.history.push(pending);
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => ({ ok: true, json: async () => url === "/api/invoicing/invoices" ? {} : data }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} />);
    openReview();
    const acknowledgement = await screen.findByLabelText(/I reviewed this exact current terms version/);
    expect(screen.getByText(`Current version: ${handoffId(11)}. Currency: USD.`)).toBeInTheDocument();
    for (const text of [
      "Recorded award ceiling: 100.01 USD. Required match: 0.00 USD.",
      "Scope: Source-entered scope", "Award applicability: Unresolved, no geographic default",
      "Submission and receipt evidence: External receipt not recorded", "Spending authorization: not recorded.",
      "Authorization amount not recorded.", "Authorization amount basis and limits: Authorization amount not recorded",
      "Recipient acceptance: not recorded. Evidence: Not recorded",
      "Issuance decision: Award issued. Synthetic issued notice provision",
      "No existing invoices are named for this version.",
    ]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(/Uploaded PDF\. Version: Synthetic notice v1\. Source date: 2026-10-18/)).toBeInTheDocument();
    expect(screen.getByText("Calendar date: 2027-01-15.")).toBeInTheDocument();
    expect(screen.getByText("Calendar date: 2027-04-15.")).toBeInTheDocument();
    expect(screen.queryByText(/Pending widening must not appear/)).not.toBeInTheDocument();
    expect(screen.getByRole("dialog").querySelector("pre")).toBeNull();
    expect(screen.getByRole("dialog").textContent).not.toMatch(/"(?:effectiveEvidence|currency_code|priorOccurrenceId|invoiceApplicability)"/);
    fireEvent.click(acknowledgement);
    finishReviewForm();
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    const posted = fetchMock.mock.calls.find(([url]) => url === "/api/invoicing/invoices");
    expect(JSON.parse(String(posted?.[1]?.body))).toMatchObject({ fundingAwardId: handoffId(3), awardHandoffRevisionId: handoffId(11), currencyCode: "USD", amount: "100.01", retentionPercent: "0" });
    expect(fetchMock.mock.calls.filter(([url]) => url.endsWith("/handoff"))).toHaveLength(2);
  });

  it("preserves an ordinary no-conditions award with complete identity", async () => {
    const current = composerHandoff();
    const ordinary = { ...current, award: { ...current.award, current_handoff_revision_id: null, latest_handoff_revision_id: null, currency_code: null }, history: [] };
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => ({ ok: true, json: async () => url === "/api/invoicing/invoices" ? {} : ordinary }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} />);
    openReview();
    expect(await screen.findByText("No retained award conditions are recorded. OpenPlan cannot tell whether this award covers the request.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/I reviewed this exact current terms version/)).not.toBeInTheDocument();
    finishReviewForm();
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    const posted = fetchMock.mock.calls.find(([url]) => url === "/api/invoicing/invoices");
    const payload = JSON.parse(String(posted?.[1]?.body));
    expect(payload.fundingAwardId).toBe(handoffId(3));
    expect(payload).not.toHaveProperty("awardHandoffRevisionId");
    expect(payload).not.toHaveProperty("currencyCode");
  });

  it("keeps pending-only terms unavailable for acknowledgement and invoice saving", async () => {
    const data = composerHandoff();
    data.award.current_handoff_revision_id = null;
    data.history[0].terms.effective = false;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => data }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} />);
    openReview();
    expect(await screen.findByRole("alert")).toHaveTextContent("No effective award terms are available.");
    expect(screen.queryByLabelText(/I reviewed this exact current terms version/)).not.toBeInTheDocument();
    finishReviewForm();
    expect(await screen.findByText("Review current effective award conditions before saving reimbursement.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a managed award downgraded during the final terms refresh", async () => {
    let reads = 0;
    const current = composerHandoff();
    const ordinary = { ...current, award: { ...current.award, current_handoff_revision_id: null, latest_handoff_revision_id: null }, history: [] };
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ++reads === 1 ? current : ordinary }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} />);
    openReview();
    fireEvent.click(await screen.findByLabelText(/I reviewed this exact current terms version/));
    finishReviewForm();
    expect(await screen.findAllByText(/Retained conditions for this managed award are unavailable/)).not.toHaveLength(0);
    expect(screen.queryByLabelText(/I reviewed this exact current terms version/)).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/invoicing/invoices")).toHaveLength(0);
  });

  it("remembers retained managed terms after clearing and reselecting the composer award", async () => {
    let reads = 0;
    const current = composerHandoff();
    const ordinary = { ...current, award: { ...current.award, current_handoff_revision_id: null, latest_handoff_revision_id: null }, history: [] };
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ++reads === 1 ? current : ordinary }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} />);
    openReview();
    await screen.findByLabelText(/I reviewed this exact current terms version/);
    fireEvent.change(screen.getByLabelText("Funding award"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Funding award"), { target: { value: handoffId(3) } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Retained conditions for this managed award are unavailable.");
    expect(screen.queryByText(/No retained award conditions are recorded/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/I reviewed this exact current terms version/)).not.toBeInTheDocument();
  });

  it.each(["effective content", "pending version"])("requires another review when %s changes during the final refresh", async (change) => {
    const current = composerHandoff();
    let reads = 0;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => {
      if (++reads === 1) return current;
      return change === "effective content"
        ? { ...current, history: [{ ...current.history[0], terms: { ...current.history[0].terms, scope: "Revised effective scope" } }] }
        : { ...current, award: { ...current.award, latest_handoff_revision_id: handoffId(12) }, history: [...current.history, { id: handoffId(12), terms: { ...awardTermsFixture(), effective: false } }] };
    } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<InvoiceRecordComposer {...reviewProps} />);
    openReview();
    fireEvent.click(await screen.findByLabelText(/I reviewed this exact current terms version/));
    finishReviewForm();
    expect(await screen.findByText("Award terms changed. Review the current version before saving.")).toBeInTheDocument();
    expect(screen.getByLabelText(/I reviewed this exact current terms version/)).not.toBeChecked();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/invoicing/invoices")).toHaveLength(0);
    if (change === "effective content") expect(screen.getByText("Scope: Revised effective scope")).toBeInTheDocument();
  });

});
