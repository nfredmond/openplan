import { describe, expect, it } from "vitest";
import type { CampaignTranslatableField, CampaignTranslationEntry } from "@/lib/engagement/campaign-translations";
import { filledWorksheet, openedWorksheet } from "./helpers/translation-worksheet-file";
import { buildWorksheet, decodeWorksheet, parseWorksheet, worksheetFileName } from "@/lib/engagement/translation-worksheet";

const id = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function field(n: number, sourceText: string, extra: Partial<CampaignTranslatableField> = {}): CampaignTranslatableField {
  return { key: `category:${id(n)}:label`, entity: "category", entityId: id(n), field: "label", label: `Topic ${n}`, sourceText,
    multiline: false, group: "category", groupKey: "categories", groupLabel: "Topics", ...extra } as CampaignTranslatableField;
}
const fields = [
  field(1, "Sidewalks, crossings and \"safe routes\""),
  field(2, "-- see the map"),
  field(3, "=SUM(A1:A2) is not a formula here"),
  field(4, "First line\nSecond line"),
  field(5, "'-5 degrees"),
  field(6, "\u00a0Bus stops\ufeff"),
];
const saved: CampaignTranslationEntry[] = [
  { fieldKey: fields[0].key, locale: "ar", text: "الأرصفة", source: "operator", model: null, stale: false },
  { fieldKey: fields[1].key, locale: "ar", text: "- انظر الخريطة", source: "machine", model: "SYNTHETIC model", stale: true },
  { fieldKey: fields[2].key, locale: "es", text: "SYNTHETIC other language", source: "operator", model: null, stale: false },
];
const current = (entries = saved, locale = "ar") => (key: string) => entries.find((entry) => entry.locale === locale && entry.fieldKey === key)?.text ?? "";

function opened(csv: string): string[][] {
  return openedWorksheet(csv);
}
function filled(words: Record<string, string>, change?: (records: string[][]) => void, delimiter = ","): string {
  return filledWorksheet(buildWorksheet(fields, saved, "ar"), words, change, delimiter);
}
/** `now` is what is saved when the file comes back; `box` is what the page shows, when a draft differs from it. */
function read(csv: string, locale = "ar", against = fields, now = saved, box = now) {
  return parseWorksheet(csv, { fields: against, locale, current: current(box, locale), saved: current(now, locale) });
}
const savedAs = (index: number, text: string) => saved.map((entry) => (entry.fieldKey === fields[index].key && entry.locale === "ar" ? { ...entry, text } : entry));

describe("translation worksheet", () => {
  it("writes one row for each public string, with the saved wording and a byte-order mark", () => {
    const csv = buildWorksheet([...fields, field(7, "Retired wording", { available: false })], saved, "ar");
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const records = opened(csv);
    expect(records[0]).toEqual(["Key", "Language", "Where it appears", "Original text", "Translation", "Has a translation now", "Translation at download (do not change)"]);
    expect(records.slice(1).map((record) => record[0])).toEqual(fields.map((entry) => entry.key));
    expect(records[1]).toEqual([fields[0].key, "ar", "Topics: Topic 1", fields[0].sourceText, "الأرصفة", "Yes", "الأرصفة"]);
    expect(records[2][5]).toBe("Machine (original changed since)");
    expect(records[2][6]).toBe(records[2][4]);
    expect(records[3].slice(4)).toEqual(["", "No", ""]);
  });

  it("does not hand a spreadsheet a cell it would run as a formula", () => {
    const records = opened(buildWorksheet(fields, saved, "ar"));
    expect(records[2][3]).toBe("'-- see the map");
    expect(records[2][4]).toBe("'- انظر الخريطة");
    expect(records[3][3]).toBe("'=SUM(A1:A2) is not a formula here");
    expect(records[5][3]).toBe("''-5 degrees");
  });

  it("reads a filled worksheet back to the same keys and words", () => {
    const words: Record<string, string> = {
      [fields[0].key]: "الأرصفة، المعابر و\"الطرق الآمنة\"",
      [fields[1].key]: "-- راجع الخريطة",
      [fields[2].key]: "first line\r\nsecond line, with a comma",
      [fields[3].key]: "'quoted' and \"double\"",
      [fields[4].key]: "'-5 درجات",
      [fields[5].key]: "\u00a0مواقف الحافلات\u00a0",
    };
    // A spreadsheet shows our apostrophe prefix as text and saves it back, so the
    // translator's own leading hyphen arrives bare and an apostrophe one arrives doubled.
    const result = read(filled({ ...words, [fields[4].key]: "''-5 درجات" }));
    expect(result).toMatchObject({ ok: true, blank: 0, unchanged: 0, untouched: 0, stale: [] });
    if (!result.ok) throw new Error("refused");
    expect(Object.fromEntries(result.apply.map((row) => [row.key, row.text]))).toEqual({ ...words, [fields[2].key]: "first line\nsecond line, with a comma" });
    expect(result.apply.map((row) => row.row)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(result.apply[0].label).toBe("Topics: Topic 1");
  });

  it("returns the saved wording unchanged when the file comes back untouched", () => {
    expect(read(buildWorksheet(fields, saved, "ar"))).toEqual({ ok: true, apply: [], blank: 4, unchanged: 2, untouched: 0, stale: [] });
  });

  it("does not put download-day wording back over a translation saved since", () => {
    // Downloaded with the old wording, corrected by a colleague, and returned with only another row filled in.
    const result = read(filled({ [fields[2].key]: "ترجمة" }), "ar", fields, savedAs(0, "الأرصفة المصححة"));
    expect(result).toMatchObject({ ok: true, untouched: 1, unchanged: 1, stale: [] });
    if (!result.ok) throw new Error("refused");
    expect(result.apply.map((row) => row.key)).toEqual([fields[2].key]);
  });

  it("does not put download-day wording back over wording typed on the page since", () => {
    const result = read(filled({ [fields[2].key]: "ترجمة" }), "ar", fields, saved, savedAs(0, "مسودة"));
    expect(result).toMatchObject({ ok: true, untouched: 1, unchanged: 1, stale: [] });
    if (!result.ok) throw new Error("refused");
    expect(result.apply.map((row) => row.key)).toEqual([fields[2].key]);
  });

  it("reports a row the translator changed when the saved translation has moved since the download", () => {
    const corrected = filled({ [fields[0].key]: "أرصفة المترجم" });
    // The saved wording is still what the translator started from: the correction loads.
    expect(read(corrected)).toMatchObject({ ok: true, stale: [], apply: [{ row: 2, key: fields[0].key, text: "أرصفة المترجم" }] });
    // A colleague saved other wording meanwhile: listed, never applied.
    expect(read(corrected, "ar", fields, savedAs(0, "الأرصفة المصححة")))
      .toMatchObject({ ok: true, apply: [], untouched: 0, stale: [{ row: 2, label: "Topics: Topic 1", reason: "saved" }] });
    // A first translation where a colleague has saved one since the download.
    const first = filled({ [fields[2].key]: "ترجمة" });
    const since: CampaignTranslationEntry[] = [...saved, { fieldKey: fields[2].key, locale: "ar", text: "ترجمة الزميل", source: "operator", model: null, stale: false }];
    expect(read(first, "ar", fields, since)).toMatchObject({ ok: true, apply: [], stale: [{ row: 4, reason: "saved" }] });
    // Withdrawn since the download: nothing saved is replaced, so the correction loads.
    expect(read(corrected, "ar", fields, saved.filter((entry) => entry.fieldKey !== fields[0].key)))
      .toMatchObject({ ok: true, stale: [], apply: [{ row: 2, text: "أرصفة المترجم" }] });
  });

  it("reads a saved translation a spreadsheet rewrote in both columns as untouched", () => {
    // Excel opens "1-2" as a date and saves "2-Jan" in the Translation cell and in its download copy alike.
    const ranges = [field(9, "1-2 trips a week")];
    const before: CampaignTranslationEntry[] = [{ fieldKey: ranges[0].key, locale: "ar", text: "1-2", source: "operator", model: null, stale: false }];
    const csv = filledWorksheet(buildWorksheet(ranges, before, "ar"), {}, (records) => { records[1][4] = "2-Jan"; records[1][6] = "2-Jan"; });
    expect(parseWorksheet(csv, { fields: ranges, locale: "ar", current: current(before), saved: current(before) }))
      .toEqual({ ok: true, apply: [], blank: 0, unchanged: 0, untouched: 1, stale: [] });
  });

  it("leaves a saved translation alone when its row comes back blank", () => {
    const result = read(filled({ [fields[0].key]: "  ", [fields[2].key]: "جديد" }));
    expect(result).toMatchObject({ ok: true, blank: 4, unchanged: 1 });
    if (!result.ok) throw new Error("refused");
    expect(result.apply.map((row) => row.key)).toEqual([fields[2].key]);
  });

  it("reports a row whose original wording has changed and does not apply it", () => {
    const now = fields.map((entry, index) => (index === 2 ? { ...entry, sourceText: "Reworded since the download" } : entry));
    const result = read(filled({ [fields[2].key]: "ترجمة", [fields[3].key]: "سطر" }), "ar", now);
    if (!result.ok) throw new Error("refused");
    expect(result.stale).toEqual([{ row: 4, label: "Topics: Topic 3", reason: "changed" }]);
    expect(result.apply.map((row) => row.key)).toEqual([fields[3].key]);
  });

  it("treats rewritten line endings and outer space in the original as the same wording", () => {
    const result = read(filled({ [fields[3].key]: "سطر" }, (records) => { records[4][3] = " First line\r\nSecond line "; }));
    expect(result).toMatchObject({ ok: true, stale: [] });
  });

  it("treats a recomposed accent in the original as the same wording, and a changed letter as a change", () => {
    const accented = [field(8, "Caf\u00e9 hours")];
    const file = (original: string) => filledWorksheet(buildWorksheet(accented, [], "ar"), { [accented[0].key]: "ساعات" }, (records) => { records[1][3] = original; });
    const reading = (original: string) => parseWorksheet(file(original), { fields: accented, locale: "ar", current: () => "", saved: () => "" });
    expect(reading("Cafe\u0301 hours")).toMatchObject({ ok: true, stale: [], apply: [{ text: "ساعات" }] });
    expect(reading("Cafe hours")).toMatchObject({ ok: true, apply: [], stale: [{ row: 2, reason: "changed" }] });
    expect(reading("caf\u00e9 hours")).toMatchObject({ ok: true, apply: [], stale: [{ row: 2, reason: "changed" }] });
  });

  it("reports a short answer a spreadsheet turned into a date, without loading it", () => {
    // Nobody reworded the campaign: Excel opened the answer option "1-2" as a date and saved "2-Jan".
    const options = [field(10, "1-2")];
    const csv = filledWorksheet(buildWorksheet(options, [], "ar"), { [options[0].key]: "١-٢" }, (records) => { records[1][3] = "2-Jan"; });
    expect(parseWorksheet(csv, { fields: options, locale: "ar", current: () => "", saved: () => "" }))
      .toMatchObject({ ok: true, apply: [], stale: [{ row: 2, label: "Topics: Topic 10", reason: "changed" }] });
  });

  it("does not load wording for a string that is no longer on the public page", () => {
    const now = fields.map((entry, index) => (index === 3 ? { ...entry, available: false } : entry));
    const result = read(filled({ [fields[3].key]: "سطر" }), "ar", now);
    expect(result).toMatchObject({ ok: true, apply: [], stale: [{ row: 5, label: "Topics: Topic 4", reason: "removed" }] });
  });

  it.each([
    ["an unknown key", (records: string[][]) => { records[3][0] = `category:${id(99)}:label`; }, /^Row 4 has a key this campaign does not use/],
    ["a repeated key", (records: string[][]) => { records.push([...records[2]]); }, /^Row 8 repeats a key from an earlier row/],
    ["a missing key", (records: string[][]) => { records[5][0] = ""; }, /^Row 6 has no key/],
    ["a translation over the limit", (records: string[][]) => { records[2][4] = "あ".repeat(8001); }, /^Row 3 has a translation over 8,000 characters/],
    ["no Key column", (records: string[][]) => { for (const record of records) record.shift(); }, /needs exactly one column named Key\./],
    ["two Translation columns", (records: string[][]) => { for (const record of records) record.push(record[4]); }, /needs exactly one column named Translation\./],
    ["no Original text column", (records: string[][]) => { records[0][3] = "Notes"; }, /needs exactly one column named Original text\./],
    ["no copy of the translation at download", (records: string[][]) => { for (const record of records) record.pop(); }, /needs exactly one column named Translation at download \(do not change\)\./],
  ])("refuses a file with %s and names the row", (_name, change, message) => {
    const result = read(filled({ [fields[2].key]: "ترجمة" }, change));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("accepted");
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatch(message);
  });

  it("identifies multiple missing or repeated headings as separate columns", () => {
    const result = read("Route,Trips\nExample,2");
    expect(result).toMatchObject({ ok: false, problems: [
      "These columns must each appear once in the first row. Check Key, Language, Original text, Translation, Translation at download (do not change). Use the worksheet downloaded from this page.",
    ] });
  });

  it("names every unknown row", () => {
    const result = read(filled({}, (records) => { records[1][0] = "nope"; records[4][0] = "campaign:x:title"; records[6][0] = "also nope"; }));
    expect(result).toEqual({ ok: false, problems: ["Rows 2, 5 and 7 have keys this campaign does not use. Check this is the worksheet for this campaign, or delete those rows."] });
  });

  it("names the first ten bad rows and counts the rest", () => {
    const many = Array.from({ length: 12 }, (_, index) => field(20 + index, `Topic ${index}`));
    const csv = filledWorksheet(buildWorksheet(many, [], "ar"), {}, (records) => { for (const record of records.slice(1)) record[0] = `x${record[0]}`; });
    expect(parseWorksheet(csv, { fields: many, locale: "ar", current: () => "", saved: () => "" })).toEqual({ ok: false, problems: [
      "Rows 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 and 2 more have keys this campaign does not use. Check this is the worksheet for this campaign, or delete those rows.",
    ] });
  });

  it("counts supplementary characters once, as the database does", () => {
    const longest = "😀".repeat(8000);
    const result = read(filled({ [fields[2].key]: longest }));
    if (!result.ok) throw new Error("refused");
    expect(result.apply[0].text).toBe(longest);
  });

  it("refuses a worksheet downloaded for another language", () => {
    const spanish = buildWorksheet(fields, saved, "es");
    expect(read(spanish, "ar")).toEqual({ ok: false, problems: ["This worksheet is for Spanish. Choose Spanish above, then load it again."] });
    expect(read(spanish, "es")).toMatchObject({ ok: true, unchanged: 1 });
    const mixed = read(filled({}, (records) => { records[2][1] = ""; }));
    expect(mixed).toEqual({ ok: false, problems: ["Row 3 is not marked ar in the Language column. Load a worksheet downloaded for Arabic."] });
  });

  it("reads a worksheet saved with semicolons", () => {
    const result = read(filled({ [fields[0].key]: "واحد; اثنان, ثلاثة" }, undefined, ";"));
    if (!result.ok) throw new Error(result.problems.join(" "));
    expect(result.apply).toEqual([{ row: 2, key: fields[0].key, label: "Topics: Topic 1", text: "واحد; اثنان, ثلاثة" }]);
  });

  it("skips empty rows without moving the row numbers", () => {
    const result = read(filled({ [fields[1].key]: "ترجمة" }, (records) => { records.splice(1, 0, ["", "", "", "", "", ""]); }));
    if (!result.ok) throw new Error("refused");
    expect(result.apply.map((row) => row.row)).toEqual([4]);
  });

  it("refuses text that is not a table and bytes that are not UTF-8", () => {
    expect(read("Key,Language,Original text,Translation,Translation at download (do not change)\r\n\"unclosed,ar,a,b,\r\n").ok).toBe(false);
    expect(decodeWorksheet(new Uint8Array([0x4b, 0x65, 0x79, 0x0a, 0xe9]).buffer)).toBeNull();
    expect(decodeWorksheet(new TextEncoder().encode("\ufeffKey,é").buffer as ArrayBuffer)).toBe("Key,é");
  });

  it("names the file for the campaign and language", () => {
    expect(worksheetFileName("es", "  Main Street: Safer Crossings!  ")).toBe("translation-worksheet-main-street-safer-crossings-es.csv");
    expect(worksheetFileName("ar", "الشارع")).toBe("translation-worksheet-ar.csv");
  });
});
