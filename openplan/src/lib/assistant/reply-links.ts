/** A named in-app link inside reply text. The drawer turns it into a real link. */
export function replyLink(label: string, href: string): string {
  return `[${label.replace(/[[\]]/g, "")}](${href})`;
}

export type ReplyTextPart = { text: string; href?: string };

const BARE_PATH_NAMES: Record<string, [list: string, record: string]> = {
  projects: ["Projects", "the project"],
  programs: ["Programs", "the program"],
  plans: ["Plans", "the plan"],
  rtp: ["RTP cycles", "the RTP cycle"],
  reports: ["Reports", "the report"],
  models: ["Models", "the model"],
  scenarios: ["Scenarios", "the scenario set"],
  "county-runs": ["Model runs", "the model run"],
  grants: ["Grants", "Grants"],
  explore: ["Analysis Studio", "Analysis Studio"],
};

const REPLY_LINK = new RegExp(
  `\\[([^\\]]+)\\]\\((\\/(?!\\/)[^\\s()]*)\\)|(?<![\\w/.])\\/(?:${Object.keys(BARE_PATH_NAMES).join("|")})(?![\\w-])[^\\s,;)]*`,
  "g"
);

/**
 * Split reply text into plain text and named links. A path written straight
 * into a sentence gets the page's name, so a planner never reads a raw address.
 */
export function splitReplyLinks(text: string): ReplyTextPart[] {
  const parts: ReplyTextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(REPLY_LINK)) {
    const index = match.index;
    const raw = match[0];
    const href = match[2] ?? raw.replace(/[.:]+$/, "");
    if (index > at) parts.push({ text: text.slice(at, index) });
    if (match[1]) {
      parts.push({ text: match[1], href });
      at = index + raw.length;
    } else {
      const [, section, record] = href.split(/[/?#]/);
      const names = BARE_PATH_NAMES[section];
      const isRecord = href.startsWith(`/${section}/`) && Boolean(record);
      parts.push({ text: names[isRecord ? 1 : 0], href });
      at = index + href.length;
    }
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
