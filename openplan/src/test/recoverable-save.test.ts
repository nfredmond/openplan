// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { dropKeptSave, sendRecoverableSave } from "@/lib/http/recoverable-save";

/** Two tabs share one browser's storage. Each knows only the save it was told about. */
const KEY = "pending:planner:record", X = { requestId: "x" }, Y = { requestId: "y" };
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? "null");
const send = (command: { requestId: string }, retry: { requestId: string } | null) => sendRecoverableSave("/save", KEY, command, retry);
const saved = () => Response.json({ ok: true });
const lost = () => { throw new TypeError("Failed to fetch"); };
const server = (answer: () => Response) => { const fetched = vi.fn(async () => answer()); vi.stubGlobal("fetch", fetched); return fetched; };
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("a save kept in a browser with two tabs open", () => {
  it("does not repeat or remove an old save once another tab waits on a newer one", async () => {
    server(lost);
    expect(await send(X, null)).toEqual({ outcome: "unknown" });
    // Tab A retries X, then loses the answer to Y. Tab B still offers X.
    server(saved);
    expect((await send(X, X)).outcome).toBe("saved");
    server(lost);
    expect(await send(Y, null)).toEqual({ outcome: "unknown" });
    const fetched = server(saved);
    expect(await send(X, X)).toEqual({ outcome: "held", command: Y });
    expect(fetched).not.toHaveBeenCalled();
    expect(stored()).toEqual(Y);
  });

  it.each([["saved", saved], ["refused", () => Response.json({ error: "No" }, { status: 400 })]])("leaves a save another tab kept while this one was %s", async (outcome, answer) => {
    server(() => { localStorage.setItem(KEY, JSON.stringify(Y)); return answer(); });
    expect((await send(X, X)).outcome).toBe(outcome);
    expect(stored()).toEqual(Y);
  });

  it.each(["getItem", "removeItem"] as const)("preserves a confirmed response if %s fails during cleanup", async (method) => {
    const fail = vi.spyOn(Storage.prototype, method);
    try {
      server(() => {
        if (method === "getItem") localStorage.setItem(KEY, JSON.stringify(Y));
        fail.mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
        return saved();
      });
      expect((await send(X, X)).outcome).toBe("saved");
      expect(stored()).toEqual(method === "getItem" ? Y : X);
    } finally { fail.mockRestore(); }
  });

  it("never overwrites or dismisses a save it cannot read", async () => {
    const fetched = server(saved);
    localStorage.setItem(KEY, JSON.stringify(Y));
    const fail = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("Storage unavailable"); });
    try {
      expect((await send(X, null)).outcome).toBe("refused");
      expect(fetched).not.toHaveBeenCalled();
      expect(await dropKeptSave(KEY, X)).toEqual(X);
      expect((await send(X, X)).outcome).toBe("saved");
      expect(fetched).toHaveBeenCalledOnce();
    } finally { fail.mockRestore(); }
    expect(stored()).toEqual(Y);
  });

  it.each([401, 403, 404])("keeps an uncertain save after access changes (%i)", async (status) => {
    server(() => Response.json({ error: "Unavailable" }, { status }));
    expect(await send(X, null)).toMatchObject({ outcome: "refused", status });
    expect(stored()).toBeNull();
    localStorage.setItem(KEY, JSON.stringify(X));
    expect(await send(X, X)).toMatchObject({ outcome: "unknown", status });
    expect(stored()).toEqual(X);
    expect((await send(Y, null)).outcome).toBe("held");
  });

  it.each([401, 403, 404, 409, 429])("keeps another tab's uncertain retry when the original request gets a late %i", async (status) => {
    let refuse!: (response: Response) => void;
    const first = new Promise<Response>(resolve => { refuse = resolve; });
    const fetch = vi.fn().mockReturnValueOnce(first).mockImplementationOnce(lost);
    vi.stubGlobal("fetch", fetch);
    const original = send(X, null);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    const recovered = stored();
    expect(await send(recovered, recovered)).toEqual({ outcome: "unknown" });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body))).toEqual([X, X]);
    refuse(Response.json({ error: "Unavailable" }, { status }));
    expect((await original).outcome).toBe("unknown");
    expect(stored()).toEqual(X);
    expect((await send(Y, null)).outcome).toBe("held");
    server(saved);
    expect((await send(X, X)).outcome).toBe("saved");
    expect(localStorage.length).toBe(0);
  });

  it("keeps a later uncertain retry when the preceding retry gets a late refusal", async () => {
    localStorage.setItem(KEY, JSON.stringify(X));
    const late = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockReturnValueOnce(late.promise).mockImplementationOnce(lost);
    vi.stubGlobal("fetch", fetch);
    const earlier = send(X, X);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(await send(X, X)).toEqual({ outcome: "unknown" });
    late.resolve(Response.json({}, { status: 409 }));
    expect((await earlier).outcome).toBe("unknown");
    expect(stored()).toEqual(X);
  });

  it("serializes storage decisions across tabs without locking the network", async () => {
    let locked = false;
    const names = new Set<string>();
    const guards: boolean[] = [];
    const locks = { request: async (name: string, work: () => unknown) => {
      names.add(name);
      locked = true;
      try { return work(); } finally { locked = false; }
    } };
    vi.stubGlobal("navigator", { locks });
    const originals = (["getItem", "setItem", "removeItem"] as const).map(method => {
      const apply = Storage.prototype[method];
      return vi.spyOn(Storage.prototype, method).mockImplementation(function (this: Storage, ...args: string[]) {
        guards.push(locked);
        return Reflect.apply(apply, this, args);
      });
    });
    try {
      const network: boolean[] = [];
      server(() => { network.push(locked); return Response.json({}, { status: 409 }); });
      expect((await send(X, null)).outcome).toBe("refused");
      server(lost);
      expect((await send(Y, null)).outcome).toBe("unknown");
      expect(await dropKeptSave(KEY, Y)).toBeNull();
      expect(guards.length).toBeGreaterThan(4);
      expect(guards.every(Boolean)).toBe(true);
      expect(names.size).toBe(1);
      expect(network).toEqual([false]);
    } finally { originals.forEach(spy => spy.mockRestore()); }
  });

  it("leaves saves untouched if cross-tab locking is unavailable", async () => {
    const fetched = server(saved);
    vi.stubGlobal("navigator", {});
    expect(await send(X, null)).toMatchObject({ outcome: "refused", body: { error: expect.stringMatching(/browser/i) } });
    localStorage.setItem(KEY, JSON.stringify(X));
    expect(await send(X, X)).toMatchObject({ outcome: "unknown", message: expect.stringMatching(/browser/i) });
    expect(await dropKeptSave(KEY, X)).toEqual(X);
    expect(stored()).toEqual(X);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("holds the second command when two tabs save at once", async () => {
    const fetched = server(lost);
    const [first, second] = await Promise.all([send(X, null), send(Y, null)]);
    expect(first.outcome).toBe("unknown");
    expect(second).toEqual({ outcome: "held", command: X });
    expect(stored()).toEqual(X);
    expect(fetched).toHaveBeenCalledOnce();
  });

  it("explains a blocked retry if the browser prevents all access to storage", async () => {
    const fetched = server(saved);
    vi.stubGlobal("localStorage", undefined);
    expect(await send(X, X)).toMatchObject({ outcome: "unknown", message: expect.stringMatching(/storage/i) });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("leaves no partial copy if storage fills up while keeping a save", async () => {
    const write = Storage.prototype.setItem;
    const fail = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === KEY) throw new Error("No room");
      write.call(this, key, value);
    });
    try {
      const fetched = server(saved);
      expect((await send(X, null)).outcome).toBe("refused");
      expect(fetched).not.toHaveBeenCalled();
      expect(localStorage.length).toBe(0);
    } finally { fail.mockRestore(); }
  });

  it("settles a refused retry when storage is full and explains how to recover a lost response", async () => {
    localStorage.setItem(KEY, JSON.stringify(X));
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Full", "QuotaExceededError"); });
    try {
      server(lost);
      expect(await send(X, X)).toMatchObject({ outcome: "unknown", message: expect.stringMatching(/storage.*retry/i) });
      expect(stored()).toEqual(X);
      server(() => Response.json({ error: "Check the date" }, { status: 422 }));
      expect(await send(X, X)).toMatchObject({ outcome: "refused", body: { error: expect.stringContaining("Check the date") } });
      expect(stored()).toBeNull();
    } finally { full.mockRestore(); }
  });

  it("serializes an unmarked retry until its refusal, then protects the next tab's save", async () => {
    let queue = Promise.resolve<unknown>(null);
    const request = (_: string, run: () => unknown) => (queue = queue.then(run));
    vi.stubGlobal("navigator", { locks: { request } });
    localStorage.setItem(KEY, JSON.stringify(X));
    const late = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockReturnValueOnce(late.promise).mockImplementationOnce(lost);
    vi.stubGlobal("fetch", fetch);
    vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => { throw new Error("Full"); });
    try {
      const retry = send(X, X);
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      expect(fetch.mock.calls[0][1].signal).toBeDefined();
      const next = send(Y, null);
      late.resolve(Response.json({}, { status: 422 }));
      expect((await retry).outcome).toBe("refused");
      expect((await next).outcome).toBe("unknown");
      expect(stored()).toEqual(Y);
    } finally { vi.restoreAllMocks(); }
  });

  it("does not send an overlapping retry if it cannot mark the first attempt", async () => {
    let refuse!: (response: Response) => void;
    const fetched = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { refuse = resolve; })).mockImplementationOnce(lost);
    vi.stubGlobal("fetch", fetched);
    const original = send(X, null);
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    const fail = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("Busy"); });
    try {
      expect((await send(X, X)).outcome).toBe("unknown");
      expect(fetched).toHaveBeenCalledOnce();
    } finally { fail.mockRestore(); }
    refuse(Response.json({}, { status: 401 }));
    expect((await original).outcome).toBe("refused");
    expect(localStorage.length).toBe(0);
  });

  it("keeps the original sign-in guidance on retry", async () => {
    server(() => Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }));
    const refused = { outcome: "refused", status: 403, kept: true, body: SIGNED_IN_AS_ANOTHER };
    expect(await send(X, null)).toEqual(refused);
    expect(await send(X, X)).toEqual(refused);
    expect(stored()).toEqual(X);
  });

  it.each(["lock", "marker"])("keeps the sign-in instructions if cleanup loses the %s", async failure => {
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    server(() => {
      if (failure === "lock") vi.stubGlobal("navigator", {});
      else remove.mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
      return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    });
    try {
      expect(await send(X, null)).toEqual({ outcome: "refused", status: 403, kept: true, body: SIGNED_IN_AS_ANOTHER });
      expect(stored()).toEqual(X);
    } finally { remove.mockRestore(); }
  });

  it("keeps a retry when a file conflict precedes receipt lookup, without restoring a stale command", async () => {
    const retry = () => sendRecoverableSave("/save", KEY, X, X, "planner", { keepOnRetryConflict: true });
    localStorage.setItem(KEY, JSON.stringify(X));
    server(() => Response.json({}, { status: 409 }));
    expect(await retry()).toEqual({ outcome: "unknown", status: 409 });
    expect(stored()).toEqual(X);
    server(() => {
      localStorage.setItem(KEY, JSON.stringify(Y));
      return Response.json({}, { status: 409 });
    });
    expect(await retry()).toEqual({ outcome: "unknown", status: 409 });
    expect(stored()).toEqual(Y);
    expect(await send(Y, Y)).toMatchObject({ outcome: "refused", conflict: true });
    expect(stored()).toBeNull();
  });

  it.each(["{", "null", "false", "{}", '{"requestId":42}', '{"requestId":""}'])("leaves an unreadable copy untouched (%s)", async raw => {
    localStorage.setItem(KEY, raw);
    const fetched = server(saved);
    expect((await send(Y, null)).outcome).toBe("refused");
    expect(fetched).not.toHaveBeenCalled();
    expect(await dropKeptSave(KEY, X)).toEqual(X);
    expect((await send(X, X)).outcome).toBe("saved");
    expect(localStorage.getItem(KEY)).toBe(raw);
  });

  it("dismisses only the save it was offered", async () => {
    localStorage.setItem(KEY, JSON.stringify(Y));
    expect(await dropKeptSave(KEY, X)).toEqual(Y);
    expect(stored()).toEqual(Y);
    expect(await dropKeptSave(KEY, Y)).toBeNull();
    expect(stored()).toBeNull();
  });

  it("still sends and clears its own save, and keeps it when the retry is lost too", async () => {
    server(lost);
    await send(X, null);
    localStorage.clear();
    expect(await send(X, X)).toEqual({ outcome: "unknown" });
    expect(stored()).toEqual(X);
    server(saved);
    expect((await send(X, X)).outcome).toBe("saved");
    expect(stored()).toBeNull();
  });
});
