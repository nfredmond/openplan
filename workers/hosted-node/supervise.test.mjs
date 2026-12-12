import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { selectedWorkers, superviseWorkers } from "./supervise.mjs";

test("selection rejects unknown or duplicate queues", () => {
  assert.deepEqual(selectedWorkers("provider-api,document-exports"), ["provider-api", "document-exports"]);
  assert.throws(() => selectedWorkers("provider-api,typo"));
  assert.throws(() => selectedWorkers("synthesis-generation"), "the bounded authorization CLI is not a polling service");
  assert.throws(() => selectedWorkers("provider-api,provider-api"));
});

test("an unexpected successful exit fails the service and stops its sibling", { timeout: 6000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "openplan-supervisor-"));
  const marker = join(root, "stopped");
  const controller = new AbortController();
  const fallback = setTimeout(() => controller.abort(), 3500);
  try {
    await writeFile(join(root, "provider-api.ts"), "setTimeout(() => process.exit(0), 900);\n");
    await writeFile(join(root, "document-exports.ts"), `import {writeFileSync} from 'node:fs'; process.on('SIGTERM',()=>{writeFileSync(${JSON.stringify(marker)},'stopped');process.exit(0)});setInterval(()=>{},100);`);
    const result = await superviseWorkers({ names: ["provider-api", "document-exports"], directory: root, signal: controller.signal, graceMs: 500, log: () => {} });
    assert.equal(result, 1, "a queue disappearing must fail the service even when it exits zero");
    assert.equal(await readFile(marker, "utf8"), "stopped");
  } finally { clearTimeout(fallback); controller.abort(); await rm(root, { recursive: true, force: true }); }
});

test("operator shutdown stops workers without reporting a queue failure", { timeout: 6000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "openplan-supervisor-"));
  const controller = new AbortController();
  try {
    await writeFile(join(root, "provider-api.ts"), "process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},100);\n");
    const pending = superviseWorkers({ names: ["provider-api"], directory: root, signal: controller.signal, graceMs: 500, log: () => {} });
    setTimeout(() => controller.abort(), 900);
    assert.equal(await pending, 0);
  } finally { controller.abort(); await rm(root, { recursive: true, force: true }); }
});

// util-linux runuser stays as the parent and SIGKILLs its child about 2
// seconds after SIGTERM, so the supervisor never got its 20-second grace
// (independent review L-6). The image must exec the supervisor directly as
// the node user. Blind category: this reads the Dockerfile text; it does not
// build the image or send a signal.
test("the image execs the supervisor as PID 1 instead of under runuser or su", async () => {
  const dockerfile = await readFile(join(dirname(fileURLToPath(import.meta.url)), "Dockerfile"), "utf8");
  const cmd = dockerfile.split("\n").find(line => line.startsWith("CMD "));
  assert.ok(cmd, "Dockerfile has a CMD");
  assert.doesNotMatch(cmd, /\b(runuser|su|sudo|gosu)\b/);
  assert.match(cmd, /exec setpriv --reuid=node --regid=node --init-groups env HOME=\/home\/node USER=node LOGNAME=node node \/app\/supervise\.mjs"\]$/);
});

// This checks the install contract. The built image needs a separate runtime check.
test("the worker installs the runtime loader and omits development tooling", async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const dockerfile = await readFile(join(here, "Dockerfile"), "utf8");
  const app = join(here, "..", "..", "openplan");
  const manifest = JSON.parse(await readFile(join(app, "package.json"), "utf8"));
  const { packages } = JSON.parse(await readFile(join(app, "package-lock.json"), "utf8"));
  const install = dockerfile.split(/\r?\n/).filter(line => /^\s*RUN\s+npm\s+(?:ci|install)\b/.test(line));
  assert.equal(install.length, 1, "a single clean runtime install");
  assert.match(install[0], /^\s*RUN\s+npm\s+ci\s+--omit=dev\s*$/);
  assert.ok(manifest.dependencies.tsx, "the worker needs tsx even without devDependencies");
  assert.equal(packages[""].dependencies.tsx, manifest.dependencies.tsx);
  assert.ok(packages["node_modules/tsx"] && !packages["node_modules/tsx"].dev);
  for (const [path, entry] of Object.entries(packages)) {
    if (/(^|\/)node_modules\/(@isaacs\/nonrecursive-glob-match|typescript-eslint|shadcn)$/.test(path)) {
      assert.equal(entry.dev, true, `Development tooling in the worker runtime at ${path}`);
    }
  }
});
