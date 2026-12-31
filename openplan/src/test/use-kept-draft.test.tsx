import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useKeptSectionText } from "@/components/grants/use-kept-section-text";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";

// The shared hook, seen through the application sections that keep several
// texts at once. The chapter form's use of it is in rtp-chapter-controls.test.tsx.
const KEY = "openplan-application-sections:user-a:record-1";
const open = (viewerId: string | null = "user-a", recordId = "record-1") =>
  renderHook(() => useKeptSectionText(viewerId, recordId));
const typed = { text: "Typed", basis: null, fromDraftId: null };

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("useKeptSectionText", () => {
  it("copies unsaved text to this tab and reads it back on the next mount", () => {
    const first = open();
    act(() => first.result.current.keep("field-1", typed));
    expect(first.result.current.drafts).toEqual({ "field-1": typed });
    expect(first.result.current.onDevice).toBe(true);
    first.unmount();

    const second = open();
    expect(second.result.current.drafts).toEqual({ "field-1": typed });
  });

  it("keys the copy by person and record", () => {
    const mine = open();
    act(() => mine.result.current.keep("field-1", typed));
    mine.unmount();

    expect(open("user-a", "record-2").result.current.drafts).toEqual({});
    const theirs = open("user-b");
    expect(theirs.result.current.drafts).toEqual({});
  });

  it("removes the copy once the last unsaved text is saved or discarded", () => {
    const hook = open();
    act(() => hook.result.current.keep("field-1", typed));
    act(() => hook.result.current.keep("field-2", { ...typed, text: "Second" }));
    act(() => hook.result.current.discard("field-1"));
    expect(JSON.parse(window.sessionStorage.getItem(KEY) ?? "{}")).toEqual({
      "field-2": { ...typed, text: "Second" },
    });
    act(() => hook.result.current.discard("field-2"));
    expect(window.sessionStorage.getItem(KEY)).toBeNull();
  });

  it("after a save, discards only the text that was sent", () => {
    const hook = open();
    act(() => hook.result.current.keep("field-1", { ...typed, text: "Typed, and more since" }));
    act(() => hook.result.current.discard("field-1", "Typed"));
    expect(hook.result.current.drafts).toEqual({ "field-1": { ...typed, text: "Typed, and more since" } });
    act(() => hook.result.current.discard("field-1", "Typed, and more since"));
    expect(hook.result.current.drafts).toEqual({});
  });

  it("keeps the text in memory and says so when the browser refuses the copy", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const hook = open();
    act(() => hook.result.current.keep("field-1", typed));
    expect(hook.result.current.drafts).toEqual({ "field-1": typed });
    expect(hook.result.current.onDevice).toBe(false);
  });

  it("keeps text in memory only when there is no person to key it by", () => {
    const hook = open(null);
    act(() => hook.result.current.keep("field-1", typed));
    expect(hook.result.current.drafts).toEqual({ "field-1": typed });
    expect(hook.result.current.onDevice).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("starts empty when the stored copy cannot be read", () => {
    window.sessionStorage.setItem(KEY, "{not json");
    const hook = open();
    expect(hook.result.current.drafts).toEqual({});
  });

  it("asks before the page is left only while text is unsaved", () => {
    const hook = open();
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    act(() => hook.result.current.keep("field-1", typed));
    expect(leave()).toBe(true);
    act(() => hook.result.current.discard("field-1"));
    expect(leave()).toBe(false);
  });
});

describe("useKeptDraft", () => {
  it("keeps a second editor out of an exclusive draft until its owner unmounts", () => {
    const first = renderHook(() => useKeptDraft(KEY, "Private", vi.fn(), { exclusive: true }));
    const restore = vi.fn();
    const second = renderHook(() => useKeptDraft(KEY, "Other", restore, { exclusive: true }));
    expect(second.result.current).toBe(false);
    expect(restore).toHaveBeenCalledWith(null);
    expect(window.sessionStorage.getItem(KEY)).toBe(JSON.stringify("Private"));
    second.unmount();
    first.unmount();
    const reopened = renderHook(() => useKeptDraft(KEY, "Private", restore, { exclusive: true }));
    expect(reopened.result.current).toBe(true);
    expect(restore).toHaveBeenLastCalledWith("Private");
  });

  it("never removes or replaces a kept copy before reading it", () => {
    window.sessionStorage.setItem(KEY, JSON.stringify("Kept"));
    const removed = vi.spyOn(Storage.prototype, "removeItem");
    const restore = vi.fn();
    renderHook(() => useKeptDraft(KEY, "Typed first", restore));
    expect(restore).toHaveBeenCalledWith("Kept");

    window.sessionStorage.setItem(KEY, JSON.stringify("Kept"));
    renderHook(() => {
      const [draft, setDraft] = useState<unknown>(null);
      useKeptDraft(KEY, draft, setDraft);
    });
    expect(removed).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(KEY)).toBe(JSON.stringify("Kept"));
  });

  it("does not carry one person's text over when the key changes", () => {
    const hook = renderHook(({ viewerId }) => useKeptSectionText(viewerId, "record-1"), {
      initialProps: { viewerId: "user-a" },
    });
    act(() => hook.result.current.keep("field-1", typed));
    hook.rerender({ viewerId: "user-b" });
    expect(hook.result.current.drafts).toEqual({});
    expect(window.sessionStorage.getItem("openplan-application-sections:user-b:record-1")).toBeNull();
    expect(JSON.parse(window.sessionStorage.getItem(KEY) ?? "{}")).toEqual({ "field-1": typed });
  });
});
