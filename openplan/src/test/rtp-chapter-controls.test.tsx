import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

import { RtpChapterControls } from "@/components/rtp/rtp-chapter-controls";

const T1 = "2026-12-24T18:00:00.123456+00:00";
const T2 = "2026-12-24T18:05:00.654321+00:00";
const T3 = "2026-12-24T18:09:00.000001+00:00";
const KEY = "openplan-rtp-chapter:user-1:chapter-1";

const CHAPTER = {
  id: "chapter-1",
  title: "Policy element",
  status: "in_progress",
  guidance: "Cite the board resolution.",
  summary: "Goals and policies.",
  contentMarkdown: "First text.",
  updatedAt: T1,
};

function stored(overrides: Record<string, unknown> = {}) {
  return {
    title: CHAPTER.title,
    status: CHAPTER.status,
    guidance: CHAPTER.guidance,
    summary: CHAPTER.summary,
    content_markdown: CHAPTER.contentMarkdown,
    updated_at: T2,
    ...overrides,
  };
}

const fetchMock = vi.fn();
function answer(status: number, body: unknown) {
  fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
}
const sentBody = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);
const text = () => screen.getByLabelText("Chapter text") as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(text(), { target: { value } });
const saveButton = () => screen.getByRole("button", { name: "Save chapter" });
const open = (chapter = CHAPTER, userId = "user-1") =>
  render(<RtpChapterControls rtpCycleId="cycle-1" userId={userId} chapter={chapter} />);

/** What the browser asks when the tab closes: true when the page wants a warning. */
function leavingIsQuestioned() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("RTP chapter form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    window.sessionStorage.clear();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("sends only what changed, with the version it was typed over, and says Saved", async () => {
    open();
    type("Second text.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    answer(200, { chapter: stored({ content_markdown: "Second text." }) });
    fireEvent.click(saveButton());

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(sentBody(0)).toEqual({ contentMarkdown: "Second text.", expectedUpdatedAt: T1 });
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it("uses the new timestamp for a second save, before the page has refreshed", async () => {
    open();
    type("Second text.");
    answer(200, { chapter: stored({ content_markdown: "Second text." }) });
    fireEvent.click(saveButton());
    await screen.findByText("Saved");

    type("Third text.");
    answer(200, { chapter: stored({ content_markdown: "Third text.", updated_at: T3 }) });
    fireEvent.click(saveButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sentBody(1).expectedUpdatedAt).toBe(T2);
    await screen.findByText("Saved");
  });

  it("keeps text typed while a save is running", async () => {
    open();
    type("Second text.");
    let finish!: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(saveButton());
    type("Second text. And more.");
    finish({ ok: true, status: 200, json: async () => ({ chapter: stored({ content_markdown: "Second text." }) }) });

    await screen.findByText("Saved");
    expect(text().value).toBe("Second text. And more.");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("brings typed text back after a reload and removes the copy once it is saved", async () => {
    const first = open();
    type("Typed, not saved.");
    expect(window.sessionStorage.getItem(KEY)).toContain("Typed, not saved.");
    first.unmount();

    open();
    await waitFor(() => expect(text().value).toBe("Typed, not saved."));
    answer(200, { chapter: stored({ content_markdown: "Typed, not saved." }) });
    fireEvent.click(saveButton());
    await screen.findByText("Saved");
    await waitFor(() => expect(window.sessionStorage.getItem(KEY)).toBeNull());
  });

  it("does not show one person's kept text to another, or trust a damaged copy", async () => {
    const first = open();
    type("Typed by user 1.");
    first.unmount();
    const second = open(CHAPTER, "user-2");
    expect(text().value).toBe("First text.");
    second.unmount();

    window.sessionStorage.setItem(KEY, JSON.stringify({ form: { title: 4 }, base: null }));
    open();
    expect(text().value).toBe("First text.");
  });

  it("asks before the tab closes only while there is unsaved text", () => {
    open();
    expect(leavingIsQuestioned()).toBe(false);
    type("Second text.");
    expect(leavingIsQuestioned()).toBe(true);
    type("First text.");
    expect(leavingIsQuestioned()).toBe(false);
  });

  it("keeps the typed text on a conflict, shows the saved version, and can save over it", async () => {
    open();
    type("My text.");
    answer(409, {
      error: "changed",
      chapter: stored({ content_markdown: "Their text.", title: "Their title" }),
    });
    fireEvent.click(saveButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("This chapter was changed after you opened it");
    expect(text().value).toBe("My text.");
    expect(screen.getByText("Their text.")).toBeInTheDocument();
    expect(screen.queryByText("Saved")).toBeNull();

    answer(200, { chapter: stored({ content_markdown: "My text.", title: "Their title", updated_at: T3 }) });
    fireEvent.click(screen.getByRole("button", { name: "Save my changes over it" }));
    await screen.findByText("Saved");
    // Only my field goes back. The title my colleague changed is left alone.
    expect(sentBody(1)).toEqual({ contentMarkdown: "My text.", expectedUpdatedAt: T2 });
    expect(screen.getByLabelText("Chapter title")).toHaveValue("Their title");
  });

  it("treats its own earlier save as saved when the first answer was lost", async () => {
    open();
    type("My text.");
    fetchMock.mockRejectedValueOnce(new Error("network"));
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Your text is still here");
    expect(text().value).toBe("My text.");

    answer(409, { error: "changed", chapter: stored({ content_markdown: "My text." }) });
    fireEvent.click(saveButton());
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(screen.queryByText(/changed after you opened it/)).toBeNull();
  });

  it("discards only after confirming, and goes back to the newest saved text", async () => {
    open();
    type("My text.");
    answer(409, { error: "changed", chapter: stored({ content_markdown: "Their text." }) });
    fireEvent.click(saveButton());
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Keep editing" }));
    expect(text().value).toBe("My text.");

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    const buttons = await screen.findAllByRole("button", { name: "Discard changes" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(text().value).toBe("Their text."));
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("shows a newer version the page brings, but never over typed text", () => {
    const newer = { ...CHAPTER, contentMarkdown: "Their text.", updatedAt: T2 };
    const view = open();
    view.rerender(<RtpChapterControls rtpCycleId="cycle-1" userId="user-1" chapter={newer} />);
    expect(text().value).toBe("Their text.");

    type("My text.");
    view.rerender(
      <RtpChapterControls rtpCycleId="cycle-1" userId="user-1" chapter={{ ...newer, contentMarkdown: "Newest.", updatedAt: T3 }} />
    );
    expect(text().value).toBe("My text.");
  });
});
