import { describe, expect, it } from "vitest";

/**
 * THE VERIFIER IS THE FEATURE. Everything else in the RTP document-extraction
 * lane is plumbing around this one question: is the figure this candidate
 * carries actually in the words it quoted?
 *
 * These tests are written from the failure side. A model transcribing an
 * adopted plan will, sooner or later, answer $421M where the page says $412M,
 * with a real quote and a real page attached, and no planner reading forty
 * cards will catch it. So the cases below are mostly hallucinations, and what
 * they assert is that each one produces ZERO staged rows — not a corrected row,
 * not a flagged row, none.
 *
 * MUTATION-VERIFIED (2026-08-11). Each `it` below names, in its own words, the
 * line of `verify.ts` it guards; the mutations run are recorded in the session
 * report. A test whose mutation changed nothing would be saying nothing.
 */

import { chunkExtractedDocument } from "@/lib/knowledge-base/chunk";
import {
  RTP_EXTRACTION_DISCARD_SENTENCES,
  buildExtractionPassages,
  countDiscardsByReason,
  normalizeForQuoteMatch,
  verifyExtractionCandidates,
  type ExtractionChunkRow,
} from "@/lib/rtp/extraction/verify";
import {
  RTP_EXTRACTION_TARGETS,
  type ExtractionPassage,
  type RawExtractionCandidate,
} from "@/lib/rtp/extraction/contract";

const CHUNK_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHUNK_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BAND_NEAR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const BAND_FAR = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

/** A page of a real-looking adopted plan: a revenue table row and a period. */
const PAGE_112 =
  "Table 5-2. Reasonably Available Revenues, 2023–2032.\n" +
  "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)\n" +
  "State Highway Operation and Protection Program    $88.4 million\n" +
  "Operations and maintenance of the existing system is estimated at $145,300,000 over the same period.\n" +
  "Table 5-3. Constrained Project List. Riverside Parkway Extension    cost not yet estimated    Phase 0";

/** A second page, with a performance measure and a period definition. */
const PAGE_204 =
  "Performance Measure PM-1: Number of fatalities on all public roads. " +
  "The regional baseline is 3 fatalities per year (2022) and the plan sets a target of 0 by 2040. " +
  "Source: Statewide Integrated Traffic Records System. " +
  "The Near-Term period runs from 2023 through 2032 and is escalated to 2028 dollars.";

const PASSAGES: ExtractionPassage[] = [
  { chunkId: CHUNK_A, page: 112, content: PAGE_112 },
  { chunkId: CHUNK_B, page: 204, content: PAGE_204 },
];

const BANDS = [
  { id: BAND_NEAR, label: "Near-Term" },
  { id: BAND_FAR, label: "Long-Term" },
];

function candidate(overrides: Partial<RawExtractionCandidate>): RawExtractionCandidate {
  return {
    target_kind: null,
    fields: {},
    source_chunk_id: CHUNK_A,
    page: 112,
    quote: "",
    ...overrides,
  };
}

/** The honest revenue line the page really contains — the control. */
const TRUE_REVENUE_LINE = candidate({
  target_kind: "financial_line",
  fields: {
    entryKind: "revenue",
    sourceName: "Local Transportation Sales Tax Measure R",
    amount: 412000000,
    amountBasisYear: 2024,
  },
  quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
});

function verifyFinancial(candidates: RawExtractionCandidate[]) {
  return verifyExtractionCandidates({
    targetKind: "financial_line",
    candidates,
    passages: PASSAGES,
    bands: BANDS,
  });
}

describe("a figure sent as text", () => {
  const line = (amount: string) =>
    verifyFinancial([
      candidate({
        fields: { entryKind: "revenue", sourceName: "Local Transportation Sales Tax Measure R", amount },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

  it("reads complete groups and refuses anything it would have to guess at", () => {
    expect(line("$412,000,000").accepted[0].proposedJson.amount).toBe(412000000);
    // Each of these holds the quoted digits once the punctuation is stripped.
    for (const wrong of ["4,12,000,000", "412,000,00,0", "412 000 000", "412.000.000,00"]) {
      expect(line(wrong).discarded[0]?.reason, wrong).toBe("value_not_a_number");
    }
  });
});

describe("the verifier accepts a genuine transcription", () => {
  it("stages the revenue line the page actually prints, with the page from the passage", () => {
    const { accepted, discarded } = verifyFinancial([TRUE_REVENUE_LINE]);

    expect(discarded).toEqual([]);
    expect(accepted).toHaveLength(1);
    expect(accepted[0].proposedJson).toMatchObject({
      entryKind: "revenue",
      sourceName: "Local Transportation Sales Tax Measure R",
      amount: 412000000,
      amountBasisYear: 2024,
    });
    expect(accepted[0].page).toBe(112);
    expect(accepted[0].quoteVerified).toBe(true);
  });

  it("matches a figure the plan writes with a magnitude word against the whole-dollar value", () => {
    // "$88.4 million" and 88400000 are the same money. The repo's one numeric
    // normaliser knows that; a naive substring check would not, and this lane
    // would then discard most of every plan's revenue table.
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "State Highway Operation and Protection Program",
          amount: 88400000,
        },
        quote: "State Highway Operation and Protection Program    $88.4 million",
      }),
    ]);

    expect(discarded).toEqual([]);
    expect(accepted[0].proposedJson.amount).toBe(88400000);
  });

  it("does not let a fabricated MAGNITUDE collide on the mantissa", () => {
    // "$88.4 million" must not license $88.4 BILLION. This is the property the
    // magnitude normaliser was written for, and it is worth an assertion here
    // because a thousandfold error on a revenue line flips a plan's fiscal
    // verdict and reads as a typo nobody made.
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "State Highway Operation and Protection Program",
          amount: 88400000000,
        },
        quote: "State Highway Operation and Protection Program    $88.4 million",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0].reason).toBe("figure_not_in_quote");
  });
});

describe("a hallucinated figure produces zero rows", () => {
  it("discards a candidate whose amount is not in its own quote", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "Local Transportation Sales Tax Measure R",
          // The page says 412,000,000. Two digits transposed.
          amount: 421000000,
        },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded).toEqual([
      { targetKind: "financial_line", reason: "figure_not_in_quote", field: "amount", chunkId: CHUNK_A },
    ]);
  });

  it("discards the WHOLE candidate when one field is wrong, never a repaired remainder", () => {
    // The amount is right and the basis year is invented. Keeping the row
    // without the year would hand a planner a record that looks transcribed and
    // is missing the thing they were told it had.
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "Local Transportation Sales Tax Measure R",
          amount: 412000000,
          amountBasisYear: 2019,
        },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "figure_not_in_quote", field: "amountBasisYear" });
  });

  it("discards a SMALL integer that is not in the quote (the belt narrative uses would miss it)", () => {
    // `extractHardClaims` deliberately ignores bare small integers so grant
    // prose is not swamped by "3 lanes". A performance baseline of 3 is exactly
    // such an integer, and it is a measurement of the world. `numericCoresIn`
    // is used here instead precisely so this case is caught.
    const { accepted, discarded } = verifyExtractionCandidates({
      targetKind: "performance_measure",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: { label: "Number of fatalities on all public roads", baselineValue: 7 },
          quote:
            "Performance Measure PM-1: Number of fatalities on all public roads. The regional baseline is 3 fatalities per year (2022)",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "figure_not_in_quote", field: "baselineValue" });
  });

  it("checks the sign and decimal point of a measurement against its quote", () => {
    const quote = "Mileage change −.0001 in 2025. Target 4.2 million.";
    const check = (baselineValue: string) => verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [candidate({ quote, fields: { label: "Mileage", baselineValue, targetValue: "4200000" } })],
    });
    expect.soft(check("-0.0001").accepted[0]?.proposedJson.baselineValue).toBe("-0.0001");
    for (const value of ["0.0001", "1", "-4200000"]) {
      expect.soft(check(value).discarded[0]).toMatchObject({ field: "baselineValue", reason: "figure_not_in_quote" });
    }
  });

  it.each([
    ["Mileage 2030 target 12.3456", "Mileage 2030 target 12.34", "12.34"],
    ["Mileage 90000000000000.0001", "Mileage 90000000000000", "90000000000000"],
    ["Mileage target 4.2 million", "Mileage target 4.2", "4.2"],
    ["Mileage target 4.2M", "Mileage target 4.2", "4.2"],
    ["Mileage target 4.2 million", "Mileage target 4.2 million", "4.2"],
    ["Mileage target 4.2 M", "Mileage target 4.2 M", "4.2"],
    ["Mileage target 4.2 MILLION", "Mileage target 4.2", "4.2"],
    ["Header\tMileage 345 %", "Mileage 345", "345"],
    ["Header\tMileage −.25 to −.125 B", "Mileage −.25 to −.125", "-0.125"],
    ["Mileage 2025 −12.5", "Mileage 2025 −12.5", "12.5"],
    ["Mileage target 4.2e6", "Mileage target 4.2", "4.2"],
    ["Mileage target 4,200", "Mileage target 4", "4"],
    ["−12.3456 Mileage", "12.3456 Mileage", "12.3456"],
    ["12.3456 Mileage", "3456 Mileage", "3456"],
    ["Mileage 2020-2025", "Mileage 2020-2025", "-2025"],
    ["Mileage FY2020-2025", "Mileage FY2020-2025", "-2025"],
    ["Mileage 2020-25", "Mileage 2020-25", "-25"],
    ["Mileage 2020 - 2025", "Mileage 2020 - 2025", "-2025"],
    ["2020-2025 Mileage", "-2025 Mileage", "-2025"],
    ["Mileage FY24-25", "Mileage FY24-25", "-25"],
    ["Mileage FY 24 - 25", "Mileage FY 24 - 25", "-25"],
    ["Mileage FY24 -25", "Mileage FY24 -25", "-25"],
    ["Mileage FY2024 -25", "Mileage FY2024 -25", "-25"],
    ["Mileage FY24−25", "Mileage FY24−25", "-25"],
    ["Mileage FY24-25", "Mileage FY24-25", "25"],
    ["Mileage FY2025-26", "Mileage FY2025-26", "-26"],
    ["Mileage 1900–2200", "Mileage 1900–2200", "2200"],
    ["Mileage FY24-25 345", "Mileage FY24-25 345", "-25345"],
    ["Mileage 2020   -   2025", "Mileage 2020 - 2025", "-2025"],
    ["Mileage FY2025-12\u202f345", "Mileage FY2025-12 345", "345"],
    ["Mileage FY2025 −12\u202f345\u202f678 miles", "Mileage FY2025 −12 345 678 miles", "345678"],
    ["FY2025 −12\u202f345\u202f678 Mileage", "345 678 Mileage", "345678"],
    ["Mileage 2025 −1200 miles", "Mileage 2025 −1200 miles", "1200"],
    ["Mileage 2025 -1200 miles", "Mileage 2025 -1200 miles", "1200"],
    ["Mileage 2025 −1,200 miles", "Mileage 2025 −1,200 miles", "1200"],
    ["Mileage 2025 +1200 miles", "Mileage 2025 +1200 miles", "-1200"],
    ["2025 −1200 Mileage", "1200 Mileage", "1200"],
    ["Mileage 1\u202f234\u202f567 miles", "Mileage 1 234 567 miles", "1"],
    ["Mileage 1\u00a0234\u00a0567 miles", "Mileage 1 234", "1234"],
    ["1 234 567 Mileage", "567 Mileage", "567"],
    ["10-15 Mileage", "-15 Mileage", "15"],
    ["10-15 Mileage", "-15 Mileage", "-15"],
    ["Mileage 120 345 678-900", "Mileage 120 345 678-900", "-900"],
    ["Mileage 120 345 678-900", "Mileage 120 345 678-900", "900"],
    ["Mileage 10-15 B. Safety", "Mileage 10-15 B. Safety", "15000000000"],
    ["Mileage 10-15 B. Safety", "Mileage 10-15", "15"],
    ["Mileage 10-15 million", "Mileage 10-15", "15"],
    ["Mileage 10-15 × 10⁶", "Mileage 10-15 × 10⁶", "15"],
    ["Mileage 4.2 × 10⁶", "Mileage 4.2 × 10⁶", "4.2"],
    ["Mileage 4.2 × 10⁶", "Mileage 4.2 × 10⁶", "106"],
    ["Mileage 4.2 × 10⁶", "Mileage 4.2", "4.2"],
    ["Mileage 4.2 x 10^6", "Mileage 4.2 x 10^6", "10"],
    ["Mileage 4.2 × (10^6)", "Mileage 4.2 × (10^6)", "4.2"],
    ["Mileage 4.2 ×\u202f(10^6)", "Mileage 4.2 × (10^6)", "4.2"],
    ["Mileage 4.2 (× 10⁶)", "Mileage 4.2 (× 10⁶)", "4.2"],
    ["Mileage 4.2 (× 10⁶)", "Mileage 4.2", "4.2"],
    ["Mileage 4.2 ÷ 10", "Mileage 4.2 ÷ 10", "4.2"],
    ["Mileage 4.2 ÷ 10", "Mileage 4.2", "4.2"],
    ["4.2 ÷ 10 Mileage", "10 Mileage", "10"],
    ["Mileage (4.2) divided by (10)", "Mileage (4.2) divided by (10)", "10"],
    ["Mileage 4.2 (multiplied by 10)", "Mileage 4.2", "4.2"],
    ["Mileage 4.2 ∕ 10", "Mileage 4.2 ∕ 10", "10"],
    ["Mileage 4.2 times 10⁶", "Mileage 4.2 times 10⁶", "4.2"],
    ["Mileage 4.2×10^(-6)", "Mileage 4.2×10^(-6)", "-6"],
    ["Mileage 4.2e-6", "Mileage 4.2e-6", "-6"],
    ["4.2 * 10^6 Mileage", "6 Mileage", "6"],
    ["Mileage 4.2²", "Mileage 4.2²", "4.22"],
    ["Mileage 10⁻⁶", "Mileage 10⁻⁶", "-6"],
    ["Mileage 4.2 × 10⁶", "Mileage 4.2 × 10⁶", "4200000"],
  ])("requires a complete signed quantity in %s when quoting %s as %s", (content, quote, targetValue) => {
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content }],
      candidates: [candidate({ quote, fields: { label: "Mileage", targetValue } })],
    });
    expect(checked.discarded[0]).toMatchObject({ reason: "figure_not_in_quote", field: "targetValue" });
    expect(checked.accepted).toEqual([]);
  });

  it.each(["\t", "\r\n", "   "])("keeps numeric cells separated by %j distinct even in a flattened quote", (gap) => {
    const content = "Mileage baseline\ttarget\n120" + gap + "345";
    const quote = "Mileage baseline target 120 345";
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content }],
      candidates: [
        candidate({ quote: content, fields: { label: "Mileage", targetValue: "120345" } }),
        candidate({ quote, fields: { label: "Mileage", baselineValue: "120", targetValue: "345" } }),
      ],
    });
    expect(checked.accepted.map((row) => row.proposedJson)).toEqual([
      { label: "Mileage", baselineValue: "120", targetValue: "345" },
    ]);
    expect(checked.discarded).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
  });

  it.each([
    ["Measure\tTarget (miles)\tLevel of service\nMileage\t345\tB", "345", "345000000000"],
    ["A. Mileage target (miles): 345\nB. Safety target (crashes): 20", "345", "345000000000"],
    ["Measure\tBaseline\tTarget\nMileage\t-\t345\nKey: - means no data.", "345", "-345"],
    ["Mileage\t−\r\n$.3456", "0.3456", "-0.3456"],
    ["Mileage\t4.2\t× 10⁶", "4.2", "106"],
    ["Mileage\tFY2025-\t3456", "3456", "-3456"],
    ["Mileage\t− $ .3456 million\tB", "-345600", "0.3456"],
    ["Mileage\t−.25 to −.125 billion\tM", "-125000000", "125000000"],
    ["Mileage\t−1.25–−.75 m²\tB", "-0.75", "0.75"],
  ])("uses only the source cell for a quantity in %j", (text, valid, invalid) => {
    const [chunk] = chunkExtractedDocument([{ page: 112, text }]);
    const { passages } = buildExtractionPassages([{
      id: CHUNK_A, chunk_index: chunk.chunkIndex, page_from: chunk.pageFrom,
      page_to: chunk.pageTo, content: chunk.content,
    }]);
    for (const quote of [text, text.replace(/\s+/g, " ")]) {
      const checked = verifyExtractionCandidates({
        targetKind: "performance_measure",
        passages,
        candidates: [invalid, valid].map((targetValue) =>
          candidate({ quote, fields: { label: "Mileage", targetValue } })),
      });
      expect.soft(checked.accepted, quote).toMatchObject([{ quoteVerified: true, proposedJson: { targetValue: valid } }]);
      expect.soft(checked.discarded, quote).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
    }
  });

  it.each([
    ["− $ .3456", "   million", "-0.3456", "-345600"],
    ["−.25 to −.125", " B\tM", "-0.125", "-125000000"],
    ["120 to 345", " M. Mobility", "345", "345000000"],
    ["120 to 345", "\u202fB. Safety", "345", "345000000000"],
    ["120 to 345", " K", "345", "345000"],
    ["345", "   million", "345", "345000000"],
    ["4.2", "\ttrillion", "4.2", "4200000000000"],
    ["4.2", "\nK", "4.2", "4200"],
    ["4.2", "\nM", "4.2", "4200000"],
    ["4.2", "\nB", "4.2", "4200000000"],
    ["4.2", "  B", "4.2", "4200000000"],
    ["4.2", "  B miles", "4.2", "4200000000"],
    ["4.2", " mn miles", "4.2", "4200000"],
    ["4.2", "\tBn", "4.2", "4200000000"],
    ["4.2", " MM miles", "4.2", "4200000"],
    ["4.2", "\ntimes 10⁶ miles", "4.2", "106"],
    ["4.2", " (×\n10^6) miles", "4.2", "10"],
    ["4.2", "  ×  1000 miles", "4.2", "1000"],
    ["1\u202f234", "\nTHOUSAND miles", "1234", "1234000"],
  ])("withholds both readings of %s%s even when the scale is clipped", (figure, scale, bare, scaled) => {
    const clip = "Mileage\ttarget " + figure;
    const content = clip + scale;
    const quotes = [clip, content].flatMap((text) => [text, text.replace(/\s+/g, " ")]);
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content }],
      candidates: quotes.flatMap((quote) => [bare, scaled].map((baselineValue) =>
        candidate({ quote, fields: { label: "Mileage", baselineValue } }))),
    });
    expect(checked.accepted).toEqual([]);
    expect(checked.discarded.map((row) => row.reason)).toEqual(Array(8).fill("figure_not_in_quote"));
  });

  it.each(["345 B\nMileage 345\tB", "345\tB\nMileage 345 B"])(
    "withholds conflicting readings of the same flattened citation in %j", (figures) => {
      const checked = verifyExtractionCandidates({
        targetKind: "performance_measure",
        passages: [{ chunkId: CHUNK_A, page: 112, content: "Mileage " + figures }],
        candidates: ["345", "345000000000"].map((targetValue) =>
          candidate({ quote: "Mileage 345 B", fields: { label: "Mileage", targetValue } })),
      });
      expect(checked.accepted).toEqual([]);
      expect(checked.discarded.map((row) => row.reason)).toEqual(["figure_not_in_quote", "figure_not_in_quote"]);
    }
  );

  it.each(["345\tB", "−\t345", "120\t345", "345\t%"])(
    "does not verify a quantity split in the quotation %j even if the passage was flattened", (figures) => {
      const quote = "Mileage " + figures;
      const checked = verifyExtractionCandidates({
        targetKind: "performance_measure",
        passages: [{ chunkId: CHUNK_A, page: 112, content: quote.replace("\t", " ") }],
        candidates: ["345000000000", "-345", "120345", "345"].map((targetValue) =>
          candidate({ quote, fields: { label: "Mileage", targetValue } })),
      });
      expect(checked.accepted).toEqual([]);
      expect(checked.discarded.map((row) => row.reason)).toEqual(Array(4).fill("figure_not_in_quote"));
    }
  );

  it.each([
    ["FY2025 −12 345 678", ["-12345678", "-12", "345678", "678"]],
    ["2025 1 234 567", ["1234567", "1", "234567", "567"]],
    ["12 345 678.25 million", ["12345678250000", "678250000", "12"]],
  ] as const)("does not infer a grouped figure or a column value from %s", (figures, guesses) => {
    const quote = "Mileage change " + figures + " miles";
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: guesses.map((targetValue) => candidate({ quote, fields: { label: "Mileage", targetValue } })),
    });
    expect(checked.accepted).toEqual([]);
    expect(checked.discarded.map((row) => row.reason)).toEqual(guesses.map(() => "figure_not_in_quote"));
  });

  it.each([
    ["10-15", "10", "15", "-15"],
    ["10–15", "10", "15", "-15"],
    ["10 - 15", "10", "15", "-15"],
    ["-10--5", "-10", "-5", "5"],
    ["−10-5.25", "-10", "5.25", "-5.25"],
    ["10,000-15,000", "10000", "15000", "-15000"],
    ["3000-5000", "3000", "5000", "-5000"],
    ["3000–5000", "3000", "5000", "-5000"],
    ["1800-2200", "1800", "2200", "-2200"],
    ["2000-3000", "2000", "3000", "-3000"],
    ["10K-15K", "10000", "15000", "-15000"],
  ])("checks both signed endpoints of %s", (range, baselineValue, targetValue, wrong) => {
    const quote = "Transit headway target " + range + " minutes";
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [targetValue, wrong].map((value) =>
        candidate({ quote, fields: { label: "Transit headway", baselineValue, targetValue: value } })),
    });
    expect(checked.accepted.map((row) => row.proposedJson.targetValue)).toEqual([targetValue]);
    expect(checked.discarded).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
  });

  it.each([
    ["2025 −1200", "-1200"],
    ["FY2025 −1200", "-1200"],
    ["FY2025 -1200", "-1200"],
    ["FY2025 −12\u202f345\u202f678", "-12345678"],
    ["FY2025 −12\u2009345\u2009678", "-12345678"],
    ["FY2025-12\u202f345", "-12345"],
    ["FY2025\t−12", "-12"],
    ["FY2025 -12\u00a0345.0001", "-12345.0001"],
    ["FY2025 −12,345,678", "-12345678"],
    ["FY2025-26 345", "345"],
    ["FY2024-2025\u00a0345", "345"],
    ["FY2025 −26\t345", "345"],
    ["2025 -1200", "-1200"],
    ["2025 −1,200", "-1200"],
    ["2025 −1\u202f200", "-1200"],
    ["2025 -25", "-25"],
    ["2025 +1200", "1200"],
    ["2025 1200", "1200"],
    ["2025 123", "123"],
    ["123 2025", "123"],
    ["2025 1\u00a0234\u00a0567.0001", "1234567.0001"],
    ["2025 1,234,567", "1234567"],
    ["FY2024-2025 1200", "1200"],
    ["2025 1200 miles, compared with 4.2 × 10⁶", "1200"],
  ])("keeps the year and the complete measurement in %s", (figures, targetValue) => {
    const quote = "Mileage change " + figures + " miles";
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [candidate({ quote, fields: { label: "Mileage", targetYear: 2025, targetValue } })],
    });
    expect(checked.accepted[0]?.proposedJson).toMatchObject({ targetYear: 2025, targetValue });
  });

  it.each([
    ["−15%", "15"], ["-15 percent", "15"], ["−15.0%", "15"], ["−15 percentage points", "15"],
    ["−15 million vehicle miles", "15000000"], ["−15 thousand vehicle miles", "15000"], ["−15M vehicle miles", "15000000"],
  ].flatMap(([change, value]) => change.startsWith("−")
    ? [[" " + change, value], [change, value]]
    : [[" " + change, value]]))("keeps a signed measurement %s after a fiscal label", (change, value) => {
    const quote = "VMT change target FY2025" + change;
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: ["-" + value, value].map(targetValue =>
        candidate({ quote, fields: { label: "VMT change", targetYear: 2025, targetValue } })),
    });
    expect(checked.accepted.map(row => row.proposedJson.targetValue)).toEqual(["-" + value]);
    expect(checked.discarded).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
  });

  it.each(["-FY26", " -FY26", " - FY26", "−FY26", " − FY 26", " -FY2026", "-26", "−26", " −26", "−2026", " −2026"])(
    "keeps a fiscal endpoint out of the measurement in FY2025%s", (end) => {
      const quote = "VMT target for fiscal years FY2025" + end + " Million vehicle miles: 7";
      const checked = verifyExtractionCandidates({
        targetKind: "performance_measure",
        passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
        candidates: ["7", "26000000", "-26000000", "2026000000", "-2026000000"].map(targetValue =>
          candidate({ quote, fields: { label: "VMT", targetYear: end.includes("2026") ? 2026 : 2025, targetValue } })),
      });
      expect(checked.accepted.map(row => row.proposedJson.targetValue)).toEqual(["7"]);
      expect(checked.discarded.map(row => row.reason)).toEqual(Array(4).fill("figure_not_in_quote"));
    }
  );

  it.each([
    ["FY2025−2026 Million miles: 7", "-2026000000"],
    ["FY2025−26 Million miles: 7", "-26000000"],
    ["FY2025−30 Percent change: 7", "-30"],
    ["FY2025−30 Million vehicle miles:  7", "-30000000"],
    ["FY2025−30 Million vehicle miles:\t7", "-30000000"],
    ["FY2025−30 Million vehicle miles:\n7", "-30000000"],
    ["fiscal years FY2025−30 million miles", "-30000000"],
    ["fiscal year range FY2025−30 percentage points", "-30"],
    ["FY2025 −26 Million miles: 7", "-26000000"],
    ["FY1999−00 Million miles: 7", "0"],
    ["FY2025−26 million miles", "-26000000"],
    ["FY1998−03 Million miles", "-3000000"],
    ["for the six-year program FY2025 −30 Million miles", "-30000000"],
    ["for the six-year program FY2025 −30 Million miles\tActual: 7 by 2030", "-30000000"],
    ["FY2025−30 Million miles", "-30000000"],
  ])("does not verify a quantity from a plausible fiscal range %s", (range, targetValue) => {
    const quote = "VMT target " + range;
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [candidate({ quote: quote.replace(/\s+/g, " "), fields: { label: "VMT", targetValue } })],
    });
    expect(checked.discarded).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
  });

  const fiscalHeadings = [
    "Million vehicle miles (est.): 7", "Million veh. miles:\t7",
    "Million vehicle miles vs. baseline:  7", "Million Veh. Miles (est. 2024):\n7",
    "Million veh. mi. (est.): 7", "Million equiv. vehicle miles: 7",
    "Million veh. mi. Per Day: 7", "Million vehicle miles (target: 7)",
    "Million vehicle miles [Target: 7]", "Million vehicle miles (end-of-period target: 7)",
    "Million vehicle miles (annual average: 7)", "Million vehicle miles\t7",
  ];
  it.each([
    ...fiscalHeadings.map(heading => "VMT target period FY2025−30 " + heading),
    ...[" (target: 7)", " [Target: 7]", " (end-of-period target: 7)", " (target 7)", ": target 7", ": Target: 7",
      ":  7", ":\t7", ":\n7"]
      .map(after => "VMT target FY2025−30 Million vehicle miles" + after),
    "VMT target FY2025−30 Million veh. mi. Per Day: 7",
    "VMT target FY2025−30 Million vehicle miles (est. 2024): 7",
    "VMT target FY2025−30 Million vehicle miles (Source: MPO): 7",
    "VMT fiscal range: FY2025−30 Million vehicle miles (annual average: 7)",
    "VMT target for the six-year program FY2025−30 Million vehicle miles, daily average: 7",
    "VMT target FY2025 −30 Million veh. mi., daily avg.: ≤7",
    "VMT target FY2025 −30 Million vehicle miles (target: at most 7)",
    "VMT target FY2025 −30 Million vehicle miles (est. 2024):\t≤7",
    "VMT target FY2025 -30 Million vehicle miles [target: 7, source: MPO]",
    "VMT target FY2025 −30 Million vehicle miles (target: 7, baseline: 10)",
    "VMT target FY2025 −30 Million vehicle miles (baseline: 10; target: 7)",
    "VMT target FY2025 −30 Million vehicle miles (previous target: 10, current target: 7)",
    "VMT target FY2025 −30 Million vehicle miles (source: MPO; target: 7)",
    "VMT target FY2025 −30 Million vehicle miles (source: MPO, target: 7)",
    "VMT target FY2025 −30 Million vehicle miles [source: 2024 RTP, 2030 target: 7]",
    "VMT target FY2025 −30 Million vehicle miles\tAnnual target: 7 by 2030",
    "VMT target FY2025 -30 Million vehicle miles | Adopted plan target: ≤7",
    "VMT target FY2025 −30 Million vehicle miles\nRegional goal: 7 by 2030",
    "VMT target FY2025 −30 Million vehicle miles\t2030: 7",
    "VMT target FY2025 −30 Million vehicle miles\t2030\t7",
    "VMT target FY2025 −30 Million vehicle miles | 2030 target: | 7",
    "VMT target FY2025 −30 Million vehicle miles (2030: 7%)",
    "VMT target FY2025 −30 Million vehicle miles (2028 = 7)",
    "VMT target FY2025 −30 Million vehicle miles\tFY 2030: 7",
    "VMT target FY2025 −30 Million vehicle miles\tAdopted target year: 2030, annual target: 7",
    "VMT target FY2025 −30 Million vehicle miles (FY2028 target: 7)",
    "VMT target FY2025 −30 Million vehicle miles (target for 2030: ≤7)",
    "VMT target FY2025 −30 Million vehicle miles\tTarget: 7 (Source: MPO)",
    "VMT target FY2025 −30 Million vehicle miles [target (Source: MPO): 7]",
    "VMT target FY2025 −30 Million vehicle miles\t[2030 target: 7, source: MPO]",
    "VMT target FY2025 −30 Million vehicle miles (FY2020 target: 10, FY30 target: 7)",
  ])("keeps the declared value separate from the fiscal range in %j", (content) => {
    const unit = content.includes("vehicle miles") ? "vehicle miles" : undefined;
    const lastWord = unit ?? "Million";
    const excerpt = content.slice(0, content.indexOf(lastWord) + lastWord.length);
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content }],
      candidates: [normalizeForQuoteMatch(content), excerpt].flatMap(quote =>
        ["7", "-30000000", "30000000"].map(targetValue =>
          candidate({ quote, fields: { label: "VMT", targetYear: 2025, unit, targetValue } }))),
    });
    expect(checked.accepted.map(row => row.proposedJson.targetValue)).toEqual(["7"]);
    expect(checked.discarded.map(row => row.field)).toEqual(Array(5).fill("targetValue"));
  });

  it.each([
    ["Annual target: −2030", "-2030"],
    ["Adopted target: 2030.5", "2030.5"],
    ["Annual target: 2,030", "2030"],
    ["Annual target: 2030%", "2030"],
    ["2030: −7.5%", "-7.5"],
  ])("reads complete quantities in the next field (%s)", (field, value) => {
    const quote = "VMT target FY2025 −30 Million vehicle miles\t" + field;
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: ["-30000000", value].map(targetValue =>
        candidate({ quote, fields: { label: "VMT", targetValue } })),
    });
    expect(checked.accepted.map(row => row.proposedJson.targetValue)).toEqual([value]);
    expect(checked.discarded).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
  });

  it.each(["target: 7 by 2030", "2030 target: 7", "FY2030 target: 7, source: MPO"])(
    "verifies only the declared value and year in a dated fiscal heading (%s)", (note) => {
      const quote = "VMT target for the six-year program FY2025 −30 Million vehicle miles (" + note + ")";
      const checked = verifyExtractionCandidates({
        targetKind: "performance_measure",
        passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
        candidates: ["-30000000", "7"].map(targetValue =>
          candidate({ quote, fields: { label: "VMT", unit: "vehicle miles", targetYear: 2030, targetValue } })),
      });
      expect(checked.accepted).toMatchObject([{
        quote, quoteVerified: true, page: 112, chunkId: CHUNK_A, proposedJson: { targetValue: "7", targetYear: 2030 },
      }]);
      expect(checked.discarded).toMatchObject([{ reason: "figure_not_in_quote", field: "targetValue" }]);
    }
  );

  it.each([
    ["−15%", "15"], ["−15 million vehicle miles", "15000000"], ["−15M", "15000000"],
    ["−15 million vehicle miles per day", "15000000"],
  ])("ignores colons in later sentences and source notes after %s", (change, value) => {
    const target = "VMT change target FY2025 " + change;
    for (const after of [
      ". Baseline: 7", " (Source: adopted plan).", " (Table A (rev.): plan).", " [Source: plan].",
      " (2020 baseline), Source: adopted plan.", ". *Source: adopted plan.", ". †Baseline: 7",
      ". baseline: 7", " (2020 baseline) Source: 2024 plan.", " [Source: 2024 plan].",
      " (baseline: 7)", " (2020 baseline), Source: 7-year plan.", "\tBaseline: 7", " Source: 2024 plan.",
      " (2020 baseline) Source: adopted plan.", " (2020 baseline) | Source: adopted plan.", ": adopted plan.",
      " (Source: Plan target: 7)", " [Source: plan (target: 7)]", " (Source: Table 2, Target: 7)",
    ]) {
      const content = target + after;
      const excerpt = after.startsWith(".") ? target + "." : target;
      const checked = verifyExtractionCandidates({
        targetKind: "performance_measure",
        passages: [{ chunkId: CHUNK_A, page: 112, content }],
        candidates: [excerpt, content].flatMap(quote => ["-" + value, value].map(targetValue =>
          candidate({ quote, fields: { label: "VMT", targetYear: 2025, targetValue } }))),
      });
      expect(checked.accepted.map(row => row.proposedJson.targetValue), content).toEqual(["-" + value, "-" + value]);
      expect(checked.discarded.map(row => row.field), content).toEqual(["targetValue", "targetValue"]);
    }
  });

  it.each([
    ["for reporting period FY2025 −15%", " from the 2020 baseline.", "-15"],
    ["FY2025 −15%", " (previous target: 10%).", "-15"],
    ["FY2025 −30 million vehicle miles", " [FY2020 target: 7]", "-30000000"],
    ["FY2024 −25 percentage points", " (baseline target: 7)", "-25"],
    ["FY2025−26%", " (prior-year target: 7%)", "-26"],
    ["for reporting period FY2025 −30%", ". Actual: 7%", "-30"],
    ["FY2025 −30%", " from a baseline of 100 million vehicle miles.", "-30"],
    ["FY2025 -30%", " from 100 million vehicle miles in 2020.", "-30"],
    ["FY2025 −30 percentage points", " from 50% in 2020.", "-30"],
    ["FY2025 −30%", " (down from 20%).", "-30"],
    ["FY2025 −30%", " compared with 2019 (10 million miles).", "-30"],
    ["FY2025 −30%", " vs. 20% last year.", "-30"],
    ["FY2025 −30%", ". The 2024 target was −20%.", "-30"],
    ["FY2025 −30 million vehicle miles", ". Ridership rose 28%.", "-30000000"],
    ["FY2025 −30%", " (Source: Table 2, Target: 7)\tActual: 28%", "-30"],
    ["FY2025 −30%", "\tActual: −28%", "-30"],
    ["FY2025 -30 million vehicle miles", "\nActual: 28", "-30000000"],
    ["FY2025 −30%", " (target year: 2030)", "-30"],
    ["FY2025 -30%", " [Target year = FY 2030]", "-30"],
    ["FY2025 −30%", "\tTarget: 2030", "-30"],
    ["FY2025 −30 million vehicle miles", " (target year: 2030, baseline: 100)", "-30000000"],
    ["FY2025 −30%", " (15 million fewer miles)", "-30"],
    ["FY2025 −30%", " (FY2030: 8%)", "-30"],
    ["FY2025 −30%", "\t2030 actual: 8%", "-30"],
    ["FY2025 −30%", "\tRidership: 800 (target year: 2030)", "-30"],
    ["FY2025 −30%", " relative to 10%", "-30"],
    ["from FY2025 −30 million vehicle miles", " vs. baseline: 100", "-30000000"],
    ["FY2025 −30%", "\t2024: 8%", "-30"],
    ["FY2025 −30%", " (actual: 28%)", "-30"],
    ["FY2025 −30%", " compared with 2019 (target: 9%).", "-30"],
    ["FY2025 −30%", " from baseline: 100 million vehicle miles.", "-30"],
    ["FY2025 −30%", "\tRidership: 700", "-30"],
    ["FY2025 −30%", "\tFY2026 −28%", "-30"],
    ["FY2025 −30%", " [FY2020 target: 7, source: MPO] | Ridership: 700", "-30"],
  ])("preserves the signed change in %s%s", (change, note, value) => {
    const excerpt = "VMT change target " + change;
    const content = excerpt + note;
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content }],
      candidates: [excerpt, content].flatMap(quote => [value, value.slice(1)].map(targetValue =>
        candidate({ quote, fields: { label: "VMT change", targetValue } }))),
    });
    expect(checked.accepted.map(row => row.proposedJson.targetValue)).toEqual([value, value]);
    expect(checked.discarded.map(row => row.field)).toEqual(["targetValue", "targetValue"]);
  });

  it("distinguishes a signed result beside a year from a year range", () => {
    const quote = "Mileage 2025 −12.5 miles. Target 4.2 MILLION miles.";
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [candidate({ quote, fields: { label: "Mileage", baselineValue: "-12.5", targetValue: "4200000" } })],
    });
    expect(checked.accepted).toHaveLength(1);
  });

  it("matches exact quantities in one complete occurrence of a repeated quote", () => {
    const quote = "Mileage 2020-2025: −.25 to 4.2";
    const check = (content: string) => verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content }],
      candidates: [candidate({ quote, fields: { label: "Mileage", baselineValue: "-0.25", targetValue: "4.2", targetYear: 2025 } })],
    });
    expect(check(quote + " million. " + quote + " miles.").accepted).toHaveLength(1);
    expect(check(quote + " × 10⁶. " + quote + " miles.").accepted).toHaveLength(1);
    expect(check(quote + " million. " + quote + "5 miles.").accepted).toEqual([]);
  });

  it("preserves a superscript in a quoted unit without changing the measurement", () => {
    const quote = "Mileage 2025 1200 mi²";
    const checked = verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [candidate({ quote, fields: { label: "Mileage", unit: "mi²", targetValue: "1200" } })],
    });
    expect(checked.accepted[0]?.proposedJson).toMatchObject({ targetValue: "1200", unit: "mi²" });
  });

  it("keeps adjacent four-place figures distinct and requires large measurements as text", () => {
    const quote = "Mileage baseline 90,000,000,000,000.0000 target 90,000,000,000,000.0001";
    const check = (targetValue: string | number) => verifyExtractionCandidates({
      targetKind: "performance_measure",
      passages: [{ chunkId: CHUNK_A, page: 112, content: quote }],
      candidates: [candidate({ quote, fields: { label: "Mileage", baselineValue: "90000000000000.0000", targetValue } })],
    });
    expect.soft(check("90,000,000,000,000.0001").accepted[0]?.proposedJson).toEqual({
      label: "Mileage", baselineValue: "90000000000000", targetValue: "90000000000000.0001",
    });
    expect.soft(check("90000000000000.0002").discarded[0]).toMatchObject({ reason: "figure_not_in_quote", field: "targetValue" });
    expect.soft(check(90000000000000).accepted).toEqual([]);
    expect(check("90000000000000.00001").accepted).toEqual([]);
  });

  it("accepts that same small integer when the quote does contain it", () => {
    // The negative control for the test above: without this, a verifier that
    // rejected every baseline would pass the previous assertion too.
    const { accepted } = verifyExtractionCandidates({
      targetKind: "performance_measure",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: { label: "Number of fatalities on all public roads", baselineValue: 3, baselineYear: 2022 },
          quote:
            "Performance Measure PM-1: Number of fatalities on all public roads. The regional baseline is 3 fatalities per year (2022)",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted).toHaveLength(1);
    expect(accepted[0].proposedJson).toMatchObject({ baselineValue: "3", baselineYear: 2022 });
  });
});

describe("a fabricated NAME is as dangerous as a fabricated figure", () => {
  it("discards a candidate whose source name is not in the text it quoted", () => {
    // The amount is right. The programme it is attributed to is invented, which
    // puts real money against a funding source that does not exist — and on a
    // fiscal-constraint check the total still balances, so nothing downstream
    // looks wrong.
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "Regional Transportation Impact Fee",
          amount: 412000000,
        },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "text_not_in_quote", field: "sourceName" });
  });

  it("discards a data source the plan does not credit", () => {
    const { accepted, discarded } = verifyExtractionCandidates({
      targetKind: "performance_measure",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: {
            label: "Number of fatalities on all public roads",
            dataSource: "National Household Travel Survey",
          },
          quote: "Performance Measure PM-1: Number of fatalities on all public roads.",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "text_not_in_quote", field: "dataSource" });
  });

  it("accepts the source name the page really prints", () => {
    // Negative control: a verifier that rejected every text field would pass
    // both assertions above.
    const { accepted } = verifyFinancial([TRUE_REVENUE_LINE]);
    expect(accepted).toHaveLength(1);
  });
});

describe("a quote that is not in the passage is not a quote", () => {
  it("discards a fabricated quote", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: { entryKind: "revenue", sourceName: "Federal Formula Funds", amount: 412000000 },
        quote: "Federal Formula Funds    $412,000,000",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0].reason).toBe("quote_not_in_passage");
  });

  it("forgives only WHITESPACE, and does so on both sides", () => {
    // A PDF's text layer is full of runs of spaces and non-breaking spaces that
    // no model retypes identically. Normalising both sides cannot admit
    // characters the passage does not have — it can only forgive how they were
    // spaced — which is why the same function runs on the passage and the quote.
    const { accepted } = verifyFinancial([
      candidate({
        fields: { entryKind: "revenue", sourceName: "Local Transportation Sales Tax Measure R", amount: 412000000 },
        quote: "Local Transportation Sales Tax Measure R   $412,000,000\n(2024 dollars)",
      }),
    ]);

    expect(accepted).toHaveLength(1);
  });

  it("does not forgive CASE — a recased quote is not a copy", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: { entryKind: "revenue", sourceName: "local transportation sales tax measure r", amount: 412000000 },
        quote: "local transportation sales tax measure r    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0].reason).toBe("quote_not_in_passage");
  });

  it("discards a candidate citing a passage that was not in the batch", () => {
    const { accepted, discarded } = verifyExtractionCandidates({
      targetKind: "financial_line",
      candidates: [TRUE_REVENUE_LINE],
      passages: [PASSAGES[1]],
      bands: BANDS,
    });

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "unknown_passage", chunkId: CHUNK_A });
  });

  it("discards an empty quote outright", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({ fields: { entryKind: "revenue", sourceName: "x", amount: 1 }, quote: "   " }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0].reason).toBe("empty_quote");
  });
});

describe("the model's page can never override the passage's", () => {
  it("stores the passage's page and records the model's disagreement as an audit note", () => {
    const { accepted } = verifyFinancial([{ ...TRUE_REVENUE_LINE, page: 999 }]);

    expect(accepted[0].page).toBe(112);
    expect(accepted[0].modelPageMismatch).toBe(true);
  });

  it("is not merely agreeing with the model when the two match", () => {
    // The negative control. A verifier that copied `candidate.page` straight
    // through would pass the assertion above only if it also flipped the flag —
    // this pair is what tells "took the passage's page" from "took the model's".
    const { accepted } = verifyFinancial([{ ...TRUE_REVENUE_LINE, page: 112 }]);

    expect(accepted[0].page).toBe(112);
    expect(accepted[0].modelPageMismatch).toBe(false);
  });

  it("takes the page from whichever passage was cited, not from the first one", () => {
    const { accepted } = verifyExtractionCandidates({
      targetKind: "performance_measure",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 112,
          fields: { label: "Number of fatalities on all public roads" },
          quote: "Performance Measure PM-1: Number of fatalities on all public roads.",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted[0].page).toBe(204);
  });
});

describe("nothing the model produced may be an identifier or an unknown field", () => {
  it("discards a candidate carrying a uuid", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "Local Transportation Sales Tax Measure R",
          amount: 412000000,
          horizonBandLabel: BAND_NEAR,
        },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0].reason).toBe("identifier_in_payload");
  });

  it("discards a candidate carrying a field this target kind does not have", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "revenue",
          sourceName: "Local Transportation Sales Tax Measure R",
          amount: 412000000,
          confidence: 0.94,
        },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "unknown_field", field: "confidence" });
  });

  it("discards a candidate missing a field the record cannot do without", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: { entryKind: "revenue", amount: 412000000 },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "missing_required_field", field: "sourceName" });
  });

  it("discards a classification OpenPlan does not have", () => {
    const { accepted, discarded } = verifyFinancial([
      candidate({
        fields: {
          entryKind: "capital_cost",
          sourceName: "Local Transportation Sales Tax Measure R",
          amount: 412000000,
        },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "unknown_classification", field: "entryKind" });
  });
});

describe("unpriced is not zero", () => {
  it("refuses a zero cost even when the quoted page happens to contain a zero", () => {
    // 20260805000003: "NULL means UNPRICED, which is a distinct answer from zero
    // and must stay one all the way to the constraint check." The numeric rule
    // alone would pass this, because the quoted sentence really does contain a
    // "0" — which is why the zero rule exists beside it.
    const { accepted, discarded } = verifyExtractionCandidates({
      targetKind: "programmed_project",
      candidates: [
        candidate({
          fields: { projectName: "Riverside Parkway Extension", estimatedCost: 0 },
          quote: "Riverside Parkway Extension    cost not yet estimated    Phase 0",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "zero_is_not_unpriced", field: "estimatedCost" });
  });
});

describe("a band is resolved from the plan's own rows, never guessed", () => {
  it("resolves an exactly-matching label to the cycle's band id", () => {
    const { accepted } = verifyExtractionCandidates({
      targetKind: "financial_line",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: {
            entryKind: "revenue",
            sourceName: "Near-Term",
            amount: 2032,
            horizonBandLabel: "Near-Term",
          },
          quote: "The Near-Term period runs from 2023 through 2032",
        }),
      ],
      passages: PASSAGES,
      bands: BANDS,
    });

    expect(accepted[0].proposedJson.horizonBandId).toBe(BAND_NEAR);
    expect(accepted[0].horizonBandUnresolved).toBe(false);
  });

  it("leaves the band UNSET when the quoted label matches none of the plan's periods", () => {
    // A guessed band sets an escalation exponent, so an unmatched label stages
    // for a person to pick rather than being resolved to the nearest thing.
    const { accepted } = verifyExtractionCandidates({
      targetKind: "financial_line",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: {
            entryKind: "revenue",
            sourceName: "Near-Term",
            amount: 2032,
            horizonBandLabel: "Near-Term",
          },
          quote: "The Near-Term period runs from 2023 through 2032",
        }),
      ],
      passages: PASSAGES,
      bands: [{ id: BAND_FAR, label: "Long-Term" }],
    });

    expect(accepted[0].proposedJson.horizonBandId).toBeUndefined();
    expect(accepted[0].horizonBandUnresolved).toBe(true);
  });

  it("leaves the band UNSET when two of the plan's periods share the label", () => {
    const { accepted } = verifyExtractionCandidates({
      targetKind: "financial_line",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: {
            entryKind: "revenue",
            sourceName: "Near-Term",
            amount: 2032,
            horizonBandLabel: "Near-Term",
          },
          quote: "The Near-Term period runs from 2023 through 2032",
        }),
      ],
      passages: PASSAGES,
      bands: [
        { id: BAND_NEAR, label: "Near-Term" },
        { id: BAND_FAR, label: "Near-Term " },
      ],
    });

    expect(accepted[0].proposedJson.horizonBandId).toBeUndefined();
    expect(accepted[0].horizonBandUnresolved).toBe(true);
  });
});

describe("a chapter block is a copy or it is nothing", () => {
  it("accepts text identical to its quote", () => {
    const { accepted } = verifyExtractionCandidates({
      targetKind: "chapter_block",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: { text: "Performance Measure PM-1: Number of fatalities on all public roads." },
          quote: "Performance Measure PM-1: Number of fatalities on all public roads.",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted).toHaveLength(1);
  });

  it("discards text that summarises its quote instead of copying it", () => {
    const { accepted, discarded } = verifyExtractionCandidates({
      targetKind: "chapter_block",
      candidates: [
        candidate({
          source_chunk_id: CHUNK_B,
          page: 204,
          fields: { text: "PM-1 counts road fatalities." },
          quote: "Performance Measure PM-1: Number of fatalities on all public roads.",
        }),
      ],
      passages: PASSAGES,
    });

    expect(accepted).toEqual([]);
    expect(discarded[0]).toMatchObject({ reason: "not_a_verbatim_copy", field: "text" });
  });
});

describe("only a passage that names one page may be cited", () => {
  const chunk = (overrides: Partial<ExtractionChunkRow>): ExtractionChunkRow => ({
    id: CHUNK_A,
    chunk_index: 0,
    page_from: 112,
    page_to: 112,
    content: PAGE_112,
    ...overrides,
  });

  it("keeps a single-page passage", () => {
    const { passages, excluded } = buildExtractionPassages([chunk({})]);
    expect(excluded).toEqual([]);
    expect(passages).toEqual([{ chunkId: CHUNK_A, page: 112, content: PAGE_112.trim() }]);
  });

  it("excludes a passage that runs across a page break, and says which", () => {
    // Citing page_from for a figure printed on page_to would put a wrong page
    // number on a provenance chip — on the public plan page and in the board
    // export body. A disclosed gap beats an undetectable off-by-one.
    const { passages, excluded } = buildExtractionPassages([chunk({ page_to: 113 })]);
    expect(passages).toEqual([]);
    expect(excluded).toEqual([{ chunkId: CHUNK_A, reason: "spans_pages" }]);
  });

  it("excludes a passage with no page at all", () => {
    const { passages, excluded } = buildExtractionPassages([chunk({ page_from: null, page_to: null })]);
    expect(passages).toEqual([]);
    expect(excluded).toEqual([{ chunkId: CHUNK_A, reason: "no_page" }]);
  });

  it("treats a null page_to as the same single page, not as a span", () => {
    const { passages } = buildExtractionPassages([chunk({ page_to: null })]);
    expect(passages).toHaveLength(1);
    expect(passages[0].page).toBe(112);
  });

  it("excludes an empty passage", () => {
    const { passages, excluded } = buildExtractionPassages([chunk({ content: "   " })]);
    expect(passages).toEqual([]);
    expect(excluded).toEqual([{ chunkId: CHUNK_A, reason: "empty_content" }]);
  });
});

describe("discards are counted and every reason has words a planner can read", () => {
  it("groups discards by reason", () => {
    const { discarded } = verifyFinancial([
      candidate({
        fields: { entryKind: "revenue", sourceName: "Local Transportation Sales Tax Measure R", amount: 1 },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
      candidate({ fields: { entryKind: "revenue", sourceName: "x", amount: 1 }, quote: "not in the page" }),
      candidate({
        fields: { entryKind: "revenue", sourceName: "Local Transportation Sales Tax Measure R", amount: 2 },
        quote: "Local Transportation Sales Tax Measure R    $412,000,000    (2024 dollars)",
      }),
    ]);

    expect(countDiscardsByReason(discarded)).toEqual({
      figure_not_in_quote: 2,
      quote_not_in_passage: 1,
    });
  });

  it("has a sentence for every reason, and none of them scores the model", () => {
    // A "confidence" or "likelihood" word anywhere in this vocabulary would be
    // the machine grading itself, which this feature does not do.
    const sentences = Object.values(RTP_EXTRACTION_DISCARD_SENTENCES);
    expect(sentences.length).toBeGreaterThan(10);
    for (const sentence of sentences) {
      expect(sentence).not.toMatch(/confiden|certain|likelihood|probab|accuracy score/i);
      expect(sentence.trim()).not.toBe("");
    }
  });
});

describe("normalisation is symmetric", () => {
  it("collapses every kind of whitespace to one space", () => {
    expect(normalizeForQuoteMatch("a  \t\n b")).toBe("a b");
  });

  it("does not lower-case", () => {
    expect(normalizeForQuoteMatch("Measure R")).toBe("Measure R");
  });
});

describe("every target kind is checkable", () => {
  it("declares at least one field, and no field is silently uncheckable", () => {
    for (const spec of Object.values(RTP_EXTRACTION_TARGETS)) {
      expect(spec.fields.length).toBeGreaterThan(0);
      for (const field of spec.fields) {
        if (field.kind === "classification") {
          expect(field.enumValues?.length ?? 0).toBeGreaterThan(0);
        }
      }
    }
  });
});
