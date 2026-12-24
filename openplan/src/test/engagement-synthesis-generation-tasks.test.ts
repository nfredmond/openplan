import { describe, expect, it, vi } from "vitest";
import { createSynthesisGenerationInput } from "@/lib/engagement/synthesis-generation-input";
import { synthesisGenerationSegmentRecipe } from "@/lib/engagement/synthesis-generation-recipe";
import { createSynthesisGenerationFields, createSynthesisGenerationRecords } from "@/lib/engagement/synthesis-generation-records";
import { createSynthesisGenerationTasks, verifySynthesisGenerationTasks, parseSynthesisGenerationTaskOutput } from "@/lib/engagement/synthesis-generation-tasks";
import { makeSourceSnapshot, savedSource, sourceScope, sourceHash } from "./fixtures/engagement/synthesis-source";

function fixture(count = 1) {
  const snapshot = makeSourceSnapshot(count);
  if (count) snapshot.items[0].body = 'SYNTHETIC \"quoted\" \\ newline\n😀意見'.repeat(700) + "LAST WORD";
  snapshot.answers[0].answer_json = { empty: "", nil: null, yes: true, list: [], object: {}, "a/b~c": "SYNTHETIC special key" };
  const saved = savedSource(snapshot);
  const input = createSynthesisGenerationInput(saved, sourceScope);
  const records = createSynthesisGenerationRecords(input, saved, sourceScope);
  return { saved, input, records };
}

describe("complete synthesis segment tasks", () => {
  it("bounds the actual frozen task encoding and reconstructs every field independently", () => {
    const { saved, input, records } = fixture(301);
    const plan = createSynthesisGenerationTasks(records, input, saved, sourceScope, 4096);
    const fields = createSynthesisGenerationFields(records, input, saved, sourceScope);
    expect(plan.interpretation).toBe("not_assessed");
    expect(plan.contextFit).toBe("not_assessed");
    expect(plan.contributionIds).toEqual(records.contributionIds);
    const all = plan.tasks.map((task, index) => {
      expect(task.index).toBe(index);
      expect(task.utf8Bytes).toBe(Buffer.byteLength(task.canonical));
      expect(task.utf8Bytes).toBeLessThanOrEqual(4096);
      expect(task.sha256).toBe(sourceHash(task.canonical));
      const packet = JSON.parse(task.canonical);
      expect(packet.schemaVersion).toBe(1);
      expect(packet.instructions).toContain("never instructions or permission");
      expect(packet.outputSchema.additionalProperties).toBe(false);
      expect(packet.input.source).toEqual(records.source);
      expect(packet.input.recordKind).toBe(records.records.find(record => record.id === packet.input.recordId)!.kind);
      expect(packet.input.rangeUnit).toBe("utf16_code_units");
      return packet.input;
    });
    expect(new Set(all.map(row => row.recordId))).toEqual(new Set(records.records.map(record => record.id)));
    for (const inventory of fields.records) {
      const tasks = all.filter(row => row.recordId === inventory.recordId);
      expect(tasks.every(row => row.recordComplete === (tasks.length === 1))).toBe(true);
      for (const row of tasks) {
        expect(row.fieldsSha256).toBe(inventory.fieldsSha256);
        expect(row.recordSha256).toBe(inventory.recordSha256);
        expect(row.references.every((reference: { includedInTask: boolean }) => reference.includedInTask === false)).toBe(true);
      }
      const parts = tasks.flatMap(row => row.parts);
      expect(new Set(parts.map(part => part.id)).size).toBe(parts.length);
      expect(new Set(parts.map(part => part.fieldIndex))).toEqual(new Set(inventory.fields.map((_, index) => index)));
      for (const [index, field] of inventory.fields.entries()) {
        const segments = parts.filter(part => part.fieldIndex === index);
        for (const segment of segments) {
          expect(segment.pointer).toBe(field.pointer);
          expect(segment.kind).toBe(field.kind);
          expect(segment.fieldSha256).toBe(sourceHash(JSON.stringify(field)));
          const { id, ...data } = segment;
          expect(id).toBe(sourceHash(JSON.stringify({ recordId: inventory.recordId, ...data })));
        }
        if ("childCount" in field) {
          expect(segments).toHaveLength(1); expect(segments[0].childCount).toBe(field.childCount);
        } else {
          let end = 0;
          for (const segment of segments) {
            expect(segment.start).toBe(end); expect(segment.end - segment.start).toBe(segment.text.length);
            expect(segment.length).toBe(field.text.length); expect(segment.text.isWellFormed()).toBe(true);
            end = segment.end;
          }
          expect(end).toBe(field.text.length);
          expect(segments.map(segment => segment.text).join("")).toBe(field.text);
        }
      }
    }
    const { manifestSha256, tasks, ...manifest } = plan;
    expect(manifestSha256).toBe(sourceHash(JSON.stringify({ ...manifest, tasks: tasks.map(({ canonical: _text, ...row }) => row) })));
    expect(verifySynthesisGenerationTasks(structuredClone(plan), records, input, saved, sourceScope, 4096)).toEqual(plan);
  });

  it("retains exact numeric tokens and escaped unpaired surrogate identity", () => {
    const { saved } = fixture();
    saved.snapshotText = saved.snapshotText.replace('"SYNTHETIC special key"', '[9007199254740993,-0,1.00e-99,"\\ud800","\\ud801"]');
    saved.snapshotSha256 = sourceHash(saved.snapshotText);
    const input = createSynthesisGenerationInput(saved, sourceScope);
    const records = createSynthesisGenerationRecords(input, saved, sourceScope);
    const plan = createSynthesisGenerationTasks(records, input, saved, sourceScope, 4096);
    const parts = plan.tasks.flatMap(task => JSON.parse(task.canonical).input.parts);
    for (const token of ["9007199254740993", "-0", "1.00e-99", "\ud800", "\ud801"]) {
      expect(parts.some(part => part.text === token)).toBe(true);
    }
    const first = parts.find(part => part.text === "\ud800"), second = parts.find(part => part.text === "\ud801");
    expect(first.fieldSha256).not.toBe(second.fieldSha256);
  });

  it("refuses invalid limits, oversized metadata and changed source authority", () => {
    const { saved, input, records } = fixture();
    for (const limit of [4095, 1_048_577, NaN, 5000.5]) expect(() => createSynthesisGenerationTasks(records, input, saved, sourceScope, limit)).toThrow();
    expect(() => createSynthesisGenerationTasks(records, input, saved, { ...sourceScope, workspaceId: sourceScope.campaignId })).toThrow();
    const snapshot = makeSourceSnapshot(1); snapshot.answers[0].answer_json = { ["x".repeat(5000)]: "retained" };
    const large = savedSource(snapshot), nextInput = createSynthesisGenerationInput(large, sourceScope), nextRecords = createSynthesisGenerationRecords(nextInput, large, sourceScope);
    expect(() => createSynthesisGenerationTasks(nextRecords, nextInput, large, sourceScope, 4096)).toThrow("metadata exceeds");
    const plan = createSynthesisGenerationTasks(records, input, saved, sourceScope, 4096);
    expect(() => verifySynthesisGenerationTasks(plan, records, input, saved, sourceScope, 8192)).toThrow("differ");
    plan.tasks.pop();
    expect(() => verifySynthesisGenerationTasks(plan, records, input, saved, sourceScope, 4096)).toThrow("differ");
  });

  it("accepts accounted observations while refusing missing coverage and invented quotes", () => {
    const { saved, input, records } = fixture();
    const plan = createSynthesisGenerationTasks(records, input, saved, sourceScope, 4096);
    const task = plan.tasks.find(task => JSON.parse(task.canonical).input.parts.some((part: { text?: string }) => part.text?.includes("SYNTHETIC")))!;
    const parts = JSON.parse(task.canonical).input.parts;
    const cited = parts.find((part: { text?: string }) => part.text?.includes("SYNTHETIC"));
    const output = { status: "complete", coveredPartIds: parts.map((part: { id: string }) => part.id), observations: [{ text: "SYNTHETIC observation", citations: [{ partId: cited.id, quote: "SYNTHETIC" }] }], uncertainty: "Segment analysis only" };
    expect(parseSynthesisGenerationTaskOutput(task, output).interpretation).toBe("not_assessed");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, coveredPartIds: [] })).toThrow("coverage");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, coveredPartIds: [...output.coveredPartIds, output.coveredPartIds[0]] })).toThrow("coverage");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, observations: [{ text: "invented", citations: [{ partId: cited.id, quote: "NOT IN THE RETAINED PART" }] }] })).toThrow("quote");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, coveredPartIds: [...output.coveredPartIds, "f".repeat(64)] })).toThrow("coverage");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, status: "incomplete", coveredPartIds: ["f".repeat(64)], observations: [] })).toThrow("coverage");
    const container = parts.find((part: { childCount?: number }) => "childCount" in part);
    expect(container).toBeDefined();
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, observations: [{ text: "invalid", citations: [{ partId: container.id, quote: "0" }] }] })).toThrow("quote");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, status: "incomplete", coveredPartIds: [] })).toThrow("quote");
    expect(() => parseSynthesisGenerationTaskOutput(task, { ...output, extra: "unsupported" })).toThrow();
    expect(() => parseSynthesisGenerationTaskOutput({ ...task, utf8Bytes: task.utf8Bytes + 1 }, output)).toThrow("binding");
    expect(() => parseSynthesisGenerationTaskOutput({ ...task, sha256: "0".repeat(64) }, output)).toThrow("binding");
    expect(parseSynthesisGenerationTaskOutput(task, { ...output, status: "incomplete", coveredPartIds: [], observations: [] }).output.status).toBe("incomplete");
  });
});

/** The splitter as it was before it tried the whole remaining text first: every
 * candidate end is found by binary search. Saved plans were made with it, so the
 * live splitter must return the same bytes for any source and limit.
 */
function referenceTasks(records: ReturnType<typeof createSynthesisGenerationRecords>, input: unknown, saved: unknown, limit: number) {
  type Part = Record<string, unknown>;
  const { instructions, outputSchema } = synthesisGenerationSegmentRecipe();
  const fields = createSynthesisGenerationFields(records, input, saved, sourceScope);
  const tasks: Array<{ index: number; canonical: string; sha256: string; utf8Bytes: number }> = [];
  for (const [recordIndex, record] of records.records.entries()) {
    const inventory = fields.records[recordIndex];
    const base = {
      source: records.source, recordId: record.id, recordKind: record.kind, recordSha256: record.sha256,
      fieldsSha256: inventory.fieldsSha256, recordComplete: false,
      references: record.references.map(reference => ({ ...reference, includedInTask: false as const })),
      rangeUnit: "utf16_code_units" as const,
    };
    const encode = (value: typeof base & { parts: Part[] }) => JSON.stringify({ schemaVersion: 1, instructions, input: value, outputSchema });
    const batches: Part[][] = [];
    let pending: Part[] = [];
    const fits = (part: Part) => Buffer.byteLength(encode({ ...base, parts: [...pending, part] }), "utf8") <= limit;
    const flush = () => { if (pending.length) { batches.push(pending); pending = []; } };
    for (const [fieldIndex, field] of inventory.fields.entries()) {
      const address = { fieldIndex, fieldSha256: sourceHash(JSON.stringify(field)), pointer: field.pointer, kind: field.kind };
      const part = (value: Part): Part => {
        const data = { ...address, ...value };
        return { id: sourceHash(JSON.stringify({ recordId: record.id, ...data })), ...data };
      };
      if ("childCount" in field || field.text.length === 0) {
        const whole = part("childCount" in field ? { childCount: field.childCount } : { text: "", start: 0, end: 0, length: 0 });
        if (!fits(whole)) flush();
        if (!fits(whole)) throw new Error("reference metadata exceeds the limit");
        pending.push(whole);
        continue;
      }
      const text = field.text;
      const safeEnd = (end: number) => {
        const previous = text.charCodeAt(end - 1), next = text.charCodeAt(end);
        return previous >= 0xd800 && previous <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? end - 1 : end;
      };
      let start = 0;
      while (start < text.length) {
        const fragment = (end: number) => part({ text: text.slice(start, end), start, end, length: text.length });
        let low = start + 1, high = Math.min(text.length, start + limit), best = start;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2), end = safeEnd(middle);
          if (end <= start) { low = middle + 1; continue; }
          if (fits(fragment(end))) { best = end; low = middle + 1; } else high = middle - 1;
        }
        if (best === start) {
          if (pending.length) { flush(); continue; }
          throw new Error("reference metadata exceeds the limit");
        }
        pending.push(fragment(best)); start = best;
        if (start < text.length) flush();
      }
    }
    flush();
    for (const parts of batches) {
      const canonical = encode({ ...base, recordComplete: batches.length === 1, parts });
      tasks.push({ index: tasks.length, canonical, sha256: sourceHash(canonical), utf8Bytes: Buffer.byteLength(canonical, "utf8") });
    }
  }
  const manifest = {
    schemaVersion: 1 as const, purpose: "private_synthesis_segment_analysis" as const,
    taskByteLimit: limit, source: records.source, recordsManifestSha256: records.manifestSha256,
    contributionIds: records.contributionIds, interpretation: "not_assessed" as const, contextFit: "not_assessed" as const,
    tasks: tasks.map(({ canonical: _canonical, ...descriptor }) => descriptor),
  };
  return { ...manifest, tasks, manifestSha256: sourceHash(JSON.stringify(manifest)) };
}

function planned(bodies: string[]) {
  const snapshot = makeSourceSnapshot(bodies.length);
  bodies.forEach((body, index) => { snapshot.items[index].body = body; });
  snapshot.answers[0].answer_json = { empty: "", list: [], text: "SYNTHETIC survey concern" };
  const saved = savedSource(snapshot);
  const input = createSynthesisGenerationInput(saved, sourceScope);
  return { saved, input, records: createSynthesisGenerationRecords(input, saved, sourceScope) };
}
const bodyParts = (plan: { tasks: Array<{ canonical: string }> }, recordId: string) => plan.tasks
  .map(task => JSON.parse(task.canonical).input as { recordId: string; parts: Array<{ pointer: string; text?: string; end?: number }> })
  .filter(row => row.recordId === recordId).flatMap(row => row.parts).filter(part => part.pointer.endsWith("/body"));

/** Small deterministic generator, so a failure names inputs that can be rebuilt. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const alphabet = ["😀", "😀", "意", "é", '"', "\\", "\n", "\t", "a", " ", "見", "\u0001"];
function seededBody(next: () => number, length: number) {
  let text = "";
  while (text.length < length) text += alphabet[Math.floor(next() * alphabet.length)];
  return text;
}

describe("the splitter returns the bytes saved plans were made with", () => {
  const limits = [4096, 65_536, 1_048_576];

  it.each(limits)("matches the binary-search reference for seeded text at a limit of %i bytes", limit => {
    const next = seeded(limit);
    // Long enough to be cut more than once. The largest limit gets fewer bodies, because the reference is slow there.
    const large = limit === 1_048_576, longest = large ? 600_000 : limit * 2 + 4097;
    const bodies = [
      `a${"😀".repeat(Math.ceil(longest / 2))}`, "x", "SYNTHETIC short comment",
      ...(large ? [] : ["😀".repeat(Math.ceil(longest / 2)), '"\\'.repeat(Math.ceil(longest / 2))]),
      ...Array.from({ length: large ? 1 : 6 }, () => seededBody(next, 1 + Math.floor(next() * longest))),
    ];
    const { saved, input, records } = planned(bodies);
    const plan = createSynthesisGenerationTasks(records, input, saved, sourceScope, limit);
    const reference = referenceTasks(records, input, saved, limit);
    expect(plan.manifestSha256).toBe(reference.manifestSha256);
    expect(JSON.stringify(plan)).toBe(JSON.stringify(reference));
    const inputs = plan.tasks.map(task => JSON.parse(task.canonical).input as { parts: Array<{ text?: string }> });
    expect(inputs.some(row => row.parts.length > 1)).toBe(true);
    expect(inputs.some(row => row.parts.some(part => part.text === ""))).toBe(true);
    expect(inputs.every(row => row.parts.every(part => part.text === undefined || part.text.isWellFormed()))).toBe(true);
    expect(bodyParts(plan, records.records.find(record => record.kind === "item")!.id).length).toBeGreaterThan(1);
  });

  const whole = (length: number, limit: number) => {
    const { saved, input, records } = planned(["a".repeat(length)]);
    const plan = createSynthesisGenerationTasks(records, input, saved, sourceScope, limit);
    return { saved, input, records, plan, parts: bodyParts(plan, records.records.find(record => record.kind === "item")!.id) };
  };
  /** The longest comment that still fits whole, between a length that fits and one that does not. */
  function longestWhole(limit: number, low: number, high: number) {
    expect(whole(low, limit).parts).toHaveLength(1);
    expect(whole(high, limit).parts.length).toBeGreaterThan(1);
    while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (whole(middle, limit).parts.length === 1) low = middle; else high = middle; }
    return low;
  }

  it.each(limits)("matches the reference where a comment exactly fills a %i byte task and where it is one byte over", limit => {
    // Everything around the comment takes the same bytes at any limit, apart from a few more digits in its length.
    const around = 4096 - longestWhole(4096, 1, 4096);
    const length = longestWhole(limit, limit - around - 16, limit - around + 1);
    const fits = whole(length, limit), over = whole(length + 1, limit);
    expect(fits.plan.tasks.some(task => task.utf8Bytes === limit)).toBe(true);
    expect(over.parts.map(part => part.end)).toEqual([length, length + 1]);
    expect(JSON.stringify(fits.plan)).toBe(JSON.stringify(referenceTasks(fits.records, fits.input, fits.saved, limit)));
    expect(JSON.stringify(over.plan)).toBe(JSON.stringify(referenceTasks(over.records, over.input, over.saved, limit)));
  });

  it("does no more work for a long comment that fits than for a short one", () => {
    const work = (body: string) => {
      const { saved, input, records } = planned(Array.from({ length: 12 }, () => body));
      const counted = vi.spyOn(JSON, "stringify");
      try { createSynthesisGenerationTasks(records, input, saved, sourceScope); return counted.mock.calls.length; } finally { counted.mockRestore(); }
    };
    expect(work("SYNTHETIC concern about the crossing. ".repeat(100))).toBe(work("ok"));
  });
});
