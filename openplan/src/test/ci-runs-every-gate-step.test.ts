import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { seededOrder, seededPart } from "../../scripts/ops/seeded-sequencer.mjs";

/**
 * CI splits the slow checks into jobs that run at the same time, and one small
 * job with the old name reports the result. Vercel promotes a commit once that
 * name is green. So a step, a part or a job that quietly leaves the split would
 * ship unchecked code under a green mark. These tests read the workflow files
 * and fail when that happens.
 *
 * Blind category: whether GitHub, branch protection and Vercel still wait for
 * these names. That is a setting outside the repository.
 */

const read = (file: string) =>
  readFileSync(path.resolve(process.cwd(), "..", file), "utf8").replace(/\r\n/g, "\n");
const gate = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts["qa:gate"];

/** Job blocks by id, with comment lines removed. */
function jobsOf(workflow: string): Record<string, string> {
  const body = workflow.slice(workflow.indexOf("\njobs:\n") + 7).split("\n").filter((line) => !line.trimStart().startsWith("#"));
  const jobs: Record<string, string> = {};
  let id = "";
  for (const line of body) {
    const start = line.match(/^ {2}([\w-]+):$/);
    if (start) jobs[(id = start[1])] = "";
    else if (id) jobs[id] += `${line}\n`;
  }
  return jobs;
}

/** Everything wrong with how `result` reports on `parts`. Empty means it can be trusted. */
function reportProblems(jobs: Record<string, string>, result: string, name: string, parts: string[]): string[] {
  const block = jobs[result] ?? "";
  const problems: string[] = [];
  if (!block.includes(`    name: ${name}\n`)) problems.push(`${result} is not named ${name}`);
  if (!block.includes(`    needs: [${parts.join(", ")}]\n`)) problems.push(`${result} does not wait for ${parts.join(", ")}`);
  if (!block.includes("    if: always()\n")) problems.push(`${result} is skipped when a part fails`);
  if (!block.includes("          RESULTS: ${{ join(needs.*.result, ' ') }}\n")) problems.push(`${result} does not read every result`);
  if (!block.includes('for result in $RESULTS; do test "$result" = success || exit 1; done')) problems.push(`${result} accepts a result other than success`);
  for (const part of parts) {
    if (/^ {4}if:|continue-on-error/m.test(jobs[part] ?? "    if:")) problems.push(`${part} can be skipped or ignored`);
  }
  return problems;
}

/** The parts a matrix job runs, and the count its command divides by. */
function partsOf(block: string, command: RegExp) {
  const listed = block.match(/^ {8}part: \[([\d, ]+)\]$/m)?.[1].split(", ").map(Number) ?? [];
  return { listed, count: Number(block.match(command)?.[1]) };
}

const ci = jobsOf(read(".github/workflows/ci.yml"));
const rls = jobsOf(read(".github/workflows/rls-isolation.yml"));

describe("the split checks still cover the whole gate", () => {
  it("runs every step of qa:gate in a job the gate waits for", () => {
    const steps = gate.split(" && ");
    expect(steps.length).toBeGreaterThanOrEqual(7);
    for (const step of steps.filter((candidate) => candidate !== "npm test")) {
      expect(ci["static-checks"], `static-checks no longer runs: ${step}`).toContain(`      - run: ${step}\n`);
    }
    expect(steps).toContain("npm test");
  });

  it.each([
    ["unit-tests", ci["unit-tests"], /^ {6}- run: npm test -- --shard=\$\{\{ matrix\.part \}\}\/(\d+)$/m],
    ["shuffled-tests", ci["shuffled-tests"], /^ {8}run: npm run test:shuffled -- "\$\(\( GITHUB_RUN_ID % 1000000 \)\)" \$\{\{ matrix\.part \}\}\/(\d+)$/m],
    ["rls-isolation", rls["rls-isolation"], /^ {8}run: npm run test:rls-live -- --shard=\$\{\{ matrix\.part \}\}\/(\d+)$/m],
  ])("%s runs every part once", (_id, block, command) => {
    const { listed, count } = partsOf(block, command);
    expect(count).toBeGreaterThan(1);
    expect(listed).toEqual(Array.from({ length: count }, (_, index) => index + 1));
  });

  it("reports under the names branch protection and Vercel wait for", () => {
    expect(reportProblems(ci, "verify", "verify (qa gate)", ["static-checks", "unit-tests", "source-controls"])).toEqual([]);
    expect(reportProblems(ci, "order-independence", "order independence (shuffled vitest)", ["shuffled-tests"])).toEqual([]);
    expect(reportProblems(rls, "rls-isolation-result", "live RLS isolation", ["rls-isolation"])).toEqual([]);
  });

  it("notices a report that could go green without its parts", () => {
    const parts = ["static-checks", "unit-tests", "source-controls"];
    const broken = (id: string, from: string, to: string) => {
      expect(ci[id]).toContain(from);
      return reportProblems({ ...ci, [id]: ci[id].replace(from, to) }, "verify", "verify (qa gate)", parts);
    };
    expect(broken("verify", ", unit-tests", "")).toHaveLength(1);
    expect(broken("verify", "    if: always()\n", "")).toHaveLength(1);
    expect(broken("verify", "= success ||", "!= failure ||")).toHaveLength(1);
    expect(broken("unit-tests", "    runs-on:", "    continue-on-error: true\n    runs-on:")).toHaveLength(1);
    expect(reportProblems(ci, "verify", "verify", parts)).toHaveLength(1);
  });
});

describe("the shuffled suite in parts", () => {
  const files = Array.from({ length: 103 }, (_, index) => `src/test/file-${index}.test.ts`);
  const parts = (seed: number, count: number) =>
    Array.from({ length: count }, (_, index) => seededPart(files, seed, String, { index: index + 1, count }));

  it("holds every file exactly once across the parts of one seed", () => {
    for (const seed of [0, 7, 171640]) {
      expect(parts(seed, 4).flat().sort()).toEqual([...files].sort());
      expect(parts(seed, 4).map((part) => part.length)).toEqual([26, 26, 26, 25]);
    }
  });

  it("changes both the order and the company a file keeps when the seed changes", () => {
    expect(seededOrder(files, 7, String)).toEqual(seededOrder([...files].reverse(), 7, String));
    expect(seededOrder(files, 7, String)).not.toEqual(seededOrder(files, 8, String));
    expect(new Set(parts(7, 4)[0])).not.toEqual(new Set(parts(8, 4)[0]));
  });
});
