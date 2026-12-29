import { describe, expect, it } from "vitest";
import { decodeHtmlEntities, htmlToPdfBlocks } from "@/lib/reports/pdf-text";
import type { PdfBlock } from "@/lib/reports/pdf-writer";
import { buildAwardDrawdownLedger } from "@/lib/invoicing/drawdown-ledger";
import { buildReimbursementWorksheetHtml } from "@/lib/invoicing/reimbursement-worksheet";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";

/**
 * The PDF is derived from the SAME html string the HTML export serves, so the
 * two cannot carry different content. These tests pin the extraction that makes
 * that true — in particular that document order survives and that a wrapper
 * `<div>` does not duplicate its children's text as a stray paragraph.
 */

function texts(blocks: PdfBlock[]): string[] {
  return blocks.map((b) =>
    b.kind === "row" ? b.cells.join(" | ") : b.kind === "spacer" ? "[spacer]" : b.text
  );
}

describe("htmlToPdfBlocks", () => {
  it("maps headings, paragraphs and list items in document order", () => {
    const blocks = htmlToPdfBlocks(`
      <h1>Corridor Analysis</h1>
      <h2>Scores</h2>
      <p>Accessibility is 61.</p>
      <h3>Detail</h3>
      <ul><li>First</li><li>Second</li></ul>
    `);

    expect(blocks).toEqual([
      { kind: "title", text: "Corridor Analysis" },
      { kind: "heading", level: 1, text: "Scores" },
      { kind: "paragraph", text: "Accessibility is 61." },
      { kind: "heading", level: 2, text: "Detail" },
      { kind: "listItem", text: "First" },
      { kind: "listItem", text: "Second" },
    ]);
  });

  it("attaches text to the innermost block, so a wrapper div does not duplicate it", () => {
    const blocks = htmlToPdfBlocks(`<div class="card"><h2>Equity</h2><p>Tract detail.</p></div>`);

    expect(texts(blocks)).toEqual(["Equity", "Tract detail."]);
  });

  it("keeps a table row's cells together instead of splitting them into paragraphs", () => {
    const blocks = htmlToPdfBlocks(`
      <table>
        <tr><th>Metric</th><th>Value</th></tr>
        <tr><td>Total Transit Stops</td><td>18</td></tr>
      </table>
    `);

    const rows = blocks.filter((b): b is Extract<PdfBlock, { kind: "row" }> => b.kind === "row");
    expect(rows).toHaveLength(2);
    expect(rows[0].cells).toEqual(["Metric", "Value"]);
    expect(rows[1].cells).toEqual(["Total Transit Stops", "18"]);
  });

  it("marks column headings for a stacked table without guessing from the first row", () => {
    expect(htmlToPdfBlocks("<table><thead><tr><th>Period</th><th>Cost</th></tr></thead><tr><td>Later</td><td>$10</td></tr></table>")).toEqual([
      { kind: "row", cells: ["Period", "Cost"], columnHeadings: true },
      { kind: "row", cells: ["Later", "$10"] },
    ]);
  });

  it("marks only the opted-in table head for continuation", () => {
    const blocks = htmlToPdfBlocks(`<table><thead><tr data-pdf-repeat><th colspan="2"><h3>Invoice A<br>Reference B</h3></th></tr></thead>
      <tbody><tr data-pdf-repeat><th>Gross</th><td>EUR 2.00</td></tr></tbody></table>
      <table><thead><tr><th>Other</th></tr></thead><tr><td>Final</td></tr></table>`);
    expect(blocks).toEqual([
      { kind: "row", cells: ["Invoice A Reference B"], repeatOnBreak: true },
      { kind: "row", cells: ["Gross", "EUR 2.00"] },
      { kind: "spacer" },
      { kind: "row", cells: ["Other"] },
      { kind: "row", cells: ["Final"] },
    ]);
  });

  it("keeps an empty cell's column, a wide cell's span, and every block in a cell together", () => {
    expect(htmlToPdfBlocks(`<table><tr><th></th><th>Rate</th><th>Qty</th><th>Amount</th></tr>
      <tr><td><strong>Survey</strong><p>Phase 1</p><p>Field work</p></td><td></td><td>2</td><td class="num">$900.00</td></tr>
      <tr><th colspan="3">Total</th><td>$900.00</td></tr><tr><td></td><td> </td></tr></table>`)).toEqual([
      { kind: "row", cells: ["", "Rate", "Qty", "Amount"] },
      { kind: "row", cells: ["Survey\nPhase 1\nField work", "", "2", "$900.00"] },
      { kind: "row", cells: ["Total", "$900.00"], spans: [3, 1] },
    ]);
  });

  // Blind category: extraction alone cannot prove the rendered page boundary.
  it("opts in headings only through the explicit document root", () => {
    const content = `<body><h1>Worksheet</h1><section><h2>Costs</h2><p>Unassessed.</p></section></body>`;
    expect(htmlToPdfBlocks(`<html lang="en" data-pdf-keep-headings>${content}</html>`)).toEqual([
      { kind: "title", text: "Worksheet", keepWithNext: true },
      { kind: "heading", level: 1, text: "Costs", keepWithNext: true },
      { kind: "paragraph", text: "Unassessed." },
    ]);
    const ordinary = [
      { kind: "title", text: "Worksheet" },
      { kind: "heading", level: 1, text: "Costs" },
      { kind: "paragraph", text: "Unassessed." },
    ];
    expect(htmlToPdfBlocks(`<html lang="en">${content}</html>`)).toEqual(ordinary);
    expect(htmlToPdfBlocks(`<!-- <html data-pdf-keep-headings> --><html>${content}</html>`)).toEqual(ordinary);
    expect(htmlToPdfBlocks(`<html><head><script>"<html data-pdf-keep-headings>"</script></head><div data-pdf-keep-headings>${content}</div></html>`)).toEqual(ordinary);
    expect(htmlToPdfBlocks(`<html data-pdf-keep-headings><h2>Inside</h2></html><h2>Outside</h2>`)).toEqual([
      { kind: "heading", level: 1, text: "Inside", keepWithNext: true },
      { kind: "heading", level: 1, text: "Outside" },
    ]);
  });

  it("carries the worksheet opt-in into its actual cost heading", () => {
    const ledger = buildAwardDrawdownLedger({
      award: { awarded_amount: "250000.00", match_amount: "0.00", match_posture: "secured" },
      invoiceRead: { ok: true, invoices: [] },
    });
    if (!ledger.ok) throw new Error("fixture ledger failed to build");
    const profile = resolveReimbursementProfile({ workspaceJurisdiction: { country: "US", subdivision: "CA" } });
    if (profile.kind !== "resolved") throw new Error("fixture profile did not resolve");
    const blocks = htmlToPdfBlocks(buildReimbursementWorksheetHtml({
      workspace: { name: "Sierra Regional Transportation Agency" },
      award: { title: "Ridge Corridor Safety Improvements", projectName: "Ridge Corridor" },
      period: null,
      ledger: ledger.ledger,
      profile: profile.binding,
      costs: { ok: false, pending: false, message: "Cost records unavailable." },
    }));
    const headings = blocks.filter((block) => block.kind === "heading");
    expect(headings.length).toBeGreaterThan(0);
    expect(headings.every((block) => block.keepWithNext === true)).toBe(true);
    expect(headings).toContainEqual({
      kind: "heading", level: 1, text: "Recorded project costs in this period", keepWithNext: true,
    });
  });

  it("drops head, style and script content entirely", () => {
    const blocks = htmlToPdfBlocks(`
      <!doctype html><html><head><title>Ignore me</title>
      <style>.header h1 { font-size: 24px; color: #1d4ed8; }</style>
      </head><body><script>var x = 1;</script><h1>Real Title</h1></body></html>
    `);

    expect(texts(blocks)).toEqual(["Real Title"]);
  });

  it("strips inline formatting without losing the words it wrapped", () => {
    const blocks = htmlToPdfBlocks(`<p>The <strong>screening-grade</strong> figure is <em>not</em> calibrated.</p>`);
    expect(texts(blocks)).toEqual(["The screening-grade figure is not calibrated."]);
  });

  it("keeps CSS-separated labels and values apart in the built-in PDF tier", () => {
    const blocks = htmlToPdfBlocks(`
      <div><span>Reported collisions</span><strong>390</strong></div>
      <div><dt>Project</dt><dd>Example Corridor</dd></div>
    `);

    expect(texts(blocks)).toEqual(["Reported collisions 390", "Project Example Corridor"]);
  });

  it("decodes the entities the HTML builders emit", () => {
    const blocks = htmlToPdfBlocks(`<p>Grass Valley &amp; Nevada City &mdash; &quot;core&quot; &lt;corridor&gt;</p>`);
    expect(texts(blocks)).toEqual(['Grass Valley & Nevada City — "core" <corridor>']);
  });

  it("collapses whitespace but keeps words apart across a br", () => {
    const blocks = htmlToPdfBlocks(`<p>one\n\n   two<br/>three</p>`);
    expect(texts(blocks)).toEqual(["one two three"]);
  });

  it("skips HTML comments", () => {
    const blocks = htmlToPdfBlocks(`<p>Kept</p><!-- <p>Dropped</p> --><p>Also kept</p>`);
    expect(texts(blocks)).toEqual(["Kept", "Also kept"]);
  });

  it("is deterministic", () => {
    const html = `<h1>A</h1><div><p>B</p><table><tr><td>C</td><td>D</td></tr></table></div>`;
    expect(htmlToPdfBlocks(html)).toEqual(htmlToPdfBlocks(html));
  });

  it("emits nothing for an empty or text-free document", () => {
    expect(htmlToPdfBlocks("")).toEqual([]);
    expect(htmlToPdfBlocks("<div></div><p>   </p>")).toEqual([]);
  });

  it("does not leave a trailing or leading spacer around a table", () => {
    const blocks = htmlToPdfBlocks(`<table><tr><td>only</td></tr></table>`);
    expect(blocks[blocks.length - 1].kind).not.toBe("spacer");
    expect(blocks[0].kind).not.toBe("spacer");
  });

  /**
   * The property that matters most: every <h2> the HTML export shows must reach
   * the PDF. This is the shape of the real corridor report.
   */
  it("carries every section heading of a report-shaped document", () => {
    const sections = [
      "Corridor Scores",
      "Funding Program Lens",
      "Analysis Summary",
      "AI Interpretation",
      "Demographics &amp; Commute",
      "Employment",
      "Transit Access",
      "Safety",
      "Equity &amp; EJ",
      "Title VI",
      "Data Sources &amp; Quality",
      "Active Map View",
      "Analysis Query",
    ];
    const html = `<h1>Report</h1>${sections
      .map((s) => `<div class="section"><h2>${s}</h2><p>Body for ${s}.</p></div>`)
      .join("")}`;

    const headings = htmlToPdfBlocks(html)
      .filter((b): b is Extract<PdfBlock, { kind: "heading" }> => b.kind === "heading")
      .map((b) => b.text);

    expect(headings).toEqual(sections.map((s) => decodeHtmlEntities(s)));
  });
});

describe("decodeHtmlEntities", () => {
  it("decodes named and numeric references", () => {
    expect(decodeHtmlEntities("&amp;&lt;&gt;&quot;&#39;&nbsp;")).toBe("&<>\"' ");
    expect(decodeHtmlEntities("&#8212;")).toBe("—");
    expect(decodeHtmlEntities("&#x2014;")).toBe("—");
  });

  it("leaves an unknown reference alone rather than mangling it", () => {
    expect(decodeHtmlEntities("&notarealentity;")).toBe("&notarealentity;");
  });
});
