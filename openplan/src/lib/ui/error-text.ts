import { inWords } from "@/lib/text/words";

/** What to show for a caught error. A schema or JSON refusal is written for developers, so it takes the screen's own sentence. */
export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message && error.name !== "ZodError" && !(error instanceof SyntaxError)
    ? error.message : fallback;
}

const UNWRITTEN = /^(Invalid |Too (small|big)|Unrecognized key)/;
type Refusal = { path: readonly PropertyKey[]; message: string };

/** One line per refused box: the sentence the schema was given, or the box to check when it has none. `labels` names a path's first part as the screen does. */
export function schemaRefusals(issues: readonly Refusal[], labels: Record<string, string> = {}): string[] {
  return [...new Set(issues.map(({ path, message }) => {
    const [first, ...rest] = path.map((part) => typeof part === "number" ? String(part + 1)
      : String(part).replace(/Pct$/, "Percent").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());
    const box = first ? [labels[String(path[0])] ?? inWords(first), ...rest].join(" ") : "";
    if (!UNWRITTEN.test(message)) return box ? `${box}: ${message}` : message;
    return box ? `${box}: check this entry.` : "Check the entries.";
  }))];
}

/** The first reason for each refused box, by its path ("flows.0.endYear"), for showing beside that box. */
export function refusalsByBox(issues: readonly Refusal[]): Record<string, string> {
  const reasons: Record<string, string> = {};
  for (const { path, message } of issues)
    reasons[path.join(".")] ??= UNWRITTEN.test(message) ? "Check this entry." : message;
  return reasons;
}
