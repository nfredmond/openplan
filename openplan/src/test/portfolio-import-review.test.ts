import { describe, expect, it } from "vitest";
import {
  PORTFOLIO_IMPORT_MAX_BYTES,
  PORTFOLIO_IMPORT_MAX_ROWS,
  reviewPortfolioWorkbook,
  type ExistingProjectName,
  type PortfolioImportDefaults,
  type PortfolioImportMapping,
  type PortfolioWorkbookRowReview,
  type PreviouslyCreatedWorkbookRow,
} from "@/lib/projects/portfolio-import";

const defaults: PortfolioImportDefaults = {
  planType: "capital_program",
  status: "draft",
  deliveryPhase: "programming",
};

function bytes(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

/** One CSV through the reviewer the import route uses. */
function reviewCsv(input: {
  bytes: Uint8Array;
  mapping: PortfolioImportMapping;
  defaults: PortfolioImportDefaults;
  rowReviews?: Array<Omit<PortfolioWorkbookRowReview, "worksheetIndex">>;
  existingProjects?: ExistingProjectName[];
  previouslyCreatedRows?: PreviouslyCreatedWorkbookRow[];
}) {
  const { bytes: source, mapping, defaults: rowDefaults, rowReviews, ...rest } = input;
  return reviewPortfolioWorkbook({
    ...rest,
    bytes: source,
    filename: "projects.csv",
    contentType: "text/csv",
    configurations: [{ worksheetIndex: 0, headerRow: 1, mapping, defaults: rowDefaults }],
    rowReviews: rowReviews?.map((review) => ({ ...review, worksheetIndex: 0 })),
  });
}

describe("reviewing a CSV project list", () => {
  it.each([
    ["999999999999999.99", true], ["0.01", true], ["1.2300", true],
    ["0", false], ["1e3", false], ["12junk", false],
    ["1,000", false], ["$25", false], ["1.001", false], ["1000000000000000.01", false],
  ] as const)("validates the complete scaled CSV estimate %s", async (value, valid) => {
    const review = await reviewCsv({
      bytes: bytes(`Name,Cost\nCandidate,"${value}"`), mapping: { name: 0, estimatedCost: 1 },
      defaults: { ...defaults, cost: { currency: "USD", scale: "ones", priceYear: null } },
    });
    expect(review.rows[0].errors.length === 0).toBe(valid);
    if (valid) {
      expect(review.rows[0].estimatedCost?.priceYear).toBeNull();
      expect(review.rows[0].estimatedCost?.amount).toBe(value === "1.2300" ? "1.23" : value);
    } else {
      expect(review.rows[0].estimatedCost).toBeNull();
      expect(review.rows[0].errors.map(issue => issue.code)).toContain("invalid_cost");
    }
  });

  it("checks fractional cents after scaling without rounding", async () => {
    const review = await reviewCsv({ bytes: bytes("Name,Cost\nExact,0.00001\nSubcent,0.000001"),
      mapping: { name: 0, estimatedCost: 1 },
      defaults: { ...defaults, cost: { currency: "USD", scale: "thousands", priceYear: null } },
    });
    expect(review.rows[0].estimatedCost?.amount).toBe("0.01");
    expect(review.rows[1].estimatedCost).toBeNull();
  });
  it("parses quoted Unicode cells and keeps unmapped fields out of project rows", async () => {
    const review = await reviewCsv({
      bytes: bytes(
        'Name,Description,Location,Ignored\n"Calle, Peatonal","Acceso para niñas y niños","Distrito 2",do not import'
      ),
      mapping: { name: 0, description: 1, sourceLocation: 2 },
      defaults,
    });

    expect(review.sheets[0].headers).toEqual(["Name", "Description", "Location", "Ignored"]);
    expect(review.rows[0]).toMatchObject({
      rowNumber: 2,
      name: "Calle, Peatonal",
      description: "Acceso para niñas y niños",
      sourceLocationText: "Distrito 2",
      decision: "skip",
      state: "clean",
    });
    expect(review.rows[0]).not.toHaveProperty("Ignored");
    expect(JSON.stringify(review.rows[0])).not.toContain("do not import");
  });

  it("keeps duplicate headers addressable by index", async () => {
    const review = await reviewCsv({
      bytes: bytes("Project,Project\nExternal-7,Main Street"),
      mapping: { sourceId: 0, name: 1 },
      defaults,
    });

    expect(review.sheets[0].duplicateHeaders).toEqual([{ header: "project", indexes: [0, 1] }]);
    expect(review.rows[0]).toMatchObject({ sourceId: "External-7", name: "Main Street" });
  });

  it("refuses reused or out-of-range mappings", async () => {
    await expect(reviewCsv({
      bytes: bytes("Name,Cost\nOne,4"),
      mapping: { name: 0, description: 0 },
      defaults,
    })).rejects.toMatchObject({ code: "duplicate_mapping" });
    await expect(reviewCsv({
      bytes: bytes("Name\nOne"),
      mapping: { name: 4 },
      defaults,
    })).rejects.toMatchObject({ code: "invalid_mapping" });
  });

  it("requires explicit cost metadata and accepts only plain positive decimals", async () => {
    await expect(reviewCsv({
      bytes: bytes("Name,Cost\nOne,1.25"),
      mapping: { name: 0, estimatedCost: 1 },
      defaults,
    })).rejects.toMatchObject({ code: "missing_cost_defaults" });

    const review = await reviewCsv({
      bytes: bytes("Name,Cost\nClean,1.25\nSmall,0.01\nWhole,1000\nComma,1,000\nCurrency,$25\nZero,0\nExponent,1e4"),
      mapping: { name: 0, estimatedCost: 1 },
      defaults: {
        ...defaults,
        cost: { currency: "EUR", scale: "millions", priceYear: 2024 },
      },
    });

    expect(review.rows[0].estimatedCost).toEqual({
      amount: "1250000",
      currency: "EUR",
      priceYear: 2024,
    });
    expect(review.rows[1].estimatedCost?.amount).toBe("10000");
    expect(review.rows[2].estimatedCost?.amount).toBe("1000000000");
    expect(review.rows.slice(3).every((row) => row.errors.length > 0)).toBe(true);
    expect(review.rows.slice(3).map((row) => row.errors.map((entry) => entry.code))).toEqual([
      ["column_count"],
      ["invalid_cost"],
      ["invalid_cost"],
      ["invalid_cost"],
    ]);
  });

  it("blocks every repeated source ID after trimming and case folding", async () => {
    const review = await reviewCsv({
      bytes: bytes("ID,Name\nTIP-9,First phase\n tip-9 ,Second phase\nTIP-10,Separate"),
      mapping: { sourceId: 0, name: 1 },
      defaults,
      rowReviews: [
        { rowNumber: 2, decision: "create" },
        { rowNumber: 3, decision: "create" },
        { rowNumber: 4, decision: "create" },
      ],
    });

    expect(review.rows.slice(0, 2).map((row) => row.state)).toEqual(["blocked", "blocked"]);
    expect(review.rows.slice(0, 2).map((row) => row.decision)).toEqual(["skip", "skip"]);
    expect(review.rows[2]).toMatchObject({ state: "clean", decision: "create", canCreate: true });
    expect(review.counts).toMatchObject({ selectedForCreate: 1, conflicted: 2 });
  });

  it("requires individual confirmation for exact normalized-name matches", async () => {
    const input = {
      bytes: bytes("Name\n  MAIN   STREET  "),
      mapping: { name: 0 },
      defaults,
      existingProjects: [{ id: "project-1", name: "Main Street" }],
    };
    const unconfirmed = await reviewCsv({
      ...input,
      rowReviews: [{ rowNumber: 2, decision: "create" as const }],
    });
    expect(unconfirmed.rows[0]).toMatchObject({ state: "warning", canCreate: false });
    expect(unconfirmed.rows[0].warnings.map((entry) => entry.code)).toContain(
      "name_match_confirmation_required"
    );

    const confirmed = await reviewCsv({
      ...input,
      rowReviews: [{ rowNumber: 2, decision: "create", confirmNameMatch: true }],
    });
    expect(confirmed.rows[0]).toMatchObject({ state: "warning", canCreate: true, decision: "create" });
  });

  it("applies validated row overrides", async () => {
    const review = await reviewCsv({
      bytes: bytes("Name\nOne"),
      mapping: { name: 0 },
      defaults,
      rowReviews: [
        {
          rowNumber: 2,
          decision: "create",
          planType: "bridge_replacement",
          status: "active",
          deliveryPhase: "delivery",
        },
      ],
    });
    expect(review.rows[0]).toMatchObject({
      planType: "bridge_replacement",
      status: "active",
      deliveryPhase: "delivery",
      canCreate: true,
    });
  });

  it("refuses duplicate or out-of-range row decisions", async () => {
    const input = { bytes: bytes("Name\nOne"), mapping: { name: 0 }, defaults };
    await expect(reviewCsv({
      ...input,
      rowReviews: [
        { rowNumber: 2, decision: "skip" },
        { rowNumber: 2, decision: "create" },
      ],
    })).rejects.toMatchObject({ code: "invalid_mapping" });
    await expect(reviewCsv({
      ...input,
      rowReviews: [{ rowNumber: 3, decision: "create" }],
    })).rejects.toMatchObject({ code: "invalid_mapping" });
  });

  it("locks a previously created source row to skip", async () => {
    const first = await reviewCsv({
      bytes: bytes("Name\nOne"),
      mapping: { name: 0 },
      defaults,
    });
    const rerun = await reviewCsv({
      bytes: bytes("Name\nOne"),
      mapping: { name: 0 },
      defaults,
      rowReviews: [{ rowNumber: 2, decision: "create" }],
      previouslyCreatedRows: [
        {
          sourceHash: first.sourceHash,
          worksheetIndex: 0,
          rowNumber: 2,
          rowFingerprint: first.rows[0].fingerprint,
          projectId: "project-created",
        },
      ],
    });
    expect(rerun.rows[0]).toMatchObject({
      state: "created_before",
      decision: "skip",
      canCreate: false,
      previouslyCreatedProjectId: "project-created",
    });
  });

  it("produces deterministic row and preview hashes and changes approval when review state changes", async () => {
    const input = { bytes: bytes("Name\nOne"), mapping: { name: 0 }, defaults };
    const first = await reviewCsv(input);
    const second = await reviewCsv(input);
    const selected = await reviewCsv({
      ...input,
      rowReviews: [{ rowNumber: 2, decision: "create" }],
    });
    expect(first.sourceHash).toBe(second.sourceHash);
    expect(first.rows[0].fingerprint).toBe(second.rows[0].fingerprint);
    expect(first.previewHash).toBe(second.previewHash);
    expect(selected.previewHash).not.toBe(first.previewHash);
  });

  it("enforces the 2,000-row and 10 MiB ceilings", async () => {
    const tooManyRows = `Name\n${Array.from({ length: 2_001 }, (_, index) => `Project ${index}`).join("\n")}`;
    await expect(reviewCsv({ bytes: bytes(tooManyRows), mapping: { name: 0 }, defaults })).rejects.toMatchObject({ code: "row_limit" });

    await expect(reviewCsv({
      bytes: new Uint8Array(PORTFOLIO_IMPORT_MAX_BYTES + 1),
      mapping: { name: 0 },
      defaults,
    })).rejects.toMatchObject({ code: "size_limit" });
  });

  it("accepts a file at exactly the row ceiling", async () => {
    const full = `Name\n${Array.from({ length: PORTFOLIO_IMPORT_MAX_ROWS }, (_, index) => `Project ${index}`).join("\n")}\n`;
    const review = await reviewCsv({ bytes: bytes(full), mapping: { name: 0 }, defaults });
    expect(review.counts.rows).toBe(PORTFOLIO_IMPORT_MAX_ROWS);
  });

  it("refuses an empty file, a blank header, a header with no rows and invalid UTF-8", async () => {
    const refusal = (source: Uint8Array) => reviewCsv({ bytes: source, mapping: { name: 0 }, defaults });
    await expect(refusal(bytes(""))).rejects.toMatchObject({ code: "empty_source" });
    await expect(refusal(bytes(",\nOne,Two"))).rejects.toMatchObject({ code: "missing_header" });
    await expect(refusal(bytes("Name\n"))).rejects.toMatchObject({ code: "no_rows" });
    await expect(refusal(bytes("Name,Cost\n,\n\n"))).rejects.toMatchObject({ code: "no_rows" });
    await expect(refusal(new Uint8Array([0xff, 0xfe]))).rejects.toMatchObject({ code: "invalid_utf8" });
  });

  // A cost of 1,000 without quotes is two values. Reading it as 1 is a
  // thousandfold error that nobody would see.
  it("blocks a row that runs past the header, and lets blank or missing trailing cells through", async () => {
    const review = await reviewCsv({
      bytes: bytes("Name,Cost\nSplit,1,000\nTrailing,5,,\nShort\nQuoted,\"1,000\""),
      mapping: { name: 0, estimatedCost: 1 },
      defaults: { ...defaults, cost: { currency: "USD", scale: "ones", priceYear: 2026 } },
      rowReviews: [2, 3, 4, 5].map((rowNumber) => ({ rowNumber, decision: "create" as const })),
    });
    expect(review.rows.map((row) => [row.name, row.errors.map((entry) => entry.code), row.canCreate])).toEqual([
      ["Split", ["column_count"], false],
      ["Trailing", [], true],
      ["Short", [], true],
      ["Quoted", ["invalid_cost"], false],
    ]);
    expect(review.rows[0].decision).toBe("skip");
    // No cost in the file means no cost on the project, not zero.
    expect(review.rows[2].estimatedCost).toBeNull();
    expect(review.counts).toMatchObject({ rows: 4, selectedForCreate: 2, invalid: 2 });
  });
});
