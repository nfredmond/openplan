import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * A FAILED SAVE NEVER SHOWS THE DATABASE'S OWN TEXT.
 *
 * Routes used to answer `{ details: error.message }`, and the forms print
 * `details` first, so a planner read "new row violates row-level security
 * policy for table ...". The text belongs in the audit log. A failed save
 * answers with `saveFailedResponse` from lib/http/write-outcome.ts.
 *
 * The rule: a JSON reply with status 500, and a `details` field at any status
 * but 400 (what the form sent), holds no caught or returned error's `.message`.
 *
 * Blind category: a message copied to another variable first, and a refusal
 * below 500 in `error`, which is often a sentence OpenPlan wrote.
 */
const API_DIR = path.resolve(__dirname, "../app/api");

function readsMessage(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node) && node.name.text === "message") return true;
  return ts.forEachChild(node, readsMessage) ?? false;
}

function rawErrorReplies(source: string): number[] {
  const file = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && /^(Next)?Response\.json$/.test(node.expression.getText(file))) {
      const [body, init] = node.arguments;
      const status = /\bstatus: (\d+)/.exec(init?.getText(file) ?? "")?.[1];
      const details = status !== "400" && body && ts.isObjectLiteralExpression(body)
        ? body.properties.filter((property) => property.name?.getText(file) === "details")
        : [];
      if ((status === "500" && body && readsMessage(body)) || details.some(readsMessage)) {
        lines.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

describe("no database text in API replies", () => {
  it("finds none in any route", () => {
    const routes = readdirSync(API_DIR, { recursive: true, encoding: "utf8" }).filter((name) => /route\.ts$/.test(name));
    expect(routes.length).toBeGreaterThan(200);
    const found = routes.flatMap((name) =>
      rawErrorReplies(readFileSync(path.join(API_DIR, name), "utf8")).map((line) => `${name}:${line}`)
    );
    expect(found).toEqual([]);
  });

  it("catches each shape that shipped, and leaves a written sentence alone", () => {
    expect(rawErrorReplies(`NextResponse.json({ error: "Failed", details: error.message }, { status: 500 })`)).toEqual([1]);
    expect(rawErrorReplies(`NextResponse.json({ error: error.message }, { status: 500 })`)).toEqual([1]);
    expect(rawErrorReplies(`NextResponse.json({ error: "Failed", details: r.error?.message ?? "x" }, { status: 503 })`)).toEqual([1]);
    expect(rawErrorReplies(`NextResponse.json({ error: runCap.message }, { status: 429 })`)).toEqual([]);
    expect(rawErrorReplies(`saveFailedResponse(error, "Failed to create client")`)).toEqual([]);
  });
});
