// Run as the node user in a fresh, disconnected worker image. A configuration
// refusal proves the entry point loaded. It says nothing about live queue work.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { workerNames } from "./supervise.mjs";

const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
assert.ok(packages["node_modules/tsx"] && existsSync("node_modules/tsx/package.json"), "Missing runtime loader");
for (const [path, entry] of Object.entries(packages)) {
  if (entry.dev && path.includes("node_modules/")) {
    assert.ok(!existsSync(join(path, "package.json")), `Unexpected development package at ${path}`);
  }
}

const refusals = {
  "document-exports": "Document export worker could not start.",
  "engagement-email": "Set NEXT_PUBLIC_APP_URL to this installation's public origin",
  "provider-api": "API worker could not start.",
  "translation-generation": "Translation worker could not start.",
  "synthesis-preparation": "Preparation worker could not run.",
  "synthesis-execution": "Execution worker could not run.",
  "contract-calculations": "Contract calculation worker could not start.",
};
assert.deepEqual(Object.keys(refusals).sort(), [...workerNames].sort());
for (const name of [...workerNames, "contract-calculation-child"]) {
  const child = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", `scripts/workers/${name}.ts`], {
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production" },
    encoding: "utf8", timeout: 30000,
  });
  assert.ifError(child.error);
  const expected = refusals[name];
  assert.equal(child.status, expected ? 1 : 0, `${name} failed to load. ${child.stderr}`);
  if (expected) assert.ok(child.stderr.includes(expected), `Unexpected failure in ${name}. ${child.stderr}`);
  console.log("Loaded", name);
}

// Exercise both PDF tools that are installed outside the npm dependency tree.
const scratch = mkdtempSync(join(tmpdir(), "openplan-worker-check-"));
const pdf = join(scratch, "export.pdf");
const options = { timeout: 30000, maxBuffer: 4 * 1024 * 1024 };
execFileSync(process.env.CHROME_EXECUTABLE_PATH, [
  "--headless", `--user-data-dir=${join(scratch, "profile")}`, "--no-pdf-header-footer", `--print-to-pdf=${pdf}`,
  "data:text/html,<p>OpenPlan%20synthetic%20export</p>",
], options);
assert.match(execFileSync("pdftotext", [pdf, "-"], options).toString(), /OpenPlan synthetic export/);
const page = execFileSync("pdftoppm", ["-singlefile", "-png", "-scale-to", "300", pdf], options);
assert.equal(page.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
console.log("Read the synthetic export and rendered its page.");
