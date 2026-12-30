"use client";

import { usePortalReady } from "./use-portal-ready";
import { closedAnswer, PORTAL_PHOTO_BYTES, uploadPortalPhoto, type ClosedAnswer } from "@/lib/engagement/portal-photo";

import { readTypedAmount } from "@/lib/money/typed-amount";
import { PortalPriorReceipt, type PriorReceipt, PortalRecoveryCopy, receiptText, SaveReceipt } from "./portal-recovery-copy";
import { deleteSiteDraft, hasErasedAnswer, UnsentInBrowser, UnsentSurvey, WordsNotSent } from "./portal-not-sent";
import { useEffect, useId, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { flushSync } from "react-dom";
import { CheckCircle2, History, Loader2, Save, Send, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { readStoredEngagementGeometry, type EngagementGeometry } from "@/lib/engagement/geometry";
import {
  SURVEY_REQUEST_MAX_BYTES,
  SURVEY_DRAFT_RETENTION_DAYS,
  SURVEY_QUESTION_TYPES,
  budgetConfigSchema,
  fileUploadConfigSchema,
  freeTextConfigSchema,
  likertConfigSchema,
  mapPointConfigSchema,
  multipleChoiceConfigSchema,
  rankingConfigSchema,
  ratingConfigSchema,
  readSurveyVisibilityCondition,
  resolveSurveyVisibility,
  singleChoiceConfigSchema,
  type SurveyQuestionType,
} from "@/lib/engagement/survey";
import {
  PORTAL_LOCALE_DIRECTION,
  type PortalLocale,
  type PortalTextDirection,
} from "@/lib/engagement/portal-i18n/locales";
import {
  createPortalTranslator,
  type PortalMessageBundle,
  type PortalTranslator,
} from "@/lib/engagement/portal-i18n/translator";
import type { PortalText } from "@/lib/engagement/portal-i18n/operator-text";
import { portalSourceFingerprint } from "@/lib/engagement/portal-i18n/catalog-sources";
import { replaceHeld, surveyAnswersKey, surveyDraftTokenKey, surveyRequestKey, type HeldText } from "@/lib/engagement/held-text";
import { OUTSIDE_CAMPAIGN_AREA_REASON } from "@/lib/engagement/geofence";
/**
 * NOTE FOR ANYONE ADDING AN IMPORT HERE: `messages.ts` must never be one, not
 * even a type-only one that a later edit could turn into a value import. It
 * holds every locale's catalog, so importing it into this client component would
 * ship every language to one resident's phone to render one — the exact
 * thing `translator.ts` was split out to prevent. The message KEYS this file
 * names are typed through `portalMessageView`, which is generic over them, so
 * placeholder interpolation stays a build error with no catalog in reach.
 */
import {
  portalMessageView,
  portalTextBadge,
  portalTextDisclosureView,
  portalTextIsFallback,
  portalTextLang,
  type PortalDisclosureView,
} from "@/lib/engagement/portal-i18n/provenance";
import { formatPortalDate, formatPortalMegabytes, formatPortalNumber } from "@/lib/engagement/portal-i18n/format";
import { GEOMETRY_PICKER_CAN_DRAW, GeometryPickerMap, type EngagementDrawMode } from "./geometry-picker-map";
import { buildGeometryPickerWords } from "@/lib/engagement/portal-i18n/drawing-map-words";

// ── Serializable participant-facing question shape (options folded in) ────────

/**
 * One answer option as a participant reads it.
 *
 * `label` is the SOURCE string and `labelText` is the one to render. Both are
 * required, and `labelText` is not optional, because an option label is as
 * participant-facing as the prompt above it: a Spanish survey whose answers are
 * listed in English cannot be answered, and an option a machine translated is an
 * option the agency did not word.
 */
export type PortalSurveyOption = {
  id: string;
  label: string;
  value: string | null;
  labelText: PortalText;
};

export type PortalSurveyQuestion = {
  id: string;
  questionType: SurveyQuestionType;
  prompt: string;
  helpText: string | null;
  required: boolean;
  config: unknown; // raw config_json — re-parsed defensively per widget
  /**
   * For a `map_point` question, the sentence saying where its map opens and
   * why — resolved server-side by `resolveMapPointQuestionView`, which is also
   * what filled in `config.center`/`config.zoom`. Null for every other question
   * type, and for a `map_point` question an operator framed themselves (nothing
   * was inherited, so there is no assumption to disclose).
   *
   * REQUIRED, and required on every question rather than only the one type that
   * can have it, because the defect it closes was a survey tab that opened on
   * the continental United States in silence while the portal map beside it said
   * so out loud. An optional field is one a caller forgets and nothing catches.
   *
   * KNOWN LIMIT: this sentence is composed in ENGLISH by
   * `describePortalFraming` in src/lib/engagement/public-portal-data.ts, so it
   * is English on every locale. It is rendered here marked `lang="en"` and
   * counted as untranslated rather than passed off as the page's language.
   */
  mapFramingNote: string | null;
  /**
   * THE PROMPT AS A PARTICIPANT READS IT, WITH ITS PROVENANCE.
   *
   * A survey question a resident MISUNDERSTANDS produces a wrong answer that
   * enters the planning record and gets counted, which is worse than no answer
   * at all. So the prompt does not arrive as a bare string: it arrives with the
   * language it is actually in and with whether a person at the agency wrote
   * those words or a model did. `prompt` above stays the SOURCE string and is
   * deliberately not what this component renders.
   *
   * REQUIRED rather than optional, for the reason `mapFramingNote` is: this repo
   * keeps shipping finished capabilities that no caller reaches, and the cheapest
   * guard against a translated prompt nobody passed is a build error. Every
   * producer already has it — `loadPublicPortalBundle` resolves it through
   * `resolveOperatorText`, whose answer is never absent (an untranslated string
   * is one of its states, not a null).
   */
  promptText: PortalText;
  /** The help text, resolved the same way. Null when the question has none. */
  helpTextText: PortalText | null;
  options: PortalSurveyOption[];
};

const SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/20";

// Sentinel option_id used when a single/multiple-choice "Other" free-text is
// chosen. The submit route drops it (storing only other_text) so it is never
// tallied as a real option — see validateSurveyAnswer's single_choice branch.
const OTHER_SENTINEL = "__other__";

// GeoJSON geometry type → GeometryPickerMap draw mode.
const GEO_TYPE_TO_MODE: Record<"Point" | "LineString" | "Polygon", EngagementDrawMode> = {
  Point: "point",
  LineString: "line",
  Polygon: "area",
};

/**
 * The language OpenPlan's own copy is WRITTEN IN.
 *
 * Not a jurisdiction assumption and not the participant's language — a fact
 * about the strings below. `messages.ts` derives every key from
 * `EN_PORTAL_MESSAGES` and falls back to it, so English is structurally the
 * source language of this product's participant copy. It is named here because
 * two different things depend on knowing it: the `lang` attribute on a run of
 * English inside a page that is not English, and the decision to disclose that
 * such runs exist.
 */
const PENDING_COPY_LOCALE: PortalLocale = "en";

/**
 * A run of text in a NAMED language, wherever that differs from the page's.
 *
 * The `lang` attribute is the load-bearing part, not the wrapper: it is what a
 * screen reader uses to pick a voice, and an English sentence pronounced with
 * Farsi phonology is close to unintelligible. `dir` travels with it so an
 * English run inside an Arabic page is laid out left-to-right where it sits,
 * with its punctuation on the end a reader of THAT run expects.
 *
 * Applied UNCONDITIONALLY, including when the run is in the page's own language.
 * A conditional here is a condition somebody forgets, and the redundant
 * attribute costs nothing — the same reasoning `OperatorText` below states for
 * operator content.
 *
 * A KNOWN LIMIT of this approach: a string that is an ATTRIBUTE rather than a
 * text node — a `placeholder`, an `aria-label` — has no element of its own to
 * mark, and marking the input itself would mislabel the participant's own typed
 * value. Those are covered by the form-level disclosure instead. An `<option>`
 * cannot hold a `<span>` either, but it CAN take `lang` directly, so those are
 * marked on the element rather than left to the page.
 */
function Localized({
  lang,
  dir,
  className,
  children,
}: {
  lang: PortalLocale;
  dir: PortalTextDirection;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span lang={lang} dir={dir} className={className}>
      {children}
    </span>
  );
}

/** Map notes and question type labels are still in English. */
function PendingCopy({ children }: { children: ReactNode }) {
  return (
    <Localized lang={PENDING_COPY_LOCALE} dir={PORTAL_LOCALE_DIRECTION[PENDING_COPY_LOCALE]}>
      {children}
    </Localized>
  );
}

/** Validation errors sent by the server are in English. */
function englishSentence(text: string): PortalDisclosureView {
  return {
    sentence: text,
    lang: PENDING_COPY_LOCALE,
    dir: PORTAL_LOCALE_DIRECTION[PENDING_COPY_LOCALE],
  };
}

/**
 * ONE STRING OF PARTICIPANT-FACING COPY, CARRYING THE LANGUAGE IT CAME OUT IN.
 *
 * WHY IT IS NEEDED. `translator.t()` returns a plain string whether the catalog
 * had the participant's language or fell back to English, and every locale except
 * Spanish has no catalog at all — so on a Farsi portal EVERY sentence this form
 * renders is English while the form element around it says `lang="fa"`. Rendering
 * them bare was sanctioned by `translator.ts` ("mark each fallback, or rely on
 * the page-level disclosure"), and this form takes the first half of that choice,
 * because the page-level half alone leaves a screen reader pronouncing English
 * with Farsi phonology and leaves an English sentence laid out from the wrong
 * edge of a right-to-left page.
 *
 * WHY IT IS `provenance.ts`'s TYPE AND NOT A LOCAL ONE. `portalMessageView` is
 * already the module's answer to this exact question, and its own doc says so:
 * "anything that puts one of this catalog's strings on screen inside a page of
 * another language should get its lang and direction from here rather than
 * assume the page's". The portal, the close-the-loop list and the language
 * picker all consume it. A fourth surface with its own `{ text, lang }` would be
 * a second statement of one idea, and — because it would re-derive `dir` from
 * the locale itself — a second place for the two to drift apart. `locales.ts`
 * warns about precisely that: "a component that re-derives is a component that
 * can be forgotten."
 *
 * The shape is deliberately the SAME one a server-authored message arrives in,
 * so the two travel through one renderer: the survey submit route answers in
 * English literals, and an English validation message inside a Spanish form is
 * the same lie as an untranslated prompt.
 */
function Copy({ of, className }: { of: PortalDisclosureView; className?: string }) {
  return (
    <Localized lang={of.lang} dir={of.dir} className={className}>
      {of.sentence}
    </Localized>
  );
}

/**
 * One operator-authored string, rendered with the two things it must never be
 * rendered without: the language it is ACTUALLY in, and — via
 * `ProvenanceBadge` beside it — the label saying who wrote it.
 *
 * `lang` and `dir` are set unconditionally, including when the text is in the
 * page's own language, because a conditional here is a condition somebody
 * forgets. Setting them redundantly costs nothing; omitting them once publishes
 * an untranslated English prompt as though the agency wrote it in Spanish.
 *
 * BUT `dir` IS ONLY CLAIMED FROM A RECORDED LANGUAGE. `PortalText.textLocaleStated`
 * is false when `textLocale` is a PRESUMPTION rather than a record — the campaign
 * never said what language it was written in — and that is not an edge case: until
 * 20260729000004 is applied there is no `default_content_locale` column to state
 * it in, so EVERY operator string in the product is currently in that state.
 * Turning that presumption into `dir="ltr"` lays an Arabic-authored prompt out
 * left-to-right with its punctuation on the wrong side, which is the exact defect
 * `dir` exists to prevent. `dir="auto"` claims nothing: the browser reads the
 * first strong directional character of the string itself, which is the only
 * fact anybody actually has here.
 *
 * The `lang` half of the same problem is NOT fixed locally on purpose.
 * `portalTextLang` asserts `textLocale` as a fact even when it is presumed —
 * the very claim `portalTextDisclosure` refuses to make for the same value — and
 * three other surfaces call it. Diverging here would make four renderers
 * disagree four ways; it belongs in `provenance.ts`, once.
 */
function OperatorText({ text, className }: { text: PortalText; className?: string }) {
  return (
    <span
      lang={portalTextLang(text)}
      dir={text.textLocaleStated ? PORTAL_LOCALE_DIRECTION[text.textLocale] : "auto"}
      className={className}
    >
      {text.text}
    </span>
  );
}

/**
 * The short label on a string the agency did not write in this language.
 *
 * Renders NOTHING for operator-authored text, which is `portalTextBadge`'s
 * contract and the whole reason a badge means something: a caveat on every
 * string is a caveat residents learn to skip.
 *
 * THE BADGE'S OWN LANGUAGE IS INFERRED FROM ITS DISCLOSURE, and the inference is
 * named here rather than hidden. `portalTextBadge` returns a bare string, so
 * this component cannot ask which catalog key produced it — but the badge and
 * the disclosure sentence for one `PortalText` always come from the same
 * provenance branch (both are null for `operator` and non-null for the other
 * three), so they sit in the same section of the same catalog and fall back
 * together. The one case that would defeat it is a catalog that translates
 * `provenance.machine.label` but not `provenance.machine.caveat`. The honest fix
 * is a `portalTextBadgeView` in `provenance.ts` alongside the disclosure one;
 * that module is owned elsewhere, so it is reported rather than edited here.
 */
function ProvenanceBadge({ text, translator }: { text: PortalText; translator: PortalTranslator }) {
  const label = portalTextBadge(text, translator);
  if (!label) return null;

  const disclosure = portalTextDisclosureView(text, translator);

  return (
    <Localized
      lang={disclosure?.lang ?? translator.locale}
      dir={disclosure?.dir ?? translator.direction}
      className={cn(
        "ms-2 inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 align-middle",
        "text-label font-medium normal-case tracking-wide",
        "border-amber-400/60 bg-amber-50 text-amber-900",
        "dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
      )}
    >
      {label}
    </Localized>
  );
}

/**
 * Operator-authored strings that live INSIDE `config_json` — a Likert scale's
 * point labels and a map question's guidance paragraph.
 *
 * They have NO translation record: `engagement_content_translations` is keyed by
 * (entity, id, field) over columns, and these are values inside a JSON blob, so
 * `loadPublicPortalBundle` cannot resolve them and no `PortalText` exists for
 * them. That is a real gap in the seam, not a gap in this component, and it is
 * in the handoff.
 *
 * Read by field NAME rather than by re-parsing each type's schema, deliberately:
 * this is one question — "does the operator have prose in here that nobody
 * translated" — and answering it through nine schemas would put the answer in
 * nine places. The two names are `likertConfigSchema.labels` and
 * `mapPointConfigSchema.guidance`; a third such field must be added here too,
 * and the test named for that keeps it honest.
 */
function configAuthoredText(question: PortalSurveyQuestion): string[] {
  const raw = (question.config ?? {}) as { labels?: unknown; guidance?: unknown };
  const found: string[] = [];

  if (Array.isArray(raw.labels)) {
    for (const label of raw.labels) {
      if (typeof label === "string" && label.trim().length > 0) found.push(label);
    }
  }
  if (typeof raw.guidance === "string" && raw.guidance.trim().length > 0) found.push(raw.guidance);

  return found;
}

/**
 * EVERY DISCLOSURE THIS QUESTION OWES ITS PARTICIPANT, deduplicated, in the
 * participant's language.
 *
 * Assembled per QUESTION rather than per string because a resident answers a
 * question, not a string: a prompt an agency wrote whose options a machine
 * translated is a question whose answer may not mean what the resident thought.
 * Deduplicated because the common case is one caveat that applies to all of it,
 * and repeating the same sentence under every option teaches people to stop
 * reading it.
 *
 * THE CONFIG-TEXT BRANCH, and its known imprecision. Strings inside
 * `config_json` (see `configAuthoredText`) can never be translated today, so
 * when the rest of the question IS translated they are the only untranslated
 * part and nothing else would say so. `provenance.untranslated.unknownSource`
 * is the right sentence: it states that the team has not published this in the
 * participant's language and claims nothing about which language it is in —
 * which is all anyone knows, since `PortalText` cannot distinguish "this string
 * is the campaign's own language" from "this string is a translation into the
 * requested language" (both arrive as `operator` + `textLocale === requested`).
 * The cost of that ambiguity is a needless caveat on a campaign authored in the
 * participant's language; the cost of the opposite choice is silence about
 * untranslated scale labels. The safe direction is to over-disclose.
 */
function questionDisclosures(question: PortalSurveyQuestion, translator: PortalTranslator): PortalDisclosureView[] {
  const texts: PortalText[] = [
    question.promptText,
    ...(question.helpTextText ? [question.helpTextText] : []),
    ...question.options.map((option) => option.labelText),
  ];

  // Keyed by sentence so the dedup is by what a resident READS. Each sentence
  // keeps the language it came out in, because a disclosure a screen reader
  // cannot pronounce is a disclosure that was not made.
  const sentences = new Map<string, PortalDisclosureView>();
  const remember = (view: PortalDisclosureView) => {
    if (!sentences.has(view.sentence)) sentences.set(view.sentence, view);
  };

  for (const text of texts) {
    const view = portalTextDisclosureView(text, translator);
    if (view && (text.provenance !== "untranslated" || translator.locale === "en")) remember(view);
  }

  const hasConfigText = configAuthoredText(question).length > 0;
  const promptAlreadyDiscloses = portalTextIsFallback(question.promptText);
  if (translator.locale === "en" && hasConfigText && !promptAlreadyDiscloses && question.promptText.textLocaleStated) {
    remember(
      portalMessageView(translator, "provenance.untranslated.unknownSource", { language: translator.nativeName })
    );
  }

  return [...sentences.values()];
}

/** The badge for the question as a whole: the prompt's, or the first one any of its other strings carries. */
function questionBadgeText(question: PortalSurveyQuestion, translator: PortalTranslator): PortalText | null {
  if (portalTextBadge(question.promptText, translator)) return question.promptText;

  const rest: PortalText[] = [
    ...(question.helpTextText ? [question.helpTextText] : []),
    ...question.options.map((option) => option.labelText),
  ];
  return rest.find((text) => portalTextBadge(text, translator) !== null) ?? null;
}

/**
 * A saved answer as a plain record, or null.
 *
 * A draft's stored answers are read back from jsonb, so nothing here may assume
 * a shape: a widget seeded from a corrupt blob must render empty rather than
 * throw on a public form.
 */
function asAnswerRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** The `{ value }` shared by the two scale widgets. */
function savedNumber(value: unknown): number | null {
  const saved = asAnswerRecord(value)?.value;
  return typeof saved === "number" && Number.isFinite(saved) ? saved : null;
}

function cfgOf<T>(schema: { safeParse: (v: unknown) => { success: boolean; data?: T } }, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (parsed.success && parsed.data !== undefined) return parsed.data;
  const withDefaults = schema.safeParse({});
  return (withDefaults.success ? withDefaults.data : ({} as T)) as T;
}

type WidgetProps<T = unknown> = {
  question: PortalSurveyQuestion;
  /**
   * THE ANSWER THIS PARTICIPANT ALREADY GAVE, when they are resuming a saved
   * response.
   *
   * Every widget holds its own local state, so a restored answer that only
   * reached the FORM's answer map would show a blank widget over a form that
   * believes it is answered — and the participant would submit a value they
   * cannot see. Seeding is therefore per widget, from the canonical
   * `answer_json` shape the draft stored, which is the same shape the widget
   * emits. Undefined on a fresh form, which is the ordinary case.
   */
  initialAnswer?: unknown;
  /**
   * The participant's language, as a lookup. Passed EXPLICITLY to every widget
   * rather than read from a context, because a widget that can render without
   * one is a widget that will: the type is what guarantees no answer option in
   * this form can be added in English by accident.
   */
  translator: PortalTranslator;
  onChange: (answer: T | undefined, budgetLine?: string) => void;
};

/** A hint above a widget — the same shape for every question type. */
function WidgetHint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

// ── single_choice ─────────────────────────────────────────────────────────────
function SingleChoiceWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{ allow_other?: boolean }>(singleChoiceConfigSchema, question.config);
  const saved = asAnswerRecord(initialAnswer);
  const savedOther = typeof saved?.other_text === "string" ? saved.other_text : "";
  const [selection, setSelection] = useState<string>(
    typeof saved?.option_id === "string" ? saved.option_id : savedOther ? OTHER_SENTINEL : ""
  );
  const [otherText, setOtherText] = useState(savedOther);
  const otherInputId = useId();

  function emit(nextSelection: string, nextOther: string) {
    if (!nextSelection) return onChange(undefined);
    if (nextSelection === OTHER_SENTINEL) {
      return onChange(nextOther.trim() ? { option_id: OTHER_SENTINEL, other_text: nextOther } : undefined);
    }
    onChange({ option_id: nextSelection });
  }

  return (
    <div className="space-y-2">
      <WidgetHint>
        <Copy of={portalMessageView(translator, "survey.selectOne")} />
      </WidgetHint>
      {question.options.map((option) => (
        <label key={option.id} className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
          <input
            type="radio"
            name={question.id}
            className="h-4 w-4"
            checked={selection === option.id}
            onChange={() => {
              setSelection(option.id);
              emit(option.id, otherText);
            }}
          />
          <OperatorText text={option.labelText} />
        </label>
      ))}
      {cfg.allow_other ? (
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
            <input
              type="radio"
              name={question.id}
              className="h-4 w-4"
              checked={selection === OTHER_SENTINEL}
              onChange={() => {
                setSelection(OTHER_SENTINEL);
                emit(OTHER_SENTINEL, otherText);
              }}
            />
            <Copy of={portalMessageView(translator, "survey.other")} />
          </label>
          {selection === OTHER_SENTINEL ? (
            <>
              <label htmlFor={otherInputId} className="sr-only">
                <Copy of={portalMessageView(translator, "survey.otherAnswerLabel")} />
              </label>
              <Input
                id={otherInputId}
                value={otherText}
                placeholder={translator.t("survey.otherPlaceholder")}
                maxLength={500}
                onChange={(event) => {
                  setOtherText(event.target.value);
                  emit(OTHER_SENTINEL, event.target.value);
                }}
              />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── multiple_choice ───────────────────────────────────────────────────────────
function MultipleChoiceWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{ allow_other?: boolean; min_select?: number; max_select?: number }>(
    multipleChoiceConfigSchema,
    question.config
  );
  const saved = asAnswerRecord(initialAnswer);
  const savedOther = typeof saved?.other_text === "string" ? saved.other_text : "";
  const [selected, setSelected] = useState<Set<string>>(
    new Set(Array.isArray(saved?.option_ids) ? (saved.option_ids as unknown[]).filter((id): id is string => typeof id === "string") : [])
  );
  const [otherChecked, setOtherChecked] = useState(savedOther.length > 0);
  const [otherText, setOtherText] = useState(savedOther);
  const otherInputId = useId();

  function emit(nextSelected: Set<string>, nextOtherChecked: boolean, nextOther: string) {
    const optionIds = [...nextSelected];
    const other = nextOtherChecked && nextOther.trim() ? nextOther : "";
    if (optionIds.length === 0 && !other) return onChange(undefined);
    onChange(other ? { option_ids: optionIds, other_text: other } : { option_ids: optionIds });
  }

  // The counts are formatted for the participant's locale, not stringified:
  // several of the languages here write digits differently (Arabic and Farsi
  // among them), and a limit a resident cannot read is a limit the server will
  // enforce anyway.
  const min = cfg.min_select !== undefined ? formatPortalNumber(cfg.min_select, translator.bcp47) : null;
  const max = cfg.max_select !== undefined ? formatPortalNumber(cfg.max_select, translator.bcp47) : null;
  const countHint =
    min && max
      ? portalMessageView(translator, "survey.selectBetween", { min, max })
      : min
        ? portalMessageView(translator, "survey.selectAtLeast", { count: min })
        : max
          ? portalMessageView(translator, "survey.selectAtMost", { count: max })
          : null;

  return (
    <div className="space-y-2">
      <WidgetHint>
        <Copy of={portalMessageView(translator, "survey.selectMany")} />
      </WidgetHint>
      {countHint ? (
        <WidgetHint>
          <Copy of={countHint} />
        </WidgetHint>
      ) : null}
      {question.options.map((option) => (
        <label key={option.id} className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
          <input
            type="checkbox"
            className="h-4 w-4"
            checked={selected.has(option.id)}
            onChange={(event) => {
              const next = new Set(selected);
              if (event.target.checked) next.add(option.id);
              else next.delete(option.id);
              setSelected(next);
              emit(next, otherChecked, otherText);
            }}
          />
          <OperatorText text={option.labelText} />
        </label>
      ))}
      {cfg.allow_other ? (
        <div className="space-y-2">
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={otherChecked}
              onChange={(event) => {
                setOtherChecked(event.target.checked);
                emit(selected, event.target.checked, otherText);
              }}
            />
            <Copy of={portalMessageView(translator, "survey.other")} />
          </label>
          {otherChecked ? (
            <>
              <label htmlFor={otherInputId} className="sr-only">
                <Copy of={portalMessageView(translator, "survey.otherAnswerLabel")} />
              </label>
              <Input
                id={otherInputId}
                value={otherText}
                placeholder={translator.t("survey.otherPlaceholder")}
                maxLength={500}
                onChange={(event) => {
                  setOtherText(event.target.value);
                  emit(selected, otherChecked, event.target.value);
                }}
              />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// ── likert ────────────────────────────────────────────────────────────────────
function LikertWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{ scale: 5 | 7; labels?: string[] }>(likertConfigSchema, question.config);
  const [value, setValue] = useState<number | null>(savedNumber(initialAnswer));
  const points = Array.from({ length: cfg.scale }, (_, i) => i + 1);

  return (
    <div className="flex flex-wrap gap-2">
      {points.map((point) => {
        const label = cfg.labels?.[point - 1];
        const active = value === point;
        return (
          <button
            key={point}
            type="button"
            aria-pressed={active}
            onClick={() => {
              setValue(point);
              onChange({ value: point });
            }}
            className={cn(
              "flex min-h-11 min-w-[3.25rem] flex-col items-center justify-center gap-0.5 rounded-lg border px-3 py-2 text-sm font-semibold transition",
              active
                ? "border-[color:var(--pine)] bg-[color:var(--pine)]/10 text-foreground"
                : "border-border text-muted-foreground hover:border-[color:var(--pine)] hover:text-foreground"
            )}
          >
            <span>{formatPortalNumber(point, translator.bcp47)}</span>
            {/*
              A scale label is operator prose with no translation record (see
              `configAuthoredText`), so no `lang` is claimed for it: nobody
              recorded which language it is in, and asserting the page's would be
              a claim this component is not entitled to make. The question-level
              disclosure says it is not published in the participant's language.

              `dir="auto"` for the same reason the direction is not claimed in
              `OperatorText` either: an unrecorded language cannot yield a
              direction, and inheriting the page's would lay an Arabic scale
              label out left-to-right on a Spanish page. The browser reading the
              string's own first strong character is the only available fact.
            */}
            {label ? (
              <span dir="auto" className="max-w-[7rem] text-center text-label font-medium leading-tight">
                {label}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ── rating ──────────────────────────────────────────────────────────────────
function RatingWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{ max: number; allow_half?: boolean; icon?: "star" | "number" }>(ratingConfigSchema, question.config);
  const [value, setValue] = useState<number | null>(savedNumber(initialAnswer));

  const maxLabel = formatPortalNumber(cfg.max, translator.bcp47);
  const scaleLabel = (step: number) =>
    portalMessageView(translator, "survey.ratingValue", { value: formatPortalNumber(step, translator.bcp47), max: maxLabel });
  const notRated = portalMessageView(translator, "survey.notRated");

  // Half-steps or a numeric icon render as a plain value picker (a star strip
  // cannot express half selections accessibly). Values start at 1 — the server
  // rejects any rating < 1 (VALUE_OUT_OF_RANGE), so 0.5 must never be offered.
  if (cfg.allow_half || cfg.icon === "number") {
    const steps: number[] = [];
    for (let v = 1; v <= cfg.max; v += cfg.allow_half ? 0.5 : 1) steps.push(v);
    return (
      <select
        className={SELECT_CLASS}
        aria-label={question.promptText.text}
        value={value === null ? "" : String(value)}
        onChange={(event) => {
          const next = event.target.value === "" ? null : Number(event.target.value);
          setValue(next);
          onChange(next === null ? undefined : { value: next });
        }}
      >
        {/*
          The VALUES stay raw — `Number(event.target.value)` parses them and the
          server validates them, so a localized numeral here would break the
          answer. Only what a resident READS is localized.
        */}
        <option value="" lang={notRated.lang} dir={notRated.dir}>{notRated.sentence}</option>
        {steps.map((step) => {
          const label = scaleLabel(step);
          return <option key={step} value={step} lang={label.lang} dir={label.dir}>{label.sentence}</option>;
        })}
      </select>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      {Array.from({ length: cfg.max }, (_, i) => i + 1).map((star) => {
        const active = value !== null && star <= value;
        return (
          <button
            key={star}
            type="button"
            aria-label={scaleLabel(star).sentence}
            lang={scaleLabel(star).lang}
            aria-pressed={active}
            onClick={() => {
              const next = value === star ? null : star;
              setValue(next);
              onChange(next === null ? undefined : { value: next });
            }}
            className="rounded p-1 text-muted-foreground transition hover:text-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <Star className={cn("h-6 w-6", active ? "fill-amber-400 text-amber-400" : "")} />
          </button>
        );
      })}
      {value !== null ? (
        <span className="ms-2 text-sm text-muted-foreground">
          <Copy of={scaleLabel(value)} />
        </span>
      ) : null}
    </div>
  );
}

// ── ranking ──────────────────────────────────────────────────────────────────
function RankingWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{ max_ranked?: number; require_full: boolean }>(rankingConfigSchema, question.config);
  const [ranks, setRanks] = useState<Record<string, number>>(() => {
    const saved = asAnswerRecord(initialAnswer)?.ranking;
    if (!Array.isArray(saved)) return {};
    const restored: Record<string, number> = {};
    saved.forEach((optionId, index) => {
      if (typeof optionId === "string") restored[optionId] = index + 1;
    });
    return restored;
  });
  const rankCap = cfg.max_ranked ?? question.options.length;
  const maxRank = Math.min(rankCap, question.options.length);

  function emit(nextRanks: Record<string, number>) {
    const ordered = question.options
      .filter((option) => nextRanks[option.id] !== undefined && nextRanks[option.id] > 0)
      .sort((left, right) => nextRanks[left.id] - nextRanks[right.id])
      .map((option) => option.id);
    onChange(ordered.length ? { ranking: ordered } : undefined);
  }

  return (
    <div className="space-y-2">
      <WidgetHint>
        <Copy of={portalMessageView(translator, "survey.rankHint")} />
      </WidgetHint>
      <WidgetHint>
        <Copy of={cfg.require_full
          ? portalMessageView(translator, "survey.rankEvery")
          : rankCap === 1
            ? portalMessageView(translator, "survey.rankOne")
            : portalMessageView(translator, "survey.rankUpTo", { count: formatPortalNumber(rankCap, translator.bcp47) })} />
      </WidgetHint>
      {question.options.map((option) => {
        const current = ranks[option.id];
        // Ranks already taken by OTHER options are hidden so two options can
        // never share a position — a tie would otherwise be emitted as a false
        // strict order (stable-sort tiebreak) and pass server validation.
        const takenByOthers = new Set(
          question.options
            .filter((other) => other.id !== option.id)
            .map((other) => ranks[other.id])
            .filter((rank): rank is number => rank !== undefined)
        );
        return (
          <div key={option.id} className="flex items-center justify-between gap-3">
            <OperatorText text={option.labelText} className="text-sm text-foreground" />
            <select
              aria-label={option.labelText.text}
              className="h-9 w-28 rounded-lg border border-input bg-background px-2.5 text-sm shadow-xs outline-none focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/20"
              value={current ? String(current) : ""}
              onChange={(event) => {
                const next = { ...ranks };
                if (event.target.value === "") delete next[option.id];
                else next[option.id] = Number(event.target.value);
                setRanks(next);
                emit(next);
              }}
            >
              <option value="">—</option>
              {Array.from({ length: maxRank }, (_, i) => i + 1)
                .filter((rank) => rank === current || !takenByOthers.has(rank))
                .map((rank) => (
                  // Raw value, localized label — same rule as the rating picker.
                  <option key={rank} value={rank}>
                    {formatPortalNumber(rank, translator.bcp47)}
                  </option>
                ))}
            </select>
          </div>
        );
      })}
    </div>
  );
}

// ── map_point ────────────────────────────────────────────────────────────────
function MapPointWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{
    geometry_types: ("Point" | "LineString" | "Polygon")[];
    guidance?: string;
    center?: [number, number];
    zoom?: number;
  }>(mapPointConfigSchema, question.config);
  const saved = asAnswerRecord(initialAnswer);
  const [geometry, setGeometry] = useState(() => readStoredEngagementGeometry(saved?.geometry));
  const [note, setNote] = useState(typeof saved?.note === "string" ? saved.note : "");
  const [canDraw, setCanDraw] = useState(GEOMETRY_PICKER_CAN_DRAW);
  const noteInputId = useId();
  const [redrawCount, setRedrawCount] = useState(0);
  const drawable = geometry && cfg.geometry_types.includes(geometry.type) ? geometry : null;

  const allowedModes = cfg.geometry_types.map((type) => GEO_TYPE_TO_MODE[type]);

  function emit(nextGeometry: EngagementGeometry | null, nextNote: string) {
    // A place described in words is an answer too, with or without a drawing.
    if (!nextGeometry && !nextNote.trim()) return onChange(undefined);
    onChange({ ...(nextGeometry ? { geometry: nextGeometry } : {}), ...(nextNote.trim() ? { note: nextNote } : {}) });
  }

  return (
    <div className="space-y-2">
      {canDraw ? (
        <WidgetHint>
          <Copy of={portalMessageView(translator, "survey.mapHint")} />
        </WidgetHint>
      ) : null}
      {/*
        Operator prose with no translation record — see `configAuthoredText`. No
        `lang` is claimed and `dir="auto"` is used for the reason the Likert scale
        labels use it: nobody recorded which language this paragraph is in, so its
        direction is read off the text rather than presumed from the page.
      */}
      {cfg.guidance ? (
        <WidgetHint>
          <span dir="auto">{cfg.guidance}</span>
        </WidgetHint>
      ) : null}
      {/*
        Say where this map is, on the same terms as the portal's own map one tab
        over. `cfg.center` is what the picker will actually use, so the "you are
        looking at a continent" hint is keyed off the camera that exists rather
        than off a second guess about it.

        The sentence itself is composed in English server-side, so it is marked
        as English rather than shown as though it were the page's language.
      */}
      {canDraw && question.mapFramingNote ? (
        <WidgetHint>
          <PendingCopy>{question.mapFramingNote}</PendingCopy>
          {cfg.center ? null : <> <Copy of={portalMessageView(translator, "survey.mapZoomHint")} /></>}
        </WidgetHint>
      ) : null}
      <GeometryPickerMap
        onGeometryChange={(next) => {
          setGeometry(next);
          emit(next, note);
        }}
        // A kind of shape this question no longer takes has no button to change it with.
        geometry={drawable}
        redrawCount={redrawCount}
        onAvailabilityChange={setCanDraw}
        initialMode={allowedModes[0]}
        allowedModes={allowedModes}
        initialCenter={cfg.center}
        initialZoom={cfg.zoom}
        // The picker's own English literals are not this question's copy to
        // choose; they come from the same catalog as every other string on
        // this form. See `buildGeometryPickerWords`.
        words={buildGeometryPickerWords(translator)}
        lang={translator.bcp47}
      />
      {geometry && (!canDraw || !drawable) ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm">
          <span id={`${noteInputId}-place`}><Copy of={portalMessageView(translator, "portal.locationSet")} /></span>
          <button
            type="button"
            aria-describedby={`${noteInputId}-place`}
            className="min-h-11 font-medium text-destructive underline-offset-2 hover:underline"
            onClick={() => {
              setGeometry(null);
              setRedrawCount((count) => count + 1);
              emit(null, note);
              document.getElementById(noteInputId)?.focus();
            }}
          >
            <Copy of={portalMessageView(translator, "portal.clearLocation")} />
          </button>
        </p>
      ) : null}
      <label htmlFor={noteInputId} className="block text-sm font-medium text-foreground">
        <Copy of={portalMessageView(translator, canDraw ? "survey.mapNoteLabel" : "portal.whereInWords")} />
      </label>
      <Input
        id={noteInputId}
        value={note}
        maxLength={500}
        onChange={(event) => {
          setNote(event.target.value);
          emit(geometry, event.target.value);
        }}
      />
    </div>
  );
}

// ── budget_allocation ─────────────────────────────────────────────────────────

/**
 * A budget amount in the participant's locale, in the unit the OPERATOR chose.
 *
 * `usd` and `percent` are formatted by `Intl`, which places the symbol where the
 * reader's language places it — a `$` glued to the front of a number is wrong in
 * most of the languages this portal carries and reads backwards in the
 * right-to-left ones. The currency
 * code is not a jurisdiction assumption invented here: it is the config's own
 * declared `unit`, and `budgetConfigSchema` offering only `usd` is an upstream
 * limit worth widening in survey.ts, not one this component may guess around.
 *
 * `points` returns the bare number. Its unit word has no catalog key, so it is
 * rendered separately beside the inputs as pending English rather than being
 * spliced into an otherwise-translated sentence.
 */
function formatBudgetAmount(amount: number, unit: "usd" | "points" | "percent", bcp47: string): string {
  if (unit === "usd") {
    return formatPortalNumber(amount, bcp47, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: Math.round(amount * 100) % 100 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    });
  }
  // `style: "percent"` reads a fraction, and the config states whole percents.
  if (unit === "percent") {
    return formatPortalNumber(amount / 100, bcp47, { style: "percent", maximumFractionDigits: 2 });
  }
  return formatPortalNumber(amount, bcp47);
}

/**
 * The unit mark beside a budget input, WRITTEN THE WAY THIS LANGUAGE WRITES IT.
 *
 * A literal `"$"` / `"%"` stood here, and both are wrong in some of the
 * languages this portal carries:
 * Arabic writes the percent sign as ٪, and several locales set a currency mark
 * after the number rather than before it. `Intl` already carries that data, so
 * the mark is READ OUT of a formatted zero rather than typed in — which also
 * means this component holds no currency glyph of its own. The currency CODE is
 * still the config's declared unit, never a guess about where the agency is.
 *
 * Null when there is nothing to show. `points` has no `Intl` unit, and the
 * allocation sentence above the inputs states the unit in full either way, so a
 * missing mark costs no fact.
 */
function budgetUnitSymbol(unit: "usd" | "points" | "percent", bcp47: string): string | null {
  if (unit === "points") return null;

  try {
    const parts = new Intl.NumberFormat(
      bcp47,
      unit === "usd" ? { style: "currency", currency: "USD" } : { style: "percent" }
    ).formatToParts(0);
    return parts.find((part) => part.type === "currency" || part.type === "percentSign")?.value ?? null;
  } catch {
    return null;
  }
}

function budgetLines(answer: unknown) {
  const lines = asAnswerRecord(answer)?.allocations;
  return Array.isArray(lines) ? lines.filter((line): line is { option_id: string; amount: number } =>
    typeof line?.option_id === "string" && Number.isFinite(line.amount)
  ) : [];
}

function BudgetWidget({
  question,
  translator,
  initialAnswer,
  onChange,
  refused,
}: WidgetProps & { refused: boolean }) {
  const cfg = cfgOf<{ total: number; unit: "usd" | "points" | "percent"; must_allocate_all: boolean }>(
    budgetConfigSchema,
    question.config
  );
  // Keep unfinished input over the last valid allocation. When a draft arrives,
  // untouched lines can fill in without replacing the field being edited.
  const [edits, setEdits] = useState<Record<string, string>>({});
  const restoredAmounts = useMemo<Record<string, string>>(() => {
    const restored: Record<string, string> = {};
    for (const { option_id, amount } of budgetLines(initialAnswer)) {
      restored[option_id] = cfg.unit === "usd" && !Number.isInteger(amount) ? amount.toFixed(2) : String(amount);
    }
    return restored;
  }, [initialAnswer, cfg.unit]);
  const amounts = { ...restoredAmounts, ...edits };

  const total = cfg.total ?? 0;
  function allocation(raw = "") {
    if (cfg.unit !== "usd") return Number(raw) || 0;
    const parsed = readTypedAmount(raw, "allocation");
    return parsed.ok ? parsed.value ?? 0 : Number.NaN;
  }
  const sum = question.options.reduce((carried, option) => carried + allocation(amounts[option.id]), 0);
  const remaining = total - sum;
  const amount = (value: number) => formatBudgetAmount(value, cfg.unit, translator.bcp47);
  const unitSymbol = budgetUnitSymbol(cfg.unit, translator.bcp47);

  function editLine(id: string, raw: string) {
    setEdits((previous) => ({ ...previous, [id]: raw }));
    // Keep valid changes and explicit clears even while a different line is invalid.
    if (!Number.isFinite(allocation(raw))) return;
    const nextAmounts = { ...restoredAmounts, [id]: raw };
    const allocations = question.options
      .map((option) => ({ option_id: option.id, amount: allocation(nextAmounts[option.id]) }))
      .filter((allocation) => allocation.amount > 0);
    onChange(allocations.length ? { allocations } : undefined, id);
  }

  return (
    <div className="space-y-2">
      <WidgetHint>
        <Copy of={portalMessageView(translator, cfg.must_allocate_all ? "survey.budgetAllocateAll" : "survey.budgetAllocate", { amount: amount(total) })} />
      </WidgetHint>
      {question.options.map((option) => (
        <div key={option.id} className="flex items-center justify-between gap-3">
          <OperatorText text={option.labelText} className="text-sm text-foreground" />
          <div className="flex items-center gap-1.5">
            {cfg.unit === "points" ? (
              <span className="text-xs text-muted-foreground">
                <Copy of={portalMessageView(translator, "survey.budgetUnitPoints")} />
              </span>
            ) : unitSymbol ? (
              // No `lang`: a currency or percent mark is a symbol rather than a
              // word, and this one came out of the participant's own locale data.
              <span className="text-xs text-muted-foreground">{unitSymbol}</span>
            ) : null}
            <Input
              data-budget=""
              type={cfg.unit === "usd" ? "text" : "number"}
              inputMode="decimal"
              min={0}
              aria-label={option.labelText.text}
              className="h-9 w-28"
              value={amounts[option.id] ?? ""}
              onChange={(event) => {
                if (cfg.unit === "usd") {
                  const entered = readTypedAmount(event.target.value, "allocation");
                  event.target.setCustomValidity(entered.ok ? "" : entered.message);
                }
                editLine(option.id, event.target.value);
              }}
            />
          </div>
        </div>
      ))}
      {/* A refused answer over the total already says so beside the question. */}
      {refused && remaining < 0 ? null : (
        <p className={cn("text-xs", remaining < 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
          {!Number.isFinite(sum) ? (
            <span role="alert"><Copy of={portalMessageView(translator, "survey.budgetUnreadable")} /></span>
          ) : remaining < 0 ? (
            <Copy of={portalMessageView(translator, "survey.budgetOver", { allocated: amount(sum), over: amount(-remaining), total: amount(total) })} />
          ) : (
            <>
              <Copy of={portalMessageView(translator, "survey.budgetAllocated", { allocated: amount(sum), total: amount(total) })} />{" "}
              <Copy of={portalMessageView(translator, "survey.budgetRemaining", { amount: amount(remaining) })} />
            </>
          )}
        </p>
      )}
    </div>
  );
}

// ── free_text ────────────────────────────────────────────────────────────────
function FreeTextWidget({ question, translator, initialAnswer, onChange }: WidgetProps) {
  const cfg = cfgOf<{ max_length: number; min_length?: number; multiline: boolean }>(freeTextConfigSchema, question.config);
  const savedText = asAnswerRecord(initialAnswer)?.text;
  const [text, setText] = useState(typeof savedText === "string" ? savedText : "");

  function emit(next: string) {
    onChange(next.trim() ? { text: next } : undefined);
  }

  const shared = {
    value: text,
    maxLength: cfg.max_length,
    placeholder: translator.t("survey.textPlaceholder"),
    "aria-label": question.promptText.text,
  };

  return (
    <div className="space-y-1">
      {cfg.multiline ? (
        <Textarea
          {...shared}
          rows={4}
          onChange={(event) => {
            setText(event.target.value);
            emit(event.target.value);
          }}
        />
      ) : (
        <Input
          {...shared}
          onChange={(event) => {
            setText(event.target.value);
            emit(event.target.value);
          }}
        />
      )}
      {/*
        `text-end` rather than `text-right`: on an Arabic or Farsi page the
        counter belongs on the left, which is where that page's line ends.
      */}
      <p className="text-end text-xs text-muted-foreground">
        {formatPortalNumber(text.length, translator.bcp47)}/{formatPortalNumber(cfg.max_length, translator.bcp47)}
        {cfg.min_length ? (
          <>
            {" · "}
            <Copy of={portalMessageView(translator, "survey.textMinLength", { count: formatPortalNumber(cfg.min_length, translator.bcp47) })} />
          </>
        ) : null}
      </p>
    </div>
  );
}

// ── file_upload ──────────────────────────────────────────────────────────────
type UploadedFile = { path: string; mime: string; size: number; original_name?: string };

function FileUploadWidget({
  initialAnswer,
  onUploadChange,
  question,
  translator,
  shareToken,
  onChange,
  previewMode = false,
}: WidgetProps & { shareToken: string; previewMode?: boolean; onUploadChange: (change: number) => void }) {
  const cfg = cfgOf<{ max_files: number; max_size_bytes: number; accept: string[] }>(fileUploadConfigSchema, question.config);
  // Display the same list the form submits.
  const saved = asAnswerRecord(initialAnswer)?.files;
  const files = Array.isArray(saved) ? saved.filter((file): file is UploadedFile =>
    !!file && typeof file === "object" && typeof file.path === "string" && typeof file.mime === "string" && typeof file.size === "number"
  ) : [];
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<PortalDisclosureView | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const sizeLimit = formatPortalMegabytes(Math.min(PORTAL_PHOTO_BYTES, cfg.max_size_bytes), translator.bcp47);
  const fileCount = formatPortalNumber(cfg.max_files, translator.bcp47);
  const failedUpload = question.required ? "survey.fileRetry" : "portal.photoFailed";

  function emit(next: UploadedFile[]) {
    onChange(next.length ? { files: next } : undefined);
  }

  async function handleFile(file: File | null) {
    // This is the one widget that talks to the server on selection rather than
    // on submit, so the preview guard has to reach it individually.
    if (previewMode) return;
    setUploadError(null);
    if (!file) return;
    if (files.length >= cfg.max_files) {
      setUploadError(portalMessageView(translator, "survey.fileTooMany", { count: fileCount }));
      return;
    }
    if (!cfg.accept.includes(file.type)) {
      // The catalog already says this well for the portal's photo field, and the
      // accepted types are the same three. `portalMessageView` reports whether THIS locale
      // actually carries it — an English sentence a Farsi resident is told is
      // Farsi is the same defect as an unlabelled untranslated prompt.
      setUploadError(portalMessageView(translator, "portal.photoWrongType"));
      return;
    }
    setUploading(true);
    onUploadChange(1);
    try {
      const upload = await uploadPortalPhoto(shareToken, file, {
        maxBytes: cfg.max_size_bytes, accept: cfg.accept,
      });
      // A conditional question can disappear and reopen while the request is in flight.
      if (!inputRef.current) return;
      if (!upload.ok) {
        setUploadError(upload.photoError === "tooLarge" ? portalMessageView(translator, "portal.photoTooLarge", { limit: sizeLimit })
          : upload.photoError === "unreadable" ? portalMessageView(translator, "portal.photoUnreadable")
          : upload.serverMessage ? englishSentence(upload.serverMessage) : portalMessageView(translator, failedUpload));
        return;
      }
      const next = [...files, { path: upload.path, mime: upload.mime, size: upload.size, original_name: file.name }];
      // Publish the upload before a draft reply in the same turn reads the form.
      flushSync(() => emit(next));
    } catch {
      setUploadError(portalMessageView(translator, failedUpload));
    } finally {
      setUploading(false);
      onUploadChange(-1);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function removeFile(path: string) {
    emit(files.filter((file) => file.path !== path));
  }

  return (
    <div className="space-y-2">
      {files.map((file) => (
        <div key={file.path} className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2 text-sm">
          {/*
            The participant's own filename — no language is claimed for it, and
            `dir="auto"` so a resident who named their photo in Arabic sees the
            name laid out the way they typed it rather than reversed into the
            page's direction.
          */}
          <span dir="auto" className="truncate text-foreground">
            {file.original_name ?? file.path.split("/").pop()}
          </span>
          <button
            type="button"
            disabled={uploading}
            onClick={() => removeFile(file.path)}
            className="shrink-0 text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            <Copy of={portalMessageView(translator, "survey.fileRemove")} />
          </button>
        </div>
      ))}
      {files.length < cfg.max_files ? (
        <label className="flex cursor-pointer items-center gap-3">
          <input
            ref={inputRef}
            type="file"
            accept={cfg.accept.join(",")}
            disabled={uploading || previewMode}
            aria-label={question.promptText.text}
            // `file:me-3`, not `file:mr-3` — the gap belongs after the button in
            // reading order, which is its left on an Arabic page.
            className="block w-full text-sm text-muted-foreground file:me-3 file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground hover:file:border-[color:var(--pine)]"
            onChange={(event) => void handleFile(event.target.files?.[0] ?? null)}
          />
          {uploading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" /> : null}
        </label>
      ) : null}
      {uploadError ? (
        <p className="text-xs text-destructive">
          <Copy of={uploadError} />
        </p>
      ) : null}
      <WidgetHint>
        {cfg.max_files === 1 ? (
          // The catalog carries the single-file case, which is the common one.
          <Copy of={portalMessageView(translator, "portal.photoHint", { limit: sizeLimit })} />
        ) : (
          <Copy of={portalMessageView(translator, "survey.fileHint", { count: fileCount, limit: sizeLimit })} />
        )}
      </WidgetHint>
    </div>
  );
}

/** An answer, the fingerprint of the question it was given to, and both in the words the resident read. */
type SavedAnswer = { questionId: string; answer: unknown; asked?: unknown; words?: unknown };

/**
 * Answers, and beside each the fingerprint of the question it was given to and
 * its words. A fingerprint with no answer is a question the resident cleared.
 * `aside` holds answers this survey does not ask for now. They are shown, never
 * sent, and go back in the form if the question returns.
 */
type KeptAnswers = {
  answers: Record<string, unknown>;
  askedAs: Record<string, string>;
  words: Record<string, string>;
  aside: SavedAnswer[];
};

/** What a question asks, in the agency's words. Where its map opens and when it applies do not change that. */
function questionFingerprint(question: PortalSurveyQuestion): string {
  const { center: _center, zoom: _zoom, visible_when: _when, ...asks } = asAnswerRecord(question.config) ?? {};
  const options = question.options.map((option) => `${option.id} ${option.label}`).sort();
  return portalSourceFingerprint(JSON.stringify([question.questionType, question.prompt, question.helpText, asks, options]));
}

/** Whether the question still offers everything a saved answer names. */
function stillOffered(question: PortalSurveyQuestion, answer: unknown): boolean {
  const saved = asAnswerRecord(answer);
  if (!saved) return false;
  if (!SURVEY_QUESTION_TYPES[question.questionType].usesOptions) return true;
  if (saved.other_text && asAnswerRecord(question.config)?.allow_other !== true) return false;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const named = [saved.option_id, ...list(saved.option_ids), ...list(saved.ranking), ...list(saved.allocations).map((entry) => asAnswerRecord(entry)?.option_id)];
  return named.every((id) => id === undefined || id === OTHER_SENTINEL || question.options.some((option) => option.id === id));
}

/** What a question said, as far as anybody still knows. */
type QuestionWording = Pick<PortalSurveyQuestion, "questionType" | "prompt" | "config"> & {
  options: { id: string; label: string }[];
};

/** The question as this resident reads it, translations included. */
function shownWording(question: PortalSurveyQuestion): QuestionWording {
  return {
    questionType: question.questionType,
    prompt: question.promptText.text,
    config: question.config,
    options: question.options.map((option) => ({ id: option.id, label: option.labelText.text })),
  };
}

/**
 * One answer in words: the question on the first line, then what was answered.
 * A wording nobody kept is given by its reference. With no `id` it is left out,
 * so only what the resident wrote remains.
 */
function answerWords(id: string | null, raw: unknown, question: QuestionWording | undefined, translator: PortalTranslator): string {
  const answer = asAnswerRecord(raw) ?? {};
  const position = ([longitude, latitude]: [number, number]) => translator.t("survey.receiptPlace", {
    latitude: String(Number(latitude.toFixed(6))),
    longitude: String(Number(longitude.toFixed(6))),
  });
  const option = (key: unknown) => question?.options.find((entry) => entry.id === key)?.label ?? (id === null ? "" : String(key));
  const lines: string[] = [];
  if (answer.option_id && answer.option_id !== OTHER_SENTINEL) lines.push(option(answer.option_id));
  if (Array.isArray(answer.option_ids)) lines.push(...answer.option_ids.map(option));
  if (Array.isArray(answer.ranking)) {
    answer.ranking.forEach((key, i) => {
      const label = option(key);
      if (label) lines.push(`${formatPortalNumber(i + 1, translator.bcp47)}. ${label}`);
    });
  }
  if (Array.isArray(answer.allocations)) {
    const unit = question && budgetConfigSchema.safeParse(question.config);
    for (const row of answer.allocations) {
      const allocation = asAnswerRecord(row);
      if (typeof allocation?.amount !== "number") continue;
      const amount = unit?.success
        ? formatBudgetAmount(allocation.amount, unit.data.unit, translator.bcp47)
        : formatPortalNumber(allocation.amount, translator.bcp47);
      lines.push([option(allocation.option_id), amount].filter(Boolean).join(": "));
    }
  }
  if (typeof answer.value === "number") {
    const labels = question?.questionType === "likert" && asAnswerRecord(question.config)?.labels;
    const label = Array.isArray(labels) && labels[answer.value - 1];
    lines.push(typeof label === "string" ? label : formatPortalNumber(answer.value, translator.bcp47));
  }
  for (const text of [answer.text, answer.other_text, answer.note]) if (typeof text === "string") lines.push(text);
  const geometry = readStoredEngagementGeometry(answer.geometry);
  if (geometry?.type === "Point") lines.push(position(geometry.coordinates));
  else if (geometry?.type === "LineString") lines.push(...geometry.coordinates.map(position));
  // An area ends where it began, which is said once.
  else if (geometry) lines.push(...geometry.coordinates[0].slice(0, -1).map(position));
  if (Array.isArray(answer.files)) {
    for (const file of answer.files) {
      const filename = asAnswerRecord(file)?.original_name;
      if (typeof filename === "string") lines.push(filename);
    }
  }
  return [question?.prompt ?? id ?? "", ...lines.filter(Boolean)].join("\n");
}

/** What this browser has under a key. Null when it has nothing, or will not say. */
function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

const surveyQuestionElementId = (questionId: string) => `survey-question-${questionId}`;

function QuestionField({
  onUploadChange,
  question,
  translator,
  shareToken,
  error,
  initialAnswer,
  onChange,
  onKeep,
  answerGone = false,
  earlierWords,
  previewMode = false,
}: {
  question: PortalSurveyQuestion;
  translator: PortalTranslator;
  shareToken: string;
  /** The server validator's own words — English. See `englishSentence`. */
  error?: PortalDisclosureView;
  /** This participant's saved answer, when they are resuming. */
  initialAnswer?: unknown;
  onChange: WidgetProps["onChange"];
  /** Set while the answer was given to an earlier form of this question. */
  onKeep?: () => void;
  /** That answer names a choice this question no longer has, so it can only be answered again or left blank. */
  answerGone?: boolean;
  /** That answer in words, shown until it is replaced, because the controls below can no longer show it. */
  earlierWords?: string;
  onUploadChange: (change: number) => void;
  /** Operator preview — reaches only the file widget, the one that uploads on selection. */
  previewMode?: boolean;
}) {
  const def = SURVEY_QUESTION_TYPES[question.questionType];
  const badgeText = questionBadgeText(question, translator);
  const configOnly = !badgeText && translator.locale !== "en" && configAuthoredText(question).length > 0;
  const disclosures = questionDisclosures(question, translator);

  function renderWidget() {
    switch (question.questionType) {
      case "single_choice":
        return <SingleChoiceWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "multiple_choice":
        return <MultipleChoiceWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "likert":
        return <LikertWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "rating":
        return <RatingWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "ranking":
        return <RankingWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "map_point":
        return <MapPointWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "budget_allocation":
        return <BudgetWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} refused={Boolean(error)} />;
      case "free_text":
        return <FreeTextWidget question={question} translator={translator} initialAnswer={initialAnswer} onChange={onChange} />;
      case "file_upload":
        return (
          <FileUploadWidget
            onUploadChange={onUploadChange}
            initialAnswer={initialAnswer}
            question={question}
            translator={translator}
            shareToken={shareToken}
            onChange={onChange}
            previewMode={previewMode}
          />
        );
      default:
        return null;
    }
  }

  return (
    <fieldset
      id={surveyQuestionElementId(question.id)}
      tabIndex={-1}
      className="scroll-mt-24 rounded-xl border border-border/60 p-4 focus:outline-none"
    >
      <legend className="px-1 text-sm font-semibold text-foreground">
        <OperatorText text={question.promptText} />
        {question.required ? (
          <>
            {/*
              The asterisk is decoration; the word is the accessible name. A
              screen reader reading "asterisk" tells a resident nothing, and the
              word for it belongs in their language.
            */}
            <span className="ms-1 text-red-600 dark:text-red-400" aria-hidden="true">
              *
            </span>
            <Copy of={portalMessageView(translator, "survey.required")} className="sr-only" />
          </>
        ) : null}
        {/*
          NEAR THE QUESTION, not in a footer. A resident deciding what a question
          asks needs to know a machine worded it at the moment they read it.
        */}
        {configOnly && <Copy className="ms-2 text-xs text-muted-foreground" of={portalMessageView(translator, "provenance.untranslated.label")} />}
        {badgeText ? <ProvenanceBadge text={badgeText} translator={translator} /> : null}
      </legend>
      {question.helpTextText ? (
        <p className="mb-3 text-xs text-muted-foreground">
          <OperatorText text={question.helpTextText} />
        </p>
      ) : null}
      {disclosures.length > 0 ? (
        <p
          className={cn(
            "mb-3 rounded-lg border px-3 py-2 text-xs",
            "border-amber-300/70 bg-amber-50/70 text-amber-900",
            "dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
          )}
        >
          {/*
            Each sentence carries its OWN language rather than being joined into
            one string under the page's. Every locale except Spanish has no
            catalog, so on those pages this disclosure is itself English — and a
            disclosure a screen reader mispronounces, or lays out from the wrong
            edge of a right-to-left page, is a disclosure that was not made.
          */}
          {disclosures.map((disclosure, index) => (
            <span key={disclosure.sentence}>
              {index > 0 ? " " : null}
              <Copy of={disclosure} />
            </span>
          ))}
        </p>
      ) : null}
      {onKeep ? (
        <div className="mb-3 space-y-2 text-sm">
          <p>
            <Copy of={portalMessageView(translator, answerGone ? "survey.answerGone" : "survey.questionChanged")} />
          </p>
          {answerGone && earlierWords ? (
            <p dir="auto" className="whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{earlierWords}</p>
          ) : null}
          {answerGone && question.required ? null : (
            <Button type="button" variant="outline" size="sm" className="h-auto min-h-11 whitespace-normal" onClick={onKeep}>
              <Copy of={portalMessageView(translator, answerGone ? "survey.leaveBlank" : "survey.keepAnswer")} />
            </Button>
          )}
        </div>
      ) : null}
      {/* Above the controls, so it is in view when a refused send moves here. */}
      {error ? (
        <p role="alert" className="mb-3 text-sm text-destructive">
          <Copy of={error} />
        </p>
      ) : null}
      <div className="mt-1">{renderWidget()}</div>
      {/* The question TYPE, from the operator taxonomy in survey.ts — English. */}
      <p className="sr-only">
        <PendingCopy>{def?.label}</PendingCopy>
      </p>
    </fieldset>
  );
}

/**
 * WHAT THE FORM IS CURRENTLY TELLING A PARTICIPANT ABOUT THEIR SAVED ANSWERS.
 *
 * One closed set, because every one of these is a CLAIM about a resident's own
 * work and the wrong one is a lie: "saved" carries the date the promise runs to,
 * "gone" is only ever said when the server said 404, and `checkFailed` exists
 * precisely so a failed request is never reported as an absent draft. A single
 * boolean `saved` flag could not tell those apart.
 */
type DraftNotice =
  | { kind: "saved"; expiresAt: string | null; filesNotSaved: boolean }
  /** The site has the draft, and this browser kept neither it nor the way back. */
  | { kind: "notKept" }
  | { kind: "restored"; savedAt: string | null }
  | { kind: "gone" }
  /** `answersBack`: some of the answers still fit, and are in the form. */
  | { kind: "changed"; answersBack: boolean }
  | { kind: "checkFailed" }
  | { kind: "saveFailed"; serverSentence: string | null; changedDraft?: boolean }
  | { kind: "discarded" }
  /** `above`: started from the notice above the questions, so said there. */
  | { kind: "discardFailed"; above: boolean };

/**
 * Participant survey renderer. Collects one answer per question (each widget
 * emits the canonical answer_json shape that the submit route re-validates via
 * validateSurveyAnswer), then POSTs the whole response to the confined survey
 * submit path. Mirrors the comment SubmissionForm's honeypot + banner posture.
 *
 * THE HIGHEST-STAKES PARTICIPANT SURFACE IN THE PRODUCT, and why that decides
 * how this component is typed. A comment a resident writes in the wrong language
 * is still their comment; a survey question a resident MISUNDERSTANDS produces a
 * wrong answer that enters the planning record and gets counted, and a wrong
 * answer is worse than no answer. So neither the participant's language nor a
 * question's provenance is optional here: `messages` and `PortalText` are
 * required props, and a caller that has not resolved them does not compile.
 */
export function PublicSurveyForm({
  shareToken,
  campaignTitle,
  timeZone = "UTC",
  configurationVersionId,
  acceptingSubmissions = true,
  unavailable = false,
  questions,
  messages,
  onSendingChange,
  onMemoryDraftChange,
  pageHasLanguageNotice = false,
  previewMode = false,
}: {
  shareToken: string;
  /** Names the campaign on the receipt a resident keeps. */
  campaignTitle: string;
  /** The agency's calendar zone, for dates. Absent means UTC. */
  timeZone?: string;
  configurationVersionId?: string | null;
  /** False once the survey takes no more responses. The form then gives unsent answers back to read and copy. */
  acceptingSubmissions?: boolean;
  unavailable?: boolean;
  questions: PortalSurveyQuestion[];
  /** True while a response is on its way. The page around the form holds still with it. */
  onSendingChange?: (sending: boolean) => void;
  /** Keep this campaign's form mounted when it holds the only copy. */
  onMemoryDraftChange?: (campaign: string | null) => void;
  pageHasLanguageNotice?: boolean;
  /**
   * Operator preview: render the survey exactly as a resident gets it, and send
   * nothing — no submit, no draft save, no draft resume. Guarded at every
   * handler as well as at the buttons; see `previewMode` on
   * `PublicEngagementPortal`, which is the only surface that sets this.
   */
  previewMode?: boolean;
  /**
   * OpenPlan's own participant copy in the participant's language, already
   * resolved server-side, plus which keys fell back to English.
   *
   * A bundle rather than a lookup function because functions cannot cross the
   * server/client boundary, and rather than a locale code because that would
   * make this component import the catalog and ship every language to one
   * resident's phone. `loadPublicPortalBundle` puts it on `PublicPortalProps`,
   * so the render site already has it.
   *
   * REQUIRED. The defect that has bitten this repo repeatedly is a finished
   * capability made unreachable by a prop nobody passed; a default English
   * bundle here would turn "the portal forgot to pass the language" into a
   * silently English survey inside a Spanish page, which is precisely the
   * failure this work exists to remove.
   */
  messages: PortalMessageBundle;
}) {
  // Answers keyed by questionId; undefined = unanswered (skipped on submit).
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  // The question each answer was given to. An answer whose question changed
  // since is asked about before it is sent, on this visit or a later one.
  const [askedAs, setAskedAs] = useState<Record<string, string>>({});
  // Each answer in the words it was given in, for when its question is gone.
  const [words, setWords] = useState<Record<string, string>>({});
  const [aside, setAside] = useState<SavedAnswer[]>([]);
  // What is on screen now, for a reply that arrives after more was typed.
  const latest = useRef<KeptAnswers>({ answers, askedAs, words, aside });
  useEffect(() => {
    latest.current = { answers, askedAs, words, aside };
  }, [answers, askedAs, words, aside]);
  const [submittedBy, setSubmittedBy] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [pendingUploads, setPendingUploads] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [priorReceipt, setPriorReceipt] = useState<PriorReceipt | null>(null);
  const [receiptWords, setReceiptWords] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const requestId = useRef<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  // Sending replaces a long form with a short receipt, which leaves a phone at
  // the bottom of the page. Focus moves the resident to the receipt. Only a send
  // made here does it; a receipt restored on reload leaves focus alone.
  const receivedHeadingRef = useRef<HTMLHeadingElement>(null);
  const [focusReceipt, setFocusReceipt] = useState(false);
  useEffect(() => {
    if (!submitted || !focusReceipt) return;
    receivedHeadingRef.current?.focus();
    setFocusReceipt(false);
  }, [submitted, focusReceipt]);
  const [error, setError] = useState<PortalDisclosureView | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, PortalDisclosureView>>({});
  // Remounts every widget on "submit another" so local widget state resets.
  const [formNonce, setFormNonce] = useState(0);
  const [widgetRevisions, setWidgetRevisions] = useState<Record<string, number>>({});

  // ── Save and resume ────────────────────────────────────────────────────────
  /** The credential for this browser's saved draft, if it holds one. */
  const [resumeToken, setResumeToken] = useState<string | null>(null);
  // Keep the site's exact revision alongside the copy it belongs to.
  const [savedAt, setSavedAt] = useState<string>();
  // That draft could not be opened yet. Nothing here replaces it, and every
  // visit and save tries again until it opens, expires or is discarded.
  const [siteDraftUnread, setSiteDraftUnread] = useState(false);
  // Until the site's draft opens, an edit claims only that budget line.
  const pendingLines = useRef(new Map<string, string[]>());
  // Counts what makes an earlier request for that draft moot: a newer one, a cleared form or a send.
  const opening = useRef(0);
  const [openingCleared, setOpeningCleared] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [draftNotice, setDraftNotice] = useState<DraftNotice | null>(null);
  /** Somebody's unsent answers came back, perhaps not this resident's. */
  const [broughtBack, setBroughtBack] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const [focusTitle, setFocusTitle] = useState(false);
  useEffect(() => {
    if (!focusTitle) return;
    titleRef.current?.focus();
    setFocusTitle(false);
  }, [focusTitle]);

  const translator = useMemo(() => createPortalTranslator(messages), [messages]);
  // While answers are on their way they stay as they were sent.
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  // The survey closed while it was being answered, as a refusal said.
  const [closed, setClosed] = useState(false);
  const readOnly = !acceptingSubmissions || closed || unavailable;
  const [rejectedQuestions, setRejectedQuestions] = useState<PortalSurveyQuestion[] | null>(null);
  const sending = isSubmitting || isSavingDraft || openingCleared || refreshing;
  useEffect(() => {
    if (!sending) return;
    onSendingChange?.(true);
    return () => onSendingChange?.(false);
  }, [sending, onSendingChange]);

  /**
   * WHICH QUESTIONS APPLY TO THIS PARTICIPANT RIGHT NOW.
   *
   * Computed from `resolveSurveyVisibility` — the SAME function the submit route
   * runs before it stores anything. Two implementations of one rule is how a
   * form comes to hide a question the server still requires (unsubmittable) or
   * show one the server will discard (a wasted answer). There is one rule.
   */
  const visibilityQuestions = useMemo(
    () => questions.map((question) => ({ id: question.id, question_type: question.questionType, config: question.config })),
    [questions]
  );
  const fingerprints = useMemo(() => new Map(questions.map((question) => [question.id, questionFingerprint(question)])), [questions]);
  const visibility = useMemo(
    () => resolveSurveyVisibility(visibilityQuestions, answers),
    [visibilityQuestions, answers]
  );
  const visibleQuestions = useMemo(
    () => questions.filter((question) => visibility.visible.has(question.id)),
    [questions, visibility]
  );
  const hasConditionalQuestions = useMemo(
    () => questions.some((question) => readSurveyVisibilityCondition(question.config) !== null),
    [questions]
  );

  const draftStorageKey = surveyDraftTokenKey(shareToken);
  const localAnswerKey = surveyAnswersKey(shareToken);
  const requestKey = surveyRequestKey(shareToken);
  const localCopy = useRef<HeldText>({ key: localAnswerKey, text: null });
  // A newly issued key the browser refused to store belongs to this form alone.
  const memoryToken = useRef<string | null>(null);
  // Something was typed here that this browser does not have yet.
  const typedHere = useRef(false);
  const [localReady, setLocalReady] = useState(false);
  // An edit made before React handles changes or before restoration can vanish on the first render.
  const ready = usePortalReady() && (previewMode || localReady);
  const held = !ready || sending;
  const [localProblem, setLocalProblem] = useState<string | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const [copyConflict, setCopyConflict] = useState(false);
  const memoryDraft = storageUnavailable && Boolean(Object.keys(answers).length || aside.length || submittedBy || resumeToken || receiptId);
  useEffect(() => {
    onMemoryDraftChange?.(memoryDraft ? shareToken : null);
  }, [memoryDraft, onMemoryDraftChange, shareToken]);
  useEffect(() => {
    if (!localReady || previewMode || localProblem) return;
    // Even a form opened blank can be stale. Typing never takes over another tab's copy.
    const linked = resumeToken && !siteDraftUnread && !receiptId;
    // When a controlling answer hides a budget, all its lines are cleared.
    for (const id of pendingLines.current.keys()) {
      if (!visibility.visible.has(id)) pendingLines.current.delete(id);
    }
    const kept = replaceHeld(localCopy.current, JSON.stringify({ version: 1, configurationVersionId, answers, askedAs, submittedBy, receiptId, receiptWords, priorReceipt, aside,
      words: Object.fromEntries(Object.entries(words).filter(([id]) => id in answers)),
      pendingLines: siteDraftUnread && resumeToken && pendingLines.current.size
        ? { draft: portalSourceFingerprint(resumeToken), edits: Object.fromEntries(pendingLines.current) }
        : undefined,
      siteDraft: linked ? portalSourceFingerprint(resumeToken) : null, savedAt: linked ? savedAt : undefined, requestId: requestId.current }));
    const conflict = kept === "newer" && typedHere.current;
    setCopyConflict(conflict);
    setStorageUnavailable(kept === "blocked" || conflict);
    if (kept === "done") typedHere.current = false;
    else if (kept === "blocked" && receiptId) replaceHeld(localCopy.current, null);
  }, [localReady, localProblem, previewMode, configurationVersionId, answers, askedAs, words, aside, submittedBy, receiptId, receiptWords, priorReceipt, resumeToken, siteDraftUnread, savedAt, visibility]);

  function markEdited() {
    typedHere.current = true;
    setDraftNotice((notice) => notice?.kind === "saved" || notice?.kind === "notKept" ? null : notice);
  }

  /** Whether the copy in this browser has these answers, and not others. */
  function holdsHere(given: Record<string, unknown>): boolean {
    try {
      return JSON.stringify(JSON.parse(readKey(localAnswerKey) ?? "null")?.answers) === JSON.stringify(given);
    } catch {
      return false;
    }
  }

  /** Updates reuse the same key. Only the exact browser copy tells us whether this tab still holds that save. */
  function draftOwnership(token: string | null): "held" | "changed" | "unverified" {
    const expected = token === memoryToken.current ? null : token;
    try {
      if (window.localStorage.getItem(draftStorageKey) !== expected) return "unverified";
      return window.localStorage.getItem(localAnswerKey) === localCopy.current.text ? "held" : "changed";
    } catch {
      // No stored key or copy was ever needed for a draft kept entirely in memory.
      return !expected && localCopy.current.text === null ? "held" : "unverified";
    }
  }

  /** A late first save can supply a missing key, but must never replace a key this tab already holds. */
  function siteDraftNow(): { token: string | null; unread: boolean } {
    const token = resumeToken ?? readKey(draftStorageKey);
    return { token, unread: token !== null && (siteDraftUnread || token !== resumeToken) };
  }

  /**
   * Saved answers, sorted into those this survey still asks for and those it
   * does not. One nobody can place, or whose choice is gone, counts as changed.
   */
  function keptAnswers(saved: SavedAnswer[]): KeptAnswers {
    const kept: KeptAnswers = { answers: {}, askedAs: {}, words: {}, aside: [] };
    // The later of two answers to one question is the newer.
    const byQuestion = new Map(saved.filter((entry) => asAnswerRecord(entry.answer)).map((entry) => [entry.questionId, entry]));
    for (const [questionId, { answer, asked, words }] of byQuestion) {
      const question = questions.find((entry) => entry.id === questionId);
      if (typeof words === "string") kept.words[questionId] = words;
      else if (question && asked === fingerprints.get(questionId)) {
        kept.words[questionId] = answerWords(questionId, answer, shownWording(question), translator);
      }
      // Unversioned drafts can refill the controls, but do not prove the original wording.
      const legacy = !configurationVersionId && asked == null;
      if (legacy) kept.words[questionId] ??= answerWords(null, answer, undefined, translator);
      if (!question) continue;
      kept.answers[questionId] = answer;
      const fingerprint = legacy ? fingerprints.get(questionId) : asked;
      kept.askedAs[questionId] = typeof fingerprint === "string" && stillOffered(question, answer) ? fingerprint : "";
    }
    // A question can also stop applying because the one it depends on changed.
    kept.answers = resolveSurveyVisibility(visibilityQuestions, kept.answers).answers;
    kept.aside = [...byQuestion.values()]
      .filter(({ questionId }) => !(questionId in kept.answers))
      .map((entry) => ({
        ...entry,
        words: kept.words[entry.questionId] ?? answerWords(null, entry.answer, undefined, translator),
      }));
    return kept;
  }

  const asideWords = aside.map((entry) => typeof entry.words === "string" ? entry.words : "");
  const notSent = asideWords.filter((words) => words.trim());
  const olderOnSite = readOnly && Boolean(resumeToken) && hasErasedAnswer(askedAs, answers, aside);
  const someStillFit = (given: Record<string, unknown>) => questions.some((question) => stillOffered(question, given[question.id]));

  // A router refresh preserves client state, including words that could not be saved.
  // Re-seed each widget against the new question list before it can be submitted.
  const surveyRefreshed = (rejectedQuestions !== null && rejectedQuestions !== questions) ||
    Object.keys(answers).some((id) => !fingerprints.has(id)) && !receiptId;
  // A question asked again, because the one it depends on was answered again, gets its answer back.
  if (surveyRefreshed || aside.some(({ questionId }) => visibility.visible.has(questionId))) {
    const kept = keptAnswers([...aside, ...Object.entries(answers).map(([questionId, answer]) => ({
      questionId, answer, asked: askedAs[questionId], words: words[questionId],
    }))]);
    setAnswers(kept.answers);
    setAskedAs({ ...askedAs, ...kept.askedAs });
    setWords(kept.words);
    setAside(kept.aside);
    if (surveyRefreshed) {
      setRejectedQuestions(null);
      setFormNonce(formNonce + 1);
      setDraftNotice({ kind: "changed", answersBack: someStillFit(kept.answers) });
      setFocusTitle(true);
    }
  }

  /** Put brought-back answers in the form and its widgets, and say so. */
  function bringBack(
    { answers: saved, askedAs, words, aside }: KeptAnswers,
    changed: boolean,
    savedAt: string | null,
    restored = saved
  ): KeptAnswers {
    const answers = resolveSurveyVisibility(visibilityQuestions, saved).answers;
    // At once: the site's draft can arrive before this is on screen.
    latest.current = { answers, askedAs, words, aside };
    setAnswers(answers);
    setAskedAs(askedAs);
    setWords(words);
    setAside(aside);
    setBroughtBack(true);
    // Only newly restored answers need fresh controls. Other controls can hold
    // input that has no answer yet, including an upload or an unfinished amount.
    setWidgetRevisions((previous) => {
      const next = { ...previous };
      for (const id of Object.keys(restored)) next[id] = (next[id] ?? 0) + 1;
      return next;
    });
    const answersBack = someStillFit(answers);
    const asksAgain = changed || aside.length > 0 || Object.keys(answers).some((id) => askedAs[id] !== fingerprints.get(id));
    // A kept name alone is not an answer, so nothing says answers are back.
    setDraftNotice(asksAgain ? { kind: "changed", answersBack } : answersBack ? { kind: "restored", savedAt } : null);
    return latest.current;
  }

  /**
   * Open the draft the site holds, under anything typed or cleared here since.
   * Null when it could not be read. A FAILED CHECK IS NOT AN ABSENT DRAFT: the token goes
   * only when the site says that draft is gone.
   */
  async function openSiteDraft(token: string): Promise<(KeptAnswers & { token: string | null; savedAt?: string }) | null> {
    const mine = ++opening.current;
    try {
      const response = await fetch(`/api/engage/${shareToken}/survey/draft/resume`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resumeToken: token }),
      });
      const payload = (await response.json()) as {
        code?: string;
        answers?: SavedAnswer[];
        savedAt?: string;
      };
      if (mine !== opening.current) return null;
      const gone = response.status === 404 && payload.code === "DRAFT_NOT_FOUND";
      if (!gone && !response.ok) throw new Error("The saved answers could not be read");
      const typed = latest.current;
      setSavedAt(gone ? undefined : payload.savedAt);
      setSiteDraftUnread(false);
      if (gone) {
        pendingLines.current.clear();
        replaceHeld({ key: draftStorageKey, text: token }, null);
        setResumeToken(null);
        if (Object.keys(typed.answers).length === 0) setDraftNotice({ kind: "gone" });
        return { ...typed, token: null };
      }
      setResumeToken(token);
      const site = keptAnswers(payload.answers ?? []);
      // A question answered here, or cleared here, stays as it is here.
      const untouched = Object.fromEntries(Object.entries(site.answers).filter(([id]) => !(id in typed.askedAs)));
      const alsoAside = site.aside.filter(({ questionId }) => !(questionId in typed.askedAs) && !typed.aside.some((entry) => entry.questionId === questionId));
      const both = {
        answers: { ...untouched, ...typed.answers },
        askedAs: { ...site.askedAs, ...typed.askedAs },
        words: { ...site.words, ...typed.words },
        aside: [...typed.aside, ...alsoAside],
      };
      for (const [id, edited] of pendingLines.current) {
        const question = questions.find((q) => q.id === id);
        if (question?.questionType !== "budget_allocation" || site.askedAs[id] !== fingerprints.get(id) ||
            typed.askedAs[id] !== site.askedAs[id]) continue;
        const extra = budgetLines(site.answers[id]).filter((line) => !edited.includes(line.option_id));
        if (!extra.length) continue;
        const lines = new Map([...extra, ...budgetLines(typed.answers[id])].map((line) => [line.option_id, line]));
        const answer = { allocations: question.options.flatMap((option) => lines.get(option.id) ?? []) };
        both.answers[id] = answer;
        both.words[id] = answerWords(id, answer, shownWording(question), translator);
      }
      pendingLines.current.clear();
      if (Object.keys(both.answers).length === 0 && both.aside.length === 0) {
        setDraftNotice(Object.keys(site.answers).length + site.aside.length === 0 ? { kind: "gone" } : null);
        return { ...typed, token, savedAt: payload.savedAt };
      }
      return { ...bringBack(both, false, payload.savedAt ?? null, untouched), token, savedAt: payload.savedAt };
    } catch {
      if (mine === opening.current) setDraftNotice({ kind: "checkFailed" });
      return null;
    }
  }

  /** Bring back what this browser kept, and open the site's draft when the copy here does not take it in. */
  function openKept(stopped: () => boolean = () => false, token = readKey(draftStorageKey)) {
    const raw = readKey(localAnswerKey);
    localCopy.current = { key: localAnswerKey, text: raw };
    pendingLines.current.clear();
    setSavedAt(undefined);
    let unread = token !== null;
    let keepSeparate = false;
    if (raw) {
      try {
        const saved = JSON.parse(raw);
        if (saved.version !== 1 || !asAnswerRecord(saved.answers) || typeof saved.submittedBy !== 'string' || (saved.receiptId && typeof saved.receiptId !== 'string') || (saved.requestId && typeof saved.requestId !== 'string')) throw new Error('Invalid saved answers');
        const ids = Object.keys(saved.answers);
        const priorReceipt = typeof saved.priorReceipt?.submissionId === "string" ? saved.priorReceipt as PriorReceipt : null;
        const asideHere: SavedAnswer[] = Array.isArray(saved.aside) ? saved.aside.filter((entry: unknown) => typeof asAnswerRecord(entry)?.questionId === "string") : [];
        const holdsSomething = ids.length > 0 || asideHere.length > 0 || Boolean(saved.submittedBy) || priorReceipt !== null;
        // Older copies do not identify a site draft. Local answers alone cannot prove it was opened.
        if (token) unread = saved.siteDraft !== portalSourceFingerprint(token);
        if (unread && token && saved.pendingLines?.draft === portalSourceFingerprint(token)) {
          const edits = asAnswerRecord(saved.pendingLines.edits);
          for (const question of questions) {
            const lines = edits?.[question.id];
            if (question.questionType !== "budget_allocation" || !Array.isArray(lines) ||
                saved.askedAs?.[question.id] !== fingerprints.get(question.id)) continue;
            if (lines.length && lines.every((id) => question.options.some((option) => option.id === id))) {
              pendingLines.current.set(question.id, lines);
            }
          }
        }
        if (token && !unread && typeof saved.savedAt === "string") setSavedAt(saved.savedAt);
        // Opening a different draft under a read-only copy can hide its answers behind the same question.
        keepSeparate = readOnly && holdsSomething;
        requestId.current = saved.requestId || null;
        setSubmittedBy(saved.submittedBy);
        if (saved.receiptId) {
          // A receipt is what was sent. Nothing here rewrites it, whatever the survey asks now.
          setAnswers(saved.answers);
          setReceiptWords(typeof saved.receiptWords === "string"
            ? saved.receiptWords.includes(saved.receiptId)
              ? saved.receiptWords
              : translator.t("recovery.receipt") + " " + saved.receiptId + "\n\n" + saved.receiptWords
            : surveyReceipt(saved.receiptId, null, saved.submittedBy, ids.map((id) => answerWords(id, saved.answers[id], undefined, translator))));
          setReceiptId(saved.receiptId);
          setSubmitted(true);
          setResumeToken(token);
          setSiteDraftUnread(unread);
          return;
        }
        setPriorReceipt(priorReceipt);
        const changed = (saved.configurationVersionId ?? null) !== (configurationVersionId ?? null);
        const kept = keptAnswers([...asideHere, ...ids.map((id) => ({
          questionId: id,
          answer: saved.answers[id],
          asked: saved.askedAs?.[id] ?? (changed ? "" : configurationVersionId ? fingerprints.get(id) : undefined),
          words: saved.words?.[id],
        }))]);
        // Questions the resident cleared stay cleared.
        kept.askedAs = { ...asAnswerRecord(saved.askedAs) as Record<string, string> | null, ...kept.askedAs };
        if (holdsSomething) bringBack(kept, changed, null);
        else {
          latest.current = kept;
          setAskedAs(kept.askedAs);
        }
      } catch { setLocalProblem('The saved survey on this computer could not be read. Download it before starting a new response.'); return; }
    }
    setResumeToken(token);
    setSiteDraftUnread(unread);
    setLocalReady(true);
    if (token && unread && !keepSeparate) {
      // A mount that is cancelled before the next task must not start a site request.
      queueMicrotask(() => {
        if (!stopped()) void openSiteDraft(token);
      });
    }
  }

  useEffect(() => {
    // The only fetch in this form that fires without a click, so the preview
    // guard has to live here too, not just on the buttons.
    if (previewMode) return;
    let cancelled = false;
    openKept(() => cancelled);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareToken]);

  function setAnswer(questionId: string, answer: unknown, budgetLine?: string) {
    if (held) return;
    markEdited();
    if (siteDraftUnread && budgetLine) {
      const lines = pendingLines.current.get(questionId);
      if (lines || !(questionId in latest.current.askedAs)) {
        pendingLines.current.set(questionId, [...new Set([...(lines ?? []), budgetLine])]);
      }
    }
    setAskedAs((previous) => ({ ...previous, [questionId]: fingerprints.get(questionId) ?? "" }));
    const question = questions.find((entry) => entry.id === questionId);
    if (question) setWords((previous) => ({ ...previous, [questionId]: answerWords(questionId, answer, shownWording(question), translator) }));
    // A refusal is about the answers as they were sent. It goes once they change.
    if (answer !== undefined) setError(null);
    setFieldErrors((previous) => {
      if (!(questionId in previous)) return previous;
      const next = { ...previous };
      delete next[questionId];
      return next;
    });
    setAnswers((previous) => {
      const next = { ...previous };
      if (answer === undefined) delete next[questionId];
      else next[questionId] = answer;
      // ANSWERS TO QUESTIONS THAT NO LONGER APPLY ARE DROPPED HERE, not filtered
      // at submit time. A hidden question's widget unmounts and loses its local
      // state, so an answer left in this map would be one the form believes in
      // and the participant cannot see — and would then be sent to a server that
      // discards it anyway.
      return resolveSurveyVisibility(visibilityQuestions, next).answers;
    });
  }

  const changedSinceAnswered = (questionId: string) =>
    answers[questionId] !== undefined && askedAs[questionId] !== fingerprints.get(questionId);
  /** Confirm the answer as it stands, which is blank when its choice is gone. */
  function keepAnswer(question: PortalSurveyQuestion) {
    setError(null);
    setAnswer(question.id, stillOffered(question, answers[question.id]) ? answers[question.id] : undefined);
    // The button that was pressed goes with the question it asked.
    document.getElementById(surveyQuestionElementId(question.id))?.focus();
  }

  /** The answers this participant would submit, in payload shape. */
  function payloadOf(given: Record<string, unknown>): { questionId: string; answer: unknown }[] {
    const { visible } = resolveSurveyVisibility(visibilityQuestions, given);
    return Object.entries(given)
      .filter(([questionId, answer]) => answer !== undefined && visible.has(questionId))
      .map(([questionId, answer]) => ({ questionId, answer }));
  }

  /** Fetch the questions as they are now, under the answers already given. */
  function refreshSurvey() {
    setRejectedQuestions(questions);
    startRefresh(() => router.refresh());
  }

  /** Show the answers as unsent. A campaign taken offline has no page to fetch, and fetching it would take them away. */
  function showClosed(by: ClosedAnswer) {
    setClosed(true);
    setFocusTitle(true);
    if (by === "comments") startRefresh(() => router.refresh());
  }

  /** What the resident keeps: the campaign, the number, when it was sent, and each answer in words. */
  function surveyReceipt(id: string, receivedAt: string | null, name: string, sent: string[]): string {
    return receiptText({ campaign: campaignTitle, id, receivedAt, timeZone }, translator, [
      name && `${translator.t("portal.nameLabel")}\n${name}`,
      ...sent,
    ]);
  }


  async function saveDraft() {
    if (previewMode) return;
    setDraftNotice(null);
    setIsSavingDraft(true);
    try {
      const site = siteDraftNow();
      if (draftOwnership(site.token) !== "held") throw new Error("");
      const storedKey: HeldText = { key: draftStorageKey, text: site.token === memoryToken.current ? null : site.token };
      // Saving before the site's draft has been read would replace it.
      const kept = site.token && site.unread ? await openSiteDraft(site.token) : { answers, askedAs, words, token: site.token, savedAt };
      if (!kept) throw new Error("");
      if (!kept.token) storedKey.text = null;
      const send = async (token: string | null) => {
        // Resuming a draft or retrying an expired key can give another tab time to save.
        if (draftOwnership(token) !== "held") throw new Error("");
        const draft = {
          answers: payloadOf(kept.answers).map((entry) => ({ ...entry, asked: kept.askedAs[entry.questionId] ?? "" })),
          ...(token ? { resumeToken: token, savedAt: kept.savedAt } : {}),
        };
        // Keep the words shown to this resident when they fit. Never crowd out answers.
        const withWords = JSON.stringify({
          ...draft,
          answers: draft.answers.map((entry) => ({ ...entry, words: kept.words[entry.questionId] })),
        });
        const response = await fetch(`/api/engage/${shareToken}/survey/draft`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: new TextEncoder().encode(withWords).length <= SURVEY_REQUEST_MAX_BYTES ? withWords : JSON.stringify(draft),
        });
        const payload = (await response.json()) as {
          error?: string;
          code?: string;
          resumeToken?: string;
          savedAt?: string;
          expiresAt?: string;
          filesNotSaved?: boolean;
        };
        // Only a create can return an orphan safe to clean up. An update holds a shared key.
        return { response, payload, createdToken: token === null ? payload.resumeToken : undefined };
      };

      let { response, payload, createdToken } = await send(kept.token);
      // The draft this browser knew about is gone (expired, or discarded from
      // another tab). Saving again as a NEW draft keeps the participant's work,
      // which is the only outcome that matters to them.
      if (response.status === 404 && payload.code === "DRAFT_NOT_FOUND" && kept.token) {
        if (draftOwnership(kept.token) !== "held") throw new Error("");
        replaceHeld(storedKey, null);
        setSavedAt(undefined);
        setResumeToken(null);
        ({ response, payload, createdToken } = await send(null));
      }
      if (response.status === 409 && payload.code === "DRAFT_CHANGED") {
        setDraftNotice({ kind: "saveFailed", serverSentence: payload.error ?? null, changedDraft: true });
        return;
      }
      if (response.status === 409) {
        refreshSurvey();
        return;
      }
      const closedBy = payload.error && closedAnswer(response.status);
      if (closedBy) {
        showClosed(closedBy);
        return;
      }
      if (!response.ok) throw new Error(payload.error || "");

      // A send in another tab can finish while this new draft is being created.
      if (createdToken) {
        const current = readKey(localAnswerKey);
        if (current && JSON.parse(current)?.receiptId) {
          if (readKey(draftStorageKey) !== createdToken) await deleteSiteDraft(shareToken, createdToken, payload.savedAt);
          setDraftNotice({ kind: "notKept" });
          return;
        }
      }
      const token = createdToken ?? kept.token;
      // Coming back takes the site's key or the answers themselves, in this browser.
      const keyOutcome = token === null ? "blocked" : replaceHeld(storedKey, token);
      if (keyOutcome !== "newer") {
        if (keyOutcome === "done") memoryToken.current = null;
        else if (createdToken) memoryToken.current = createdToken;
        setSavedAt(payload.savedAt);
        setResumeToken(token);
      } else if (createdToken && readKey(draftStorageKey) !== createdToken) {
        // Another tab kept its own key. Nobody could open this new draft.
        void deleteSiteDraft(shareToken, createdToken, payload.savedAt);
      }
      const keyKept = keyOutcome === "done";
      const answersKept = holdsHere(kept.answers);
      // A different local copy can hide the site answers on the next visit.
      // Remove only our own outdated copy before promising a way back.
      const wayBack = answersKept || (keyKept && replaceHeld(localCopy.current, null) === "done");
      if (wayBack) typedHere.current = false;
      // The site's draft is blank now too, so there is nothing cleared to bring back.
      if (Object.keys(kept.answers).length === 0) setAskedAs({});
      setDraftNotice(
        wayBack
          ? { kind: "saved", expiresAt: payload.expiresAt ?? null, filesNotSaved: Boolean(payload.filesNotSaved) }
          : { kind: "notKept" }
      );
    } catch (saveError) {
      const fromServer = saveError instanceof Error ? saveError.message : "";
      setDraftNotice({ kind: "saveFailed", serverSentence: fromServer || null });
    } finally {
      setIsSavingDraft(false);
    }
  }

  /**
   * Start again with an empty form, here and in this browser. What another tab
   * wrote since is opened. Keep an unread site draft separate on the read-only page.
   */
  function clearForm(site: "clear" | "reopen" | "keep" | "reload" = "clear") {
    opening.current += 1;
    typedHere.current = false;
    pendingLines.current.clear();
    setSavedAt(undefined);
    const copy = site === "reload" ? "newer" : replaceHeld(localCopy.current, null);
    const newerToken = site === "clear" && copy !== "newer" && replaceHeld({ key: draftStorageKey, text: resumeToken }, null) === "newer";
    const more = copy === "newer" || newerToken || site === "reopen";
    if (site === "keep") {
      setSiteDraftUnread(true);
    } else {
      setResumeToken(null);
      setSiteDraftUnread(false);
    }
    setLocalProblem(null);
    setLocalReady(!more);
    if (copy !== "newer") replaceHeld({ key: requestKey, text: requestId.current ?? readKey(requestKey) }, null);
    requestId.current = null;
    setReceiptWords(null);
    setReceiptId(null);
    setSubmitted(false);
    setAnswers({});
    setAskedAs({});
    setWords({});
    setAside([]);
    setBroughtBack(false);
    setDraftNotice(null);
    setSubmittedBy("");
    setWebsite("");
    setError(null);
    setFieldErrors({});
    setFormNonce((nonce) => nonce + 1);
    // The button that was pressed is gone with what it cleared.
    setFocusTitle(true);
    if (more) {
      latest.current = { answers: {}, askedAs: {}, words: {}, aside: [] };
      const inMemory = site === "reopen" && resumeToken === memoryToken.current ? resumeToken : null;
      openKept(undefined, inMemory ?? readKey(draftStorageKey));
    }
  }

  /** The site's older answers, for a resident who cleared the ones here. */
  async function openCleared(token: string) {
    setOpeningCleared(true);
    pendingLines.current.clear();
    // An earlier "we brought back" would be on a blank form until these arrive.
    setDraftNotice(null);
    setAskedAs({});
    setWords({});
    setSiteDraftUnread(true);
    try {
      if (await openSiteDraft(token)) setFormNonce((nonce) => nonce + 1);
    } finally {
      setOpeningCleared(false);
      setFocusTitle(true);
    }
  }

  /** Delete the site's draft, then the browser's copy, and only then say the answers are gone. */
  async function discardDraft(scope: "shown" | "includingSite") {
    if (previewMode) return;
    const ownership = draftOwnership(resumeToken);
    if (ownership === "changed") return clearForm("reload");
    if (ownership !== "held") return setDraftNotice({ kind: "discardFailed", above: scope === "shown" });
    setIsSavingDraft(true);
    /**
     * A REQUEST THAT CAME BACK IS NOT A DELETION THAT HAPPENED. A 500 is an
     * ordinary response to `fetch`. On any failure the answers and the token
     * stay, because the token is the only thing that can delete the draft.
     */
    // Clearing what is shown must leave a separate or older site answer available.
    const keepUnread = scope === "shown" && (siteDraftUnread || olderOnSite);
    const siteDraftGone = keepUnread || !resumeToken || await deleteSiteDraft(shareToken, resumeToken, savedAt);
    setIsSavingDraft(false);
    // A browser that refused to keep the answers holds none.
    if (!siteDraftGone || (replaceHeld(localCopy.current, null) === "blocked" && !storageUnavailable)) {
      setDraftNotice({ kind: "discardFailed", above: scope === "shown" });
      return;
    }
    clearForm(keepUnread ? "keep" : "clear");
    if (!keepUnread) setDraftNotice({ kind: "discarded" });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingUploads > 0) return;
    if (previewMode || localProblem || held || !event.currentTarget.reportValidity()) return;
    setError(null);
    setFieldErrors({});

    const unconfirmed = visibleQuestions.find((question) => changedSinceAnswered(question.id));
    if (unconfirmed) {
      setError(portalMessageView(translator, "recovery.changed"));
      document.getElementById(surveyQuestionElementId(unconfirmed.id))?.focus();
      return;
    }

    const payloadAnswers = payloadOf(answers);

    if (payloadAnswers.length === 0) {
      const first = visibleQuestions.find((question) => question.required);
      if (first) {
        setFieldErrors({ [first.id]: portalMessageView(translator, "survey.requiredMissing") });
        document.getElementById(surveyQuestionElementId(first.id))?.focus();
      } else {
        setError(portalMessageView(translator, "survey.noAnswers"));
      }
      return;
    }

    setIsSubmitting(true);
    if (!requestId.current) {
      try { requestId.current = localStorage.getItem(requestKey) || crypto.randomUUID(); localStorage.setItem(requestKey, requestId.current); }
      catch { requestId.current = crypto.randomUUID(); }
    }
    try {
      const site = siteDraftNow();
      let unopened = draftOwnership(site.token) !== "held";
      let finishedDraft = unopened ? null : site.token;
      let revision = savedAt;
      if (!unopened && site.token && site.unread) {
        const opened = await openSiteDraft(site.token);
        // Answers that just came back are looked at before anything is sent.
        if (opened && (Object.entries(opened.answers).some(([id, answer]) => answers[id] !== answer) || opened.aside.length > aside.length)) {
          setFocusTitle(true);
          return;
        }
        unopened = !opened || draftOwnership(opened.token) !== "held";
        finishedDraft = unopened ? null : opened?.token ?? null;
        revision = opened?.savedAt;
      }
      const response = await fetch(`/api/engage/${shareToken}/survey/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          requestId: requestId.current,
          configurationVersionId: configurationVersionId || undefined,
          answers: payloadAnswers,
          submittedBy: submittedBy || undefined,
          // Names the draft this response finishes, so the server deletes it.
          // A part-finished copy of somebody's answers outliving the finished
          // one is data nobody asked us to keep.
          ...(finishedDraft ? { resumeToken: finishedDraft, savedAt: revision } : {}),
          website,
        }),
      });
      const payload = (await response.json()) as { error?: string; reason?: string; questionId?: string; sessionId?: string; receivedAt?: string; success?: boolean; draftCleanup?: string; previousReceipt?: PriorReceipt };
      if(response.status === 409 && payload.previousReceipt) { setFocusReceipt(true); setPriorReceipt(payload.previousReceipt); return; }
      if (response.status === 409) {
        refreshSurvey();
        return;
      }
      const closedBy = payload.error && closedAnswer(response.status);
      if (closedBy) {
        showClosed(closedBy);
        return;
      }
      if (!response.ok || payload.success !== true || !payload.sessionId) {
        // The route's validation messages are English literals (it returns a
        // `code` beside them, but the catalog has no key per
        // `SurveyAnswerErrorCode` yet — see the handoff). They are shown as the
        // server's own words, marked English, rather than passed off as the
        // participant's language.
        // Said once, beside the question it is about, and the resident is taken there.
        const refusedQuestion = payload.questionId
          ? document.getElementById(surveyQuestionElementId(payload.questionId))
          : null;
        if (payload.questionId && refusedQuestion) {
          setFieldErrors({
            [payload.questionId]: payload.reason === OUTSIDE_CAMPAIGN_AREA_REASON
              ? portalMessageView(translator, "portal.placeOutside")
              : payload.error ? englishSentence(payload.error) : portalMessageView(translator, "survey.reviewAnswer"),
          });
          // A question takes focus only once the form lets go.
          flushSync(() => setIsSubmitting(false));
          refusedQuestion.focus();
          return;
        }
        throw new Error(payload.error || "");
      }
      // A receipt proves the response arrived. Only confirmed cleanup retires its key.
      const keepDraft = unopened || Boolean(finishedDraft && (
        (payload.draftCleanup !== "removed" && payload.draftCleanup !== "missing") ||
        draftOwnership(finishedDraft) !== "held"
      ));
      opening.current += 1;
      const sentAnswers = Object.fromEntries(payloadAnswers.map(({ questionId, answer }) => [questionId, answer]));
      const receipt = surveyReceipt(
        payload.sessionId,
        payload.receivedAt ?? null,
        submittedBy,
        // In the survey's order, whatever order they were answered in.
        visibleQuestions
          .filter((question) => question.id in sentAnswers)
          .map((question) => answerWords(question.id, sentAnswers[question.id], shownWording(question), translator))
      );
      setReceiptWords(receipt);
      const copy = localCopy.current;
      // Kept at once: the form may have been closed before this reply came.
      if (copy.text) replaceHeld(copy, JSON.stringify({ ...JSON.parse(copy.text), answers: sentAnswers, submittedBy, receiptId: payload.sessionId, receiptWords: receipt, siteDraft: null, savedAt: undefined, words: undefined, aside: undefined }));
      setSavedAt(undefined);
      if (keepDraft) {
        setSiteDraftUnread(true);
      } else {
        replaceHeld({ key: draftStorageKey, text: finishedDraft }, null);
        setResumeToken(null);
        setSiteDraftUnread(false);
      }
      setDraftNotice(null);
      // The receipt, here, kept and downloaded, is what was sent.
      setAnswers(sentAnswers);
      setWords({});
      setAside([]);
      setReceiptId(payload.sessionId);
      setSubmitted(true);
      setFocusReceipt(true);
    } catch (submitError) {
      const fromServer = submitError instanceof Error ? submitError.message : "";
      setError(fromServer ? englishSentence(fromServer) : portalMessageView(translator, "survey.submitFailed"));
    } finally {
      setIsSubmitting(false);
    }
  }

  // The portal already discloses fallback copy above the tabs.
  const draftNote = copyConflict
    ? portalMessageView(translator, "survey.draftNotKept")
    : storageUnavailable
      ? portalMessageView(translator, "recovery.storageUnavailable")
      : portalMessageView(translator, "survey.draftDeviceOnly", {
          save: translator.t("survey.saveForLater"),
          days: formatPortalNumber(SURVEY_DRAFT_RETENTION_DAYS, translator.bcp47),
        });

  /**
   * The draft notice as ONE sentence carrying the language it is in.
   *
   * Built through `portalMessageView` like every other run of copy on this form,
   * so a Spanish resident reads Spanish and a Farsi resident is TOLD the
   * sentence is English rather than having it pronounced as Farsi. The dates are
   * formatted for the participant's locale — a retention promise written
   * "7/3/2026" names a different day to most of the world.
   */
  function draftNoticeView(notice: DraftNotice): PortalDisclosureView {
    switch (notice.kind) {
      case "saved":
        return notice.expiresAt
          ? portalMessageView(translator, "survey.draftSaved", {
              date: formatPortalDate(notice.expiresAt, translator.bcp47, undefined),
            })
          : draftNote;
      case "restored":
        return notice.savedAt
          ? portalMessageView(translator, "survey.draftRestored", {
              date: formatPortalDate(notice.savedAt, translator.bcp47, undefined),
            })
          : portalMessageView(translator, "survey.answersRestored");
      case "notKept":
        return portalMessageView(translator, "survey.draftNotKept");
      case "gone":
        return portalMessageView(translator, "survey.draftGone");
      case "changed":
        return portalMessageView(translator, notice.answersBack ? "survey.changed" : "recovery.changed");
      case "checkFailed":
        return portalMessageView(translator, "survey.draftCheckFailed");
      case "discarded":
        return portalMessageView(translator, "survey.draftDiscarded");
      case "discardFailed":
        return portalMessageView(translator, "survey.draftDiscardFailed");
      case "saveFailed":
        // The route's own words when it sent any — English, and marked as such
        // rather than passed off as the participant's language.
        return notice.serverSentence
          ? englishSentence(notice.serverSentence)
          : portalMessageView(translator, "survey.draftSaveFailed");
    }
  }

  const saveNotice = draftNotice !== null && (["saved", "notKept", "saveFailed"].includes(draftNotice.kind) || (draftNotice.kind === "discardFailed" && !draftNotice.above));
  const offerNewDraft = broughtBack && !saveNotice;
  const draftBusy = held || localProblem !== null || pendingUploads > 0 || previewMode;
  // What came back may be somebody else's name, so the way to start over stays without a notice.
  const draftNoticeBox = draftNotice || offerNewDraft ? (
    <div
      className={cn(
        "rounded-lg border px-3 py-2 text-xs",
        // What a button just did is said beside that button. News about an
        // earlier visit, or an emptied form, is said above the questions.
        saveNotice ? "basis-full" : "mb-4",
        draftNotice && ["notKept", "saveFailed", "checkFailed", "discardFailed"].includes(draftNotice.kind)
          ? "border-red-300/80 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
          : "border-border/70 bg-muted/40 text-muted-foreground"
      )}
    >
      {draftNotice ? (
        <p role="status">
          <Copy of={draftNoticeView(draftNotice)} />
          {draftNotice.kind === "saved" && draftNotice.filesNotSaved ? (
            <>
              {" "}
              <Copy of={portalMessageView(translator, "survey.draftFilesNotSaved")} />
            </>
          ) : null}
          {offerNewDraft && draftNotice.kind !== "discardFailed" ? (
            <>
              {" "}
              <Copy of={portalMessageView(translator, "survey.notYours")} />
            </>
          ) : null}
        </p>
      ) : null}
      {draftNotice?.kind === "saveFailed" && draftNotice.changedDraft && !storageUnavailable ? (
        <Button type="button" variant="outline" disabled={draftBusy} onClick={() => clearForm("reopen")}>
          <PortalRecoveryCopy translator={translator} message="recovery.clearSaved" />
          {" · "}
          <Copy of={portalMessageView(translator, "survey.draftOpen")} />
        </Button>
      ) : null}
      {offerNewDraft ? (
        <button
          type="button"
          disabled={draftBusy}
          onClick={() => void discardDraft("shown")}
          className="min-h-11 font-medium text-foreground underline underline-offset-2 disabled:opacity-60"
        >
          <PortalRecoveryCopy translator={translator} message="recovery.new" />
        </button>
      ) : null}
    </div>
  ) : null;

  const hasUntranslatedCopy = !pageHasLanguageNotice && translator.locale !== PENDING_COPY_LOCALE;

  // The whole form is one language and one direction. Set here rather than
  // inherited: this is a client island reached through a tab, and a `dir` that
  // depends on an ancestor another surface owns is a `dir` that goes missing.
  const rootLanguage = { lang: translator.bcp47, dir: translator.direction } as const;

  if (priorReceipt && acceptingSubmissions && !closed) return <PortalPriorReceipt translator={translator} receipt={priorReceipt} campaign={campaignTitle} timeZone={timeZone} focus={focusReceipt} onContinue={() => { setFocusReceipt(false);requestId.current=crypto.randomUUID();try { localStorage.setItem(requestKey,requestId.current); } catch { /* The current draft remains usable. */ }setPriorReceipt(null);setError(null); }}/>;

  if (submitted) {
    return (
      <div className="public-success-state" {...rootLanguage}>
        {receiptId ? <p className="break-all"><PortalRecoveryCopy translator={translator} message="recovery.receipt"/> {receiptId}. <SaveReceipt translator={translator} id={receiptId} text={receiptWords ?? ""} /></p> : null}
        <CheckCircle2 className="mx-auto h-9 w-9 text-[color:var(--pine)]" />
        <h2 ref={receivedHeadingRef} tabIndex={-1} className="mt-4 text-xl font-semibold text-foreground focus:outline-none">
          <Copy of={portalMessageView(translator, "recovery.receipt")} />
        </h2>
        <p className="mt-2 text-sm text-muted-foreground"><Copy of={portalMessageView(translator, "survey.received")} /></p>
        <div className="mt-3 space-y-2 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">
            <Copy of={portalMessageView(translator, "portal.whatHappensNext")} />
          </p>
          <p>
            <Copy of={portalMessageView(translator, "portal.receivedDetail")} />
          </p>
          <p>
            <Copy of={portalMessageView(translator, "survey.reviewNotice")} />
          </p>
        </div>
        {storageUnavailable ? null : (
          <p className="mt-5 text-sm text-muted-foreground">
            <Copy of={portalMessageView(translator, "survey.sharedComputer")} />
          </p>
        )}
        <Button
          type="button"
          variant="outline"
          className="mt-3 h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere]"
          onClick={() => {
            clearForm(siteDraftUnread ? "reopen" : "clear");
          }}
        >
          <span>
            {storageUnavailable ? null : <PortalRecoveryCopy translator={translator} message="recovery.clearSaved" />}
            {acceptingSubmissions && !closed ? (
              <>{storageUnavailable ? null : " · "}<Copy of={portalMessageView(translator, "survey.submitAnother")} /></>
            ) : null}
          </span>
        </Button>
      </div>
    );
  }

  const unreadableCopy = localProblem ? <div role="alert"><p><PortalRecoveryCopy translator={translator} message="recovery.unreadable"/></p><Button type="button" onClick={() => { const raw=localStorage.getItem(localAnswerKey); if(!raw)return; const url=URL.createObjectURL(new Blob([raw],{type:'application/json'})); const link=document.createElement('a');link.href=url;link.download='unreadable-survey-draft.json';link.click();URL.revokeObjectURL(url); }}><PortalRecoveryCopy translator={translator} message="recovery.download"/></Button><Button type="button" onClick={() => { clearForm(); }}><PortalRecoveryCopy translator={translator} message="recovery.new"/></Button></div> : null;

  if (readOnly) {
    // The answers still in the form, in the survey's order, then those it had already set aside.
    const current = questions.filter(({ id }) => answers[id] !== undefined)
      .map(({ id }) => words[id] ?? answerWords(null, answers[id], undefined, translator));
    return (
      <div className="public-form-shell" {...rootLanguage}>
        <h2 ref={titleRef} tabIndex={-1} className="public-section-title mb-4 focus:outline-none"><Copy of={portalMessageView(translator, unavailable ? "survey.unavailable" : "survey.closed")} /></h2>
        {unreadableCopy}
        {draftNotice && ["checkFailed", "discarded", "discardFailed"].includes(draftNotice.kind) ? (
          <p role="status" className="mb-4 text-sm text-muted-foreground"><Copy of={draftNoticeView(draftNotice)} /></p>
        ) : null}
        <UnsentSurvey
          answers={[...current, ...asideWords]}
          submittedBy={submittedBy}
          translator={translator}
          clearing={draftBusy}
          onClear={() => void discardDraft("shown")}
        />
        {resumeToken && (siteDraftUnread || olderOnSite) && current.length === 0 && aside.length === 0 ? (
          <Button type="button" variant="outline" disabled={draftBusy} aria-busy={openingCleared} onClick={() => void openCleared(resumeToken)}>
            <Copy of={portalMessageView(translator, "survey.draftOpen")} />
          </Button>
        ) : null}
        {previewMode ? null : <UnsentInBrowser shareToken={shareToken} translator={translator} except={localAnswerKey} />}
      </div>
    );
  }

  return (
    <form className="public-form-shell" aria-busy={!ready && !localProblem} onSubmit={handleSubmit} {...rootLanguage}>
      <h2 ref={titleRef} tabIndex={-1} className="public-section-title mb-4 focus:outline-none"><Copy of={portalMessageView(translator, "survey.title")} /></h2>
      {unreadableCopy}
      {hasUntranslatedCopy ? (
        <p
          className={cn(
            "mb-4 rounded-lg border px-3 py-2 text-xs",
            "border-amber-300/70 bg-amber-50/70 text-amber-900",
            "dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
          )}
        >
          <Copy of={portalMessageView(translator, "language.partialNotice", { language: translator.nativeName })} />
        </p>
      ) : null}

      {/*
        Said BEFORE the questions, once, when the survey actually has a
        condition in it. A resident who watches a question disappear as they
        answer has been given no reason to trust the form unless it said this
        first — and a survey with no conditions must not claim to have any.
      */}
      {hasConditionalQuestions ? (
        <p className="mb-4 text-xs text-muted-foreground">
          <Copy of={portalMessageView(translator, "survey.conditionalNote")} />
        </p>
      ) : null}

      {saveNotice ? null : draftNoticeBox}
      {notSent.length > 0 ? <WordsNotSent heading="survey.notSent" entries={notSent} translator={translator} /> : null}

      {/* `inert` as well: a map is a canvas, and `disabled` does not reach it. */}
      <fieldset key={formNonce} disabled={held} inert={held} className="min-w-0 space-y-4">
        {/*
          ONLY THE QUESTIONS THAT APPLY. A question gated on an earlier answer is
          not rendered disabled or greyed — it is absent, because a form that
          shows somebody eight questions they cannot answer is the burden this
          feature exists to remove. The server re-decides the same thing before
          storing anything.
        */}
        {visibleQuestions.map((question) => (
          <QuestionField
            onUploadChange={(change) => setPendingUploads((count) => count + change)}
            key={question.questionType === "budget_allocation" ? question.id : `${question.id}:${widgetRevisions[question.id] ?? 0}`}
            question={question}
            translator={translator}
            shareToken={shareToken}
            error={fieldErrors[question.id]}
            // Read when the box is drawn, so what it shows is what is sent.
            initialAnswer={stillOffered(question, answers[question.id]) ? answers[question.id] : undefined}
            onChange={(answer, line) => setAnswer(question.id, answer, line)}
            onKeep={changedSinceAnswered(question.id) ? () => keepAnswer(question) : undefined}
            answerGone={!stillOffered(question, answers[question.id])}
            earlierWords={words[question.id]}
            previewMode={previewMode}
          />
        ))}

        <div className="space-y-1.5">
          <label htmlFor="survey-submitted-by" className="text-sm font-medium text-foreground">
            <Copy of={portalMessageView(translator, "portal.nameLabel")} />{" "}
            <span className="font-normal text-muted-foreground">
              (<Copy of={portalMessageView(translator, "survey.optional")} />)
            </span>
          </label>
          {/*
            The translated hint replaces the old English "Leave blank to respond
            anonymously" placeholder: it carries the same fact — this is
            optional — in the participant's language, and a placeholder cannot be
            marked with a `lang` of its own.
          */}
          <p id="survey-submitted-by-hint" className="text-xs text-muted-foreground">
            <Copy of={portalMessageView(translator, "survey.nameHint")} />
          </p>
          <Input
            id="survey-submitted-by"
            aria-describedby="survey-submitted-by-hint"
            value={submittedBy}
            maxLength={200}
            onChange={(event) => {
              if (held) return;
              markEdited();
              setSubmittedBy(event.target.value);
            }}
          />
        </div>
      </fieldset>

      {/*
        Honeypot. Hidden from real users; bots fill it in. Deliberately NOT
        translated: it is `aria-hidden`, so no participant and no screen reader
        ever reads it, and a translated honeypot would be a tell.

        Clip it in place so it cannot expand right-to-left page overflow.
      */}
      <div className="sr-only" aria-hidden="true">
        <label htmlFor="survey-website">Website</label>
        <input
          id="survey-website"
          disabled={!ready}
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(event) => setWebsite(event.target.value)}
        />
      </div>

      {error ? (
        <p role="alert" className="mb-4 mt-4 rounded-xl border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          <Copy of={error} />
        </p>
      ) : null}

      {/*
        SAVE AND FINISH LATER, stated with exactly what it does.
        `survey.draftDeviceOnly` is not decoration: the resume credential is held
        in THIS browser and nowhere else, so a resident who saves on a library
        computer and comes back on their phone would otherwise find their answers
        missing with no explanation. The retention number in that sentence is the
        same constant the server writes into the row's expiry.
      */}
      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-border/60 px-3 py-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={draftBusy}
          onClick={(event) => {
            // A draft may omit required answers, but must not send the last
            // valid allocation while a different amount is on screen.
            const invalid = event.currentTarget.form?.querySelector<HTMLInputElement>("input[data-budget]:invalid");
            if (invalid) {
              invalid.reportValidity();
              return;
            }
            void saveDraft();
          }}
        >
          {isSavingDraft ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <Copy
            of={
              isSavingDraft
                ? portalMessageView(translator, "survey.savingDraft")
                : portalMessageView(translator, "survey.saveForLater")
            }
          />
        </Button>
        {resumeToken ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={draftBusy}
            onClick={() => void discardDraft("includingSite")}
          >
            <Trash2 className="h-4 w-4" />
            <Copy of={portalMessageView(translator, "survey.draftDiscard")} />
          </Button>
        ) : null}
        {resumeToken && (openingCleared || (!siteDraftUnread && Object.keys(answers).length === 0 && Object.keys(askedAs).length > 0)) ? (
          <Button type="button" variant="ghost" size="sm" disabled={draftBusy} aria-busy={openingCleared} onClick={() => void openCleared(resumeToken)}>
            {openingCleared ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}
            <Copy of={portalMessageView(translator, "survey.draftOpen")} />
          </Button>
        ) : null}
        {saveNotice ? draftNoticeBox : null}
        {/* A save this browser holds only the key to is described by its own notice. */}
        {(storageUnavailable && draftNotice?.kind === "saved") || draftNotice?.kind === "notKept" ? null : (
          <p role={copyConflict ? "alert" : undefined} className="basis-full text-xs text-muted-foreground">
            <Copy of={draftNote} />
          </p>
        )}
      </div>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          <Copy of={portalMessageView(translator, "survey.reviewNotice")} />
        </p>
        <Button
          type="submit"
          disabled={draftBusy}
          className="whitespace-normal h-auto min-h-11 justify-center sm:min-w-[13rem]"
        >
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          <Copy of={isSubmitting ? portalMessageView(translator, "survey.submitting") : portalMessageView(translator, "survey.submit")} />
        </Button>
      </div>
    </form>
  );
}
