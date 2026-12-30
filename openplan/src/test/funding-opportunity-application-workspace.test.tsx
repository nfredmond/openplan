import { GRANT_PROGRAM_CATALOG } from "@/lib/grants/program-catalog";
import { SAFETY_SEED_NOTE } from "@/lib/grants/safety-seed-origin";
import { safetySeedFixture, seedId } from "./fixtures/grants/safety-seed";
import { buildSafetySeedPreview, SS4A_SECTION_KEYS } from "@/lib/grants/ss4a-safety-seed";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mayHaveUnsavedWork } from "@/lib/ui/unsaved-work";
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

async function openWorkspace(getPayload: Record<string, unknown>, props: { trackedCatalogKey?: string | null; viewerId?: string | null; canWrite?: boolean; calendar?: { timeZone: string; source: "workspace_setting" } } = {}) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      return jsonResponse(200, getPayload);
    }
    throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
  });

  render(<FundingOpportunityApplicationWorkspace canWrite opportunityId={OPPORTUNITY_ID} {...props} />);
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
    render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} canWrite />);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    fireEvent.change(await screen.findByLabelText("New section title", {}, { timeout: 10_000 }), { target: { value: "Letters" } });
    fireEvent.click(screen.getByRole("button", { name: /close application workspace/i }));
    expect(screen.queryByRole("textbox", { name: "New section title" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    expect(screen.getByRole("textbox", { name: "New section title" })).toHaveValue("Letters");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("holds no unsaved note after saving one typed with a trailing space", async () => {
    await openWorkspace(applicationPayload());
    const card = within(await screen.findByTestId("application-attachment-letters-of-support"));
    const note = card.getByRole("textbox", { name: /^Note for/ });
    expect(mayHaveUnsavedWork()).toBe(false);
    fireEvent.change(note, { target: { value: "Ask the clerk " } });
    expect(mayHaveUnsavedWork()).toBe(true);
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      jsonResponse(200, { attachment: attachmentRow({ note: JSON.parse(String(init?.body)).note }) }));
    fireEvent.click(card.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
    expect(recordedCalls().at(-1)?.body).toEqual({ note: "Ask the clerk" });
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
      { canWrite: false }
    );

    fireEvent.click(await screen.findByRole("button", { name: "Project description and scope" }));
    expect(screen.getByText("Approved scope text.")).toBeInTheDocument();
    expect(screen.getByText("Working draft text.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Budget and cost estimate" }));
    expect(screen.getByTestId("never-ai-note")).toBeInTheDocument();

    const checklist = screen.getByTestId("application-attachment-letters-of-support");
    expect(checklist).toHaveTextContent("Attached");
    expect(checklist).toHaveTextContent("Signed copies on file");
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
    expect(screen.getByText("AI draft · Jul 27, 2026, 10:30 PM CDT. Review before use")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Corridor evidence packet · PDF · Jul 19, 2026, 7:00 PM CDT" })).toBeInTheDocument();
  });

  it("explains itself once it is opened, not on every card of the list", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(200, {}));
    const explanation = /A section is final only when you mark it final\./;
    render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} canWrite />);
    expect(screen.getByTestId("application-workspace").querySelector("p")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    expect(screen.getByText(explanation)).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  });

  it("keeps focus on a section moved by keyboard", async () => {
    await openWorkspace(applicationPayload());
    const down = await screen.findByRole("button", { name: "Move Project description and scope down" });
    fetchMock.mockResolvedValue(
      jsonResponse(200, { sections: [budgetSectionRow({ sort_order: 0 }), sectionRow({ sort_order: 1 })] })
    );
    down.focus();
    fireEvent.click(down);
    // Last in the list now, so Move down is off and the row's other button takes over.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Move Project description and scope up" }))
    );
  });

  it("shows a protected code seed in a never-AI budget section and offers explicit code finalization", async () => {
    const provenance = buildSafetySeedPreview(safetySeedFixture()).sections[5].provenance;
    await openWorkspace(applicationPayload({ latestDraftsBySectionId: { [BUDGET_SECTION_ID]: {
      id: DRAFT_ID, section_id: BUDGET_SECTION_ID, draft_markdown: "[OPERATOR: Enter the approved budget.]", model: null,
      origin: "safety_plan_seed", safety_seed_id: seedId(70), grounding_json: provenance, created_at: "2026-10-18T00:00:00Z",
    } } }));
    fireEvent.click(await screen.findByRole("button", { name: "Budget and cost estimate" }));
    expect(screen.getByTestId("safety-seed-working-draft")).toHaveTextContent("Safety plan draft (no AI)");
    expect(screen.getByTestId("safety-seed-working-draft")).toHaveTextContent(SAFETY_SEED_NOTE);
    expect(screen.getByRole("button", { name: "Save safety draft as final" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Draft with AI/i })).toBeNull();
  });

  it("reads the application to a read-only member with no control to change it", async () => {
    await openWorkspace(
      applicationPayload({
        sections: [sectionRow({ status: "final", final_markdown: "The approved narrative." }), budgetSectionRow()],
        attachments: [attachmentRow({ kb_document_id: KB_DOCUMENT_ID, note: "Ask the clerk for the signed copy." })],
      }),
      { canWrite: false }
    );
    const sections = await screen.findByTestId("application-sections");
    // One section is open at a time.
    fireEvent.click(within(sections).getAllByRole("button")[0]);
    expect(screen.getByText("The approved narrative.")).toBeInTheDocument();
    expect(screen.getByText("Ask the clerk for the signed copy.")).toBeInTheDocument();
    expect(screen.getByText(/Adopted active transportation plan/)).toBeInTheDocument();

    // Only the section toggles are left to press, and nothing to fill in.
    expect(within(sections).getAllByRole("button")).toHaveLength(2);
    expect(within(screen.getByTestId("application-attachments")).queryAllByRole("button")).toHaveLength(0);
    for (const role of ["textbox", "combobox", "checkbox"]) expect(screen.queryAllByRole(role), role).toHaveLength(0);
  });

  it("tells a read-only member an application is not set up, without offering to set it up", async () => {
    await openWorkspace(applicationPayload({ sections: [], attachments: [] }), { canWrite: false });
    expect(await screen.findByText("No application is set up for this opportunity yet.")).toBeInTheDocument();
    expect(screen.queryByTestId("application-init")).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: /start application/i }));

    await waitFor(() =>
      expect(screen.getByTestId("application-section-project-narrative")).toBeInTheDocument()
    );

    const initCall = recordedCalls().find((call) => call.method === "POST");
    expect(initCall?.url).toBe(`/api/funding-opportunities/${OPPORTUNITY_ID}/application`);
    expect(initCall?.body).toEqual({ catalogKey: "atp" });
  });

  it("opens a blank application at the box for its first section", async () => {
    await openWorkspace(applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] }));
    await screen.findByTestId("application-init");
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST" ? jsonResponse(201, { sections: [], attachments: [] }) : jsonResponse(200, applicationPayload({ sections: [], attachments: [] }))
    );
    fireEvent.click(screen.getByRole("button", { name: "Start application" }));
    await waitFor(() => expect(screen.getByLabelText("New section title")).toHaveFocus());
    expect(screen.queryByTestId("application-init")).toBeNull();
    expect(recordedCalls().find((call) => call.method === "POST")?.body).toEqual({});
    fetchMock.mockImplementation(async () => jsonResponse(201, { section: sectionRow({ title: "Street safety", source: "custom" }) }));
    fireEvent.change(screen.getByLabelText("New section title"), { target: { value: "Street safety" } });
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));
    expect(await screen.findByRole("button", { name: "Street safety" })).toHaveFocus();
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
    fireEvent.click(screen.getByRole("button", { name: /start application/i }));
    await waitFor(() => expect(recordedCalls().find((call) => call.method === "POST")?.body).toEqual({ catalogKey: "atp" }));
  });

  it("starts the template picker on a blank application when no tracked program is known", async () => {
    await openWorkspace(applicationPayload({ sections: [], attachments: [], kbDocumentOptions: [], reportArtifactOptions: [] }));
    const picker = (await screen.findByLabelText("Application template")) as HTMLSelectElement;
    expect(picker.value).toBe("");
    expect(picker.selectedOptions[0].textContent).toBe("Blank, add your own sections");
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
      <FundingOpportunityApplicationWorkspace canWrite opportunityId={OPPORTUNITY_ID} pursuitKind="proposal" />
    );
    fireEvent.click(screen.getByRole("button", { name: /open proposal workspace/i }));

    expect(screen.getByText("Proposal workspace")).toBeInTheDocument();
    expect(await screen.findByTestId("application-init")).toBeInTheDocument();
    // Proposals seed from the proposal template — no grant catalog picker.
    expect(screen.queryByLabelText("Application template")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /start proposal/i })).toBeInTheDocument();
    expect(screen.getByText(/AI never drafts the fee/)).toBeInTheDocument();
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

    // Expand the drafting section and send it to staff review.
    fireEvent.click(screen.getByRole("button", { name: "Project description and scope" }));
    fireEvent.click(screen.getByRole("button", { name: /send to staff review/i }));

    await waitFor(() => expect(screen.getByText("Staff review")).toBeInTheDocument());

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.url).toBe(
      `/api/funding-opportunities/${OPPORTUNITY_ID}/sections/${SECTION_ID}`
    );
    expect(patchCall?.body).toEqual({ status: "operator_review", expectedUpdatedAt: "2026-07-27T00:00:00.000Z" });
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

    fireEvent.click(screen.getByRole("button", { name: /save ai draft as final/i }));

    const refusal = await screen.findByTestId("finalize-refusal");
    expect(refusal).toHaveTextContent(/cannot be finalized unedited/);
    expect(refusal).toHaveTextContent("A claim without citation.");
    expect(refusal).toHaveTextContent(/missing citation/);

    const patchCall = recordedCalls().find((call) => call.method === "PATCH");
    expect(patchCall?.body).toEqual({ status: "final", finalizedFromDraftId: DRAFT_ID, expectedUpdatedAt: "2026-07-27T00:00:00.000Z" });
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
    render(<FundingOpportunityApplicationWorkspace canWrite opportunityId={OPPORTUNITY_ID} />);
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
    render(<FundingOpportunityApplicationWorkspace canWrite opportunityId={OPPORTUNITY_ID} />);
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

describe("the edited final text of a section", () => {
  const VIEWER_ID = "99999999-9999-4999-8999-999999999999";
  const draft = {
    id: DRAFT_ID,
    section_id: SECTION_ID,
    draft_markdown: "AI",
    model: null,
    grounding_json: null,
    created_at: "2026-10-18T00:00:00Z",
  };
  const openSection = async (name = "Project description and scope") =>
    fireEvent.click(await screen.findByRole("button", { name }));
  const toggleBox = () => fireEvent.click(screen.getByRole("button", { name: /^(Write final text|Hide text box)$/ }));
  const box = () => screen.getByLabelText("Final text for Project description and scope") as HTMLTextAreaElement;
  const patchCalls = () => recordedCalls().filter((call) => call.method === "PATCH");

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it("keeps typed text when the box is closed and opened again", async () => {
    await openWorkspace(applicationPayload());
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "A long answer I typed." } });
    toggleBox();
    expect(screen.queryByLabelText("Final text for Project description and scope")).toBeNull();
    toggleBox();
    expect(box().value).toBe("A long answer I typed.");
  });

  it("keeps typed text while another section is open, and says the section has unsaved text", async () => {
    await openWorkspace(applicationPayload());
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "A long answer I typed." } });
    await openSection("Budget and cost estimate");
    expect(screen.queryByLabelText("Final text for Project description and scope")).toBeNull();
    expect(screen.getByTestId("application-section-project-narrative")).toHaveTextContent("Unsaved text");
    await openSection();
    expect(box().value).toBe("A long answer I typed.");
  });

  it("starts a reopened section from the approved text, not the stored draft, and keeps its provenance", async () => {
    await openWorkspace(
      applicationPayload({
        sections: [sectionRow({ status: "operator_review", final_markdown: "APPROVED" })],
        latestDraftsBySectionId: { [SECTION_ID]: draft },
      })
    );
    await openSection();
    toggleBox();
    expect(box().value).toBe("APPROVED");

    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "APPROVED." }) })
    );
    fireEvent.change(box(), { target: { value: "APPROVED." } });
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    await waitFor(() => expect(patchCalls()).toHaveLength(1));
    // No draft id: the text never came from the stored draft.
    expect(patchCalls()[0].body).toEqual({ status: "final", finalMarkdown: "APPROVED.", expectedUpdatedAt: "2026-07-27T00:00:00.000Z" });
  });

  it("goes to Reopen for review and says so once the edited text is saved as final", async () => {
    await openWorkspace(applicationPayload());
    await openSection();
    toggleBox();
    expect(box()).toHaveFocus();
    fireEvent.change(box(), { target: { value: "Our final words." } });
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "Our final words." }) })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    expect(await screen.findByText("Saved as final.")).toHaveAttribute("role", "status");
    await waitFor(() => expect(screen.getByRole("button", { name: /Reopen for review/ })).toHaveFocus());
  });

  it("goes to Reopen for review once a draft is finalized unedited", async () => {
    await openWorkspace(applicationPayload({ latestDraftsBySectionId: { [SECTION_ID]: draft } }));
    await openSection();
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "AI" }) })
    );
    const finalize = screen.getByRole("button", { name: "Save AI draft as final" });
    finalize.focus();
    fireEvent.click(finalize);
    expect(await screen.findByText("Saved as final.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: /Reopen for review/ })).toHaveFocus());
  });

  it("uses the stored draft over approved text only when asked, and then names that draft", async () => {
    await openWorkspace(
      applicationPayload({
        sections: [sectionRow({ status: "operator_review", final_markdown: "APPROVED" })],
        latestDraftsBySectionId: { [SECTION_ID]: draft },
      })
    );
    await openSection();
    toggleBox();
    fireEvent.click(screen.getByRole("button", { name: "Use the latest draft" }));
    expect(box().value).toBe("AI");
    // Typed text is never replaced: the offer goes away once the box holds unsaved text.
    expect(screen.queryByRole("button", { name: "Use the latest draft" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard unsaved text" }));
    expect(box().value).toBe("APPROVED");

    fireEvent.click(screen.getByRole("button", { name: "Use the latest draft" }));
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "AI" }) })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    await waitFor(() => expect(patchCalls()).toHaveLength(1));
    expect(patchCalls()[0].body).toEqual({ status: "final", finalMarkdown: "AI", finalizedFromDraftId: DRAFT_ID, expectedUpdatedAt: "2026-07-27T00:00:00.000Z" });
  });

  it("starts a section with no approved text from the stored draft and names it", async () => {
    await openWorkspace(applicationPayload({ latestDraftsBySectionId: { [SECTION_ID]: draft } }));
    await openSection();
    toggleBox();
    expect(box().value).toBe("AI");
    expect(screen.queryByRole("button", { name: "Use the latest draft" })).toBeNull();
    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "AI, edited" }) })
    );
    fireEvent.change(box(), { target: { value: "AI, edited" } });
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    await waitFor(() => expect(patchCalls()).toHaveLength(1));
    expect(patchCalls()[0].body).toEqual({ status: "final", finalMarkdown: "AI, edited", finalizedFromDraftId: DRAFT_ID, expectedUpdatedAt: "2026-07-27T00:00:00.000Z" });
  });

  it("keeps the text when the save fails and clears it when the save succeeds", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "My answer." } });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));

    fetchMock.mockImplementation(async () => jsonResponse(500, { error: "Failed to update section" }));
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    expect(await screen.findByTestId("finalize-refusal")).toHaveTextContent("Failed to update section");
    expect(box().value).toBe("My answer.");
    expect(window.sessionStorage.length).toBe(1);

    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "My answer." }) })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    await waitFor(() => expect(screen.getByText("Final")).toBeInTheDocument());
    expect(screen.getByTestId("application-section-project-narrative")).not.toHaveTextContent("Unsaved text");
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it("keeps the losing editor's words beside the text a teammate saved first", async () => {
    await openWorkspace(applicationPayload({ latestDraftsBySectionId: { [SECTION_ID]: draft } }), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    // Nothing typed yet, so the words exist only in the box.
    const teammate = sectionRow({ status: "final", final_markdown: "Ana's text.", updated_at: "2026-07-27T01:00:00.000Z" });
    fetchMock.mockImplementation(async () =>
      jsonResponse(409, { error: "Someone else changed this section while you were working.", section: teammate })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));

    expect(await screen.findByText("Ana's text.")).toBeInTheDocument();
    expect(patchCalls()).toHaveLength(1);
    expect((screen.getByLabelText("Unsaved text for Project description and scope") as HTMLTextAreaElement).value).toBe("AI");
    expect(screen.getByTestId("finalize-refusal")).toHaveTextContent("Someone else changed this section");
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
  });

  it("finalizes a first draft on the version drafting left, with no false conflict", async () => {
    await openWorkspace(applicationPayload({ sections: [sectionRow({ status: "not_started" })] }));
    await openSection();
    const drafted = sectionRow({ status: "drafting", updated_at: "2026-07-27T01:00:00.000Z" });
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/draft")) return jsonResponse(201, { draft, section: drafted });
      return JSON.parse(String(init?.body)).expectedUpdatedAt === drafted.updated_at
        ? jsonResponse(200, { section: { ...drafted, status: "final", final_markdown: "AI" } })
        : jsonResponse(409, { error: "Someone else changed this section while you were working.", section: drafted });
    });
    fireEvent.click(screen.getByRole("button", { name: /^Draft/ }));
    await screen.findByText("AI");
    toggleBox();
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    await waitFor(() => expect(screen.getByText("Final")).toBeInTheDocument());
    expect(patchCalls()).toHaveLength(1);
    expect(screen.queryByTestId("finalize-refusal")).toBeNull();
  });

  it("saves again on the new version when only the section's place or title moved", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "My answer." } });
    const moved = sectionRow({ sort_order: 1, updated_at: "2026-07-27T01:00:00.000Z" });
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      JSON.parse(String(init?.body)).expectedUpdatedAt === moved.updated_at
        ? jsonResponse(200, { section: { ...moved, status: "final", final_markdown: "My answer." } })
        : jsonResponse(409, { error: "Changed.", section: moved })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    await waitFor(() => expect(screen.getByText("Final")).toBeInTheDocument());
    expect(patchCalls()).toHaveLength(2);
    expect(screen.queryByTestId("finalize-refusal")).toBeNull();
  });

  it("sends only the title or guidance that was changed", async () => {
    await openWorkspace(applicationPayload());
    await openSection();
    fireEvent.click(screen.getByRole("button", { name: "Edit section" }));
    fireEvent.change(screen.getByLabelText("Title for Project description and scope"), { target: { value: "Scope" } });
    fetchMock.mockImplementation(async () => jsonResponse(200, { section: sectionRow({ title: "Scope", guidance: "Ana's guidance" }) }));
    fireEvent.click(screen.getByRole("button", { name: "Save section" }));
    await waitFor(() => expect(patchCalls()).toHaveLength(1));
    expect(patchCalls()[0].body).toEqual({ title: "Scope" });

    // Opened again, the form starts from what is saved now.
    fireEvent.click(await screen.findByRole("button", { name: "Edit section" }));
    expect((screen.getByLabelText("Guidance for Scope") as HTMLTextAreaElement).value).toBe("Ana's guidance");
  });

  it("takes no typing on a section's title while it saves, and gives it back when that fails", async () => {
    await openWorkspace(applicationPayload());
    await openSection();
    fireEvent.click(screen.getByRole("button", { name: "Edit section" }));
    const title = screen.getByLabelText("Title for Project description and scope");
    fireEvent.change(title, { target: { value: "Scope" } });
    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));
    fireEvent.click(screen.getByRole("button", { name: "Save section" }));
    await waitFor(() => expect(title).toBeDisabled());
    answer(jsonResponse(500, { error: "Not saved." }));
    await waitFor(() => expect(title).toBeEnabled());
    expect(title).toHaveValue("Scope");
  });

  it("keeps the text, says so and frees the button when the save gets no readable reply", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "My answer." } });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    const save = () => screen.getByRole("button", { name: "Save as final" });

    // A dropped connection, then a gateway error page that is not JSON.
    const noReply = [
      async () => {
        throw new TypeError("Failed to fetch");
      },
      async () =>
        ({
          ok: false,
          status: 502,
          json: async () => {
            throw new SyntaxError("Unexpected token <");
          },
        }) as unknown as Response,
    ];
    for (const reply of noReply) {
      fetchMock.mockImplementation(reply);
      fireEvent.click(save());
      expect(await screen.findByTestId("finalize-refusal")).toHaveTextContent(
        "The save was not confirmed. Check your connection and try again."
      );
      expect(save()).toBeEnabled();
      expect(screen.getByRole("button", { name: "Discard unsaved text" })).toBeEnabled();
      expect(box().value).toBe("My answer.");
      expect(box().readOnly).toBe(false);
      expect(window.sessionStorage.length).toBe(1);
    }

    fetchMock.mockImplementation(async () =>
      jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "My answer." }) })
    );
    fireEvent.click(save());
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it("frees the unedited finalize button when the save gets no reply", async () => {
    await openWorkspace(applicationPayload({ latestDraftsBySectionId: { [SECTION_ID]: draft } }));
    await openSection();
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Failed to fetch");
    });
    fireEvent.click(screen.getByRole("button", { name: /save ai draft as final/i }));
    expect(await screen.findByTestId("finalize-refusal")).toHaveTextContent("The save was not confirmed.");
    expect(screen.getByRole("button", { name: /save ai draft as final/i })).toBeEnabled();
  });

  it("keeps text that changed while a save was on its way", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "My answer." } });

    let reply: (response: Response) => void = () => {};
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (reply = resolve)));
    fireEvent.click(screen.getByRole("button", { name: "Save as final" }));
    // The box does not take typing until the reply arrives.
    await waitFor(() => expect(box().readOnly).toBe(true));
    // Text that changes anyway was not in the request, so the save must not erase it.
    fireEvent.change(box(), { target: { value: "My answer. And one more sentence." } });
    reply(jsonResponse(200, { section: sectionRow({ status: "final", final_markdown: "My answer." }) }));

    await waitFor(() => expect(screen.getByText("Final")).toBeInTheDocument());
    expect(patchCalls().map((call) => (call.body as { finalMarkdown: string }).finalMarkdown)).toEqual(["My answer."]);
    expect(screen.getByTestId("application-section-project-narrative")).toHaveTextContent("Unsaved text");
    expect(window.sessionStorage.getItem(window.sessionStorage.key(0) ?? "")).toContain("And one more sentence.");
  });

  it("shows unsaved text beside the open button, and text whose section is gone with a way to discard it", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "Typed for a section a teammate removed." } });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    cleanup();

    // The section is gone when the page comes back.
    fetchMock.mockImplementation(async () => jsonResponse(200, applicationPayload({ sections: [sectionRow({ id: "44444444-4444-4444-8444-444444444445", section_key: "other", title: "Another section" })] })));
    render(<FundingOpportunityApplicationWorkspace opportunityId={OPPORTUNITY_ID} viewerId={VIEWER_ID} canWrite />);
    // Closed, the panel still says why the browser will ask before leaving.
    expect(await screen.findByText("Unsaved text")).toBeInTheDocument();
    expect(screen.queryByTestId("removed-section-text")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /open application workspace/i }));
    const removed = await screen.findByTestId("removed-section-text");
    expect((screen.getByLabelText("Unsaved text for a removed section") as HTMLTextAreaElement).value).toBe(
      "Typed for a section a teammate removed."
    );
    expect(screen.getByTestId("application-section-other")).not.toHaveTextContent("Unsaved text");

    fireEvent.click(within(removed).getByRole("button", { name: "Discard unsaved text" }));
    expect(screen.queryByTestId("removed-section-text")).toBeNull();
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it("still shows unsaved text to a person whose access became read-only", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "Typed before the role changed." } });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    cleanup();

    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID, canWrite: false });
    await openSection();
    expect(screen.getByRole("textbox")).toHaveValue("Typed before the role changed.");
    expect(screen.queryByRole("button", { name: "Save as final" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Discard unsaved text" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    await waitFor(() => expect(window.sessionStorage.length).toBe(0));
  });

  it("brings unsaved text back after a reload, for the same person only", async () => {
    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "Typed before the reload." } });
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    cleanup();

    await openWorkspace(applicationPayload(), { viewerId: VIEWER_ID });
    await openSection();
    // The box is already open on the kept text.
    expect(box().value).toBe("Typed before the reload.");
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved text kept in this tab.");
    cleanup();

    await openWorkspace(applicationPayload(), { viewerId: "12121212-1212-4212-8212-121212121212" });
    await openSection();
    expect(screen.queryByLabelText("Final text for Project description and scope")).toBeNull();
    expect(screen.getByTestId("application-section-project-narrative")).not.toHaveTextContent("Unsaved text");
  });

  it("says when the saved text changed after the unsaved text was typed", async () => {
    await openWorkspace(
      applicationPayload({ sections: [sectionRow({ status: "operator_review", final_markdown: "APPROVED" })] }),
      { viewerId: VIEWER_ID }
    );
    await openSection();
    toggleBox();
    fireEvent.change(box(), { target: { value: "APPROVED, with my edit" } });
    expect(screen.getByRole("status")).not.toHaveTextContent("The saved text changed");
    await waitFor(() => expect(window.sessionStorage.length).toBe(1));
    cleanup();

    await openWorkspace(
      applicationPayload({ sections: [sectionRow({ status: "operator_review", final_markdown: "Someone else's text" })] }),
      { viewerId: VIEWER_ID }
    );
    await openSection();
    expect(box().value).toBe("APPROVED, with my edit");
    expect(screen.getByRole("status")).toHaveTextContent("The saved text changed after you typed this.");
  });

  it("asks before removing a custom section and sends nothing when the answer is no", async () => {
    await openWorkspace(applicationPayload({ sections: [sectionRow({ source: "custom" })] }));
    await openSection();
    fetchMock.mockImplementation(async () => jsonResponse(200, {}));

    fireEvent.click(screen.getByRole("button", { name: "Remove Project description and scope" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep it" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Keep it" })).toBeNull());
    expect(recordedCalls().filter((call) => call.method === "DELETE")).toEqual([]);
    expect(screen.getByTestId("application-section-project-narrative")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove Project description and scope" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove this section" }));
    await waitFor(() => expect(screen.queryByTestId("application-section-project-narrative")).toBeNull());
    expect(recordedCalls().filter((call) => call.method === "DELETE")).toEqual([
      { url: `/api/funding-opportunities/${OPPORTUNITY_ID}/sections/${SECTION_ID}`, method: "DELETE", body: null },
    ]);
  });
});
