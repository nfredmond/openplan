import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newActual } from "@/components/programs/work-program/actual-entry";
import { WorkProgramCalendar } from "@/components/programs/work-program/display";
import { WorkProgramEditor } from "@/components/programs/work-program/editor";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { initialCloseoutAssessment, type CloseoutSource } from "@/lib/programs/work-program/closeout";
import type { PeriodReport } from "@/lib/programs/work-program/reporting";
import type { WorkProgramPreparation, WorkProgramRevision, WorkProgramSource } from "@/lib/programs/work-program/types";
import { packetFixture } from "./helpers/owp-reimbursement-fixture";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

/**
 * A NEW WORK PROGRAM ENTRY IS DATED TODAY ON THE WORKSPACE CALENDAR.
 *
 * The entry date was `new Date().toISOString().slice(0, 10)`, the UTC day, so
 * time entered at 6 p.m. Pacific was dated tomorrow by default. Expected
 * dates are worked out by hand from each zone's offset on that date.
 *
 * The saved times on the same screens read on that calendar too. Each block of
 * them reads it from the page's one calendar, and without it says UTC.
 */
const onCalendar = (timeZone: string, screens: React.ReactNode) =>
  render(<WorkProgramCalendar calendar={{ timeZone, source: "workspace_setting" }}>{screens}</WorkProgramCalendar>);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("newActual", () => {
  it("is still the 14th at 6 p.m. Pacific and 3 p.m. in Honolulu, when UTC is the 15th", () => {
    vi.setSystemTime(new Date("2026-10-15T01:00:00Z"));
    expect(newActual("r1", true, "America/Los_Angeles").entryDate).toBe("2026-10-14");
    expect(newActual("r1", true, "Pacific/Honolulu").entryDate).toBe("2026-10-14");
    expect(newActual("r1", true).entryDate).toBe("2026-10-15");
  });

  it("is already the 15th in Tokyo while UTC is the 14th", () => {
    vi.setSystemTime(new Date("2026-10-14T20:00:00Z"));
    expect(newActual("r1", true, "Asia/Tokyo").entryDate).toBe("2026-10-15");
  });

  it("holds the day through the 25-hour night daylight saving time ends", () => {
    vi.setSystemTime(new Date("2026-11-02T07:30:00Z"));
    expect(newActual("r1", true, "America/Los_Angeles").entryDate).toBe("2026-11-01");
  });
});

describe("the reporting panel hands the entry form the workspace calendar", () => {
  const data = {
    canManage: false,
    staff: [],
    revisions: [{ id: "r1", revision: 1, content_json: { elements: [] }, content_sha256: "a".repeat(64), source_ids: [] }],
    periods: [],
    reports: [],
    events: [],
  };

  // 20:00 UTC Oct 14 is 1 p.m. Oct 14 in Los Angeles and 5 a.m. Oct 15 in Tokyo.
  for (const [timeZone, today] of [
    ["America/Los_Angeles", "2026-10-14"],
    ["Asia/Tokyo", "2026-10-15"],
  ] as const) {
    it(`dates a new entry ${today} for a workspace in ${timeZone}`, async () => {
      vi.setSystemTime(new Date("2026-10-14T20:00:00Z"));
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(data), { status: 200 })));
      onCalendar(timeZone,
        <ReportingPanel canWrite
          programId="00000000-0000-4000-8000-000000000004"
          workspaceId="00000000-0000-4000-8000-000000000001"
          userId="00000000-0000-4000-8000-000000000002"
        />
      );
      expect(await screen.findByLabelText("Entry date")).toHaveValue(today);
    });
  }

  it("hands the period cutoff the same calendar", async () => {
    // 20:00 UTC is 1 p.m. in Los Angeles.
    vi.setSystemTime(new Date("2026-10-14T20:00:00Z"));
    const period = { id: "p1", name: "Q1", starts_on: "2026-07-01", ends_on: "2026-09-30", baseline_id: null, source_cutoff: "2026-10-14T20:00:00Z", version: 1, state: "draft", progress: [], note: "", review_snapshot: null };
    const managed = { ...data, periods: [period], canManage: true, actuals: [], rates: [], contracts: [], deliverables: [], timeSources: [], spendSources: [] };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("/reporting") ? managed : { claims: [], reports: [], events: [], records: [] }), { status: 200 })));
    onCalendar("America/Los_Angeles",
      <ReportingPanel canWrite
        programId="00000000-0000-4000-8000-000000000004"
        workspaceId="00000000-0000-4000-8000-000000000001"
        userId="00000000-0000-4000-8000-000000000002"
      />
    );
    fireEvent.click(await screen.findByRole("button", { name: "Q1 · Draft" }));
    expect(screen.getByLabelText("Entries saved through (America/Los_Angeles)")).toHaveValue("2026-10-14T13:00");
  });
});

describe("saved times read on the workspace calendar", () => {
  const timeZone = "America/Denver"; // UTC-6 on every date below.
  const at = (when: string) => `${when} (America/Denver)`;
  const section = (id: string) => document.getElementById(id)!;
  const answer = (routes: [string, unknown][]) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const found = routes.find(([part]) => url.includes(part));
      return new Response(JSON.stringify(found ? found[1] : { status: "none" }), { status: 200 });
    }));

  it("on the budget position, the packet history, the closeout review and the saved reconciliation", async () => {
    const { report: packet, draft } = packetFixture();
    const report: PeriodReport = structuredClone(packet);
    report.id = draft.reportId;
    delete report.snapshot.reimbursement; // The source cutoff is 01:00 UTC on September 1.
    const claimId = packet.snapshot.reimbursement!.claimId;
    const history = {
      claims: [{ id: claimId, version: 2, state: "accepted", draft, current_report_id: packet.id }],
      reports: [packet],
      events: [{ id: "event-1", claim_id: claimId, sequence: 1, kind: "accept", report_id: packet.id, note: "Receipt on file", actor_id: "u", created_at: "2026-09-09T00:00:00Z" }],
    };
    const source = { report, actuals: [], successors: [], reimbursement: history } as unknown as CloseoutSource;
    const record = { id: "record-1", version: 1, state: "draft", report_id: report.id, source_hash: "a".repeat(64), content_hash: "b".repeat(64), actor_id: "u", created_at: "2026-09-10T02:30:00Z", content: { source, assessment: initialCloseoutAssessment(source), note: "" } };
    answer([
      ["/work-program/reimbursement", history],
      ["/work-program/closeout", { source, sourceHash: "a".repeat(64), records: [record] }],
      ["/work-program/reporting", { canManage: true, staff: [], actuals: [], rates: [], contracts: [], deliverables: [], timeSources: [], spendSources: [], periods: [], events: [], revisions: [report.snapshot.baseline], reports: [report] }],
    ]);
    onCalendar(timeZone, <ReportingPanel canWrite programId="p" workspaceId="w" userId="u" />);

    fireEvent.click(await screen.findByRole("button", { name: "See issued budget" }));
    expect(section("budget-position")).toHaveTextContent(`Entries saved through ${at("August 31, 2026 at 19:00")}.`);

    fireEvent.click(await screen.findByRole("button", { name: "Synthetic packet · Accepted" }));
    const event = `1. Accepted · ${at("September 8, 2026 at 18:00")} · Receipt on file`;
    expect(within(section("reimbursement-packets")).getByText(event)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Closeout source report"), { target: { value: report.id } });
    expect(section("closeout-review")).toHaveTextContent(`entries saved through ${at("August 31, 2026 at 19:00")}.`);
    expect(within(section("closeout-review")).getByText(event)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: report.id } });
    expect(await screen.findByText(`Version 1 · Draft · ${at("September 9, 2026 at 20:30")}`)).toBeInTheDocument();
  });

  it("on saved revisions, the authority history and every extraction choice", async () => {
    const ref = { sourceId: "source-1", extractionVersionId: null, elementKey: null, pageFrom: 1, pageTo: 1, tableLabel: "" };
    const { report } = packetFixture();
    const content = report.snapshot.baseline.content_json;
    Object.assign(content.elements[0], { sourceRefs: [ref] });
    Object.assign(content.elements[0].tasks[0], { sourceRefs: [ref] });
    content.preparation!.funds = [{ ...content.preparation!.funds[0], sourceRefs: [ref] }];
    const latest = { id: "revision-1", revision: 1, content_json: content, content_sha256: "a".repeat(64), source_ids: ["source-1"], created_by: "u", created_at: "2026-07-02T03:15:00Z" } as unknown as WorkProgramRevision;
    const extraction = { parser: "manual-page-review", pageCount: 4, elements: [], warnings: [] };
    const source = { id: "source-1", document_id: "document-1", document_checksum: "c", source_role: "predecessor", source_url: null, page_count: 4, extraction_json: extraction, created_at: "2026-06-01T00:00:00Z", title: "Last year", versions: [{ id: "version-1", source_id: "source-1", extraction_json: extraction, created_at: "2026-06-03T04:45:00Z" }] } as unknown as WorkProgramSource;
    answer([
      ["/work-program/workflow", { state: { sequence: 1, effective_revision_id: null, submission_revision_id: null, submission_id: null, status: "draft" }, assignments: [], members: [], events: [{ id: "event-1", sequence: 1, revision_id: "revision-1", kind: "comment", actor_id: "u", created_at: "2026-07-05T05:20:00Z", evidence: [], payload: { note: "Checked", visibility: "internal" } }] }],
      ["/ocr", { latestJob: null, extractions: [{ id: "extraction-1", created_at: "2026-06-02T01:10:00Z", page_count: 4 }] }],
    ]);
    onCalendar(timeZone,
      <WorkProgramEditor programId="p" workspaceId="w" userId="u" agency="Agency" projects={[]} canWrite
        documents={[{ id: "document-1", title: "Last year" }]}
        initial={{ sources: [source], latest, revisions: [latest] } satisfies WorkProgramPreparation} />
    );

    expect(screen.getByText(`Version 1 · ${at("July 1, 2026 at 21:15")}`)).toBeInTheDocument();
    expect(await screen.findByText(new RegExp(`recorded July 4, 2026 at 23:20 \\(America/Denver\\)$`))).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("PDF in Documents"), { target: { value: "document-1" } });
    expect(within(await screen.findByLabelText("Saved reading")).getByRole("option", { name: `${at("June 1, 2026 at 19:10")} · 4 pages`, hidden: true })).toBeInTheDocument();

    const fund = document.getElementById(`owp-row-${content.preparation!.funds[0].id}`) as HTMLDetailsElement;
    fund.open = true;
    fireEvent(fund, new Event("toggle"));
    const version = `Reading 1 · ${at("June 2, 2026 at 22:45")}`;
    // The element, its task and the funding row each cite the source.
    await waitFor(() => expect(screen.getAllByLabelText("Reading")).toHaveLength(3));
    for (const choice of [screen.getByLabelText("Reading to use"), ...screen.getAllByLabelText("Reading")]) {
      expect(within(choice).getByText(version)).toBeInTheDocument();
    }
  });
});
