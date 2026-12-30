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

/** Keep layout breaks next to figures, including detached signs and leading
 * decimals. Use one character as before so ordinary prose and offsets stay stable. */
export function layoutSeparator(left: string, right: string, separator: "\t" | "\n"): string {
  return /[\p{N}+$−-]/u.test(left + right) || right === "." ? separator : " ";
}

export function normalizePageText(input: string): string {
  return stripControlChars(input)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, (gap, index, page) =>
      layoutSeparator(page[index - 1] ?? "", page[index + gap.length] ?? "", "\t"))
    .trim();
}
