import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hashFrozenRecord } from "@/lib/land-use-plans/versioning";
import { fundingWords } from "@/lib/projects/funding";
import { buildRtpPacketPlanRecord, PACKET_WORDS } from "@/lib/reports/rtp-packet-plan";
import { buildRtpExportParts, packetCountMarkup, packetHeader } from "@/lib/rtp/export";
import { samplePackets, sampleResultsPacket } from "./helpers/rtp-packet-samples";

/** The functions whose words reach a packet, by file. A sentence in one of them must appear in a sample plan. */
const PRINTERS: Record<string, string[]> = {
  "src/lib/rtp/export.ts": ["buildRtpAdoptionRecordChecklist", "packetCountMarkup", "modelingEvidenceMarkup", "projectFundingMarkup", "buildRtpExportParts", "packetHeader"],
  "src/lib/rtp/performance-results.ts": ["emptyYear", "resultCells"],
  "src/lib/rtp/fiscal-constraint.ts": ["rtpFiscalVerdictLabel", "describeRtpFiscalConstraint", "rtpPeriodCells", "latePricedText"],
  "src/lib/rtp/comment-response.ts": ["describeRtpCommentResponse"],
  "src/lib/rtp/priority-scoring.ts": ["buildNarrative", "buildPortfolioNarrative", "priorityAssessmentLabel", "priorityTierLabel"],
  "src/lib/projects/funding.ts": ["buildPortfolioFundingSnapshot"],
  "src/lib/models/evidence-backbone.ts": ["modelingClaimReportLanguage", "modelingClaimStatusLabel"],
};

/** Written for a caller that prints another audience's words, or behind a check the packet makes first. */
const NOT_PRINTED = [
  // Saved for narrative identity only. For awards with terms the packet prints the amounts by currency instead.
  "Award limits recorded. Coverage unknown",
  "This project has not yet been scored against the RTP priority criteria (VMT, GHG, safety, equity, and local/state/federal alignment).",
  "No projects are linked to this cycle yet.", "No priority tiers or average are available.", "Claim tier not recorded",
  // A plan rated on every criterion scores at least 33, and this starts below 30.
  "Lower priority",
  // The saved explanation paired with the award label above.
  "Use exact version/currency totals. Target currency and cost basis remain unestablished.",
];

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

function sentences(file: string, names: string[]) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const collect = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      // A fragment can start or end inside a tag.
      const text = node.text.replace(/^[^<>]*>/, " ").replace(/<[^>]*$/, " ");
      found.push(...text.split(/<[^>]*>/).map(squash).filter((part) => /[a-z)]{2,}[,.;:]? [(a-z]{2,}/i.test(part)));
    }
    ts.forEachChild(node, collect);
  };
  const seen = new Set<string>();
  ts.forEachChild(source, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text)) {
      seen.add(node.name.text);
      collect(node.body!);
    }
  });
  expect([...seen].sort()).toEqual([...names].sort());
  return found;
}

/** Every digest a packet of each sample plan would save, made by the code loaded now. */
async function currentWords() {
  const { samplePackets } = await import("./helpers/rtp-packet-samples");
  const { buildRtpPacketPlanRecord } = await import("@/lib/reports/rtp-packet-plan");
  return hashFrozenRecord(samplePackets().map((input) => {
    const { groups, chapters, commentText } = buildRtpPacketPlanRecord(input);
    return { groups, chapters, commentText };
  }));
}

describe("the words that identify a packet", () => {
  afterEach(() => { vi.doUnmock("@/lib/rtp/catalog"); vi.doUnmock("@/lib/money/format"); vi.doUnmock("@/lib/rtp/export"); vi.resetModules(); });

  it("match the value saved with each file", async () => {
    expect(await currentWords(), "A packet now reads differently. Set PACKET_WORDS in rtp-packet-plan.ts to the received value, so files made before are not called changed.")
      .toBe(PACKET_WORDS);
  });

  it("cover yearly results apart, so a plan without any keeps its earlier files comparable", () => {
    const { groups } = buildRtpPacketPlanRecord(sampleResultsPacket());
    expect(groups.financial_element.digest, "Yearly results now read differently in a packet. Add this sample to samplePackets(), and set PACKET_WORDS to its new value.")
      .toBe("d7bc1ca8d22c2df0a1e1ad5e65799417cd137946c83bf7af4dc8c3cc2c7ef907");
  });

  it("are checked on sample plans that print every sentence a packet can print", () => {
    const html = [...samplePackets(), sampleResultsPacket()].map((input) => {
      const parts = buildRtpExportParts(input);
      return [packetHeader(input.cycle, parts.documentTitle), packetCountMarkup(parts.stats, input.chapters, input.linkedProjects as never, input.campaigns), ...Object.values(parts.bodies)].join(" ");
    }).join(" ");
    const printed = squash(html.replace(/<[^>]*>/g, " ").replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
    const missed = Object.entries(PRINTERS).flatMap(([file, names]) => sentences(file, names).map(fundingWords)).filter((text) => !printed.includes(text));
    expect([...new Set(missed)].sort()).toEqual([...NOT_PRINTED].sort());
    // Written inside the balance itself, where most sentences are for the screen.
    expect(printed).toContain("in recorded award limits before releases");
    expect(printed).not.toContain("originally awarded");
    expect(printed).toContain("not counted, because it is priced in 2030 dollars and spent in 2027");
  });

  it("change with a label or a number format, and not with a restyle", async () => {
    vi.resetModules();
    vi.doMock("@/lib/rtp/catalog", async (original) => {
      const actual = await original<typeof import("@/lib/rtp/catalog")>();
      return { ...actual, formatRtpChapterStatusLabel: (value: string) => actual.formatRtpChapterStatusLabel(value).replace("Complete", "Done") };
    });
    expect(await currentWords()).not.toBe(PACKET_WORDS);

    vi.doUnmock("@/lib/rtp/catalog");
    vi.resetModules();
    vi.doMock("@/lib/money/format", async (original) => {
      const actual = await original<typeof import("@/lib/money/format")>();
      return { ...actual, formatMoney: (...input: Parameters<typeof actual.formatMoney>) => actual.formatMoney(...input).replace("$", "USD ") };
    });
    expect(await currentWords()).not.toBe(PACKET_WORDS);

    vi.doUnmock("@/lib/money/format");
    vi.resetModules();
    vi.doMock("@/lib/rtp/export", async (original) => {
      const actual = await original<typeof import("@/lib/rtp/export")>();
      return { ...actual, packetHeader: (...input: Parameters<typeof actual.packetHeader>) => actual.packetHeader(...input).replace('class="hero"', 'class="cover"').replace("<h1>", "<h1>\n  ") };
    });
    expect(await currentWords()).toBe(PACKET_WORDS);
  }, 30_000);
});
