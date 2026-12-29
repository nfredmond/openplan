import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_COMMENT_FIELDS } from "@/lib/rtp/comment-response";
import { fetchCommentReads } from "@/lib/supabase/comment-reads";
import { stripSourceComments } from "./helpers/source-text";
import { splitTopLevel } from "./helpers/split-top-level";
import { collectSupabaseSelectSites } from "./supabase-call-sites";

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

/**
 * The redirect above covers any read of the table itself. These are the shapes
 * it cannot cover, which a signed-in caller is refused once 20261229000800 is
 * installed. It reads literal calls and projections; a table name held in a
 * variable is still redirected.
 */
describe("no source reads a protected comment field where the redirect cannot reach", () => {
  const PRIVATE: Record<string, string> = {
    engagement_items: "metadata_json", engagement_item_history: "record_json", engagement_response_write_receipts: "payload_json",
  };
  const migration = readFileSync("supabase/migrations/20261229000800_private_comment_codes.sql", "utf8");
  const viewColumns = (table: string) => {
    const body = migration.match(new RegExp(`CREATE VIEW public\\.${table}_for_review[^;]*?AS\\s+SELECT ([^;]*?)\\s+FROM public\\.${table};`))![1];
    return splitTopLevel(body).map((column) => column.trim().split(/ AS /).at(-1)!);
  };

  /** What is wrong with one projection of a protected table, or null. */
  const refusal = (table: string, projection: string, followsWrite: boolean) => {
    const field = PRIVATE[table];
    if (projection.trim() === "" || /(^|,)\s*\*/.test(projection)) return "selects every column";
    if (!projection.includes(field)) return null;
    if (followsWrite) return "returns the protected field from a write";
    if (table === "engagement_response_write_receipts") return "has no view";
    const columns = splitTopLevel(projection).filter((part) => !part.includes("(")).map((part) => part.trim().replace(/^\w+:(?!:)/, "").split(/->|::/)[0]);
    const missing = columns.filter((column) => !viewColumns(table).includes(column));
    return missing.length ? `the view has no ${missing.join(", ")}` : null;
  };
  /** An embed of a protected table inside another table's projection. */
  const embeds = (text: string) => [...text.matchAll(/\b(engagement_items|engagement_item_history|engagement_response_write_receipts)(?:!\w+)*\s*\(((?:[^()]|\([^()]*\))*)\)/g)]
    .filter(([, table, inner]) => inner.includes(PRIVATE[table]) || /(^|,)\s*\*/.test(inner)).map(([whole]) => whole);
  /** An update or delete that finds its rows by the protected field. */
  const writeFilters = (text: string) => [...text.matchAll(/\.from\(\s*["'`](engagement_items|engagement_item_history)["'`]\s*\)([^;]*)/g)]
    .filter(([, table, chain]) => /\.(update|delete)\(/.test(chain) && new RegExp(`\\.(eq|neq|in|is|not|or|filter|match|contains)\\(\\s*["'\`][^"'\`]*${PRIVATE[table]}`).test(chain))
    .map(([whole]) => whole.slice(0, 160));

  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).map((file) => path.join("src", file).split(path.sep).join("/"))
    .filter((file) => /\.tsx?$/.test(file) && !file.startsWith("src/test/"));
  const sources = files.map((file) => [file, stripSourceComments(readFileSync(file, "utf8"))] as const);

  it("in a projection", () => {
    const readers = sources.filter(([, text]) => Object.keys(PRIVATE).some((table) => text.includes(table))).map(([file]) => path.resolve(file));
    const sites = collectSupabaseSelectSites({ files: readers }).filter((site) => site.table && site.table in PRIVATE);
    expect(sites.length).toBeGreaterThan(30);
    expect(sites.some((site) => site.projection === PUBLIC_COMMENT_FIELDS)).toBe(true);
    // Takes its columns from the caller, and is only ever a read of the table itself.
    const unresolved = sites.filter((site) => site.projection === null && site.projectionExpression !== "");
    expect(unresolved.map((site) => site.file)).toEqual(["src/lib/engagement/campaign-item-reads.ts"]);
    expect(sites.filter((site) => !unresolved.includes(site)).flatMap((site) => {
      const why = refusal(site.table!, site.projection ?? "", site.followsWrite);
      return why ? [`${site.file}:${site.line} ${why}`] : [];
    })).toEqual([]);
  });

  it("through another table, or to find the rows of a write", () => {
    expect(sources.flatMap(([file, text]) => [...embeds(text), ...writeFilters(text)].map((hit) => `${file}: ${hit}`))).toEqual([]);
  });

  it("with a client that has no redirect", () => {
    const server = sources.find(([file]) => file === "src/lib/supabase/server.ts")![1];
    expect(server).toMatch(/createServerClient\([\s\S]*?global: \{ fetch: fetchCommentReads \}/);
    expect(sources.filter(([, text]) => /\bcreateServerClient\(|\bcreateBrowserClient\(/.test(text)).map(([file]) => file).sort())
      .toEqual(["src/lib/supabase/client.ts", "src/lib/supabase/middleware.ts", "src/lib/supabase/server.ts"]);
    expect(sources.filter(([, text]) => text.includes("@/lib/supabase/client") && /engagement_(items|item_history|response_write_receipts)\b/.test(text)).map(([file]) => file)).toEqual([]);
  });

  it("catches each of those shapes and passes the allowed ones", () => {
    expect(refusal("engagement_items", "*", false)).toBeTruthy();
    expect(refusal("engagement_items", "id, metadata_json", true)).toBeTruthy();
    expect(refusal("engagement_items", "id, request_id, v:metadata_json->>visibility", false)).toBe("the view has no request_id");
    expect(refusal("engagement_response_write_receipts", "payload_json->x", false)).toBeTruthy();
    expect(refusal("engagement_items", "id, v:metadata_json->>visibility, engagement_campaigns!inner(id)", false)).toBeNull();
    expect(embeds('select("id, engagement_items!campaign_id(id, metadata_json->visibility)")')).toHaveLength(1);
    expect(embeds('select("id, engagement_items(*)")')).toHaveLength(1);
    expect(embeds('select("id, engagement_items(count)")')).toHaveLength(0);
    expect(writeFilters('db.from("engagement_items").update(x).eq("metadata_json->>a", "b");')).toHaveLength(1);
    expect(writeFilters('db.from("engagement_items").update({ metadata_json: x }).eq("id", "b");')).toHaveLength(0);
  });
});
