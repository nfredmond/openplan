import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

/** Comments and names in code are free to differ. Only text that can be shown is read. */
const BRITISH =
  /\bprogrammes?\b|colour|authoris|organis(?:e|ation)|recognis|summaris|itemis|visualis|\banalys(?:e|ed|ing)\b|centre(?:s|d|line)?\b|metres?\b|behaviour|neighbour|label(?:led|ling)(?!by)|modell(?:ed|ing)|travell|totall(?:ed|ing)|judgement|\bdefence/i;

/** Official coordinate system names, and the other languages of the public pages. */
const NOT_OURS = /crs-registry\.generated\.ts$|portal-i18n[\\/]catalogs[\\/]/;

function britishTextIn(source: string, fileName: string): string[] {
  if (!BRITISH.test(source)) return [];
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const isText =
      ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node);
    // One bare word is usually a stored value or a name, not a sentence.
    if (isText && (ts.isJsxText(node) || /\s/.test(node.text)) && BRITISH.test(node.text)) {
      found.push(node.text.replace(/\s+/g, " ").trim().slice(0, 120));
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
}

it("sees British text and leaves comments, names and stored values alone", () => {
  const sample = [
    "// The programme's colour",
    'const colour = "metre";',
    "const a = `${colour} is recognised here`;",
    "const b = <p aria-labelledby=\"title\">The programme</p>;",
  ].join("\n");
  expect(britishTextIn(sample, "sample.tsx")).toEqual(["is recognised here", "The programme"]);
});

it("uses US spelling in every sentence the app can show", () => {
  const src = path.join(__dirname, "..");
  const found = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/^test[\\/]|\.test\.tsx?$/.test(file) && !NOT_OURS.test(file))
    .flatMap((file) => britishTextIn(readFileSync(path.join(src, file), "utf8"), file).map((text) => `${file}: ${text}`));
  expect(found).toEqual([]);
});
