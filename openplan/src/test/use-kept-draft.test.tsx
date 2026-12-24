import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { keptDraftStorageKey, useKeptDrafts } from "@/lib/ui/use-kept-draft";

const KEY = keptDraftStorageKey("user-a", "application-section", "record-1");
const typed = { text: "Typed", basis: null, fromDraftId: null };

afterEach(() => {
  vi.restoreAllMocks();
  window.sessionStorage.clear();
});

describe("useKeptDrafts", () => {
  it("copies unsaved text to this tab and reads it back on the next mount", () => {
    const first = renderHook(() => useKeptDrafts(KEY));
    act(() => first.result.current.keep("field-1", typed));
    expect(first.result.current.drafts).toEqual({ "field-1": typed });
    expect(first.result.current.onDevice).toBe(true);
    first.unmount();

    const second = renderHook(() => useKeptDrafts(KEY));
    expect(second.result.current.drafts).toEqual({ "field-1": typed });
  });

  it("keys the copy by person and record", () => {
    const mine = renderHook(() => useKeptDrafts(KEY));
    act(() => mine.result.current.keep("field-1", typed));
    mine.unmount();

    expect(keptDraftStorageKey("user-b", "application-section", "record-1")).not.toBe(KEY);
    expect(keptDraftStorageKey("user-a", "application-section", "record-2")).not.toBe(KEY);
    const theirs = renderHook(() =>
      useKeptDrafts(keptDraftStorageKey("user-b", "application-section", "record-1"))
    );
    expect(theirs.result.current.drafts).toEqual({});
  });

  it("removes the copy once the last unsaved text is saved or discarded", () => {
    const hook = renderHook(() => useKeptDrafts(KEY));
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
    const hook = renderHook(() => useKeptDrafts(KEY));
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
    const hook = renderHook(() => useKeptDrafts(KEY));
    act(() => hook.result.current.keep("field-1", typed));
    expect(hook.result.current.drafts).toEqual({ "field-1": typed });
    expect(hook.result.current.onDevice).toBe(false);
  });

  it("keeps text in memory only when there is no person to key it by", () => {
    const hook = renderHook(() => useKeptDrafts(null));
    act(() => hook.result.current.keep("field-1", typed));
    expect(hook.result.current.drafts).toEqual({ "field-1": typed });
    expect(hook.result.current.onDevice).toBe(false);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("starts empty when the stored copy cannot be read", () => {
    window.sessionStorage.setItem(KEY, "{not json");
    const hook = renderHook(() => useKeptDrafts(KEY));
    expect(hook.result.current.drafts).toEqual({});
  });

  it("asks before the page is left only while text is unsaved", () => {
    const hook = renderHook(() => useKeptDrafts(KEY));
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
