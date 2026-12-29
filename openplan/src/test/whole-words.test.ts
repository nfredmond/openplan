import { describe, expect, it } from "vitest";
import { shortRunTitle } from "@/lib/whole-words";

describe("shortRunTitle", () => {
  it("ends a long question on a whole word, in at most 60 characters", () => {
    const question = "Where do people walking to the middle school cross the highway without a signal?";
    const title = shortRunTitle(question);
    expect(title).toBe("Where do people walking to the middle school cross the...");
    expect(title.length).toBeLessThanOrEqual(60);
  });

  it("keeps the last word when the cut falls right after it", () => {
    expect(shortRunTitle(`${"a".repeat(50)} second then more`)).toBe(`${"a".repeat(50)} second...`);
    expect(shortRunTitle(`${"a".repeat(49)} second then more`)).toBe(`${"a".repeat(49)} second...`);
  });

  it("still titles a single word longer than the limit, and a link after a short word", () => {
    expect(shortRunTitle("x".repeat(100))).toBe(`${"x".repeat(57)}...`);
    expect(shortRunTitle(`See ${"x".repeat(100)}`)).toBe(`See ${"x".repeat(53)}...`);
  });

  it("leaves a title of 60 characters or fewer as typed", () => {
    expect(shortRunTitle(`  ${"a ".repeat(29)}bb  `)).toBe(`${"a ".repeat(29)}bb`);
  });
});
