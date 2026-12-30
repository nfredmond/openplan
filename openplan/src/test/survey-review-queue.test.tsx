import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/components/engagement/location-display-map", () => ({ LocationDisplayMap: () => <div data-testid="answer-map" /> }));
vi.mock("@/components/engagement/survey-review-attachments", () => ({ SurveyReviewAttachments: () => null, SurveyHistoricalAttachments: () => null }));

import { SurveyReviewQueue } from "@/components/engagement/survey-review-queue";

const CALENDAR = { timeZone: "America/Chicago", source: "stored" } as unknown as React.ComponentProps<typeof SurveyReviewQueue>["calendar"];
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
type Row = { id: string; status: string; created_at: string; updated_at: string; configuration_version_id: string | null; submitted_by?: string };
const session = (n: number, status = "pending"): Row => ({
  id: uuid(n), status, created_at: `2026-10-${10 + n}T21:00:00+00:00`, updated_at: `2026-10-${10 + n}T21:00:00.123456+00:00`, configuration_version_id: uuid(900),
});
const answer = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(500 + n), session_id: uuid(n), question_id: uuid(700), question_type: "single_choice", question_prompt_snapshot: "How do you travel?",
  answer_text: "Bus", answer_json: { option_id: uuid(800) }, ...over,
});

let rows: Row[];
let answers: ReturnType<typeof answer>[];
let patches: Record<string, unknown>[];
/** Answers one PATCH: null saves it, a string refuses it. */
let refuse: (body: Record<string, unknown>) => string | null;
let reads: string[];

/** The review route as the queue sees it: status filter, counts and pages come from the server. */
function route(url: string, init?: RequestInit) {
  if (init?.method === "PATCH") {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    patches.push(body);
    const message = refuse(body);
    if (message) return new Response(JSON.stringify({ error: message }), { status: 409 });
    rows = rows.map((row) => (row.id === body.sessionId ? { ...row, status: String(body.status), updated_at: "2026-11-01T00:00:00+00:00" } : row));
    return new Response(JSON.stringify({ success: true }));
  }
  reads.push(url);
  const params = new URL(url, "http://local").searchParams;
  const waiting = rows.filter((row) => row.status === "pending" || row.status === "flagged");
  const listed = params.get("status") === "waiting" ? waiting : rows;
  const pageCount = Math.max(1, Math.ceil(listed.length / 20));
  const page = Math.min(Number(params.get("page")), pageCount - 1);
  const shown = listed.slice(page * 20, page * 20 + 20);
  return new Response(JSON.stringify({ sessions: shown, answers: answers.filter((a) => shown.some((row) => row.id === a.session_id)), waitingTotal: waiting.length, receivedTotal: rows.length, page, pageCount }));
}

beforeEach(() => {
  rows = [session(1), session(2, "approved"), session(3, "flagged"), session(4), session(5, "approved")];
  answers = [1, 2, 3, 4, 5].map((n) => answer(n));
  patches = [];
  reads = [];
  refuse = () => null;
  refresh.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => route(url, init)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const show = () => render(<SurveyReviewQueue campaignId="campaign" calendar={CALENDAR} />);
const cards = () => screen.getAllByRole("article");
const card = (day: number) => screen.getByRole("heading", { name: new RegExp(`Oct ${day}, 2026`) }).closest("article") as HTMLElement;

describe("survey response review", () => {
  it("opens on the responses still waiting, in words a person can read", async () => {
    const { container } = show();
    await screen.findByRole("heading", { name: "Survey responses: 3 waiting for review" });
    expect(cards()).toHaveLength(3);
    expect(screen.queryByText("Approved")).toBeNull();
    expect(screen.getByRole("heading", { name: "Response received Oct 11, 2026, 4:00 PM CDT" })).toBeInTheDocument();
    expect(within(card(13)).getByText("Flagged")).toBeInTheDocument();
    expect(screen.getAllByText("How do you travel?")).toHaveLength(3);
    expect(screen.getAllByText("Bus")).toHaveLength(3);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(text).not.toMatch(/[{}]/);
  });

  it("shows staff the name a resident gave, which the form says the project team receives", async () => {
    rows = [{ ...session(1), submitted_by: "Pat" }, session(3)];
    show();
    await screen.findByRole("heading", { name: "Survey responses: 2 waiting for review" });
    expect(cards()[0]).toHaveTextContent("Name given: Pat");
    expect(cards()[1]).not.toHaveTextContent("Name given");
  });

  it("shows every response on request, and says when nothing waits", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 5" }));
    await waitFor(() => expect(cards()).toHaveLength(5));
    expect(screen.getAllByText("Approved")).toHaveLength(2);
    cleanup();
    rows = [session(2, "approved")];
    show();
    expect(await screen.findByText("Nothing is waiting for review.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Survey responses: 0 waiting for review" })).toBeInTheDocument();
  });

  it("draws a map only when asked, and never prints a point's coordinates", async () => {
    rows = [session(1)];
    answers = [answer(1, { answer_text: "-90.10000,35.10000", answer_json: { geometry: { type: "Point", coordinates: [-90.1, 35.1] } } })];
    const { container } = show();
    const open = await screen.findByRole("button", { name: "Show on map" });
    expect(container.textContent).not.toContain("35.1");
    expect(screen.queryByTestId("answer-map")).toBeNull();
    fireEvent.click(open);
    expect(screen.getByTestId("answer-map")).toBeInTheDocument();
  });

  it("reviews one response with its exact version, reason and replaced answer, then refreshes the results", async () => {
    show();
    await screen.findByRole("heading", { name: /3 waiting/ });
    const first = within(card(11));
    fireEvent.click(first.getByRole("button", { name: "Review this response" }));
    expect(first.getByLabelText("Review reason")).toHaveFocus();
    expect(first.getByRole("button", { name: "Approve" })).toBeDisabled();
    fireEvent.click(first.getByRole("checkbox", { name: "Replace this answer" }));
    fireEvent.change(first.getByLabelText("Replacement for: How do you travel?"), { target: { value: "[Name removed]" } });
    fireEvent.change(first.getByLabelText("Review reason"), { target: { value: "Read in full" } });
    fireEvent.click(first.getByRole("button", { name: "Approve" }));
    await screen.findByRole("heading", { name: /2 waiting/ });
    const result = screen.getByText("Response approved.");
    expect(result).toHaveFocus();
    expect(result.parentElement?.nextElementSibling).toBe(cards()[0]);
    expect(cards()[0].querySelector("input,button,summary")).toHaveAttribute("type", "checkbox");
    expect(patches).toEqual([{ sessionId: uuid(1), expectedUpdatedAt: "2026-10-11T21:00:00.123456+00:00", status: "approved", reason: "Read in full", redactions: { [uuid(501)]: "[Name removed]" } }]);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("leaves a reviewer in the next response when the list reloads slowly", async () => {
    show();
    await screen.findByRole("heading", { name: /3 waiting/ });
    let release!: () => void;
    const slow = new Promise<void>((resolve) => { release = resolve; });
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (!init?.method) await slow;
      return route(url, init);
    }));
    const first = within(card(11));
    fireEvent.click(first.getByRole("button", { name: "Review this response" }));
    fireEvent.change(first.getByLabelText("Review reason"), { target: { value: "Read in full" } });
    fireEvent.click(first.getByRole("button", { name: "Approve" }));
    // Said at once, not when the list comes back.
    expect(await screen.findByText("Response approved.")).toHaveFocus();
    fireEvent.click(within(card(13)).getByRole("button", { name: "Review this response" }));
    const reason = within(card(13)).getByLabelText("Review reason");
    reason.focus();
    fireEvent.change(reason, { target: { value: "Half a sen" } });
    release();
    await screen.findByRole("heading", { name: /2 waiting/ });
    expect(reason).toHaveFocus();
    expect(reason).toHaveValue("Half a sen");
  });

  it("keeps the typed reason when a review is refused", async () => {
    refuse = () => "Survey response changed; reload before review";
    show();
    await screen.findByRole("heading", { name: /3 waiting/ });
    const first = within(card(11));
    fireEvent.click(first.getByRole("button", { name: "Review this response" }));
    fireEvent.change(first.getByLabelText("Review reason"), { target: { value: "Read in full" } });
    fireEvent.click(first.getByRole("button", { name: "Withhold" }));
    expect(await first.findByRole("alert")).toHaveTextContent("It changed after you opened it. Reload the page and read it again before you decide.");
    expect(first.getByLabelText("Review reason")).toHaveValue("Read in full");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("follows the server back from a page that no longer exists", async () => {
    rows = Array.from({ length: 21 }, (_, i) => ({ ...session(1), id: uuid(i + 1), created_at: `2026-10-${10 + i}T21:00:00+00:00` }));
    answers = [];
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByText("Page 2 of 2");
    const last = within(card(30));
    fireEvent.click(last.getByRole("button", { name: "Review this response" }));
    fireEvent.change(last.getByLabelText("Review reason"), { target: { value: "Read" } });
    fireEvent.click(last.getByRole("button", { name: "Approve" }));
    await screen.findByRole("heading", { name: /20 waiting/ });
    expect(cards()).toHaveLength(20);
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();

    // More responses arrive. The next review keeps the reviewer on the page the server moved them to.
    rows = [...rows, ...Array.from({ length: 5 }, (_, i) => ({ ...session(1), id: uuid(i + 50) }))];
    const first = within(cards()[0]);
    fireEvent.click(first.getByRole("button", { name: "Review this response" }));
    fireEvent.change(first.getByLabelText("Review reason"), { target: { value: "Read" } });
    fireEvent.click(first.getByRole("button", { name: "Approve" }));
    await screen.findByRole("heading", { name: /24 waiting/ });
    expect(await screen.findByText("Page 1 of 2")).toBeInTheDocument();
  });
});

describe("one reason for several survey responses", () => {
  const REASON = "Reason for the selected responses";
  const pick = (day: number) => fireEvent.click(screen.getByRole("checkbox", { name: new RegExp(`Oct ${day}, 2026`) }));
  const giveReason = (value: string) => fireEvent.change(screen.getByLabelText(REASON), { target: { value } });

  it("sends each waiting response's own version with the shared reason, and nothing without a reason", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 5" }));
    await waitFor(() => expect(cards()).toHaveLength(5));
    // Responses already decided cannot be swept into a shared decision.
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Select all 3 on this page" }));
    giveReason("   ");
    fireEvent.click(screen.getByRole("button", { name: "Approve 3 selected" }));
    expect(patches).toEqual([]);

    giveReason("Read each one");
    fireEvent.click(screen.getByRole("button", { name: "Approve 3 selected" }));
    expect(await screen.findByRole("status")).toHaveTextContent("3 responses approved.");
    expect(patches).toEqual([1, 3, 4].map((n) => ({ sessionId: uuid(n), expectedUpdatedAt: session(n).updated_at, status: "approved", reason: "Read each one" })));
    await screen.findByRole("heading", { name: /0 waiting/ });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("puts the shared decision above the responses, and ticks one by its heading", async () => {
    show();
    await screen.findByRole("heading", { name: /3 waiting/ });
    fireEvent.click(screen.getByText(/^Response received Oct 13, 2026/));
    expect(screen.getByRole("checkbox", { name: /Oct 13/ })).toBeChecked();
    for (const control of [screen.getByRole("button", { name: "Select all 3 on this page" }), screen.getByLabelText(REASON), screen.getByRole("button", { name: "Approve 1 selected" })]) {
      expect(control.compareDocumentPosition(cards()[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("names a response that changed and leaves it waiting", async () => {
    refuse = (body) => (body.sessionId === uuid(3) ? "Survey response changed; reload before review" : null);
    show();
    await screen.findByRole("heading", { name: /3 waiting/ });
    fireEvent.click(screen.getByRole("button", { name: "Select all 3 on this page" }));
    giveReason("Off topic");
    fireEvent.click(screen.getByRole("button", { name: "Withhold 3 selected" }));
    expect(await screen.findByRole("status")).toHaveTextContent("2 responses withheld. 1 not saved.");
    expect(screen.getByRole("list", { name: "Responses not saved" })).toHaveTextContent("Response received Oct 13, 2026, 4:00 PM CDT: It changed after you opened it.");
    await screen.findByRole("heading", { name: /1 waiting/ });
    expect(cards()).toHaveLength(1);
    expect(screen.getByRole("checkbox", { name: /Oct 13/ })).not.toBeChecked();
  });

  it("leaves out a response being reviewed on its own", async () => {
    show();
    await screen.findByRole("heading", { name: /3 waiting/ });
    pick(11);
    pick(13);
    fireEvent.click(within(card(11)).getByRole("button", { name: "Review this response" }));
    expect(screen.getByRole("checkbox", { name: /Oct 11/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Approve 1 selected" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Select all 2 on this page" }));
    giveReason("Read");
    fireEvent.click(screen.getByRole("button", { name: "Approve 2 selected" }));
    await screen.findByRole("heading", { name: /1 waiting/ });
    expect(patches.map((patch) => patch.sessionId)).toEqual([uuid(3), uuid(4)]);
    expect(within(card(11)).getByLabelText("Review reason")).toBeInTheDocument();
  });
});
