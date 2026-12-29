/** A named in-app link inside reply text. The drawer turns it into a real link. */
export function replyLink(label: string, href: string): string {
  return `[${label.replace(/[[\]]/g, "")}](${href})`;
}

export type ReplyTextPart = { text: string; href?: string };

// One leading slash and no backslash: a browser reads "//" and "/\" as another site.
const REPLY_LINK = /\[([^[\]]+)\]\((\/(?![/\\])[^\s()\\]*)\)/g;

/** Split reply text into plain text and named links. */
export function splitReplyLinks(text: string): ReplyTextPart[] {
  const parts: ReplyTextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(REPLY_LINK)) {
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    parts.push({ text: match[1], href: match[2] });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/**
 * The same records with any link written inside their text broken apart. Titles,
 * summaries and error messages go into replies as they were typed, and only a
 * link OpenPlan wrote with `replyLink` may become one.
 */
export function withoutRecordLinks<T>(value: T): T {
  if (typeof value === "string") return value.replace(/\]\(/g, "] (") as T;
  if (Array.isArray(value)) return value.map(withoutRecordLinks) as T;
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withoutRecordLinks(entry)])) as T;
  }
  return value;
}
