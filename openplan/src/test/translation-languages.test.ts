import { describe, expect, it } from "vitest";

import { isTranslationLanguage } from "@/lib/engagement/translation-languages";

describe("isTranslationLanguage", () => {
  it("accepts supported codes and rejects sentinels / junk", () => {
    expect(isTranslationLanguage("es")).toBe(true);
    expect(isTranslationLanguage("zh")).toBe(true);
    expect(isTranslationLanguage("prefer_not_to_say")).toBe(false); // demographics sentinel, not a language
    expect(isTranslationLanguage("other")).toBe(false);
    expect(isTranslationLanguage("klingon")).toBe(false);
    expect(isTranslationLanguage(42)).toBe(false);
  });
});
