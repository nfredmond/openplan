import { afterEach, expect, it, vi } from "vitest";
import { fetchCommentReads } from "@/lib/supabase/comment-reads";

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
