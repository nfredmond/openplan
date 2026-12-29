import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { replaceHeld } from "@/lib/engagement/held-text";

const KEY = "held-text-test";
beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it("replaces and removes only the exact text the form held", () => {
  // An older copy has no mark of its own. Its text is its revision.
  window.localStorage.setItem(KEY, "old");
  const held = { key: KEY, text: "old" as string | null };
  expect(replaceHeld(held, "mine")).toBe("done");
  window.localStorage.setItem(KEY, "theirs");
  expect(replaceHeld(held, "mine again")).toBe("newer");
  expect(replaceHeld(held, null)).toBe("newer");
  expect(window.localStorage.getItem(KEY)).toBe("theirs");
  // Words just typed here are newer still, and are what this form holds from then on.
  expect(replaceHeld(held, "typed", true)).toBe("done");
  expect(replaceHeld(held, null)).toBe("done");
  expect(window.localStorage.getItem(KEY)).toBeNull();
});

it("does not bring back text that was cleared somewhere else", () => {
  expect(replaceHeld({ key: KEY, text: "mine" }, "mine")).toBe("newer");
  expect(window.localStorage.getItem(KEY)).toBeNull();
});

it("says when the browser refuses or drops a write, and still knows what it held", () => {
  window.localStorage.setItem(KEY, "old");
  const held = { key: KEY, text: "old" as string | null };
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {});
  expect(replaceHeld(held, "longer", true)).toBe("blocked");
  setItem.mockImplementation(() => { throw new Error("Full"); });
  expect(replaceHeld(held, "longer", true)).toBe("blocked");
  expect(replaceHeld(held, null)).toBe("done");
});
