import { GRANT_PROGRAM_CATALOG } from "@/lib/grants/program-catalog";
import { safetySeedFixture, seedId } from "./fixtures/grants/safety-seed";
import { buildSafetySeedPreview, SS4A_SECTION_KEYS } from "@/lib/grants/ss4a-safety-seed";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FundingOpportunityApplicationWorkspace } from "@/components/grants/funding-opportunity-application-workspace";

const OPPORTUNITY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const SECTION_ID = "55555555-5555-4555-8555-555555555555";
const BUDGET_SECTION_ID = "56565656-5656-4656-8656-565656565656";
const ATTACHMENT_ID = "66666666-6666-4666-8666-666666666666";
const KB_DOCUMENT_ID = "77777777-7777-4777-8777-777777777777";
const REPORT_ARTIFACT_ID = "88888888-8888-4888-8888-888888888888";
const DRAFT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

type FetchCall = { url: string; method: string; body: unknown };

const fetchMock = vi.fn();

function recordedCalls(): FetchCall[] {
  return fetchMock.mock.calls.map((call) => {
    const [url, init] = call as [string, RequestInit | undefined];
    return {
      url,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    };
  });
}

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function sectionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: SECTION_ID,
    workspace_id: WORKSPACE_ID,
    opportunity_id: OPPORTUNITY_ID,
    section_key: "project-narrative",
    title: "Project description and scope",
    guidance: "Verify against the current call.",
    sort_order: 0,
    source: "catalog",
    suggested_evidence: ["project", "kb"],
    ai_drafting_enabled: true,
    status: "drafting",
    final_markdown: null,
    finalized_from_draft_id: null,
    updated_by: null,
    created_at: "2026-07-27T00:00:00.000Z",
    updated_at: "2026-07-27T00:00:00.000Z",
    ...overrides,
  };
}

function budgetSectionRow(overrides: Record<string, unknown> = {}) {
  return sectionRow({
    id: BUDGET_SECTION_ID,
    section_key: "budget-narrative",
    title: "Budget and cost estimate",
    sort_order: 1,
    ai_drafting_enabled: false,
    status: "not_started",
    ...overrides,
  });
}

function attachmentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: ATTACHMENT_ID,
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

function applicationPayload(overrides: Record<string, unknown> = {}) {
  return {
    sections: [sectionRow(), budgetSectionRow()],
    attachments: [attachmentRow()],
    schemaPending: false,
    latestDraftsBySectionId: {},
    latestDraftsUnavailable: false,
    kbDocumentOptions: [{ id: KB_DOCUMENT_ID, title: "Adopted active transportation plan" }],
    reportArtifactOptions: [
      {
        id: REPORT_ARTIFACT_ID,
        reportTitle: "Corridor evidence packet",
        artifactKind: "pdf",
        generatedAt: "2026-07-20T00:00:00.000Z",
      },
    ],
    attachSourcesDegraded: false,
    ...overrides,
  };
}

async function openWorkspace(getPayload: Record<string, unknown>, props: { trackedCatalogKey?: string | null; canEdit?: boolean; calendar?: { timeZone: string; source: "workspace_setting" } } = {}) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return jsonResponse(200, getPayload);
    }
    throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
  });

  render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

describe("FundingOpportunityApplicationWorkspace", () => {
  it("reads nothing until it is opened, and keeps typed text when it is closed and opened again", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(200, applicationPayload()));
    render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} />);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    fireEvent.change(await screen.findByLabelText("New section title"), { target: { value: "Letters" } });
    fireEvent.click(screen.getByRole("button", { name: /close application workspace/i }));
    expect(screen.queryByRole("textbox", { name: "New section title" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    expect(screen.getByRole("textbox", { name: "New section title" })).toHaveValue("Letters");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Review of walk defect 240: every save in the workspace needs programs.write, so a viewer's edits all ended in a refusal.
  it("reads the saved application to a viewer with nothing to fill in, move, draft or export", async () => {
    await openWorkspace(
      applicationPayload({
        sections: [
          sectionRow({ status: "final", final_markdown: "Approved scope text." }),
          budgetSectionRow({ source: "custom" }),
        ],
        attachments: [attachmentRow({ status: "attached", kb_document_id: KB_DOCUMENT_ID, note: "Signed copies on file" })],
        latestDraftsBySectionId: {
          [SECTION_ID]: { id: DRAFT_ID, section_id: SECTION_ID, draft_markdown: "Working draft text.", model: null, created_at: "2026-07-27T00:00:00.000Z" },
        },
      }),
      { canEdit: false }
    );

    fireEvent.click(await screen.findByRole("button", { name: "Project description and scope" }));
    expect(screen.getByText("Approved scope text.")).toBeInTheDocument();
    expect(screen.getByText("Working draft text.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Budget and cost estimate" }));
    expect(screen.getByTestId("never-ai-note")).toBeInTheDocument();

    const checklist = screen.getByTestId("application-attachment-letters-of-support");
    expect(checklist).toHaveTextContent("Attached");
    expect(checklist).toHaveTextContent("Note: Signed copies on file");
    expect(checklist).toHaveTextContent("Fulfilled by Knowledge Base document Adopted active transportation plan");

    for (const role of ["textbox", "combobox", "checkbox"]) expect(screen.queryAllByRole(role), role).toHaveLength(0);
    // What is left opens and closes; nothing sets up, adds, edits, moves, removes, drafts, attaches or exports.
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Close application workspace",
      "Project description and scope",
      "Budget and cost estimate",
    ]);
    expect(screen.queryByTestId("application-export")).toBeNull();
    expect(recordedCalls().every((call) => call.method === "GET")).toBe(true);
  });

  // Review of walk defects 260 and 263: a draft's day and an artifact's day were on each reader's own clock, with no zone.
  it("shows draft and artifact times on the workspace clock with the zone named", async () => {
    await openWorkspace(
      applicationPayload({
        latestDraftsBySectionId: {
          // 03:30 UTC on July 28 is the evening of the 27th in Chicago.
          [SECTION_ID]: { id: DRAFT_ID, section_id: SECTION_ID, draft_markdown: "Working draft text.", model: null, created_at: "2026-07-28T03:30:00+00:00" },
        },
      }),
      { calendar: { timeZone: "America/Chicago", source: "workspace_setting" } }
    );
    fireEvent.click(await screen.findByRole("button", { name: "Project description and scope" }));
    expect(screen.getByText("AI draft · July 27, 2026 at 22:30 (America/Chicago). Review before use")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Corridor evidence packet · PDF · July 19, 2026 at 19:00 (America/Chicago)" })).toBeInTheDocument();
  });

  it("tells a viewer an application is not set up, without the set-up form", async () => {
    await openWorkspace(applicationPayload({ sections: [], attachments: [] }), { canEdit: false });
    expect(await screen.findByText("No application is set up yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("application-init")).toBeNull();
    expect(screen.queryByRole("button", { name: /initialize/i })).toBeNull();
  });

  it("shows a protected code seed in a never-AI budget section and offers explicit code finalization", async () => {
    const provenance = buildSafetySeedPreview(safetySeedFixture()).sections[5].provenance;
    await openWorkspace(applicationPayload({ latestDraftsBySectionId: { [BUDGET_SECTION_ID]: {
      id: DRAFT_ID, section_id: BUDGET_SECTION_ID, draft_markdown: "[OPERATOR: Enter the approved budget.]", model: null,
      origin: "safety_plan_seed", safety_seed_id: seedId(70), grounding_json: provenance, created_at: "2026-10-18T00:00:00Z",
    } } }));
    fireEvent.click(await screen.findByRole("button", { name: "Budget and cost estimate" }));
    expect(screen.getByTestId("safety-seed-working-draft")).toHaveTextContent("Safety plan draft (no AI)");
    expect(screen.getByTestId("safety-seed-working-draft")).toHaveTextContent(provenance.caveat);
    expect(screen.getByRole("button", { name: "Finalize Safety seed unedited" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Draft with AI/i })).toBeNull();
  });

  it("offers the init affordance for an empty application and posts the explicit catalog key", async () => {
    await openWorkspace(
      applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] })
    );

    expect(await screen.findByTestId("application-init")).toBeInTheDocument();

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return jsonResponse(201, { sections: [sectionRow()], attachments: [attachmentRow()] });
      }
      return jsonResponse(200, applicationPayload());
    });

    fireEvent.change(screen.getByLabelText("Application template"), { target: { value: "atp" } });
    fireEvent.click(screen.getByRole("button", { name: /initialize application/i }));

    await waitFor(() =>
      expect(screen.getByTestId("application-section-project-narrative")).toBeInTheDocument()
    );

    const initCall = recordedCalls().find((call) => call.method === "POST");
    expect(initCall?.url).toBe(`/api/funding-opportunities/${OPPORTUNITY_ID}/application`);
    expect(initCall?.body).toEqual({ catalogKey: "atp" });
  });

  it("offers one ATP program in the template picker, under the program's key (KI-2026-11-16-033)", async () => {
    await openWorkspace(
      applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] })
    );
    const picker = (await screen.findByLabelText("Application template")) as HTMLSelectElement;
    const options = [...picker.options].map((option) => ({ value: option.value, label: option.textContent }));
    // The ATP program has two templates; the picker lists programs, so it shows one line for it.
    expect(options.filter((option) => option.value.startsWith("atp"))).toEqual([
      { value: "atp", label: "Active Transportation Program (ATP)" },
    ]);
    expect(options.filter((option) => option.label === "Active Transportation Program (ATP)")).toHaveLength(1);
    expect(new Set(options.map((option) => option.label)).size).toBe(options.length);
  });

  it("starts the template picker on the program the opportunity was tracked from, and seeds that key (KI-2026-11-16-035)", async () => {
    const empty = applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] });
    await openWorkspace(empty, { trackedCatalogKey: "atp" });
    const picker = (await screen.findByLabelText("Application template")) as HTMLSelectElement;
    expect(picker.value).toBe("atp");
    expect(picker.selectedOptions[0].textContent).toBe("Active Transportation Program (ATP)");

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "POST" ? jsonResponse(201, { sections: [sectionRow()], attachments: [attachmentRow()] }) : jsonResponse(200, applicationPayload()));
    fireEvent.click(screen.getByRole("button", { name: /initialize application/i }));
    await waitFor(() => expect(recordedCalls().find((call) => call.method === "POST")?.body).toEqual({ catalogKey: "atp" }));
  });

  it("starts the template picker on the custom scaffold when no tracked program is known", async () => {
    await openWorkspace(applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] }));
    const picker = (await screen.findByLabelText("Application template")) as HTMLSelectElement;
    expect(picker.value).toBe("");
    expect(picker.selectedOptions[0].textContent).toBe("Custom scaffold (no template)");
  });

  it("labels a checklist item required if applicable only on an application seeded from a template that says so", async () => {
    const stateOnly = attachmentRow({ attachment_key: "state-only-funds-request", title: "State-Only Funds Request (Exhibit 25-F)" });
    const signature = attachmentRow({ id: "66666666-6666-4666-8666-666666666667", attachment_key: "signature-page", title: "Signature Page", sort_order: 1 });
    const extra = attachmentRow({ id: "66666666-6666-4666-8666-666666666668", attachment_key: "additional-attachments", title: "Additional attachments", required: false, sort_order: 2 });
    await openWorkspace(
      applicationPayload({
        sections: [sectionRow({ section_key: "atp-2027-b2-walking-biking-rolling", title: "Part B, Question 2: Potential to Increase Walking, Biking and Rolling" })],
        attachments: [stateOnly, signature, extra],
      })
    );
    expect(await screen.findByTestId("application-attachment-state-only-funds-request")).toHaveTextContent("Required if applicable");
    expect(screen.getByTestId("application-attachment-signature-page")).toHaveTextContent("Required");
    expect(screen.getByTestId("application-attachment-signature-page")).not.toHaveTextContent("if applicable");
    expect(screen.getByTestId("application-attachment-additional-attachments")).toHaveTextContent("Optional");
    // The ATP screening packet panel is offered for the 2027 template as it is for the earlier one.
    expect(screen.getByTestId("atp-scoring-packet")).toBeInTheDocument();
  });

  it("keeps Required on the same checklist key when the application was seeded from the earlier ATP template", async () => {
    await openWorkspace(
      applicationPayload({
        sections: [sectionRow({ section_key: "disadvantaged-communities", title: "Benefit to disadvantaged communities" })],
        attachments: [attachmentRow({ attachment_key: "state-only-funds-request", title: "State-only funds request" })],
      })
    );
    const row = await screen.findByTestId("application-attachment-state-only-funds-request");
    expect(row).toHaveTextContent("Required");
    expect(row).not.toHaveTextContent("if applicable");
  });

  it("speaks the proposal language for a proposal pursuit and hides the grant catalog picker", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") {
        return jsonResponse(
          200,
          applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] })
        );
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
    });

    render(
      <FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} pursuitKind="proposal" />
    );
    fireEvent.click(screen.getByRole("button", { name: /open proposal workspace/i }));

    expect(screen.getByText("Proposal workspace")).toBeInTheDocument();
    expect(await screen.findByTestId("application-init")).toBeInTheDocument();
    // Proposals seed from the proposal template — no grant catalog picker.
    expect(screen.queryByLabelText("Application template")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /initialize proposal/i })).toBeInTheDocument();
    expect(screen.getByText(/never AI-drafted/)).toBeInTheDocument();
  });

  it("discloses a pending schema instead of presenting an empty application", async () => {
    await openWorkspace({
      sections: [],
      attachments: [],
      schemaPending: true,
      error: "Apply migration 20260727000014_grant_application_assembly, then retry.",
    });

    expect(
      await screen.findByText(/Apply migration 20260727000014_grant_application_assembly/)
    ).toBeInTheDocument();
    expect(screen.queryByTestId("application-init")).not.toBeInTheDocument();
  });

  it("renders status chips and walks a section through the status flow", async () => {
    await openWorkspace(applicationPayload());

    expect(await screen.findByText("Drafting")).toBeInTheDocument();
    expect(screen.getByText("Not started")).toBeInTheDocument();

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return jsonResponse(200, { section: sectionRow({ status: "operator_review" }) });
      }
      return jsonResponse(200, applicationPayload());
    });

    // Expand the drafting section and send it to operator review.
    fireEvent.click(screen.getByRole("button", { name: "Project description and scope" }));
    fireEvent.click(screen.getByRole("button", { name: /send to operator review/i }));

    await waitFor(() => expect(screen.getByText("Operator review")).toBeInTheDocument());

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.url).toBe(
      `/api/funding-opportunities/${OPPORTUNITY_ID}/sections/${SECTION_ID}`
    );
    expect(patchCall?.body).toEqual({ status: "operator_review" });
  });

  it("shows the never-AI surface for a fee-type section and offers no drafting affordance", async () => {
    await openWorkspace(applicationPayload());

    expect(await screen.findByText("Never AI-drafted")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Budget and cost estimate" }));

    expect(screen.getByTestId("never-ai-note")).toHaveTextContent(/Drafted by you, never by AI/);
    expect(screen.queryByRole("button", { name: /draft with ai/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId("section-draft-panel")).not.toBeInTheDocument();
  });

  it("surfaces the finalize gate refusal with the flagged sentences instead of hiding them", async () => {
    await openWorkspace(
      applicationPayload({
        latestDraftsBySectionId: {
          [SECTION_ID]: {
            id: DRAFT_ID,
            section_id: SECTION_ID,
            draft_markdown: "A claim without citation.",
            model: "claude-opus-4-8",
            grounding_json: null,
            grounded_sentence_count: 0,
            total_sentence_count: 1,
            created_at: "2026-07-27T01:00:00.000Z",
          },
        },
      })
    );

    fireEvent.click(await screen.findByRole("button", { name: "Project description and scope" }));

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return jsonResponse(422, {
          error:
            "This draft cannot be finalized unedited: not every sentence is grounded and faithfulness-checked.",
          flaggedSentences: [
            {
              text: "A claim without citation.",
              reason: "missing_citation",
              unknown_fact_ids: [],
              unfaithful_claims: [],
            },
          ],
        });
      }
      return jsonResponse(200, applicationPayload());
    });

    fireEvent.click(screen.getByRole("button", { name: /finalize ai draft unedited/i }));

    const refusal = await screen.findByTestId("finalize-refusal");
    expect(refusal).toHaveTextContent(/cannot be finalized unedited/);
    expect(refusal).toHaveTextContent("A claim without citation.");
    expect(refusal).toHaveTextContent(/missing citation/);

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.body).toEqual({ status: "final", finalizedFromDraftId: DRAFT_ID });
  });

  it("attaches a Knowledge Base document with the round-trip payload and reflects the response", async () => {
    await openWorkspace(applicationPayload());

    await screen.findByTestId("application-attachment-letters-of-support");

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return jsonResponse(200, {
          attachment: attachmentRow({ status: "attached", kb_document_id: KB_DOCUMENT_ID }),
        });
      }
      return jsonResponse(200, applicationPayload());
    });

    fireEvent.change(
      screen.getByLabelText("Attach Knowledge Base document to Letters of support"),
      { target: { value: KB_DOCUMENT_ID } }
    );
    fireEvent.click(screen.getByRole("button", { name: /attach document/i }));

    await waitFor(() => expect(screen.getByText("Attached")).toBeInTheDocument());

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.url).toBe(
      `/api/funding-opportunities/${OPPORTUNITY_ID}/attachments/${ATTACHMENT_ID}`
    );
    expect(patchCall?.body).toEqual({ kbDocumentId: KB_DOCUMENT_ID });
  });

  it("attaches a report artifact with the round-trip payload", async () => {
    await openWorkspace(applicationPayload());

    await screen.findByTestId("application-attachment-letters-of-support");

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return jsonResponse(200, {
          attachment: attachmentRow({ status: "attached", report_artifact_id: REPORT_ARTIFACT_ID }),
        });
      }
      return jsonResponse(200, applicationPayload());
    });

    fireEvent.change(screen.getByLabelText("Attach report artifact to Letters of support"), {
      target: { value: REPORT_ARTIFACT_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: /attach report artifact/i }));

    await waitFor(() =>
      expect(recordedCalls().some((call) => call.method === "PATCH")).toBe(true)
    );

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.body).toEqual({ reportArtifactId: REPORT_ARTIFACT_ID });
  });

  it("moves the checklist status through the select", async () => {
    await openWorkspace(applicationPayload());

    await screen.findByTestId("application-attachment-letters-of-support");

    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return jsonResponse(200, { attachment: attachmentRow({ status: "in_progress" }) });
      }
      return jsonResponse(200, applicationPayload());
    });

    fireEvent.change(screen.getByLabelText("Status for Letters of support"), {
      target: { value: "in_progress" },
    });

    await waitFor(() => expect(screen.getByText("In progress")).toBeInTheDocument());

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.body).toEqual({ status: "in_progress" });
  });

  async function exportWith(payload: Record<string, unknown>) {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return jsonResponse(200, payload);
      if (init?.method === "POST" && url.endsWith("/application/export")) {
        return jsonResponse(201, { export: { id: seedId(500) }, engineDisclosure: null, isDraftStamped: false, outstandingRequiredCount: 0, sha256: "a".repeat(64) });
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
    });
    render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} />);
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    await screen.findByRole("button", { name: /export application packet \(pdf\)/i });
  }

  it("says before export how many unverified items each final section holds and that the PDF will be stamped DRAFT (KI-2026-11-14-061)", async () => {
    await openWorkspace(applicationPayload({
      sections: [
        sectionRow({ status: "final", final_markdown: "Crashes doubled [VERIFY]. Goal adopted [VERIFY: date]." }),
        budgetSectionRow({ status: "final", final_markdown: "[OPERATOR: Enter the approved cost estimate.]" }),
      ],
      attachments: [attachmentRow({ status: "attached", kb_document_id: KB_DOCUMENT_ID })],
    }));
    const narrative = await screen.findByTestId("application-section-project-narrative");
    expect(narrative).toHaveTextContent("2 unverified items");
    expect(screen.getByTestId("application-section-budget-narrative")).toHaveTextContent("1 unfilled placeholder");
    expect(screen.getByTestId("export-draft-stamps")).toHaveTextContent(
      "Export stamps" + "DRAFT: 2 unverified items, 1 unfilled placeholder remain in 2 sections"
    );
  });

  it("shows no count and no stamp notice when final sections hold no unverified items", async () => {
    await openWorkspace(applicationPayload({
      sections: [sectionRow({ status: "final", final_markdown: "Staff confirmed every figure." })],
      attachments: [attachmentRow({ status: "attached", kb_document_id: KB_DOCUMENT_ID })],
    }));
    const narrative = await screen.findByTestId("application-section-project-narrative");
    expect(narrative).not.toHaveTextContent(/unverified|placeholder/);
    expect(screen.queryByTestId("export-draft-stamps")).toBeNull();
  });

  it("repeats the stamp reasons the export returned", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if ((init?.method ?? "GET") === "GET") return jsonResponse(200, applicationPayload());
      if (init?.method === "POST" && url.endsWith("/application/export")) {
        return jsonResponse(201, { export: { id: seedId(501) }, engineDisclosure: null, isDraftStamped: true, outstandingRequiredCount: 0,
          draftStamps: ["DRAFT: 45 unverified items remain in 6 sections"], sha256: "b".repeat(64) });
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
    });
    render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} />);
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    fireEvent.click(await screen.findByRole("button", { name: /export application packet \(pdf\)/i }));
    expect(await screen.findByText("Stamped DRAFT: 45 unverified items remain in 6 sections")).toBeInTheDocument();
  });

  it("lets the planner choose SS4A evidence appendices, all on by default, and sends the choice", async () => {
    const ss4aSections = SS4A_SECTION_KEYS.map((key, index) => sectionRow({ id: seedId(10 + index), section_key: key, title: key, sort_order: index }));
    await exportWith(applicationPayload({ sections: ss4aSections, attachments: [] }));
    const boxes = screen.getAllByRole("checkbox").filter((box) => box.closest("[data-testid='export-appendices']"));
    expect(boxes).toHaveLength(5);
    expect(boxes.every((box) => (box as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Benefit-cost summary" }));
    fireEvent.click(screen.getByRole("button", { name: /export application packet \(pdf\)/i }));
    await screen.findByText(`SHA-256 ${"a".repeat(64)}`);
    const exportCall = recordedCalls().find((call) => call.method === "POST");
    expect(exportCall?.body).toEqual({ appendices: ["hin_map", "crash_summary", "countermeasures", "engagement"] });
  });

  it("offers the ATP evidence appendices on an ATP application and sends the choice", async () => {
    const atpTemplate = GRANT_PROGRAM_CATALOG.find((entry) => entry.key === "atp")!;
    const atpSections = (atpTemplate.applicationSections ?? []).map((template, index) =>
      sectionRow({ id: seedId(30 + index), section_key: template.key, title: template.title, sort_order: index })
    );
    await exportWith(applicationPayload({ sections: atpSections, attachments: [] }));
    const boxes = screen.getAllByRole("checkbox").filter((box) => box.closest("[data-testid='export-appendices']"));
    expect(boxes.map((box) => box.closest("label")?.textContent)).toEqual([
      "ATP screening packet",
      "Crash summary",
      "Cost estimate",
      "Engagement summary",
      "Disadvantaged-community and equity inputs",
      "Benefit-cost summary",
    ]);
    expect(boxes.every((box) => (box as HTMLInputElement).checked)).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Cost estimate" }));
    fireEvent.click(screen.getByRole("button", { name: /export application packet \(pdf\)/i }));
    await screen.findByText(`SHA-256 ${"a".repeat(64)}`);
    const exportCall = recordedCalls().find((call) => call.method === "POST");
    expect(exportCall?.body).toEqual({ appendices: ["scoring_packet", "crash_summary", "engagement", "equity", "bca"] });
  });

  it("offers no appendix choice outside SS4A and posts without a body", async () => {
    await exportWith(applicationPayload());
    expect(screen.queryByTestId("export-appendices")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /export application packet \(pdf\)/i }));
    await screen.findByText(`SHA-256 ${"a".repeat(64)}`);
    expect(recordedCalls().find((call) => call.method === "POST")?.body).toBeNull();
  });
});

// Lane 67's run-through: at 390 px the export button's label ran 28 px past
// the export panel and was cut off ("Export application packet (PD"). The
// shared Button never wraps, so this button must opt in. Blind category:
// jsdom does no layout; the 390 px check is in the run-through screenshots.
describe("the export button at narrow widths", () => {
  it("may wrap its label inside the panel instead of running past it", async () => {
    await openWorkspace(applicationPayload());
    const button = await screen.findByRole("button", { name: /export application packet \(pdf\)/i });
    expect(button).toHaveClass("whitespace-normal", "h-auto", "max-w-full");
  });
});
