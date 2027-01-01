/**
 * Drop C0 control characters except tab / newline / carriage-return. NUL in
 * particular MUST go — Postgres text columns reject it and would fail the chunk
 * insert. Done by char code (no control-char regex) so it stays lint-clean.
 */
function stripControlChars(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code >= 32 || code === 9 || code === 10 || code === 13) {
      out += ch;
    }
  }
  return out;
}

// Keep even unsupported scales in the same passage as the figure. A reader
// must be able to see the ambiguity before accepting a number in isolation.
export const magnitudeWord = /(?:[kmb]|thousand|million|billion|trillion|bn|mn|mm|mln|bln|tn)\b/i;

/** Keep layout breaks next to figures, including detached signs and leading
 * decimals. A wide gap is weaker evidence of a column than an actual tab. */
export function layoutSeparator(left: string, right: string, separator: "\t" | "\n" | "  "): string {
  return /[\p{N}+$−-]/u.test(left + right) || right === "." ? separator : " ";
}

export function normalizePageText(input: string): string {
  return stripControlChars(input)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, (gap, index, page) =>
      layoutSeparator(page[index - 1] ?? "", page[index + gap.length] ?? "", gap.includes("\t") ? "\t" : "  "))
    .trim();
}
