// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
      expect(dropKeptSave(KEY, X)).toEqual(X);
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

  it("dismisses only the save it was offered", () => {
    localStorage.setItem(KEY, JSON.stringify(Y));
    expect(dropKeptSave(KEY, X)).toEqual(Y);
    expect(stored()).toEqual(Y);
    expect(dropKeptSave(KEY, Y)).toBeNull();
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
