import { parse as parseCsv } from "csv-parse/browser/esm/sync";
import { escapeCsvField } from "@/lib/export/csv";
import { TRANSLATION_LANGUAGE_LABELS, isTranslationLanguage } from "./translation-languages";
// TYPE-ONLY: `campaign-translations.ts` reaches node:crypto for the source hash.
// This file runs in the browser, so it compares the wording itself instead.
import type { CampaignTranslatableField, CampaignTranslationEntry } from "./campaign-translations";

/**
 * A worksheet a translator fills in outside OpenPlan, and the reader that takes
 * it back.
 *
 * The file is opened in a spreadsheet AND read back here, so its cells get the
 * shared formula neutralization (a source string beginning `=` must not run on
 * the translator's machine) with one addition that makes the prefix reversible:
 * text that already starts with apostrophes before a formula character gains
 * one more, and the reader takes exactly one off. `-5` and `'-5` both come back
 * as written.
 *
 * Nothing here saves or publishes. The reader only says which boxes to fill.
 */

/** PostgreSQL counts code points, so the limit is measured the same way. */
export const WORKSHEET_TRANSLATION_MAX = 8000;
export const WORKSHEET_FILE_MAX_BYTES = 10 * 1024 * 1024;

const COLUMNS = {
  key: "Key",
  language: "Language",
  where: "Where it appears",
  original: "Original text",
  translation: "Translation",
  status: "Has a translation now",
  /**
   * The saved wording on download day, a second copy the translator leaves
   * alone. It is how the reader tells a cell nobody edited from a correction,
   * and whether the saved wording moved while the file was away.
   */
  downloaded: "Translation at download (do not change)",
} as const;
const REQUIRED = [COLUMNS.key, COLUMNS.language, COLUMNS.original, COLUMNS.translation, COLUMNS.downloaded];
const APOSTROPHES_BEFORE_FORMULA = /^'+[=+\-@\t\r]/;

function writeCell(text: string): string {
  return escapeCsvField(APOSTROPHES_BEFORE_FORMULA.test(text) ? `'${text}` : text);
}
function readCell(text: string): string {
  return APOSTROPHES_BEFORE_FORMULA.test(text) ? text.slice(1) : text;
}
/**
 * A spreadsheet rewrites line endings and may recompose accented letters, and
 * the stored source hash ignores outer space. None of those is a rewording.
 */
function sameWording(left: string, right: string): boolean {
  const plain = (text: string) => text.replace(/\r\n?/g, "\n").normalize("NFC").trim();
  return plain(left) === plain(right);
}

export function worksheetFileName(locale: string, campaignTitle: string | null | undefined): string {
  const slug = (campaignTitle ?? "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return `translation-worksheet-${slug ? `${slug}-` : ""}${locale}.csv`;
}

/** One row per string a participant reads. Retained wording with no public source is left out. */
export function buildWorksheet(
  fields: CampaignTranslatableField[],
  entriesForLocale: CampaignTranslationEntry[],
  locale: string
): string {
  const saved = new Map(entriesForLocale.filter((entry) => entry.locale === locale).map((entry) => [entry.fieldKey, entry]));
  const lines = [Object.values(COLUMNS).map(writeCell).join(",")];
  for (const field of fields) {
    if (field.available === false) continue;
    const entry = saved.get(field.key);
    const status = !entry ? "No" : `${entry.source === "machine" ? "Machine" : "Yes"}${entry.stale ? " (original changed since)" : ""}`;
    lines.push([field.key, locale, `${field.groupLabel}: ${field.label}`, field.sourceText, entry?.text ?? "", status, entry?.text ?? ""].map(writeCell).join(","));
  }
  // The byte-order mark is what makes Excel read Arabic, Khmer and Chinese as UTF-8.
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

/** Null when the bytes are not UTF-8, which is what a plain "CSV" save from Excel produces. */
export function decodeWorksheet(bytes: ArrayBuffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export type WorksheetRow = { row: number; key: string; label: string; text: string };
/**
 * `changed`: the file's original text is not the campaign's. `removed`: the string
 * left the public page. `saved`: the saved translation is not the one the file
 * was downloaded with, so the translator worked from wording that has moved.
 */
export type WorksheetSkip = { row: number; label: string; reason: "changed" | "removed" | "saved" };
export type WorksheetReading =
  | { ok: false; problems: string[] }
  | {
      ok: true;
      /** Translations that differ from what the box holds now. */
      apply: WorksheetRow[];
      /** Rows left blank. The saved translation, if any, stays. */
      blank: number;
      /** Rows that already match the box. */
      unchanged: number;
      /**
       * Rows whose translation is still the copy taken at download while the box
       * now holds something else. Nobody edited them, so they are never applied:
       * loading one would put download-day wording back over newer wording.
       */
      untouched: number;
      /** Rows that cannot be matched to the campaign's wording as it is now. Never applied. */
      stale: WorksheetSkip[];
    };

/** A file with hundreds of bad rows names the first few and counts the rest. */
const ROWS_NAMED = 10;
function rowList(rows: number[]): string {
  const shown = rows.slice(0, ROWS_NAMED).map(String);
  const more = rows.length - shown.length;
  const text = more > 0
    ? `${shown.join(", ")} and ${more} more`
    : shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
  return `${rows.length === 1 ? "Row" : "Rows"} ${text}`;
}
function verb(rows: number[], one: string, many: string): string {
  return rows.length === 1 ? one : many;
}

/**
 * Read a completed worksheet against the campaign's CURRENT wording.
 *
 * Refuses the whole file, naming rows, when it cannot be matched safely: a
 * missing column, another language, a key this campaign does not use, a key
 * given twice, or a translation too long to save. A row whose original text or
 * saved translation is not what the file was downloaded with is reported and
 * never applied, and a row nobody edited is left out.
 */
export function parseWorksheet(
  text: string,
  options: {
    fields: CampaignTranslatableField[];
    locale: string;
    /** What the box for a field holds right now, draft or saved. */
    current: (fieldKey: string) => string;
    /** The saved translation for a field right now, empty when there is none. */
    saved: (fieldKey: string) => string;
  }
): WorksheetReading {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const headerLine = body.split(/\r?\n/, 1)[0] ?? "";
  // Spreadsheets in many locales save "CSV" with semicolons. Our own header has neither.
  const delimiter = headerLine.includes(",") ? "," : headerLine.includes(";") ? ";" : headerLine.includes("\t") ? "\t" : ",";
  let records: string[][];
  try {
    records = parseCsv(body, { delimiter, relax_column_count: true }) as string[][];
  } catch {
    return { ok: false, problems: ["This file could not be read as a worksheet. Save it as CSV UTF-8 and load it again."] };
  }
  const header = (records[0] ?? []).map((cell) => cell.trim().toLowerCase());
  const column = (name: string) => header.indexOf(name.toLowerCase());
  const missing = REQUIRED.filter((name) => column(name) < 0 || header.lastIndexOf(name.toLowerCase()) !== column(name));
  if (missing.length > 0) {
    return {
      ok: false,
      problems: [missing.length === 1
        ? `This file needs exactly one column named ${missing[0]}. Keep the first row as it was downloaded.`
        : `These columns must each appear once in the first row. Check ${missing.join(", ")}. Use the worksheet downloaded from this page.`],
    };
  }

  const fieldByKey = new Map(options.fields.map((field) => [field.key, field]));
  const cell = (record: string[], name: string) => record[column(name)] ?? "";
  const seen = new Set<string>();
  const noKey: number[] = [], otherLanguage: number[] = [], unknown: number[] = [], repeated: number[] = [], tooLong: number[] = [];
  const languages = new Set<string>();
  const reading: Extract<WorksheetReading, { ok: true }> = { ok: true, apply: [], blank: 0, unchanged: 0, untouched: 0, stale: [] };

  records.slice(1).forEach((record, index) => {
    if (record.every((value) => value.trim() === "")) return;
    const row = index + 2; // the spreadsheet's own row number: the header is row 1
    const key = cell(record, COLUMNS.key).trim();
    if (!key) { noKey.push(row); return; }
    const language = cell(record, COLUMNS.language).trim();
    if (language.toLowerCase() !== options.locale.toLowerCase()) { otherLanguage.push(row); languages.add(language.toLowerCase()); }
    const field = fieldByKey.get(key);
    if (!field) { unknown.push(row); return; }
    if (seen.has(key)) { repeated.push(row); return; }
    seen.add(key);
    const translation = readCell(cell(record, COLUMNS.translation)).replace(/\r\n?/g, "\n");
    if ([...translation].length > WORKSHEET_TRANSLATION_MAX) { tooLong.push(row); return; }
    const downloaded = readCell(cell(record, COLUMNS.downloaded)).replace(/\r\n?/g, "\n");
    const savedNow = options.saved(key);
    const label = `${field.groupLabel}: ${field.label}`;
    if (translation.trim() === "") reading.blank += 1;
    else if (translation === options.current(key).replace(/\r\n?/g, "\n")) reading.unchanged += 1;
    // Compared cell to cell, so a spreadsheet that rewrote both copies alike still reads as untouched.
    else if (translation === downloaded) reading.untouched += 1;
    else if (field.available === false) reading.stale.push({ row, label, reason: "removed" });
    else if (!sameWording(readCell(cell(record, COLUMNS.original)), field.sourceText)) reading.stale.push({ row, label, reason: "changed" });
    // With nothing saved now there is no newer wording for the row to replace.
    else if (savedNow.trim() !== "" && !sameWording(downloaded, savedNow)) reading.stale.push({ row, label, reason: "saved" });
    else reading.apply.push({ row, key, label, text: translation });
  });

  const problems: string[] = [];
  if (otherLanguage.length > 0) {
    const [only] = languages;
    const wanted = isTranslationLanguage(options.locale) ? TRANSLATION_LANGUAGE_LABELS[options.locale] : options.locale;
    problems.push(languages.size === 1 && isTranslationLanguage(only)
      ? `This worksheet is for ${TRANSLATION_LANGUAGE_LABELS[only]}. Choose ${TRANSLATION_LANGUAGE_LABELS[only]} above, then load it again.`
      : `${rowList(otherLanguage)} ${verb(otherLanguage, "is", "are")} not marked ${options.locale} in the Language column. Load a worksheet downloaded for ${wanted}.`);
  }
  if (noKey.length > 0) problems.push(`${rowList(noKey)} ${verb(noKey, "has", "have")} no key. Restore the Key column from the downloaded worksheet.`);
  if (unknown.length > 0) problems.push(`${rowList(unknown)} ${verb(unknown, "has a key", "have keys")} this campaign does not use. Check this is the worksheet for this campaign, or delete ${verb(unknown, "that row", "those rows")}.`);
  if (repeated.length > 0) problems.push(`${rowList(repeated)} ${verb(repeated, "repeats", "repeat")} a key from an earlier row. Keep one row for each key.`);
  if (tooLong.length > 0) problems.push(`${rowList(tooLong)} ${verb(tooLong, "has a translation", "have translations")} over 8,000 characters. Shorten ${verb(tooLong, "it", "them")}.`);
  return problems.length > 0 ? { ok: false, problems } : reading;
}
