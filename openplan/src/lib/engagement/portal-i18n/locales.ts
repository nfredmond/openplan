/**
 * WHICH LANGUAGE A PARTICIPANT SEES — decided once, server-side, for every
 * participant surface at the same time.
 *
 * The engagement module could already translate a resident's comment into every
 * language it carries and could not ask its own question in any of them. Closing
 * that starts here, with the one decision every other piece depends on: which
 * language IS this page in.
 *
 * WHY THIS IS ONE FUNCTION AND NOT A HOOK PER SURFACE. The portal has twice
 * shipped a defect where two surfaces computed the same fact differently — the
 * map camera, and then the map's disclosure sentence — and the second one was
 * wrong in front of members of the public. A language is a worse thing to get
 * inconsistent than a camera: a page whose heading is Spanish and whose form is
 * English is not a partly-translated page, it is a page that looks like the
 * agency chose to answer in English. So `loadPublicPortalBundle` resolves this
 * ONCE and hands the same answer to everything it renders.
 *
 * WHY THE CHOICE IS IN THE URL. The actual use case is a flyer with a QR code
 * that opens the Spanish portal, and a community organiser forwarding a link
 * that stays in the language they sent it in. A cookie cannot be put on a
 * poster and cannot be forwarded. `?lang=` can.
 *
 * CLIENT-SAFE. Constants and pure functions only. `translation.ts` reaches the
 * Anthropic access layer (node:crypto) and must never enter a browser bundle;
 * nothing here imports it.
 */

import {
  TRANSLATION_LANGUAGES,
  TRANSLATION_LANGUAGE_LABELS,
  TRANSLATION_LANGUAGE_NATIVE_LABELS,
  isTranslationLanguage,
  type TranslationLanguage,
} from "../translation-languages";

/**
 * A portal locale IS a translation language. Deliberately an alias rather than
 * a new union: the languages OpenPlan will translate a comment INTO and the
 * languages it will show its own page IN must be the SAME set, or a resident
 * can read the comments and not the question above them.
 *
 * THE SET IS THE SAME; THE CAPABILITIES ARE NOT, AND THAT IS A REAL DIVERGENCE
 * RATHER THAN A COINCIDENCE. Navajo is a portal locale whose comment
 * translation is refused outright — see `MACHINE_TRANSLATION_UNAVAILABLE` in
 * `translation-languages.ts`. So a Diné portal does show an agency's own words,
 * written and reviewed by people, and cannot machine-translate the residents'
 * comments underneath them. That asymmetry is defensible in exactly one
 * direction: a human-written page in somebody's language is language access
 * working, while a model's unreliable guess published under an agency's name in
 * a Title VI context is not. The failure this alias exists to prevent is the
 * page being unreadable while the comments are readable — a resident meeting a
 * question they cannot read. The exception runs the other way, and it is the
 * refusal being visible on the surface that keeps it honest: a locale that
 * declines a capability says so where a planner reads it, instead of being
 * quietly dropped from a second union nobody would keep in step with this one.
 */
export type PortalLocale = TranslationLanguage;

export const PORTAL_LOCALES = TRANSLATION_LANGUAGES;

/**
 * The guard, re-exported under the portal's own name so nothing in this module
 * has to reach past the taxonomy for it. It IS `isTranslationLanguage` — a
 * second implementation would be a second list.
 */
export const isPortalLocale: (value: unknown) => value is PortalLocale = isTranslationLanguage;

/**
 * The locale a portal falls back to when nothing else answers.
 *
 * A product default, changeable in one line — not a claim that participants are
 * English speakers, and not a jurisdiction assumption. Everything that renders
 * a fallback is required to SAY it fell back; see `PortalMessageBundle` and
 * `PortalText`.
 */
export const PORTAL_DEFAULT_LOCALE: PortalLocale = "en";

/** The query parameter that carries an explicit choice. Shareable by design. */
export const PORTAL_LOCALE_QUERY_PARAM = "lang";

export type PortalTextDirection = "ltr" | "rtl";

/**
 * Which way each language's script runs.
 *
 * NOT optional polish. The map below is the list, and Arabic, Farsi and Urdu
 * currently sit on the `rtl` side of it — a page that does not set `dir="rtl"`
 * for them renders punctuation on the wrong side, left-aligns every paragraph,
 * and puts the form's submit button where a right-to-left reader does not look
 * for it. A language shipping visibly broken to everyone who reads it is not a
 * rounding error, and the right-to-left side of this map has already grown once.
 *
 * It lives beside the locale rather than in `translation-languages.ts` because
 * direction is a fact about LAYING OUT A PAGE, and nothing in the comment
 * translation engine has a page. It is carried on `ResolvedPortalLocale` so no
 * component ever re-derives it — a component that re-derives is a component
 * that can be forgotten.
 */
export const PORTAL_LOCALE_DIRECTION: Record<PortalLocale, PortalTextDirection> = {
  en: "ltr",
  es: "ltr",
  zh: "ltr",
  vi: "ltr",
  tl: "ltr",
  ko: "ltr",
  ar: "rtl",
  hy: "ltr",
  fa: "rtl",
  ru: "ltr",
  pa: "ltr",
  hmn: "ltr",
  km: "ltr",
  ht: "ltr",
  pt: "ltr",
  so: "ltr",
  am: "ltr",
  fr: "ltr",
  // Urdu is the third right-to-left language here, and it arrived with the 2026
  // expansion rather than with Arabic and Farsi — which is exactly how a
  // direction map goes stale. TypeScript requires an entry per locale, so the
  // compiler catches a MISSING language; only a reader catches a wrong one.
  ur: "rtl",
  bn: "ltr",
  pl: "ltr",
  nv: "ltr",
};

/** Same-language ISO forms only. CLDR macrolanguage aliases are not identity.
 * In particular fil/prs/pes/cmn/arb/hnj/yue/pnb do not inherit a catalog.
 * White Hmong (mww) is an explicit output capability, documented in the legacy
 * catalog review, rather than a spelling alias for every Hmong language.
 */
const PORTAL_LOCALE_ALIASES: Record<string, PortalLocale> = {
  eng: "en", spa: "es", zho: "zh", chi: "zh", vie: "vi", tgl: "tl",
  kor: "ko", ara: "ar", hye: "hy", arm: "hy", fas: "fa", per: "fa",
  rus: "ru", pan: "pa", khm: "km", hat: "ht", por: "pt", som: "so",
  amh: "am", fra: "fr", fre: "fr", urd: "ur", ben: "bn", pol: "pl", nav: "nv",
};

/** Actual catalog output, not the requested regional variant. */
export const PORTAL_CATALOG_OUTPUT: Record<PortalLocale, { tag: string; script: string }> = {
  en: { tag: "en", script: "Latn" }, es: { tag: "es", script: "Latn" },
  zh: { tag: "zh-Hans", script: "Hans" }, pa: { tag: "pa-Guru", script: "Guru" },
  hmn: { tag: "mww-Latn", script: "Latn" },
  vi: { tag: "vi", script: "Latn" }, tl: { tag: "tl", script: "Latn" },
  ko: { tag: "ko", script: "Kore" }, ar: { tag: "ar", script: "Arab" },
  hy: { tag: "hy", script: "Armn" }, fa: { tag: "fa", script: "Arab" },
  ru: { tag: "ru", script: "Cyrl" }, km: { tag: "km", script: "Khmr" },
  ht: { tag: "ht", script: "Latn" }, pt: { tag: "pt", script: "Latn" },
  so: { tag: "so", script: "Latn" }, am: { tag: "am", script: "Ethi" },
  fr: { tag: "fr", script: "Latn" }, ur: { tag: "ur", script: "Arab" },
  bn: { tag: "bn", script: "Beng" }, pl: { tag: "pl", script: "Latn" },
  nv: { tag: "nv", script: "Latn" },
};

/** Bounded CLDR 48 likelySubtags projection. Explicit script always wins.
 * https://raw.githubusercontent.com/unicode-org/cldr/release-48/common/supplemental/likelySubtags.xml
 * https://raw.githubusercontent.com/unicode-org/cldr/release-48/common/supplemental/supplementalMetadata.xml
 * Bare zh/pa use catalog defaults, not an assertion about a person's preference.
 * mww's CLDR default is Hmnp; this catalog explicitly contains Latin White Hmong.
 */
const REGION_SCRIPTS: Readonly<Record<string, string>> = {
  "zh-AU": "Hant", "zh-BN": "Hant", "zh-GB": "Hant", "zh-GF": "Hant",
  "zh-HK": "Hant", "zh-ID": "Hant", "zh-MO": "Hant", "zh-PA": "Hant",
  "zh-PF": "Hant", "zh-PH": "Hant", "zh-SR": "Hant", "zh-TH": "Hant",
  "zh-TW": "Hant", "zh-US": "Hant", "zh-VN": "Hant", "pa-PK": "Arab",
};

export type PortalLanguageTag = { tag: string; language: string; script: string | null; region: string | null; variants: string[] };

/** RFC 5646 syntax without host ICU canonicalization or macrolanguage collapse.
 * Registered extlangs are resolved only for the three audited IANA prefixes.
 * Other syntactically valid extlangs remain unsupported, never their primary.
 */
export function parsePortalLanguageTag(raw: string | null | undefined): PortalLanguageTag | null {
  if (typeof raw !== "string" || raw.length > 255) return null;
  const parts = raw.trim().replaceAll("_", "-").split("-");
  if (!/^[a-z]{2,8}$/i.test(parts[0])) return null;
  let language = parts[0].toLowerCase();
  let i = 1;
  if (language.length <= 3 && /^[a-z]{3}$/i.test(parts[i] ?? "")) {
    const extlang = parts[i++].toLowerCase();
    if (!({ "zh-cmn": true, "zh-yue": true, "ar-arb": true } as Record<string, boolean>)[`${language}-${extlang}`]) return null;
    language = extlang;
  }
  let script: string | null = null, region: string | null = null;
  const scriptIndex = i;
  if (/^[a-z]{4}$/i.test(parts[i] ?? "")) {
    script = parts[i][0].toUpperCase() + parts[i].slice(1).toLowerCase(); i++;
  }
  if (/^(?:[a-z]{2}|[0-9]{3})$/i.test(parts[i] ?? "")) region = parts[i++].toUpperCase();
  const variants = new Set<string>();
  while (/^(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3})$/i.test(parts[i] ?? "")) {
    const variant = parts[i++].toLowerCase();
    if (variants.has(variant)) return null;
    variants.add(variant);
  }
  const extensions = new Set<string>();
  while (/^[0-9a-wy-z]$/i.test(parts[i] ?? "")) {
    const singleton = parts[i++].toLowerCase();
    if (extensions.has(singleton)) return null;
    extensions.add(singleton);
    const start = i;
    while (/^[a-z0-9]{2,8}$/i.test(parts[i] ?? "")) i++;
    if (i === start) return null;
  }
  if (parts[i]?.toLowerCase() === "x") {
    i++; const start = i;
    while (/^[a-z0-9]{1,8}$/i.test(parts[i] ?? "")) i++;
    if (i === start) return null;
  }
  if (i !== parts.length) return null;
  // Preserve the full spelling (including extlang, variants and extensions).
  const canonical = parts.map((part) => part.toLowerCase());
  if (script) canonical[scriptIndex] = script;
  if (region) canonical[scriptIndex + (script ? 1 : 0)] = region;
  const tag = canonical.join("-");
  return { tag, language, script, region, variants: [...variants] };
}

function catalogForTag(parsed: PortalLanguageTag): PortalLocale | null {
  if (parsed.variants.length > 0) return null;
  const locale = isPortalLocale(parsed.language) ? parsed.language
    : parsed.language === "mww" ? "hmn" : PORTAL_LOCALE_ALIASES[parsed.language];
  if (!locale) return null;
  const impliedScript = parsed.script ?? REGION_SCRIPTS[`${locale}-${parsed.region}`]
    ?? (parsed.language === "mww" ? "Hmnp" : PORTAL_CATALOG_OUTPUT[locale].script);
  return impliedScript === PORTAL_CATALOG_OUTPUT[locale].script ? locale : null;
}

export function normalizePortalLocaleTag(raw: string | null | undefined): PortalLocale | null {
  const parsed = parsePortalLanguageTag(raw);
  return parsed ? catalogForTag(parsed) : null;
}

type HeaderChoice = { tag: string; quality: number; index: number };
function headerChoices(header: string | null | undefined): HeaderChoice[] {
  if (typeof header !== "string") return [];
  return header.split(",").map((part, index) => {
    const [tag, ...params] = part.trim().split(/\s*;\s*/);
    const q = params.find((p) => /^q\s*=/i.test(p))?.split("=")[1]?.trim();
    // Malformed weights are refused rather than promoted above stated choices.
    const quality = q === undefined ? 1 : /^(?:0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?)$/.test(q) ? Number(q) : 0;
    return { tag, quality, index };
  });
}

function preferredHeaderTag(header: string | null | undefined, supportedOnly = false): string | null {
  const choices = headerChoices(header);
  const excluded = choices.filter((c) => c.quality === 0).map((c) => c.tag.toLowerCase());
  for (const choice of choices.filter((c) => c.quality > 0).sort((a, b) => b.quality - a.quality || a.index - b.index)) {
    if (choice.tag === "*" || !parsePortalLanguageTag(choice.tag)) continue;
    const tag = choice.tag.toLowerCase();
    // Specific positive ranges override wildcard exclusions. A specific q=0
    // still excludes that range and its children (RFC 4647 basic filtering).
    if (excluded.some((range) => range !== "*" && (tag === range || tag.startsWith(`${range}-`))
      && range.split("-").length >= tag.split("-").length)) continue;
    if (supportedOnly && !normalizePortalLocaleTag(choice.tag)) continue;
    return choice.tag;
  }
  return null;
}

export function parseAcceptLanguage(header: string | null | undefined): PortalLocale | null {
  const tag = preferredHeaderTag(header, true);
  return normalizePortalLocaleTag(tag);
}

/**
 * The `?lang=` value, cleaned up before anything is decided about it or said
 * with it.
 *
 * `unsupportedRequest` below is the ONE participant-facing string in this module
 * whose content a stranger chooses: anybody can put anything in a URL and
 * forward it, and the portal quotes it back inside "…opened with a language (X)
 * that is not available here". React escapes markup, so the hazard is not
 * script — it is INVISIBLE characters. A Unicode bidi override (U+202E) inside
 * that value reverses the display order of the text that follows it, on a page
 * that deliberately supports right-to-left languages and therefore cannot treat
 * direction marks as noise; a newline or a C0 control breaks the sentence apart.
 * Either would let a forwarded link change what an agency's page appears to say.
 *
 * Cleaned BEFORE the tag is matched, not merely before it is shown, and that
 * order is the point: `es` with an invisible override stuck to it would
 * otherwise fail to match a language this portal does carry and then be quoted
 * back as unavailable — a false sentence about the agency's own coverage.
 *
 * `\p{C}` is every control, format, surrogate, private-use and unassigned code
 * point. Iterating by code point rather than by UTF-16 unit also stops the
 * length cap from cutting a character in half. Nothing else is restricted: a
 * resident may have been sent a link naming a language in its own script, and
 * an ASCII-only filter would silently turn that into no disclosure at all.
 */
function sanitizeRequestedTag(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;

  const cleaned = Array.from(
    // Whitespace FIRST, and the order is not cosmetic: a newline is itself a
    // control character, so deleting controls before collapsing whitespace glues
    // the words on either side of it together and reports back a "language" the
    // resident never sent.
    raw.replace(/\s+/g, " ")
  )
    .filter((character) => !/^\p{C}$/u.test(character))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return null;
  return parsePortalLanguageTag(cleaned) ? cleaned : Array.from(cleaned).slice(0, 40).join("");
}

/** Where the answer came from. Carried so a surface can explain itself. */
export type PortalLocaleSource = "url" | "accept_language" | "default";

export type ResolvedPortalLocale = {
  locale: PortalLocale;
  direction: PortalTextDirection;
  /** Actual catalog output tag; never relabels it as the requested variant. */
  bcp47: string;
  outputScript: string;
  requestedBcp47: string | null;
  /** Original URL choice or first header preference, preserved when forwarding. */
  requestedTag: string | null;
  /** Full compatible URL/header range that selected the catalog, or the default. */
  selectedTag: string;
  fallbackReason: "script_incompatible" | "unsupported" | null;
  nativeName: string;
  englishName: string;
  source: PortalLocaleSource;
  unsupportedRequest: string | null;
};

/** A supported URL choice wins. An unavailable first
 * header preference is retained and disclosed while lookup tries later ranges.
 * RFC 4647 section 3.4 permits a declared application default after no match.
 */
export function resolvePortalLocale(input: {
  requested?: string | null;
  acceptLanguage?: string | null;
}): ResolvedPortalLocale {
  const urlTag = sanitizeRequestedTag(input.requested);
  const headerTag = preferredHeaderTag(input.acceptLanguage);
  const raw = urlTag ?? headerTag;
  const parsed = parsePortalLanguageTag(raw);
  const matched = parsed ? catalogForTag(parsed) : null;
  const languageLocale = parsed && (isPortalLocale(parsed.language) ? parsed.language : PORTAL_LOCALE_ALIASES[parsed.language]);
  // Check each weighted range in full. A separately stated zh-CN can select
  // Hans after zh-TW fails; stripping zh-TW to zh cannot. Forwarding the first
  // request into ?lang= uses the same lookup and does not ban a storage locale.
  const selectedHeaderTag = preferredHeaderTag(input.acceptLanguage, true);
  const secondary = normalizePortalLocaleTag(selectedHeaderTag);
  const locale = matched ?? secondary ?? PORTAL_DEFAULT_LOCALE;
  return {
    locale,
    direction: PORTAL_LOCALE_DIRECTION[locale],
    bcp47: PORTAL_CATALOG_OUTPUT[locale].tag,
    outputScript: PORTAL_CATALOG_OUTPUT[locale].script,
    requestedBcp47: parsed?.tag ?? null,
    requestedTag: raw,
    selectedTag: (matched ? parsed?.tag : parsePortalLanguageTag(selectedHeaderTag)?.tag) ?? PORTAL_DEFAULT_LOCALE,
    nativeName: TRANSLATION_LANGUAGE_NATIVE_LABELS[locale],
    englishName: TRANSLATION_LANGUAGE_LABELS[locale],
    source: matched && urlTag ? "url" : secondary ? "accept_language" : "default",
    fallbackReason: raw && !matched ? languageLocale && !parsed?.variants.length ? "script_incompatible" : "unsupported" : null,
    unsupportedRequest: raw && !matched ? raw : null,
  };
}

/**
 * A URL that keeps everything about the current page except the language.
 *
 * One implementation because the picker, a "read this in English" escape hatch,
 * and any share affordance must all produce the SAME link — a picker whose
 * links quietly dropped the campaign's other query parameters would send a
 * resident somewhere subtly different from where they were.
 */
export function portalLocaleHref(
  pathname: string,
  currentSearch: URLSearchParams | string | null | undefined,
  locale: string
): string {
  const params = new URLSearchParams(
    typeof currentSearch === "string" ? currentSearch : currentSearch ? currentSearch.toString() : ""
  );
  params.set(PORTAL_LOCALE_QUERY_PARAM, locale);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}
