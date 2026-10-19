import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { render, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import legacy from "@/lib/engagement/portal-i18n/legacy-source-association.json";
import { catalogFingerprint, sha256Text } from "@/lib/engagement/portal-i18n/catalog-fingerprint";
import { portalCatalogEligibility, legacyPortalCatalogAssociation } from "@/lib/engagement/portal-i18n/message-eligibility";
import { buildPortalMessageBundle, EN_PORTAL_MESSAGES, PORTAL_MESSAGE_CATALOGS, portalMessageCoverage, type PortalMessageKey } from "@/lib/engagement/portal-i18n/messages";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { portalMessageAttributes, portalTextBadgeView, portalTextDisclosureView } from "@/lib/engagement/portal-i18n/provenance";
import { portalMessage } from "@/components/engagement/portal-message";
import { PortalSubmissionForm } from "@/components/engagement/portal-submission-form";
import { PublicSubscribeForm } from "@/components/engagement/public-subscribe-form";
import { PublicMapFeedButton } from "@/components/engagement/public-map-feed";
import { PortalLanguagePicker } from "@/components/engagement/portal-language-picker";
import { buildGeometryPickerWords } from "@/lib/engagement/portal-i18n/drawing-map-words";
import { PublicSurveyForm } from "@/components/engagement/public-survey-form";
import { PublicCloseLoop } from "@/components/engagement/public-close-loop";
import { PortalAccessibilityNotice } from "@/components/engagement/portal-accessibility-notice";
import { PortalRecoveryCopy } from "@/components/engagement/portal-recovery-copy";
import { ClosedCampaignPage } from "@/app/(portal)/engage/[shareToken]/closed-campaign";
import { PublicMapPickers } from "@/components/engagement/public-map-pickers";
import { PublicMapPlaceSearch } from "@/components/engagement/public-map-place-search";

afterEach(cleanup);

// Restore source bytes even if an assertion throws. The catalog output stays
// unchanged, so this fixture exercises source staleness independently of binding.
function withChangedEnglish(keys: PortalMessageKey[], check: () => void) {
  const mutable = EN_PORTAL_MESSAGES as Record<PortalMessageKey, string>;
  const previous = keys.map((key) => [key, mutable[key]] as const);
  try {
    for (const [key, value] of previous) mutable[key] = `${value} Updated source.`;
    check();
  } finally {
    for (const [key, value] of previous) mutable[key] = value;
  }
}

describe("catalog source and output eligibility", () => {
  it("matches independent SHA-256 vectors, UTF-8, block boundaries and key ordering", () => {
    expect(sha256Text("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Text("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    for (const text of ["العربية 中文", "a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000)]) {
      expect(sha256Text(text)).toBe(createHash("sha256").update(text).digest("hex"));
    }
    expect(catalogFingerprint({ b: "two", a: "one" })).toBe(catalogFingerprint({ a: "one", b: "two" }));
  });

  it("retains all unchanged legacy catalogs with freshness-only historical associations", () => {
    expect(legacy.kind).toBe("reconstructed-immutable-code-association");
    expect(legacy.scope).toContain("not captured generation input");
    expect(legacy.historicalRef).toBe("87d74e7cb8b79acfb98560a2bd8aec233c2680c5");
    const historicalSource = execFileSync("git", ["show", `${legacy.historicalRef}:openplan/src/lib/engagement/portal-i18n/messages.ts`], { encoding: "utf8" });
    expect(createHash("sha256").update(historicalSource).digest("hex")).toBe(legacy.historicalMessagesSha256);
    const englishBlock = historicalSource.split("export const EN_PORTAL_MESSAGES = {")[1].split("} as const")[0];
    const historicalEnglish = Object.fromEntries([...englishBlock.matchAll(/("[^"\n]+")\s*:\s*("(?:[^"\\]|\\.)*")/g)].map((match) => [JSON.parse(match[1]), JSON.parse(match[2])]));
    expect(legacy.english).toEqual(historicalEnglish);
    expect(Object.keys(legacy.english)).toHaveLength(259);
    expect(legacy.catalogs.es.authorship).toBe("unknown");
    expect(legacy.catalogs.es.firstSameSourceOutputRefs).toContain("957857f294f89d5b35f26a50b0c247eaf4157ae2");
    for (const [locale, catalog] of Object.entries(PORTAL_MESSAGE_CATALOGS)) {
      const association = legacyPortalCatalogAssociation(locale);
      expect(association, locale).not.toBeNull();
      expect(catalogFingerprint(catalog), locale).toBe(association?.outputSha256);
      const eligibility = portalCatalogEligibility({ english: EN_PORTAL_MESSAGES, catalog, association });
      // Later English edits must produce a stale fallback, without rebinding
      // the immutable history or forcing this fixture to claim new custody.
      for (const key of Object.keys(legacy.english) as PortalMessageKey[]) {
        expect(eligibility[key], `${locale} ${key}`).toBe(EN_PORTAL_MESSAGES[key] === legacy.english[key] ? "eligible" : "stale");
      }
    }
    // Git object identity protects the original outputs and historical notices,
    // separately from the new reconstructed JSON association.
    const paths = Object.keys(legacy.catalogs).filter((l) => l !== "es").map((l) => `src/lib/engagement/portal-i18n/catalogs/${l}.ts`);
    for (const path of paths) {
      expect(execFileSync("git", ["diff", legacy.historicalRef, "--", `openplan/${path}`], { cwd: "..", encoding: "utf8" }), path).toBe("");
    }
  });

  it("rejects changed English under the same key in both coverage and the rendered bundle", () => {
    withChangedEnglish(["portal.submit"], () => {
      const bundle = buildPortalMessageBundle(resolvePortalLocale({ requested: "ar" }));
      expect(bundle.messages["portal.submit"]).toBe(EN_PORTAL_MESSAGES["portal.submit"]);
      expect(bundle.fallbackReasons?.["portal.submit"]).toBe("stale");
      expect(bundle.fallbackKeys).toEqual(["portal.submit"]);
      expect(portalMessageCoverage("ar").missing).toEqual(bundle.fallbackKeys);
      expect(bundle.messages["portal.next"]).toBe(PORTAL_MESSAGE_CATALOGS.ar?.["portal.next"]);
    });
  });

  it("distinguishes missing, unbound, stale, incompatible script and invalid placeholders", () => {
    const catalog = { a: "Bonjour {name} {name}" };
    const association = { outputSha256: catalogFingerprint(catalog), english: { a: "Hello {name} {name}" } };
    const status = (value: typeof catalog, english = association.english, binding: typeof association | null = association, scriptCompatible = true) =>
      portalCatalogEligibility({ english, catalog: value, association: binding, scriptCompatible }).a;
    expect(status(catalog)).toBe("eligible");
    expect(status({ a: "" })).toBe("missing");
    expect(status(catalog, association.english, null)).toBe("unbound");
    expect(status({ a: "Salut {name} {name}" })).toBe("unbound");
    expect(status(catalog, { a: "New source {name} {name}" })).toBe("stale");
    expect(status(catalog, association.english, association, false)).toBe("script_incompatible");
    expect(status({ a: "Bonjour {name}" })).toBe("placeholder_invalid");
    expect(status({ a: "Bonjour {nom} {nom}" })).toBe("placeholder_invalid");
    expect(status({ a: "Bonjour {name} {name} {broken-token}" })).toBe("placeholder_invalid");
    expect(portalCatalogEligibility({ english: { new: "New" }, catalog: { new: "Nouveau" }, association }).new).toBe("unbound");
  });

  it("does not let an edited output borrow the legacy source binding", () => {
    const catalog = PORTAL_MESSAGE_CATALOGS.ar!;
    const original = catalog["portal.submit"];
    try {
      catalog["portal.submit"] = `${original} changed`;
      const bundle = buildPortalMessageBundle(resolvePortalLocale({ requested: "ar" }));
      expect(bundle.fallbackReasons?.["portal.submit"]).toBe("unbound");
      expect(portalMessageCoverage("ar").translated).toBe(0);
      expect(bundle.machineTranslated).toBe(false);
    } finally { catalog["portal.submit"] = original; }
  });
});

describe("partial RTL copy retains actual language", () => {
  it("labels visible text, string attributes, drawing words and independent badge keys", () => {
    withChangedEnglish(["portal.submit", "portal.drawModeLabel", "provenance.machine.label"], () => {
      const translator = createPortalTranslator(buildPortalMessageBundle(resolvePortalLocale({ requested: "ar" })));
      const { container } = render(<div lang="ar" dir="rtl">{portalMessage(translator, "portal.submit")}<input {...portalMessageAttributes(translator, "portal.submit")} aria-label={translator.t("portal.submit")} />{portalMessage(translator, "portal.next")}</div>);
      expect(container.querySelector("span[lang=en][dir=ltr]")?.textContent).toBe(EN_PORTAL_MESSAGES["portal.submit"]);
      expect(container.querySelector("input")).toHaveAttribute("lang", "en");
      expect(container.querySelector("span[lang=ar][dir=rtl]")).not.toBeNull();
      expect(buildGeometryPickerWords(translator).attributes?.modeGroupLabel).toEqual({ lang: "en", dir: "ltr" });
      const text = { text: "Arabic", provenance: "machine" as const, requestedLocale: "ar" as const, textLocale: "ar" as const, textLocaleStated: true, model: "fixture" };
      expect(portalTextBadgeView(text, translator)?.lang).toBe("en");
      expect(portalTextDisclosureView(text, translator)?.lang).toBe("ar");
    });
  });

  it("carries stale copy through the shared submission form, subscription, feed and picker", () => {
    withChangedEnglish(["portal.stepWhereTitle", "portal.subscribeHeading", "portal.feedOpen", "language.pickerLabel"], () => {
      const locale = resolvePortalLocale({ requested: "ar" });
      const messages = buildPortalMessageBundle(locale);
      const translator = createPortalTranslator(messages);
      const { container } = render(<div lang="ar" dir="rtl">
        <PortalSubmissionForm shareToken="fixture" acceptingSubmissions categories={[]} demographicsEnabled={false} translator={translator} place={{ source: "stage", geometry: null, onClearGeometry: () => {}, drawMode: "point", onDrawModeChange: () => {}, mapAvailable: false }} previewMode />
        <PublicSubscribeForm shareToken="fixture" translator={translator} previewMode />
        <PublicMapFeedButton open={false} total={0} readFailed={false} onOpen={() => {}} translator={translator} />
        <PortalLanguagePicker locale={locale} messages={messages} pathname="/engage/fixture" />
      </div>);
      for (const key of ["portal.stepWhereTitle", "portal.subscribeHeading", "portal.feedOpen", "language.pickerLabel"] as const) {
        const nodes = screen.getAllByText(EN_PORTAL_MESSAGES[key]);
        expect(nodes.some((node) => node.closest('[lang="en"][dir="ltr"]')), key).toBe(true);
      }
      expect(container.querySelector('nav[lang="en"][dir="ltr"]')).not.toBeNull();
    });
  });

  it("marks survey, close-loop, recovery, accessibility, closed-page and map-picker fallbacks", () => {
    const keys: PortalMessageKey[] = ["survey.submit", "closeLoop.empty", "accessibility.heading", "recovery.changed", "closed.title", "portal.backgroundHeading", "portal.background.streets.description", "portal.layersHeading", "portal.placeSearch"];
    withChangedEnglish(keys, () => {
      const locale = resolvePortalLocale({ requested: "ar" });
      const messages = buildPortalMessageBundle(locale);
      const translator = createPortalTranslator(messages);
      const { container } = render(<div lang="ar" dir="rtl">
        <PublicSurveyForm shareToken="fixture" questions={[]} messages={messages} previewMode />
        <PublicCloseLoop entries={[]} translator={translator} />
        <PortalAccessibilityNotice contactLabel={null} alternateFormats={null} email="fixture@example.invalid" phone={null} translator={translator} />
        <PortalRecoveryCopy translator={translator} message="recovery.changed" />
        <ClosedCampaignPage locale={locale} messages={messages} languagePickerPathname="/engage/fixture" languagePickerSearch="lang=ar" />
        <PublicMapPlaceSearch token="fixture" translator={translator} getProximity={() => null} onChoose={() => {}} />
        <PublicMapPickers translator={translator} lang="ar" contextLayers={{ layers: [], readFailure: "fixture" }} visibleLayerIds={[]} onVisibleLayerIdsChange={() => {}}
          basemapChoices={[
            { id: "streets", styleUrl: "fixture:streets", dark: false, label: translator.t("portal.background.streets.label"), description: translator.t("portal.background.streets.description") },
            { id: "dark", styleUrl: "fixture:dark", dark: true, label: translator.t("portal.background.dark.label"), description: translator.t("portal.background.dark.description") },
          ]} selectedBasemapId="streets" onBasemapSelect={() => {}}
          layerLabels={{ heading: translator.t("portal.layersHeading"), hint: translator.t("portal.layersHint"), toggleLabel: translator.t("portal.layersHeading"), readFailure: translator.t("portal.layersReadFailure"), showAll: translator.t("portal.layersShowAll"), hideAll: translator.t("portal.layersHideAll") }}
          basemapLabels={{ heading: translator.t("portal.backgroundHeading"), hint: translator.t("portal.backgroundHint"), unavailable: translator.t("portal.backgroundUnavailable") }} />
      </div>);
      for (const key of keys) {
        const nodes = screen.getAllByText(EN_PORTAL_MESSAGES[key]);
        expect(nodes.some((node) => node.closest('[lang="en"][dir="ltr"]')), key).toBe(true);
      }
      expect(container.querySelector('input[role="combobox"]')).toHaveAttribute("lang", "");
      expect(container.querySelector('input[role="combobox"]')).toHaveAttribute("dir", "auto");
      for (const testId of ["public-basemap-picker", "public-map-layer-picker"]) {
        const picker = container.querySelector(`[data-testid="${testId}"]`);
        expect(picker).toHaveAttribute("lang", "en");
        expect(picker).toHaveAttribute("dir", "ltr");
      }
    });
  });
});
