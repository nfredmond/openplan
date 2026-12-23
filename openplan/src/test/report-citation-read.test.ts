import { describe, expect, it, vi } from "vitest";
import { loadReportRunCitationLinks } from "@/lib/reports/run-citations";

function citationClient() {
  const order = vi.fn().mockResolvedValue({ data: [], count: 0, error: null });
  const eq = vi.fn(() => ({ order }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { client: { from }, order, eq, select, from };
}

const reportId = "72000000-0000-4000-8000-000000000001";
const typedLink = { id: "saved-link", report_id: reportId, run_id: null, model_run_id: "saved-model", county_run_id: null, sort_order: 0 };

describe("saved report citation reads", () => {
  it("keeps typed links and report scope in a successful read", async () => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data: [typedLink], count: 1, error: null });
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: [typedLink], error: null });
    expect(db.from).toHaveBeenCalledExactlyOnceWith("report_runs");
    expect(db.select).toHaveBeenCalledExactlyOnceWith("id, report_id, run_id, model_run_id, county_run_id, sort_order", { count: "exact" });
    expect(db.eq).toHaveBeenCalledExactlyOnceWith("report_id", reportId);
    expect(db.order).toHaveBeenCalledExactlyOnceWith("sort_order", { ascending: true });
  });

  it("keeps a complete empty read distinct from unavailable data", async () => {
    const db = citationClient();
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: [], error: null });
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it.each([
    { fault: "unknown count", data: [], count: null },
    { fault: "missing count", data: [], count: undefined },
    { fault: "truncated result", data: [typedLink], count: 2 },
    { fault: "short count", data: [typedLink], count: 0 },
    { fault: "wrong report", data: [{ ...typedLink, report_id: "other" }], count: 1 },
    { fault: "missing link id", data: [{ ...typedLink, id: " " }], count: 1 },
    { fault: "missing order", data: [{ ...typedLink, sort_order: null }], count: 1 },
    { fault: "two targets", data: [{ ...typedLink, run_id: "source" }], count: 1 },
    { fault: "blank target", data: [{ ...typedLink, model_run_id: " " }], count: 1 },
    { fault: "no target", data: [{ ...typedLink, model_run_id: null }], count: 1 },
    { fault: "numeric target", data: [{ ...typedLink, model_run_id: 42 }], count: 1 },
    { fault: "missing link identity", data: [{ ...typedLink, id: null }], count: 1 },
    { fault: "missing regular column", data: [{ ...typedLink, run_id: undefined }], count: 1 },
    { fault: "untyped target", data: [{ ...typedLink, county_run_id: 42 }], count: 1 },
    { fault: "missing typed column", data: [{ ...typedLink, county_run_id: undefined }], count: 1 },
    { fault: "duplicate link id", data: [typedLink, { ...typedLink, model_run_id: "other" }], count: 2 },
    { fault: "duplicate target", data: [typedLink, { ...typedLink, id: "other" }], count: 2 },
  ])("refuses $fault before offering a replacement editor", async ({ data, count }) => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data, count, error: null });
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({
      links: [], error: { message: "Saved run citations could not be read." },
    });
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("keeps different citation types with the same id and sort order", async () => {
    const db = citationClient();
    const data = [
      typedLink,
      { ...typedLink, id: "county", model_run_id: null, county_run_id: typedLink.model_run_id },
      { ...typedLink, id: "run", model_run_id: null, run_id: typedLink.model_run_id },
    ];
    db.order.mockResolvedValueOnce({ data, count: 3, error: null });
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: data, error: null });
  });

  it.each([null, undefined, {}, [null], [{}], [{ run_id: 42 }], [{ run_id: 42, model_run_id: "valid-model" }],
    [{ run_id: "valid-run", model_run_id: 42 }], [{ run_id: "" }], [{ run_id: null, model_run_id: 42 }],
    [{ run_id: null, model_run_id: null, county_run_id: null }]].map((data) => ({ data })))("rejects a missing or invalid citation list: $data", async ({ data }) => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data, count: Array.isArray(data) ? data.length : 0, error: null });
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: [], error: { message: "Saved run citations could not be read." } });
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it.each([
    "PRIVATE citation diagnostic", "schema cache refresh failed", "schema cache refresh failed for model_run_id", 'column report_runs.sort_order does not exist',
    'relation "public.report_runs" does not exist',
    'column other_table.model_run_id does not exist',
    'column report_runs."MODEL_RUN_ID" does not exist',
    "Could not find the 'county_run_id' column of 'other_table' in the schema cache",
    'column report_runs.sort_order does not exist (while reading model_run_id)',
    'column private.report_runs.model_run_id does not exist',
  ])("does not downgrade unrelated read failures: %s", async (message) => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data: [typedLink], error: { message } });
    const result = await loadReportRunCitationLinks(db.client, reportId);
    expect(result).toEqual({ links: [], error: { message: "Saved run citations could not be read." } });
    expect(JSON.stringify(result)).not.toContain(message);
    expect(db.select).toHaveBeenCalledTimes(1);
  });

  it("contains a thrown citation read without exposing its diagnostic", async () => {
    const db = citationClient();
    db.order.mockRejectedValueOnce(new Error("PRIVATE thrown citation diagnostic"));
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: [], error: { message: "Saved run citations could not be read." } });
  });

  it.each([
    'column report_runs.model_run_id does not exist',
    'column public.report_runs.county_run_id does not exist',
    'column "model_run_id" does not exist',
    "Could not find the 'county_run_id' column of 'report_runs' in the schema cache",
  ])("retains real legacy citations when a typed column is absent: %s", async (message) => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data: null, error: { message } });
    db.order.mockResolvedValueOnce({ data: [{ id: "legacy-link", report_id: reportId, run_id: "legacy-run", sort_order: 1 }], count: 1, error: null });
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: [{ id: "legacy-link", report_id: reportId, run_id: "legacy-run", sort_order: 1, model_run_id: null, county_run_id: null }], error: null });
    expect(db.select.mock.calls).toEqual([["id, report_id, run_id, model_run_id, county_run_id, sort_order", { count: "exact" }], ["id, report_id, run_id, sort_order", { count: "exact" }]]);
    expect(db.eq.mock.calls).toEqual([["report_id", reportId], ["report_id", reportId]]);
    expect(db.order.mock.calls).toEqual([["sort_order", { ascending: true }], ["sort_order", { ascending: true }]]);
  });

  it.each([null, 2])("refuses incomplete legacy links with count %s", async (count) => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data: null, error: { message: "column report_runs.model_run_id does not exist" } });
    db.order.mockResolvedValueOnce({ data: [{ id: "link", report_id: reportId, run_id: "run", sort_order: 1 }], count, error: null });
    expect(await loadReportRunCitationLinks(db.client, reportId)).toEqual({ links: [], error: { message: "Saved run citations could not be read." } });
    expect(db.select).toHaveBeenCalledTimes(2);
  });

  it.each(["empty", "missing", "error with rows", "throw"])("distinguishes legacy results: %s", async (fault) => {
    const db = citationClient();
    db.order.mockResolvedValueOnce({ data: null, error: { message: 'column report_runs.model_run_id does not exist' } });
    if (fault === "throw") db.order.mockRejectedValueOnce(new Error("PRIVATE legacy diagnostic"));
    else db.order.mockResolvedValueOnce({ data: fault === "missing" ? null : fault === "error with rows" ? [{ id: "legacy-link", report_id: reportId, run_id: "legacy-run", sort_order: 1 }] : [],
      count: fault === "error with rows" ? 1 : 0, error: fault === "error with rows" ? { message: "PRIVATE legacy diagnostic" } : null });
    const result = await loadReportRunCitationLinks(db.client, reportId);
    expect(result).toEqual({ links: [], error: fault === "empty" ? null : { message: "Saved run citations could not be read." } });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(db.select).toHaveBeenCalledTimes(2);
  });
});
