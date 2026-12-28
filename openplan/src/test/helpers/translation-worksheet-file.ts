import { parse } from "csv-parse/sync";

/** A downloaded worksheet as the rows a spreadsheet shows. */
export function openedWorksheet(csv: string): string[][] {
  return parse(csv, { bom: true }) as string[][];
}

/** What a spreadsheet does on save: RFC 4180 quoting, CRLF rows, no knowledge of our prefixing. */
export function savedBySpreadsheet(records: string[][], delimiter = ","): string {
  const quote = (cell: string) => (cell.includes('"') || cell.includes(delimiter) || /[\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);
  return `\ufeff${records.map((record) => record.map(quote).join(delimiter)).join("\r\n")}\r\n`;
}

/** Type words into the Translation column by key, optionally change rows, and save. */
export function filledWorksheet(csv: string, words: Record<string, string>, change: (records: string[][]) => void = () => {}, delimiter = ","): string {
  const records = openedWorksheet(csv);
  const translation = records[0].indexOf("Translation");
  for (const record of records.slice(1)) if (record[0] in words) record[translation] = words[record[0]];
  change(records);
  return savedBySpreadsheet(records, delimiter);
}
