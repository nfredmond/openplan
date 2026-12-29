import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchCommentReads } from "@/lib/supabase/comment-reads";

const PUBLIC_COMMENT_FIELDS = "id, campaign_id, category_id, status, source_type, created_at, updated_at, visibility:metadata_json->>visibility, private_note:metadata_json->>private_note, internal_note:metadata_json->>internal_note";

afterEach(() => vi.unstubAllGlobals());

it.each([["engagement_items", "metadata_json"], ["engagement_item_history", "record_json"]])(
  "uses the protected %s view and preserves the signed request", async (table, field) => {
    const url = `https://example.test/rest/v1/${table}?select=id,${field}&id=eq.synthetic`;
    const init = { headers: { Range: "10-19", Authorization: "synthetic" } };
    const send = vi.fn().mockResolvedValueOnce(Response.json({ code: "PGRST205" }, { status: 404 }))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal("fetch", send);
    expect((await fetchCommentReads(url, init)).ok).toBe(true);
    expect(send).toHaveBeenNthCalledWith(1, new URL(url.replace("?", "_for_review?")), init);
    expect(send).toHaveBeenNthCalledWith(2, url, init);
    send.mockResolvedValue(Response.json({ code: "42501" }, { status: 403 }));
    expect((await fetchCommentReads(url, init)).status).toBe(403);
    expect(send).toHaveBeenCalledTimes(3);
    await fetchCommentReads(url, { method: "PATCH" });
    expect(send).toHaveBeenLastCalledWith(url, { method: "PATCH" });
    const plain = url.replace(`,${field}`, "");
    await fetchCommentReads(plain);
    expect(send).toHaveBeenLastCalledWith(plain, undefined);
  }
);

describe("every way the Supabase client names a protected field", () => {
  type Client = SupabaseClient;
  const read = async (query: (client: Client) => PromiseLike<unknown>, view: "present" | "missing") => {
    const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const missing = view === "missing" && String(input).includes("_for_review");
      const body = init?.method === "HEAD" ? null : JSON.stringify(missing ? { code: "PGRST205" } : []);
      return new Response(body, { status: missing ? 404 : 200, headers: { "content-range": "*/7" } });
    });
    vi.stubGlobal("fetch", send);
    const client = createClient("https://example.test", "synthetic", { global: { fetch: fetchCommentReads }, auth: { persistSession: false, storageKey: randomUUID() } });
    const result = await query(client);
    return { result, tables: send.mock.calls.map(([input]) => new URL(String(input)).pathname.split("/").at(-1)) };
  };

  it.each<[string, (client: Client) => PromiseLike<unknown>]>([
    ["the plan comment counts", (c) => c.from("engagement_items").select(PUBLIC_COMMENT_FIELDS)],
    ["an unnamed key", (c) => c.from("engagement_items").select("id, metadata_json->visibility")],
    ["a filter", (c) => c.from("engagement_items").select("id").eq("metadata_json->>visibility", "private")],
    ["an or filter", (c) => c.from("engagement_items").select("id").or("metadata_json->>visibility.is.null,status.eq.approved")],
    ["a sort", (c) => c.from("engagement_items").select("id").order("metadata_json->visibility")],
    ["a count", (c) => c.from("engagement_items").select("id", { count: "exact", head: true }).eq("metadata_json->>visibility", "private")],
  ])("reads %s from the view, or the table where there is no view", async (_name, query) => {
    expect((await read(query, "present")).tables).toEqual(["engagement_items_for_review"]);
    const older = await read(query, "missing");
    expect(older.tables).toEqual(["engagement_items_for_review", "engagement_items"]);
    expect(older.result).toMatchObject({ error: null, count: _name === "a count" ? 7 : null });
  });

  it("reads one key of a history record the same way", async () => {
    expect((await read((c) => c.from("engagement_item_history").select("id, photo:record_json->>photo_path"), "present")).tables)
      .toEqual(["engagement_item_history_for_review"]);
  });

  it("leaves other tables and unprotected fields alone", async () => {
    expect((await read((c) => c.from("report_artifacts").select("id, metadata_json"), "present")).tables).toEqual(["report_artifacts"]);
    expect((await read((c) => c.from("engagement_items").select("id, body"), "present")).tables).toEqual(["engagement_items"]);
  });
});
