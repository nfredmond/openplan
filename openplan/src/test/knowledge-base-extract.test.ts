import { readFileSync } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { chunkExtractedDocument, MAX_SEGMENT_CHARS, TARGET_CHUNK_CHARS } from "@/lib/knowledge-base/chunk";
import { runRtpExtraction } from "@/lib/rtp/extraction/run";
import { buildExtractionPassages } from "@/lib/rtp/extraction/verify";
import {
  DocumentParseError,
  extractDocument,
  extractedFromText,
  NoExtractableTextError,
  resolveSourceKind,
  resolveStoredSourceKind,
} from "@/lib/knowledge-base/extract";

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

/** Build a minimal, valid .docx around the given <w:body> inner XML. */
async function buildDocx(bodyInnerXml: string): Promise<Uint8Array> {
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>${bodyInnerXml}</w:body>
</w:document>`;
  const zip = new JSZip();
  zip.file("[Content_Types].xml", CONTENT_TYPES_XML);
  zip.folder("_rels")!.file(".rels", RELS_XML);
  zip.folder("word")!.file("document.xml", documentXml);
  return zip.generateAsync({ type: "uint8array" });
}

function encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("resolveSourceKind", () => {
  it("maps supported content types", () => {
    expect(resolveSourceKind("application/pdf", "x.pdf")).toBe("uploaded_pdf");
    expect(
      resolveSourceKind(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "x.docx"
      )
    ).toBe("uploaded_docx");
    expect(resolveSourceKind("text/plain", "x.txt")).toBe("uploaded_txt");
    expect(resolveSourceKind("text/markdown", "x.md")).toBe("uploaded_md");
    expect(resolveSourceKind("text/csv", "costs.csv")).toBe("uploaded_spreadsheet");
  });

  it("strips content-type parameters", () => {
    expect(resolveSourceKind("application/pdf; charset=binary", null)).toBe("uploaded_pdf");
  });

  it("falls back to the filename extension for generic octet-stream", () => {
    expect(resolveSourceKind("application/octet-stream", "plan.pdf")).toBe("uploaded_pdf");
    expect(resolveSourceKind("application/octet-stream", "notes.md")).toBe("uploaded_md");
    expect(resolveSourceKind("", "report.docx")).toBe("uploaded_docx");
    expect(resolveSourceKind("application/octet-stream", "costs.csv")).toBe("uploaded_spreadsheet");
  });

  it("returns null for non-extractable formats (they may still be storable)", () => {
    expect(resolveSourceKind("image/png", "scan.png")).toBeNull();
    expect(resolveSourceKind("application/octet-stream", "mystery")).toBeNull();
  });
});

describe("resolveStoredSourceKind", () => {
  it("maps images, spreadsheets, CAD, and listed office formats", () => {
    expect(resolveStoredSourceKind("image/png", "scan.png")).toEqual({
      kind: "uploaded_image",
      contentType: "image/png",
    });
    expect(resolveStoredSourceKind("text/csv", "costs.csv")).toBeNull();
    expect(resolveStoredSourceKind("image/vnd.dwg", "site.dwg")).toEqual({
      kind: "uploaded_cad",
      contentType: "image/vnd.dwg",
    });
    expect(resolveStoredSourceKind("application/msword", "memo.doc")).toEqual({
      kind: "uploaded_other",
      contentType: "application/msword",
    });
  });

  it("falls back to the filename extension for generic content types, answering the CANONICAL type", () => {
    expect(resolveStoredSourceKind("application/octet-stream", "exhibit.tif")).toEqual({
      kind: "uploaded_image",
      contentType: "image/tiff",
    });
    expect(resolveStoredSourceKind("", "model.dxf")).toEqual({
      kind: "uploaded_cad",
      contentType: "image/vnd.dxf",
    });
    // Vendor spelling of the same declared type still lands on the canonical one.
    expect(resolveStoredSourceKind("application/acad", "plan.dwg")).toEqual({
      kind: "uploaded_cad",
      contentType: "image/vnd.dwg",
    });
  });

  it("keeps genuinely unknown formats on the refusal path", () => {
    expect(resolveStoredSourceKind("application/zip", "bundle.zip")).toBeNull();
    expect(resolveStoredSourceKind("text/html", "page.html")).toBeNull();
    expect(resolveStoredSourceKind("image/svg+xml", "icon.svg")).toBeNull();
    expect(resolveStoredSourceKind("application/octet-stream", "mystery")).toBeNull();
    expect(resolveStoredSourceKind("application/x-msdownload", "setup.exe")).toBeNull();
  });
});

describe("extractDocument — plain text", () => {
  it("extracts UTF-8 text as a single page", async () => {
    const result = await extractDocument(encode("Line one.\nLine two."), "uploaded_txt");
    expect(result.pageCount).toBe(1);
    expect(result.pages).toHaveLength(1);
    expect(result.text).toContain("Line one.");
    expect(result.charCount).toBe(result.text.length);
  });

  it("throws NoExtractableTextError for an empty text file", async () => {
    await expect(extractDocument(encode("   \n\n  "), "uploaded_txt")).rejects.toBeInstanceOf(
      NoExtractableTextError
    );
  });
});

describe("extractDocument — CSV", () => {
  it("parses quoted values into deterministic searchable rows", async () => {
    const result = await extractDocument(
      encode('project,cost,notes\n"Bridge, North",1200000,"Deck, rail"\n'),
      "uploaded_spreadsheet"
    );
    expect(result.text).toContain("Row 1: project | cost | notes");
    expect(result.text).toContain("Row 2: Bridge, North | 1200000 | Deck, rail");
  });
});

describe("extractedFromText (pasted path)", () => {
  it("builds a single-page document", () => {
    const doc = extractedFromText("Pasted RTP goal statement.");
    expect(doc.pageCount).toBe(1);
    expect(doc.text).toContain("Pasted RTP goal");
  });

  it("rejects empty pasted text", () => {
    expect(() => extractedFromText("")).toThrow(NoExtractableTextError);
  });
});

describe("extractDocument — DOCX (real mammoth)", () => {
  it("extracts body text", async () => {
    const bytes = await buildDocx(
      "<w:p><w:r><w:t>Regional Transportation Plan draft narrative.</w:t></w:r></w:p>"
    );
    const result = await extractDocument(bytes, "uploaded_docx");
    expect(result.text).toContain("Regional Transportation Plan");
    expect(result.pageCount).toBe(1);
  });

  it("throws NoExtractableTextError for an empty-body document", async () => {
    const bytes = await buildDocx("");
    await expect(extractDocument(bytes, "uploaded_docx")).rejects.toBeInstanceOf(
      NoExtractableTextError
    );
  });
});

describe("extractDocument — PDF (real unpdf)", () => {
  let pdfBytes: Uint8Array;
  beforeAll(() => {
    // vitest runs from the openplan package root.
    pdfBytes = new Uint8Array(
      readFileSync(path.resolve(process.cwd(), "src/test/fixtures/knowledge-base/sample.pdf"))
    );
  });

  it("extracts the text layer with page anchoring", async () => {
    const result = await extractDocument(pdfBytes, "uploaded_pdf");
    expect(result.pageCount).toBeGreaterThanOrEqual(1);
    expect(result.text).toContain("OpenPlan");
    expect(result.pages[0].page).toBe(1);
  });

  it("does not detach the caller's buffer (bytes remain usable afterward)", async () => {
    const before = pdfBytes.byteLength;
    await extractDocument(pdfBytes, "uploaded_pdf");
    expect(pdfBytes.byteLength).toBe(before);
    expect(before).toBeGreaterThan(0);
  });

  it("throws NoExtractableTextError for a text-less (scanned-style) PDF", async () => {
    const emptyPdf = encode(
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R/Size 4>>\n%%EOF"
    );
    await expect(extractDocument(emptyPdf, "uploaded_pdf")).rejects.toBeInstanceOf(
      NoExtractableTextError
    );
  });

  it("throws DocumentParseError for bytes that are not a PDF", async () => {
    await expect(extractDocument(encode("this is not a pdf"), "uploaded_pdf")).rejects.toBeInstanceOf(
      DocumentParseError
    );
  });
});

it("retains the indexed prose and offsets for ordinary paragraph and word spacing", async () => {
  const { pages } = await extractDocument(encode("Draft   plan.\n\nMore text."), "uploaded_txt");
  expect(chunkExtractedDocument(pages)).toMatchObject([
    { content: "Draft plan. More text.", charStart: 0, charEnd: 22 },
  ]);
});

// Only the model response and usage meter are synthetic. Cite the text the
// prompt actually received, including any damage done by the indexer.
async function transcribe(
  pages: { page: number; text: string }[],
  targets: readonly string[],
  { label = "Mileage", unit, clip }: { label?: string; unit?: string; clip?: string } = {}
) {
  const { passages } = buildExtractionPassages(chunkExtractedDocument(pages).map((chunk) => ({
    id: String(chunk.chunkIndex), chunk_index: chunk.chunkIndex,
    page_from: chunk.pageFrom, page_to: chunk.pageTo, content: chunk.content,
  })));
  const passage = passages[0];
  const excerpt = passage.content.split(/\sEND/)[0];
  const quotes = [excerpt, ...(clip ? [clip] : [])].flatMap((text) => [text, text.replace(/\s+/g, " ")]);
  const result = await runRtpExtraction({
    passages,
    targetKinds: ["performance_measure"],
    reserveModelCall: async () => true,
    generate: async ({ prompt }) => {
      expect(prompt).toContain(excerpt);
      return JSON.stringify({
        candidates: targets.flatMap((targetValue) =>
          quotes.map((quote) => ({
            source_chunk_id: passage.chunkId, quote, fields: { label, unit: quote === clip ? undefined : unit, targetValue },
          }))),
      });
    },
  });
  if (result.status !== "succeeded") throw new Error(result.failureMessage);
  expect(result.candidates.length + result.discarded.length).toBe(targets.length * quotes.length);
  for (const row of result.discarded) {
    expect(row).toMatchObject({ reason: "figure_not_in_quote", field: "targetValue" });
  }
  for (const row of result.candidates) {
    expect(row).toMatchObject({ page: 1, quoteVerified: true, quote: excerpt.replace(/\s+/g, " ") });
  }
  return result.candidates.map((row) => row.proposedJson.targetValue);
}

describe("RTP measurement citations from document bytes", () => {
  async function table(...entries: string[]) {
    const cells = ["Mileage target", ...entries].map((text) =>
      "<w:tc><w:p><w:r><w:t>" + text + "</w:t></w:r></w:p></w:tc>").join("");
    const bytes = await buildDocx("<w:tbl><w:tr>" + cells + "</w:tr></w:tbl>");
    return (await extractDocument(bytes, "uploaded_docx")).pages;
  }

  it.each([
    ["120", "345", "120345"],
    ["345", "B", "345000000000"],
    ["-", "345", "-345"],
  ])("keeps DOCX cells %s and %s separate", async (left, right, fabricated) => {
    const pages = await table(left, right);
    expect(await transcribe(pages, [fabricated, "345"])).toEqual(["345", "345"]);
  });

  it.each(["million", "M", "bn"])("withholds a DOCX figure beside a possible scale cell %s", async (scale) => {
    const pages = await table("4.2", scale);
    expect(await transcribe(pages, ["4.2", "4200000", "4200000000"], { clip: "Mileage target\n4.2" })).toEqual([]);
  });

  it.each([
    [" ", "million", "4200000"],
    ["\u00a0", "BILLION", "4200000000"],
    ["", "K", "4200"],
    ["  ", "million"],
    ["\r\n", "million"],
    ["\n  ", "THOUSAND"],
    ["\t", "billion"],
    ["\n\n", "BN"],
    ["   ", "K"],
    ["\n", "M"],
    ["\r\n", "B"],
  ])("checks the full and clipped target before %j%s", async (gap, scale, supported?: string) => {
    const label = "Daily vehicle miles traveled";
    const clip = label + " target is 4.2";
    const unit = "miles per day";
    const { pages } = await extractDocument(encode(clip + gap + scale + " " + unit + "."), "uploaded_txt");
    expect(await transcribe(pages, ["4.2", "4200", "4200000", "4200000000"], { label, unit, clip }))
      .toEqual(supported ? [supported, supported] : []);
  });

  it("distinguishes a wide gap before B from an explicit grade column", async () => {
    const { pages } = await extractDocument(encode("Mileage target − $.3456   B"), "uploaded_txt");
    expect(await transcribe(pages, ["-0.3456", "-345600000"])).toEqual([]);
  });

  it.each([[MAX_SEGMENT_CHARS, "\r\n"], [TARGET_CHUNK_CHARS, "\n\n"]] as const)(
    "keeps the scale in view when chunking at %i characters", async (limit, gap) => {
      const text = " Mileage target 4.2".padStart(limit, "x") + gap + "million miles";
      const { pages } = await extractDocument(encode(text), "uploaded_txt");
      expect(chunkExtractedDocument(pages).some(({ content }) => /4\.2\s+million/.test(content))).toBe(true);
    }
  );

  it.each([
    ["Mileage baseline target 120    345", "120345"],
    ["Mileage target 345 \t B", "345000000000"],
    ["Mileage baseline target -  345", "-345"],
    ["A. Mileage target 345\r\n\r\nB. Safety target 20", "345000000000"],
    ["Mileage target 345\tB\tEND", "345000000000"],
  ])("respects text breaks in %j", async (text, fabricated) => {
    const source = text.endsWith("END") ? text + " padding".repeat(550) : text;
    const { pages } = await extractDocument(encode(source), "uploaded_txt");
    expect(await transcribe(pages, [fabricated, "345"])).toEqual(["345", "345"]);
  });

  it.each([
    ["Measure Baseline Interim Target Mileage 120 345 678", ["120345678", "120", "345", "678"], "Mileage 120 345"],
    ["A. Increase Mileage target from 120 to 345 B. Safety target 20", ["345000000000", "345"], "Mileage target from 120 to 345"],
    ["Mileage target −.25 to −.125 B", ["-125000000", "-0.125"], "Mileage target −.25 to −.125"],
  ] as const)("withholds both full and clipped readings of %s after indexing", async (text, values, clip) => {
    const { pages } = await extractDocument(encode(text), "uploaded_txt");
    expect(await transcribe(pages, values, { clip })).toEqual([]);
  });

  it.each([
    ["Mileage baseline target 120 345", ["120345", "120", "345"]],
    ["Measure Target Level of service Mileage 345 B", ["345000000000", "345"]],
    ["A. Mileage target 345 B. Safety target 20", ["345000000000", "345"]],
    ["Mileage baseline target - 345", ["-345", "345"]],
    ["Mileage target up to 345 B. Safety target 20", ["345000000000", "345"]],
    ["Mileage baseline target 120 345\u202f678", ["120345678", "345678"]],
  ] as const)("withholds ambiguous values in an older flattened passage %s", async (text, values) => {
    expect(await transcribe([{ page: 1, text }], values)).toEqual([]);
  });

  it.each([
    ["FY2025 −12\u202f345\u202f678", "-12345678", "345678"],
    ["FY24-25 345", "345", "-25345"],
    ["−4.2 million", "-4200000", "4.2"],
    ["3.25 miles, compared with 4.2   million miles", "3.25", "4.2"],
    ["3.25 miles, compared with 4.2\r\nBN miles", "3.25", "4.2"],
    ["3.25 miles, compared with 4.2\r\ntimes 10⁶ miles", "3.25", "4.2"],
    ["4.2M", "4200000", "4.2"],
    ["−.25 to −.125B", "-125000000", "-0.125"],
    ["120 to 345 billion", "345000000000", "345"],
    ["120,345,678", "120345678", "678"],
    ["120\u202f345\u202f678", "120345678", "678"],
    ["120\t345\t678", "678", "120345678"],
    ["120 to 345\nB. Safety target 20", "345", "345000000000"],
    ["− $.3456\tB", "-0.3456", "-345600000"],
    ["−\u202f12\u202f345.0001", "-12345.0001", "12345.0001"],
    ["−\n\n.3456", "0.3456", "-0.3456"],
    ["345 B. Safety target 20", "20", "345000000000"],
    ["90000000000000.0001", "90000000000000.0001", "90000000000000"],
    ["3.25 miles, compared with 4.2 (× 10⁶)", "3.25", "4.2"],
    ["3.25 miles, compared with 4.2 ÷ 10", "3.25", "10"],
  ])("keeps complete quantities in %s", async (figure, valid, wrong) => {
    const { pages } = await extractDocument(encode("Mileage target " + figure), "uploaded_txt");
    expect(await transcribe(pages, [wrong, valid])).toEqual([valid, valid]);
  });
});
