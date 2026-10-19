import { describe, expect, it } from "vitest";
import { normalizePortalLocaleTag, parseAcceptLanguage, parsePortalLanguageTag, portalLocaleHref, resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { portalSearchString } from "@/lib/engagement/portal-search-params";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";

describe("portal script and language identity", () => {
  it.each(["zh-Hant", "zh-TW", "zh-HK", "zh-MO", "zh-US", "pa-Arab", "pa-PK"])("discloses incompatible requested script %s", (requested) => {
    const resolved = resolvePortalLocale({ requested });
    expect(resolved.locale).toBe("en");
    expect(resolved.bcp47).toBe("en");
    expect(resolved.requestedBcp47).toBe(requested);
    expect(resolved.requestedTag).toBe(requested);
    expect(resolved.unsupportedRequest).toBe(requested);
    expect(resolved.fallbackReason).toBe("script_incompatible");
    expect(new Set(Object.values(buildPortalMessageBundle(resolved).fallbackReasons ?? {}))).toEqual(new Set(["script_incompatible"]));
  });

  it("uses explicit script before pinned CLDR region inference", () => {
    expect(resolvePortalLocale({ requested: "zh-Hans-TW" })).toMatchObject({ locale: "zh", bcp47: "zh-Hans", outputScript: "Hans", requestedBcp47: "zh-Hans-TW" });
    expect(resolvePortalLocale({ requested: "pa-Guru-PK" })).toMatchObject({ locale: "pa", bcp47: "pa-Guru", outputScript: "Guru" });
    expect(resolvePortalLocale({ requested: "pa-Arab-IN" }).locale).toBe("en");
    expect(resolvePortalLocale({ requested: "zh" }).bcp47).toBe("zh-Hans");
    expect(resolvePortalLocale({ requested: "pa" }).bcp47).toBe("pa-Guru");
  });

  it.each(["yue", "pnb", "fil", "prs", "pes", "cmn", "arb", "hnj", "zh-yue", "zh-cmn-Hans", "ar-arb"])("does not silently reuse another living language's catalog for %s", (tag) => {
    expect(normalizePortalLocaleTag(tag)).toBeNull();
    expect(resolvePortalLocale({ requested: tag })).toMatchObject({ locale: "en", unsupportedRequest: tag, fallbackReason: "unsupported" });
  });

  it("keeps true same-language aliases and the explicit Latin White Hmong capability", () => {
    expect(normalizePortalLocaleTag("tgl")).toBe("tl");
    expect(normalizePortalLocaleTag("spa-MX")).toBe("es");
    expect(resolvePortalLocale({ requested: "mww-Latn" })).toMatchObject({ locale: "hmn", bcp47: "mww-Latn" });
    // CLDR 48 gives bare mww Hmnp. That is not this Latin catalog's script.
    expect(normalizePortalLocaleTag("mww")).toBeNull();
    expect(normalizePortalLocaleTag("hmn-Hmng")).toBeNull();
  });

  it.each(["zh-Hant-Hans", "zh--TW", "en-u", "en-x", "en-a-foo-a-bar", "en-1901-1901", "zh-arb", "en-xyz", "en-US-more-than-eightletters", "<ar>"])("refuses malformed or unregistered extlang combination %s", (tag) => {
    expect(parsePortalLanguageTag(tag)).toBeNull();
    expect(normalizePortalLocaleTag(tag)).toBeNull();
  });

  it("retains a full tag's variants and extensions without host ICU collapse", () => {
    expect(parsePortalLanguageTag("ZH-cmn-Hans-CN-u-nu-hanidec-x-flyer")).toMatchObject({ tag: "zh-cmn-Hans-CN-u-nu-hanidec-x-flyer", language: "cmn", script: "Hans", region: "CN" });
    expect(resolvePortalLocale({ requested: "en-scouse" })).toMatchObject({ requestedBcp47: "en-scouse", unsupportedRequest: "en-scouse", fallbackReason: "unsupported" });
  });
});

describe("portal language preferences and forwarding", () => {
  it("preserves URL precedence, header weights, zero exclusions and wildcard meaning", () => {
    expect(resolvePortalLocale({ requested: "zh-Hant", acceptLanguage: "zh-Hans;q=1" }).requestedTag).toBe("zh-Hant");
    expect(parseAcceptLanguage("ru;q=0.4,ko;q=0.9,en;q=0.2")).toBe("ko");
    expect(parseAcceptLanguage("ko;q=0,ru;q=0.8")).toBe("ru");
    expect(parseAcceptLanguage("ko;q=0,ko;q=1,ru;q=0.8")).toBe("ru");
    expect(parseAcceptLanguage("*;q=1,ko;q=0.1")).toBe("ko");
    expect(parseAcceptLanguage("*;q=0,es;q=0.8")).toBe("es");
    expect(parseAcceptLanguage("*;q=0")).toBeNull();
    expect(parseAcceptLanguage("ar;q=2,ko;q=0.5")).toBe("ko");
    expect(parseAcceptLanguage("zh-Hant,es;q=0.5")).toBe("es");
    expect(resolvePortalLocale({ acceptLanguage: "zh-Hant,es;q=0.5" })).toMatchObject({ locale: "es", requestedBcp47: "zh-Hant", unsupportedRequest: "zh-Hant" });
  });

  it.each([
    ["zh-TW,zh-CN;q=0.9,es;q=0.8", "zh", "zh-Hans", "zh-CN"],
    ["zh-TW,zh-Hant;q=0.9,es;q=0.8", "es", "es", "es"],
    ["zh-TW,zh-CN;q=0,es;q=0.8", "es", "es", "es"],
    ["zh-TW,zh-Hant;q=0.9", "en", "en", "en"],
  ])("keeps the supported fallback across forwarding for %s", (acceptLanguage, selectedLocale, output, selectedTag) => {
    const initial = resolvePortalLocale({ acceptLanguage });
    const forwardedSearch = portalSearchString({ tab: "survey" }, initial);
    const forwarded = resolvePortalLocale({
      requested: new URLSearchParams(forwardedSearch).get("lang"), acceptLanguage,
    });
    for (const result of [initial, forwarded]) {
      expect(result).toMatchObject({ locale: selectedLocale, bcp47: output, selectedTag, requestedTag: "zh-TW", requestedBcp47: "zh-TW", unsupportedRequest: "zh-TW" });
    }
    expect(forwarded).toEqual(initial);
    expect(new URLSearchParams(forwardedSearch).get("tab")).toBe("survey");
  });

  it("keeps compatible explicit URL precedence while refusing incompatible-only truncation", () => {
    const acceptLanguage = "zh-TW,zh-CN;q=0.9,es;q=0.8";
    expect(resolvePortalLocale({ requested: "es-MX", acceptLanguage })).toMatchObject({ locale: "es", source: "url", selectedTag: "es-MX", requestedTag: "es-MX", unsupportedRequest: null });
    expect(resolvePortalLocale({ requested: "zh-Hans-TW", acceptLanguage })).toMatchObject({ locale: "zh", source: "url", selectedTag: "zh-Hans-TW", requestedTag: "zh-Hans-TW", unsupportedRequest: null });
    expect(resolvePortalLocale({ requested: "zh-TW", acceptLanguage: "zh-TW" })).toMatchObject({ locale: "en", selectedTag: "en", unsupportedRequest: "zh-TW" });
    expect(resolvePortalLocale({ requested: "zh-TW", acceptLanguage })).toMatchObject({ locale: "zh", source: "accept_language", selectedTag: "zh-CN", unsupportedRequest: "zh-TW" });
  });

  it.each(["zh-Hant-TW", "pa-Arab-PK", "yue-Hant-HK", "pnb-Arab-PK", "es-MX", "en-scouse"])("keeps %s through public, embed and preview navigation", (tag) => {
    const locale = resolvePortalLocale({ acceptLanguage: tag });
    const search = portalSearchString({ tab: "survey", lang: undefined }, locale);
    expect(new URLSearchParams(search).get("lang")).toBe(tag);
    for (const path of ["/engage/token", "/engage/token/about", "/embed/token", "/engagement/id/preview", "/engagement/id/preview/about"]) {
      const href = portalLocaleHref(path, search, locale.requestedTag!);
      expect(new URL(href, "https://example.invalid").searchParams.get("lang")).toBe(tag);
      expect(new URL(href, "https://example.invalid").searchParams.get("tab")).toBe("survey");
    }
    expect(portalSearchString({ lang: ["pa-Arab", "zh-Hans"] }, locale)).toBe("lang=pa-Arab&lang=zh-Hans");
  });
});
