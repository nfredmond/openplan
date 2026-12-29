/**
 * Grant-narrative grounding helpers.
 *
 * The narrative-draft route builds a numbered fact list (fact_1..fact_N)
 * from the workspace data it already assembles, requires the model to cite
 * facts with inline `[fact:N]` tokens, and validates the result with the
 * Planner Pack grounding contract (`@/lib/planner-pack/grounding`,
 * 'annotated' mode). This module holds the pure pieces shared by the route
 * and the UI: the fact-list type, the persisted grounding summary shape
 * (stored in funding_opportunity_narrative_drafts.grounding_json), the
 * display-side token stripper, and a defensive parser for stored JSON.
 */

import { splitSentences, type GroundedNarrative } from "@/lib/planner-pack/grounding";

/** FactBlock-like entry: a numbered workspace fact the model may cite. */
export type NarrativeFact = {
  fact_id: string;
  claim_text: string;
};

export type NarrativeGroundingSentence = {
  text: string;
  cited_fact_ids: string[];
  is_grounded: boolean;
  unknown_fact_ids: string[];
  /** Consequential figures the sentence asserts that appear in none of its cited facts. */
  unfaithful_claims: string[];
};

/**
 * Disclosure of the Knowledge Base read that fed a draft's fact list.
 *
 * A draft assembled while the uploaded-document search FAILED looks identical
 * to one whose corpus genuinely matched nothing — both carry zero
 * uploaded-document facts. The reviewer deciding whether to accept the draft
 * is owed the difference: "your documents said nothing relevant" and "your
 * documents were not consulted" are different sentences. This record keeps
 * them apart in the stored grounding, mirroring the three-way outcome of
 * `loadKnowledgeBaseExcerpts` (searched / failed / matched nothing).
 */
export type KnowledgeBaseGroundingDisclosure = {
  /** False when nothing was searched (blank query) — not evidence about the corpus. */
  searched: boolean;
  /** How many uploaded-document excerpts entered the citable fact list. */
  excerpt_count: number;
  /**
   * Non-null when the search could not run. `excerpt_count` is then 0 because
   * NOTHING WAS SEARCHED — never because nothing matched.
   */
  error: { message: string; schema_pending: boolean } | null;
};

/**
 * Persisted validation result for one draft. Mirrors the annotated-mode
 * `GroundedNarrative` (annotated mode keeps every sentence, so
 * `dropped_sentences` is always empty; it is stored anyway so the shape
 * stays honest if a strict-mode caller ever persists through this type).
 */
export type NarrativeDraftGrounding = {
  mode: "annotated";
  facts: NarrativeFact[];
  sentences: NarrativeGroundingSentence[];
  dropped_sentences: NarrativeGroundingSentence[];
  cited_fact_ids: string[];
  unknown_fact_ids: string[];
  grounded_sentence_count: number;
  total_sentence_count: number;
  is_fully_grounded: boolean;
  /**
   * Whether the numeric-faithfulness belt ran when this summary was computed.
   * Rows persisted before the belt existed parse as `false` — their
   * `is_fully_grounded` is a citation-only claim and must not be treated as
   * faithful by the export gate.
   */
  faithfulness_checked: boolean;
  /**
   * How the Knowledge Base read went, for draft kinds that consult uploaded
   * documents (report sections and RTP chapters). Absent on rows persisted
   * before the disclosure existed and on draft kinds that do not search the
   * KB — absence means "not recorded", never "searched and matched nothing".
   */
  knowledge_base?: KnowledgeBaseGroundingDisclosure;
};

/** Build sequential fact ids fact_1..fact_N over claim texts, skipping blanks. */
export function buildNarrativeFactList(claimTexts: Array<string | null | undefined>): NarrativeFact[] {
  const facts: NarrativeFact[] = [];
  for (const claimText of claimTexts) {
    const trimmed = claimText?.trim();
    if (!trimmed) continue;
    facts.push({ fact_id: `fact_${facts.length + 1}`, claim_text: trimmed });
  }
  return facts;
}

/** Render the numbered fact list as prompt lines (`[fact:N] claim`). */
export function renderNarrativeFactPromptLines(facts: NarrativeFact[]): string[] {
  return facts.map((fact) => `[fact:${fact.fact_id}] ${fact.claim_text}`);
}

/**
 * Map `fact_id -> claim_text` for the faithfulness belt in
 * `validateGroundedNarrative`. Pass this as the fourth argument so a sentence
 * that cites a valid fact but asserts a figure absent from that fact is caught.
 */
export function factClaimTextMap(facts: NarrativeFact[]): Map<string, string> {
  return new Map(facts.map((fact) => [fact.fact_id, fact.claim_text]));
}

/** Collapse an annotated-mode validation into the persisted summary. */
export function summarizeNarrativeGrounding(
  validated: GroundedNarrative,
  facts: NarrativeFact[]
): NarrativeDraftGrounding {
  const toSentence = (sentence: GroundedNarrative["sentences"][number]): NarrativeGroundingSentence => ({
    text: sentence.text,
    cited_fact_ids: sentence.citedFactIds,
    is_grounded: sentence.isGrounded,
    unknown_fact_ids: sentence.unknownFactIds,
    unfaithful_claims: sentence.unfaithfulClaims,
  });

  const sentences = validated.sentences.map(toSentence);

  return {
    mode: "annotated",
    facts,
    sentences,
    dropped_sentences: validated.droppedSentences.map(toSentence),
    cited_fact_ids: validated.citedFactIds,
    unknown_fact_ids: validated.unknownFactIds,
    grounded_sentence_count: sentences.filter((sentence) => sentence.is_grounded).length,
    total_sentence_count: sentences.length + validated.droppedSentences.length,
    is_fully_grounded: validated.isFullyGrounded,
    faithfulness_checked: validated.faithfulnessChecked,
  };
}

/** Matches the inline citation token; kept in sync with `grounding.ts`. */
const CITATION_TOKEN_PATTERN = /\[fact:[A-Za-z0-9][A-Za-z0-9_.-]*\]/g;

/**
 * Strip `[fact:N]` tokens for display. The stored draft_markdown keeps the
 * tokens (they are the provenance record); only the rendered view drops
 * them. Whitespace left behind by a removed token is collapsed so the prose
 * reads cleanly, without touching newlines (markdown structure survives).
 */
export function stripFactCitationTokens(markdown: string): string {
  return markdown
    .replace(CITATION_TOKEN_PATTERN, "")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

/** Whether two texts differ only in spacing or citation marks, which is not an edit. */
export function hasSameWords(left: string, right: string): boolean {
  const words = (text: string) => stripFactCitationTokens(text).replace(/\s+/g, " ");
  return words(left) === words(right);
}

/**
 * `typed` with its own paragraphs and spacing and `draft`'s citations, each after the word it follows in the
 * draft. The two texts must have the same words: the draft's citations are the checked ones, whatever marks
 * were removed or changed in the typed text.
 */
export function withDraftCitations(typed: string, draft: string): string {
  const mark = CITATION_TOKEN_PATTERN.source;
  const words = typed.replace(new RegExp(`[ \\t]*${mark}`, "g"), "");
  let result = "";
  let at = 0;
  draft.split(new RegExp(`(${mark})`)).forEach((piece, index) => {
    if (index % 2 === 1) {
      result += result ? ` ${piece}` : piece;
      return;
    }
    // Take as many characters of the typed text as this stretch of the draft has, not counting spaces.
    const from = at;
    for (let left = piece.replace(/\s/g, "").length; left > 0 && at < words.length; at += 1) {
      if (/\S/.test(words[at])) left -= 1;
    }
    result += words.slice(from, at);
  });
  return (result + words.slice(at)).trim();
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseSentence(value: unknown): NarrativeGroundingSentence | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.text !== "string") return null;
  if (!isStringArray(record.cited_fact_ids) || !isStringArray(record.unknown_fact_ids)) return null;
  if (typeof record.is_grounded !== "boolean") return null;
  return {
    text: record.text,
    cited_fact_ids: record.cited_fact_ids,
    is_grounded: record.is_grounded,
    unknown_fact_ids: record.unknown_fact_ids,
    // Tolerate pre-faithfulness rows that predate this field.
    unfaithful_claims: isStringArray(record.unfaithful_claims) ? record.unfaithful_claims : [],
  };
}

/**
 * Parse a stored `knowledge_base` disclosure, tolerating its absence (rows
 * persisted before the disclosure existed) and any malformed shape — an
 * unreadable disclosure parses as "not recorded", never as a clean search.
 */
function parseKnowledgeBaseDisclosure(value: unknown): KnowledgeBaseGroundingDisclosure | undefined {
  if (!value || typeof value !== "object") return undefined;
  const record = value as Record<string, unknown>;
  if (typeof record.searched !== "boolean" || typeof record.excerpt_count !== "number") {
    return undefined;
  }
  if (record.error === null || record.error === undefined) {
    return { searched: record.searched, excerpt_count: record.excerpt_count, error: null };
  }
  if (typeof record.error !== "object") return undefined;
  const errorRecord = record.error as Record<string, unknown>;
  if (typeof errorRecord.message !== "string") return undefined;
  return {
    searched: record.searched,
    excerpt_count: record.excerpt_count,
    error: { message: errorRecord.message, schema_pending: errorRecord.schema_pending === true },
  };
}

/**
 * Defensively parse a stored grounding_json value. Returns null for
 * pre-grounding drafts (null column) or malformed payloads instead of
 * letting a bad row break the panel.
 */
export function parseStoredNarrativeGrounding(value: unknown): NarrativeDraftGrounding | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.mode !== "annotated") return null;
  if (!Array.isArray(record.sentences)) return null;

  const sentences = record.sentences.map(parseSentence);
  if (sentences.some((sentence) => sentence === null)) return null;

  const droppedRaw = Array.isArray(record.dropped_sentences) ? record.dropped_sentences : [];
  const dropped = droppedRaw.map(parseSentence).filter(
    (sentence): sentence is NarrativeGroundingSentence => sentence !== null
  );

  const factsRaw = Array.isArray(record.facts) ? record.facts : [];
  const facts = factsRaw.flatMap((fact) => {
    if (!fact || typeof fact !== "object") return [];
    const factRecord = fact as Record<string, unknown>;
    return typeof factRecord.fact_id === "string" && typeof factRecord.claim_text === "string"
      ? [{ fact_id: factRecord.fact_id, claim_text: factRecord.claim_text }]
      : [];
  });

  const parsedSentences = sentences as NarrativeGroundingSentence[];

  return {
    mode: "annotated",
    facts,
    sentences: parsedSentences,
    dropped_sentences: dropped,
    cited_fact_ids: isStringArray(record.cited_fact_ids) ? record.cited_fact_ids : [],
    unknown_fact_ids: isStringArray(record.unknown_fact_ids) ? record.unknown_fact_ids : [],
    grounded_sentence_count:
      typeof record.grounded_sentence_count === "number"
        ? record.grounded_sentence_count
        : parsedSentences.filter((sentence) => sentence.is_grounded).length,
    total_sentence_count:
      typeof record.total_sentence_count === "number"
        ? record.total_sentence_count
        : parsedSentences.length + dropped.length,
    is_fully_grounded:
      typeof record.is_fully_grounded === "boolean"
        ? record.is_fully_grounded
        : parsedSentences.every((sentence) => sentence.is_grounded),
    // Legacy rows (pre-belt) parse as unchecked so the export gate never
    // treats a citation-only pass as a faithfulness pass.
    faithfulness_checked:
      typeof record.faithfulness_checked === "boolean" ? record.faithfulness_checked : false,
    ...(() => {
      const knowledgeBase = parseKnowledgeBaseDisclosure(record.knowledge_base);
      return knowledgeBase ? { knowledge_base: knowledgeBase } : {};
    })(),
  };
}

export type FlaggedNarrativeSentence = {
  text: string;
  reason: "missing_citation" | "unknown_fact_id" | "unfaithful_citation";
  unknown_fact_ids: string[];
  unfaithful_claims: string[];
};

/**
 * Sentences an operator should review: uncited, citing unknown fact ids, or
 * asserting a figure that appears in none of their cited facts.
 */
export function listFlaggedNarrativeSentences(
  grounding: NarrativeDraftGrounding
): FlaggedNarrativeSentence[] {
  return [...grounding.sentences, ...grounding.dropped_sentences]
    .filter((sentence) => !sentence.is_grounded)
    .map((sentence) => ({
      text: sentence.text,
      reason:
        sentence.cited_fact_ids.length === 0
          ? ("missing_citation" as const)
          : sentence.unknown_fact_ids.length > 0
            ? ("unknown_fact_id" as const)
            : ("unfaithful_citation" as const),
      unknown_fact_ids: sentence.unknown_fact_ids,
      unfaithful_claims: sentence.unfaithful_claims,
    }));
}

/**
 * Export gate for grant-facing documents. A narrative may only be committed to
 * a final, buyer/funder-facing artifact when every factual sentence is grounded
 * AND faithful — which requires that the faithfulness belt actually ran, so
 * legacy citation-only rows are never exportable on their stored verdict.
 * Callers assembling an export (not an in-progress draft) must refuse to ship
 * when this returns false and route `listFlaggedNarrativeSentences` to human
 * review instead of dropping content.
 *
 * Forward-looking contract: no automated export path exists yet — the grants
 * narrative currently leaves OpenPlan only through the operator-reviewed draft
 * panel. Any future export/download route MUST call this before shipping.
 */
export function isNarrativeExportable(grounding: NarrativeDraftGrounding): boolean {
  return grounding.is_fully_grounded && grounding.faithfulness_checked;
}

/** A sentence's words in order, lowercase, with citations and punctuation dropped. */
function sentenceWords(text: string): string {
  return (stripFactCitationTokens(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
}

/**
 * The sentences an operator's edit kept word for word, of those the draft
 * could not vouch for: every sentence that failed grounding, or every
 * sentence when the faithfulness check never ran or the grounding is
 * unreadable. An edit elsewhere in the text does not make these sentences the
 * operator's own; each must be reworded or removed. Case, spacing,
 * punctuation and citation tokens do not count as rewording.
 */
export function unverifiedSentencesKeptVerbatim(params: {
  draftMarkdown: string;
  grounding: NarrativeDraftGrounding | null;
  editedMarkdown: string;
}): string[] {
  const { draftMarkdown, grounding, editedMarkdown } = params;
  const unverified =
    grounding && grounding.faithfulness_checked
      ? listFlaggedNarrativeSentences(grounding).map((sentence) => sentence.text)
      : splitSentences(draftMarkdown);
  const editedWords = ` ${sentenceWords(editedMarkdown)} `;
  return unverified
    .filter((sentence) => {
      const words = sentenceWords(sentence);
      return words.length > 0 && editedWords.includes(` ${words} `);
    })
    .map((sentence) => stripFactCitationTokens(sentence));
}
