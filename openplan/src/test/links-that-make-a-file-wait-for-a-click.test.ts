import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { posixRelative } from "./helpers/posix-path";

/**
 * A LINK TO A ROUTE HANDLER IS A PLAIN `<a>`, NEVER NEXT'S `Link`.
 *
 * `Link` fetches its target as soon as it scrolls into view. For a page that is
 * a cheap head start. For `/api/...` it runs the handler: opening a regional
 * plan's report built the whole plan as a web page and as a PDF before anyone
 * pressed anything. `/auth/...` handlers use up a one-time sign-in link.
 *
 * WHAT IT READS. The `href` of every component in `src/` (anything but a plain
 * HTML tag), with a name declared in the same file replaced by its own text.
 *
 * BLIND CATEGORIES. An address handed in as a prop or built in another file,
 * unless its name says it is a download or an export.
 */

const SRC = path.resolve(__dirname, "..");
const HANDLER = /["'`]\/(?:api|auth)\//;
const FILE_NAME = /(?:download|export)\w*(?:href|url)\b/i;

/** Components that take an address and render a plain `<a>` themselves. */
const PLAIN_ANCHORS = new Set(["ArtifactDownload"]);

function eagerLinks(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const declared = new Map<string, string>();
  const links: Array<{ tag: string; href: string; line: number }> = [];

  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const earlier = declared.get(node.name.text) ?? "";
      declared.set(node.name.text, `${earlier} ${node.initializer.getText(source)}`);
    }
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(source);
      const href = node.attributes.properties.find(
        (attribute): attribute is ts.JsxAttribute =>
          ts.isJsxAttribute(attribute) && attribute.name.getText(source) === "href"
      );
      if (/^[A-Z]/.test(tag) && !PLAIN_ANCHORS.has(tag) && href?.initializer) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        links.push({ tag, href: href.initializer.getText(source), line });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return links
    .filter(({ href }) => {
      const name = /^\{\s*(\w+)\s*\}$/.exec(href)?.[1];
      return HANDLER.test(name ? declared.get(name) ?? "" : href) || FILE_NAME.test(href);
    })
    .map(({ tag, href, line }) => `${file}:${line} <${tag} href=${href}>`);
}

function screenFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "test" ? [] : screenFiles(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

describe("links that make a file wait for a click", () => {
  it("never points a prefetching link at a route handler", () => {
    const files = screenFiles(SRC);
    expect(files.length).toBeGreaterThan(300);
    expect(files.flatMap((file) => eagerLinks(posixRelative(SRC, file), readFileSync(file, "utf8")))).toEqual([]);
  });

  it("finds an address written in place, named first, or carried as a download", () => {
    const planted = `
      const packet = \`/api/reports/\${id}/packet\`;
      const page = "/reports";
      const view = <>
        <Link href={\`/api/rtp-cycles/\${id}/export?format=pdf\`}>PDF</Link>
        <Link href={packet}>Packet</Link>
        <Link href={row.downloadHref}>File</Link>
        <NavLinkPill href="/auth/confirm">Confirm</NavLinkPill>
        <Link href={page}>Reports</Link>
        <Link href="/reports?export=1">Reports</Link>
        <a href="/api/projects/export/status">Status</a>
      </>;`;
    expect(eagerLinks("planted.tsx", planted).map((found) => found.split(" ")[0])).toEqual([
      "planted.tsx:5",
      "planted.tsx:6",
      "planted.tsx:7",
      "planted.tsx:8",
    ]);
  });
});
