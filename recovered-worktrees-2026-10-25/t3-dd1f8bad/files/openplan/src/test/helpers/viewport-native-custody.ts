import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";

export const VIEWPORT_LIMITS = Object.freeze({
  children: 34, rpcChildren: 18, calls: 156, totalMs: 280_000,
  mainMs: 250_000, finallyMs: 30_000, drainMs: 2_000,
  rpcBytes: 262_144, textBytes: 131_072, archiveBytes: 33_554_432,
  publishBytes: 33_554_432,
});

export const FORBIDDEN_VIEWPORT_ENV = Object.freeze([
  "OPENPLAN_SUPABASE_WORKDIR", "DATABASE_URL", "DIRECT_URL", "SUPABASE_DB_URL",
  "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "PGHOST", "PGPORT",
  "PGDATABASE", "PGUSER", "PGPASSWORD", "PGSERVICE", "PGSERVICEFILE", "PGPASSFILE",
  "PGOPTIONS", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG",
  "DOCKER_TLS_VERIFY", "DOCKER_CERT_PATH",
]);

export class ViewportCustodyError extends Error {
  constructor(message: string) { super(message); this.name = "ViewportCustodyError"; }
}

export function custodyRequire(ok: unknown, message: string): asserts ok {
  if (!ok) throw new ViewportCustodyError(message);
}

export const viewportSha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

export type ViewportFailure = { operation: string; class: string; message: string; traceback: string | null };
export function viewportFailure(operation: string, error: unknown): ViewportFailure {
  if (error instanceof Error) return { operation, class: error.constructor.name, message: error.message, traceback: error.stack ?? null };
  return { operation, class: typeof error, message: String(error), traceback: null };
}

export type AdmissionFacts = {
  env: Readonly<Record<string, string | undefined>>;
  activeEnvFiles: readonly string[];
  reviewedTemplates: readonly string[];
};

/** Inspect names and selected CI claims. Credential values never enter receipts. */
export function assertViewportAdmission(facts: AdmissionFacts) {
  const { env } = facts;
  custodyRequire(env.OPENPLAN_RLS_LIVE_TEST === "1", "VIEWPORT_LIVE_OPT_IN_REQUIRED");
  custodyRequire(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === "nfredmond/openplan"
    && env.GITHUB_WORKFLOW === "RLS Isolation" && env.GITHUB_JOB === "rls-isolation", "VIEWPORT_CI_CONTEXT_REQUIRED");
  // VIEWPORT_AMBIENT_GUARD: a present empty selector is also a refusal.
  custodyRequire(FORBIDDEN_VIEWPORT_ENV.every((key) => !Object.hasOwn(env, key)), "VIEWPORT_AMBIENT_SELECTOR_PRESENT");
  custodyRequire(facts.activeEnvFiles.every((file) => facts.reviewedTemplates.includes(file)), "VIEWPORT_ACTIVE_ENV_FILE");
  custodyRequire(/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID ?? "") && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT ?? "")
    && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? ""), "VIEWPORT_CI_IDENTITY_REQUIRED");
  return {
    repository: env.GITHUB_REPOSITORY, workflow: env.GITHUB_WORKFLOW, job: env.GITHUB_JOB,
    runId: env.GITHUB_RUN_ID, runAttempt: env.GITHUB_RUN_ATTEMPT, claimedSha: env.GITHUB_SHA,
    ref: env.GITHUB_REF ?? null, selectorPresence: Object.fromEntries(FORBIDDEN_VIEWPORT_ENV.map((key) => [key, false])),
    provenance: "CI context claims; independent GitHub checkout audit required",
  };
}

export type CloneIdentity = { name: string; oid: string; ownerOid: string; marker: string };
export type CloneState = "INIT" | "CREATE_SENT" | "CREATED_UNMARKED" | "MARKER_PUBLISHED" | "MARKED_OWNED"
  | "CLEANUP_ELIGIBLE" | "DROP_SENT" | "ABSENT" | "UNKNOWN_RETAINED";
export type Ownership = {
  name: string; marker: string; state: CloneState; absenceBeforeCreate: boolean | null;
  createSent: boolean; createdObserved: boolean | null; createdTrackedBeforeMarker: boolean;
  createPid: number | null; createExit: number | null; markerPid: number | null; markerExit: number | null;
  markerPublicationAcknowledged: boolean; identity: CloneIdentity | null;
  cleanupEligible: boolean; cleanupReason: string; dropPid: number | null; dropExit: number | null;
  absentFinally: boolean | null;
};

export function newViewportOwnership(name: string, marker: string): Ownership {
  custodyRequire(/^openplan_viewport_probe_[a-f0-9]{32}$/.test(name), "VIEWPORT_CLONE_NAME");
  custodyRequire(/^viewport-probe-owner:[a-f0-9]{32}$/.test(marker), "VIEWPORT_CLONE_MARKER");
  custodyRequire(name.slice(-32) !== marker.slice(-32), "VIEWPORT_MARKER_MUST_BE_INDEPENDENT");
  return { name, marker, state: "INIT", absenceBeforeCreate: null, createSent: false, createdObserved: null,
    createdTrackedBeforeMarker: false, createPid: null, createExit: null, markerPid: null, markerExit: null,
    markerPublicationAcknowledged: false, identity: null, cleanupEligible: false, cleanupReason: "not confirmed owned",
    dropPid: null, dropExit: null, absentFinally: null };
}

export function observeViewportCreate(owned: Ownership, normalExit: number | null, signal: string | null) {
  owned.createExit = normalExit;
  if (normalExit === 0 && signal === null) {
    // Set this before marker dispatch or any optional receipt/file work.
    owned.createdObserved = true;
    owned.createdTrackedBeforeMarker = true;
    owned.state = "CREATED_UNMARKED";
  } else {
    owned.createdObserved = null;
    owned.state = "UNKNOWN_RETAINED";
  }
}

export function observeViewportMarker(owned: Ownership, normalExit: number | null, signal: string | null) {
  owned.markerExit = normalExit;
  owned.markerPublicationAcknowledged = owned.state === "CREATED_UNMARKED" && normalExit === 0 && signal === null;
  owned.state = owned.markerPublicationAcknowledged ? "MARKER_PUBLISHED" : "UNKNOWN_RETAINED";
}

export function confirmViewportOwnership(owned: Ownership, actual: CloneIdentity) {
  custodyRequire(owned.state === "MARKER_PUBLISHED" && owned.markerPublicationAcknowledged
    && owned.createdTrackedBeforeMarker, "VIEWPORT_MARKER_ACK_REQUIRED");
  custodyRequire(actual.name === owned.name && actual.marker === owned.marker && /^[1-9][0-9]*$/.test(actual.oid)
    && /^[1-9][0-9]*$/.test(actual.ownerOid), "VIEWPORT_MARKER_IDENTITY_MISMATCH");
  owned.identity = { ...actual };
  owned.state = "MARKED_OWNED";
}

/** A cleanup lookup cannot turn a lost publication acknowledgement into ownership. */
export function viewportCleanupEligible(owned: Ownership, actual: CloneIdentity | null, sessions: number, unresolvedClient: boolean) {
  // VIEWPORT_MARKER_GAP_GUARD: keep the publication history independent of the lookup.
  const acknowledged = owned.state === "MARKED_OWNED" && owned.markerPublicationAcknowledged && owned.identity !== null;
  const identical = actual !== null && owned.identity !== null && actual.name === owned.identity.name
    && actual.oid === owned.identity.oid && actual.ownerOid === owned.identity.ownerOid && actual.marker === owned.identity.marker;
  owned.cleanupEligible = acknowledged && identical && sessions === 0 && !unresolvedClient;
  owned.cleanupReason = owned.cleanupEligible ? "acknowledged publication, original identity, no sessions or unresolved clients"
    : "ownership, publication, session or client state is not confirmed";
  if (owned.cleanupEligible) owned.state = "CLEANUP_ELIGIBLE";
  return owned.cleanupEligible;
}

export type NativeWait = { known: boolean; normalExit: number | null; signal: string | null };
export type StreamReceipt = {
  observedBytes: number; retainedBytes: number; observedSha256: string; retainedSha256: string;
  eof: boolean; partial: boolean; capBytes: number;
};

/** One counter spans the entire physical stream, including all logical cases. */
export class ViewportStream {
  private observed = createHash("sha256");
  private retained = createHash("sha256");
  private chunks: Buffer[] = [];
  private bytes = 0;
  private saved = 0;
  private ended = false;
  private overflowed = false;
  constructor(readonly cap: number) {}
  accept(chunk: Uint8Array) {
    const bytes = Buffer.from(chunk);
    this.bytes += bytes.length;
    this.observed.update(bytes);
    const prefix = bytes.subarray(0, Math.max(0, this.cap - this.saved));
    this.saved += prefix.length;
    this.retained.update(prefix);
    if (prefix.length) this.chunks.push(Buffer.from(prefix));
    this.overflowed ||= this.bytes > this.cap;
    custodyRequire(!this.overflowed, "VIEWPORT_PHYSICAL_STREAM_CAP");
  }
  end() { this.ended = true; }
  bytesRetained() { return Buffer.concat(this.chunks, this.saved); }
  receipt(): StreamReceipt {
    return { observedBytes: this.bytes, retainedBytes: this.saved,
      observedSha256: this.observed.copy().digest("hex"), retainedSha256: this.retained.copy().digest("hex"),
      eof: this.ended, partial: !this.ended || this.overflowed, capBytes: this.cap };
  }
}

export type AssertionDiagnostic = { sqlstate: string; message: string | null };
export type NativeOutcome = {
  wait: NativeWait; stdout: StreamReceipt; stderr: StreamReceipt;
  actualRaw: Buffer; expectedRaw: Buffer; diagnostic: AssertionDiagnostic;
  rawRetainedBeforeAssertion: boolean; diagnosticCount: number;
};

/** The native diagnostic, complete wrong-result vector and actual wait must all agree. */
export function classifyViewportOutcome(observed: NativeOutcome, namedFault: string | null) {
  custodyRequire(observed.stdout.eof && observed.stderr.eof && !observed.stdout.partial && !observed.stderr.partial,
    "VIEWPORT_INCOMPLETE_STREAM");
  custodyRequire(observed.rawRetainedBeforeAssertion, "VIEWPORT_RAW_NOT_RETAINED_BEFORE_ASSERTION");
  custodyRequire(observed.actualRaw.equals(observed.expectedRaw), "VIEWPORT_RAW_VECTOR_MISMATCH");
  custodyRequire(observed.wait.known && observed.wait.signal === null, "VIEWPORT_UNKNOWN_OR_SIGNALED_WAIT");
  custodyRequire(observed.diagnosticCount === 1, "VIEWPORT_ASSERTION_FRAME_COUNT");
  // VIEWPORT_NATIVE_DIAGNOSTIC_GUARD: full equality, including code and suffix.
  custodyRequire(namedFault === null
    ? observed.wait.normalExit === 0 && observed.diagnostic.sqlstate === "00000" && observed.diagnostic.message === null
    : observed.wait.normalExit === 3 && observed.diagnostic.sqlstate === "P0001" && observed.diagnostic.message === namedFault,
  "VIEWPORT_NATIVE_DIAGNOSTIC_MISMATCH");
  return namedFault === null ? "ACCEPTED_ORIGINAL_HARMLESS_OR_RESTORED" : "ACCEPTED_NAMED_FAULT";
}

export type CustodyIo = {
  record: (name: string, value: unknown) => Promise<void>;
};

/** Each owned cleanup and receipt gets an independent attempt without replacing the first failure. */
export async function viewportProtectedScope<T>(io: CustodyIo, body: () => Promise<T>, cleanup: readonly { name: string; run: () => Promise<void> }[]) {
  let primary: unknown;
  let failed = false;
  let value: T | undefined;
  const secondaries: ViewportFailure[] = [];
  try { value = await body(); } catch (error) { primary = error; failed = true; }
  for (const action of cleanup) {
    try { await action.run(); } catch (error) { secondaries.push(viewportFailure(action.name, error)); }
  }
  const terminal = { status: failed || secondaries.length ? "FAILED" : "PASSED",
    primary: failed ? viewportFailure("primary", primary) : null, secondaries };
  try { await io.record("terminal.json", terminal); }
  catch (error) { secondaries.push(viewportFailure("terminal write/close", error)); }
  if (failed) throw primary;
  if (secondaries.length) throw new ViewportCustodyError("VIEWPORT_CLEANUP_OR_RECORD_FAILURE");
  return value as T;
}

export type ViewportChild = {
  pid: number | undefined;
  data: (channel: "stdout" | "stderr", callback: (bytes: Buffer) => void) => void;
  eof: (channel: "stdout" | "stderr", callback: () => void) => void;
  error: (callback: (error: Error) => void) => void;
  close: (callback: (code: number | null, signal: string | null) => void) => void;
  write: (bytes: Buffer, callback: (error?: Error | null) => void) => void;
  end: () => void;
  abort: () => void;
  closePipe: (channel: "stdin" | "stdout" | "stderr") => void;
};

export type ViewportIo = {
  now: () => number;
  spawn: (argv: readonly string[], cwd: string, env: NodeJS.ProcessEnv) => ViewportChild;
  save: (name: string, bytes: Buffer, publish: boolean) => void;
};

/** The production adapter opens no process or file until the scoped test calls it. */
export function viewportNodeSpawn(argv: readonly string[], cwd: string, env: NodeJS.ProcessEnv): ViewportChild {
  const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: "pipe", windowsHide: true });
  return {
    pid: child.pid,
    data: (channel, callback) => { child[channel].on("data", (bytes: Buffer) => callback(bytes)); },
    eof: (channel, callback) => { child[channel].on("end", callback); },
    error: (callback) => {
      child.on("error", callback);
      child.stdin.on("error", callback);
      child.stdout.on("error", callback);
      child.stderr.on("error", callback);
    },
    close: (callback) => { child.on("close", callback); },
    write: (bytes, callback) => { child.stdin.write(bytes, callback); },
    end: () => { child.stdin.end(); },
    abort: () => { child.kill("SIGTERM"); },
    closePipe: (channel) => { child[channel].destroy(); },
  };
}

export type OperationPlan = {
  id: string; role: "setup" | "RPC" | "finally"; argv: string[]; cwd: string;
  env: NodeJS.ProcessEnv; ceilingMs: number; deadline: number; cap: number; publish: boolean;
  input?: Buffer;
  onPid?: (pid: number | null) => void;
  onWait?: (wait: NativeWait) => void;
  onData?: (channel: "stdout" | "stderr", bytes: Buffer, send: (bytes: Buffer) => Promise<void>) => void;
};

export type OperationResult = {
  id: string; returnedPid: number | null; wait: NativeWait; stdout: Buffer; stderr: Buffer;
  streams: { stdout: StreamReceipt; stderr: StreamReceipt };
  primary: ViewportFailure | null; secondaries: ViewportFailure[];
  timedOut: boolean; argv: string[]; cwd: string; inputSha256: string | null;
  elapsedMs: number; ceilingMs: number; remainingAtStartMs: number;
};

/** Capture protects spawn, returned PID, stream setup and independent final writes. */
export async function viewportOperation(io: ViewportIo, plan: OperationPlan): Promise<OperationResult> {
  custodyRequire(/^[a-z0-9-]+$/.test(plan.id), "VIEWPORT_OPERATION_ID");
  const start = io.now();
  const remaining = plan.deadline - start;
  const duration = Math.min(plan.ceilingMs, remaining);
  custodyRequire(duration > 0, "VIEWPORT_PHASE_DEADLINE");
  const stdout = new ViewportStream(plan.cap), stderr = new ViewportStream(plan.cap);
  let child: ViewportChild | undefined;
  let returnedPid: number | null = null;
  let wait: NativeWait = { known: false, normalExit: null, signal: null };
  let primary: ViewportFailure | null = null;
  const secondaries: ViewportFailure[] = [];
  let aborted = false, timedOut = false, settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let drain: ReturnType<typeof setTimeout> | undefined;
  let finish!: () => void;
  const completed = new Promise<void>((resolve) => { finish = resolve; });
  const secondary = (operation: string, error: unknown) => secondaries.push(viewportFailure(operation, error));
  const end = () => { if (!settled) { settled = true; finish(); } };
  const fail = (operation: string, error: unknown) => {
    if (!primary) primary = viewportFailure(operation, error); else secondary(operation, error);
    if (child && returnedPid !== null && !aborted && !wait.known) {
      aborted = true;
      try { child.abort(); } catch (failure) { secondary("own client abort", failure); }
    }
    if (!drain) drain = setTimeout(end, VIEWPORT_LIMITS.drainMs);
  };
  const send = async (bytes: Buffer) => {
    custodyRequire(child && !settled && !primary, "VIEWPORT_INPUT_NOT_WRITABLE");
    // Each queued write is at most64KiB. No unbounded pending input list.
    for (let offset = 0; offset < bytes.length; offset += 65_536) {
      const piece = bytes.subarray(offset, offset + 65_536);
      await new Promise<void>((resolve, reject) => {
        child!.write(piece, (error) => error ? reject(error) : resolve());
      });
      custodyRequire(!settled && !primary, "VIEWPORT_INPUT_INTERRUPTED");
    }
  };
  try {
    io.save(`${plan.id}.intent.json`, Buffer.from(JSON.stringify({ id: plan.id, role: plan.role, argv: plan.argv,
      cwd: plan.cwd, inputSha256: plan.input ? viewportSha256(plan.input) : null,
      ceilingMs: plan.ceilingMs, remainingAtStartMs: remaining, cap: plan.cap }) + "\n"), true);
    child = io.spawn(plan.argv, plan.cwd, plan.env);
    returnedPid = child.pid ?? null;
    plan.onPid?.(returnedPid); // First action after the returned handle, before listener or receipt setup.
    custodyRequire(returnedPid !== null && Number.isInteger(returnedPid) && returnedPid > 0, "VIEWPORT_RETURNED_PID_UNKNOWN");
    timer = setTimeout(() => { timedOut = true; fail("client deadline", new ViewportCustodyError("VIEWPORT_CHILD_TIMEOUT")); }, duration);
    for (const channel of ["stdout", "stderr"] as const) {
      child.data(channel, (bytes) => {
        try {
          (channel === "stdout" ? stdout : stderr).accept(bytes);
          if (!primary) plan.onData?.(channel, bytes, send);
        } catch (error) { fail(`${channel} capture`, error); }
      });
      child.eof(channel, () => (channel === "stdout" ? stdout : stderr).end());
    }
    child.error((error) => fail("child/pipe error", error));
    child.close((normalExit, signal) => {
      wait = { known: true, normalExit, signal };
      try { plan.onWait?.(wait); } catch (error) { fail("wait observer", error); }
      end();
    });
    if (plan.input) {
      void send(plan.input).then(() => { if (!plan.onData) child!.end(); }).catch((error) => fail("input write", error));
    } else if (!plan.onData) child.end();
    await completed;
  } catch (error) {
    fail("spawn/capture setup", error);
    if (child && returnedPid !== null) await completed;
  } finally {
    if (timer) clearTimeout(timer);
    if (drain) clearTimeout(drain);
    for (const channel of ["stdin", "stdout", "stderr"] as const) {
      try { child?.closePipe(channel); } catch (error) { secondary(`${channel} close`, error); }
    }
  }
  const result: OperationResult = {
    id: plan.id, returnedPid, wait, stdout: stdout.bytesRetained(), stderr: stderr.bytesRetained(),
    streams: { stdout: stdout.receipt(), stderr: stderr.receipt() }, primary, secondaries,
    timedOut, argv: [...plan.argv], cwd: plan.cwd, inputSha256: plan.input ? viewportSha256(plan.input) : null,
    elapsedMs: io.now() - start, ceilingMs: plan.ceilingMs, remainingAtStartMs: remaining,
  };
  // A failed raw/close attempt cannot prevent the other stream or terminal attempt.
  for (const channel of ["stdout", "stderr"] as const) {
    try { io.save(`${plan.id}.${channel}.bin`, result[channel], plan.publish); }
    catch (error) { secondary(`${channel} raw write/close`, error); }
  }
  try {
    const { stdout: stdoutBytes, stderr: stderrBytes, ...receipt } = result;
    void stdoutBytes; void stderrBytes;
    io.save(`${plan.id}.exit.json`, Buffer.from(JSON.stringify(receipt) + "\n"), true);
  } catch (error) { secondary("operation terminal write/close", error); }
  return result;
}

/** Fresh paths and independent write/close failures remain visible to the outer scope. */
export function viewportEvidence(root: string) {
  fs.mkdirSync(root, { mode: 0o700 }); // No recursive/adopt behavior.
  fs.mkdirSync(path.join(root, "publish"), { mode: 0o700 });
  fs.mkdirSync(path.join(root, "private"), { mode: 0o700 });
  let published = 0;
  const files: { name: string; bytes: number; sha256: string }[] = [];
  const failures: ViewportFailure[] = [];
  const save = (name: string, bytes: Buffer, publish: boolean) => {
    custodyRequire(/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(name), "VIEWPORT_ARTIFACT_NAME");
    custodyRequire(!publish || published + bytes.length <= VIEWPORT_LIMITS.publishBytes, "VIEWPORT_PUBLISH_SIZE");
    const target = path.join(root, publish ? "publish" : "private", name);
    let fd: number | undefined, primary: unknown, failed = false;
    try {
      fd = fs.openSync(target, fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW | fs.constants.O_WRONLY, 0o600);
      custodyRequire(fs.fstatSync(fd).isFile(), "VIEWPORT_ARTIFACT_NOT_REGULAR");
      let offset = 0;
      while (offset < bytes.length) {
        const written = fs.writeSync(fd, bytes, offset, bytes.length - offset);
        custodyRequire(written > 0, "VIEWPORT_ARTIFACT_WRITE_COLLAPSED");
        offset += written;
      }
      fs.fdatasyncSync(fd); // Observed completion, not a promise of hard I/O bounds or durability.
    } catch (error) { primary = error; failed = true; failures.push(viewportFailure(`${name} write/flush`, error)); }
    finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); }
        catch (error) { failures.push(viewportFailure(`${name} close`, error)); if (!failed) { primary = error; failed = true; } }
      }
    }
    if (failed) throw primary;
    if (publish) { published += bytes.length; files.push({ name, bytes: bytes.length, sha256: viewportSha256(bytes) }); }
  };
  return { save, files, failures, publishedBytes: () => published };
}
