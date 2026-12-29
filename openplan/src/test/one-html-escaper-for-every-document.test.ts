import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { esc, escapeXml, escOr } from "@/lib/export/html-escape";

/**
 * About twenty files each carried their own escaper, and two had drifted to
 * three characters out of five. A copy that drifts puts a resident's or a
 * vendor's text into a funder's document as markup.
 */
const SHARED = "src/lib/export/html-escape.ts";
/** The embed snippet a planner copies: an apostrophe there stays readable inside a double-quoted attribute. */
const KEPT = ["src/components/engagement/engagement-share-controls.tsx"];

/** A quoted "&lt;" is what every hand-written escaper contains and nothing else does. */
const writesItsOwnEscaper = (source: string) => /(["'`])&lt;\1/.test(source);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return file === "src/test" ? [] : sources(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

describe("one HTML escaper for every document", () => {
  it("escapes all five characters, and an ampersand only once", () => {
    expect(esc(`<b a="1" c='2'>R&D</b>`)).toBe("&lt;b a=&quot;1&quot; c=&#39;2&#39;&gt;R&amp;D&lt;/b&gt;");
    expect(esc("&lt;")).toBe("&amp;lt;");
    expect(escapeXml(`<a>'"&`)).toBe("&lt;a&gt;&apos;&quot;&amp;");
    expect(escapeXml("&#39;")).toBe("&amp;#39;");
  });

  it("prints the stated word for a missing value and keeps zero and false", () => {
    expect(escOr(null, "Unresolved")).toBe("Unresolved");
    expect(escOr(undefined, "<none>")).toBe("&lt;none&gt;");
    expect(escOr(0, "Unresolved")).toBe("0");
    expect(escOr(false, "Unresolved")).toBe("false");
    expect(escOr("", "Unresolved")).toBe("");
  });

  it("finds no second escaper in the app", () => {
    const files = sources("src");
    expect(files.length).toBeGreaterThan(1000);
    const found = files.filter((file) => writesItsOwnEscaper(readFileSync(file, "utf8"))).sort();
    expect(found).toEqual([...KEPT, SHARED].sort());
  });

  it("would see each shape the old copies had", () => {
    expect(writesItsOwnEscaper(`v.replace(/</g, "&lt;")`)).toBe(true);
    expect(writesItsOwnEscaper(`({ '<': '&lt;' })[c]`)).toBe(true);
    expect(writesItsOwnEscaper("<p>Fewer than 5 is shown as &lt;5</p>")).toBe(false);
  });
});
