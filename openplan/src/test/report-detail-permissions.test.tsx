import { render, screen } from "@testing-library/react";
import { ReportReadOnlyDetails } from "@/components/reports/report-read-only-details";
import { describe, expect, it, vi } from "vitest";
import { loadReportPermissions } from "@/lib/reports/report-permissions";

type Client = Parameters<typeof loadReportPermissions>[0];
type MembershipQuery = { eq(column: string, value: string): MembershipQuery; maybeSingle(): Promise<unknown> };

/** The active workspace has an owner role; only the report workspace may supply report rights. */
function membershipReader(reportRole: unknown = "viewer") {
  const filters = new Map<string, string>();
  const rows = [
    { workspace_id: "workspace-a", user_id: "user-1", role: "owner" },
    { workspace_id: "workspace-c", user_id: "user-1", role: reportRole },
  ];
  const read = vi.fn(async (): Promise<unknown> => ({ data: rows.find((row) =>
    [...filters].every(([column, value]) => row[column as "workspace_id" | "user_id"] === value)) ?? null, error: null }));
  const chain = { eq: vi.fn((column: string, value: string): MembershipQuery => { filters.set(column, value); return chain; }), maybeSingle: read };
  const select = vi.fn((_columns: string) => chain);
  const from = vi.fn((_table: string) => ({ select }));
  return { client: { from } as unknown as Client, read, select, from, chain };
}

function expectScopedRead(reader: ReturnType<typeof membershipReader>) {
  expect(reader.from).toHaveBeenCalledTimes(1);
  expect(reader.from).toHaveBeenCalledWith("workspace_members");
  expect(reader.select).toHaveBeenCalledTimes(1);
  expect(reader.select).toHaveBeenCalledWith("workspace_id, user_id, role");
  expect(reader.chain.eq.mock.calls).toEqual([["workspace_id", "workspace-c"], ["user_id", "user-1"]]);
  expect(reader.read).toHaveBeenCalledTimes(1);
}

describe("report detail permissions", () => {
  it.each([false, true])("keeps saved details and anchors readable with permission failure %s", (permissionsUnavailable) => {
    render(<ReportReadOnlyDetails report={{ title: "Synthetic report", summary: null, status: "draft" }} permissionsUnavailable={permissionsUnavailable} />);
    expect(document.getElementById("detail-title")).toHaveTextContent("Synthetic report");
    expect(document.getElementById("detail-summary")).toHaveTextContent("No summary recorded.");
    expect(document.getElementById("detail-status")).toHaveTextContent("Draft");
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    if (permissionsUnavailable) expect(screen.getByRole("alert")).toHaveTextContent("Editing permissions could not be verified");
    else expect(screen.getByText("This report is read-only for your account.")).toBeInTheDocument();
    expect(screen.getByText(/A report editor can save changes and generate a new report/)).toBeInTheDocument();
  });

  it.each(["owner", "admin", "member"])("permits the report workspace %s through the existing action matrix", async (role) => {
    const reader = membershipReader(role);
    expect(await loadReportPermissions(reader.client, "workspace-c", "user-1")).toEqual({ canWrite: true, canConfigure: role !== "member", permissionsUnavailable: false });
    expectScopedRead(reader);
  });

  it.each(["viewer", "reader", "unknown"])("denies the report workspace %s despite an owner role in active workspace A", async (role) => {
    const reader = membershipReader(role);
    expect(await loadReportPermissions(reader.client, "workspace-c", "user-1")).toEqual({ canWrite: false, canConfigure: false, permissionsUnavailable: false });
    expectScopedRead(reader);
  });

  it("keeps a missing report membership read-only", async () => {
    const reader = membershipReader();
    reader.read.mockResolvedValue({ data: null, error: null });
    expect(await loadReportPermissions(reader.client, "workspace-c", "user-1")).toEqual({ canWrite: false, canConfigure: false, permissionsUnavailable: false });
    expectScopedRead(reader);
  });

  it.each([
    ["query error", { data: { workspace_id: "workspace-c", user_id: "user-1", role: "owner" }, error: { message: "PRIVATE permission diagnostic" } }],
    ["wrong workspace", { data: { workspace_id: "workspace-a", user_id: "user-1", role: "owner" }, error: null }],
    ["wrong user", { data: { workspace_id: "workspace-c", user_id: "another-user", role: "owner" }, error: null }],
    ["missing workspace", { data: { user_id: "user-1", role: "owner" }, error: null }],
    ["missing user", { data: { workspace_id: "workspace-c", role: "owner" }, error: null }],
    ["non-string role", { data: { workspace_id: "workspace-c", user_id: "user-1", role: 42 }, error: null }],
    ["missing role", { data: { workspace_id: "workspace-c", user_id: "user-1" }, error: null }],
    ["array row", { data: [{ workspace_id: "workspace-c", user_id: "user-1", role: "owner" }], error: null }],
    ["scalar row", { data: "owner", error: null }],
    ["missing data", { error: null }],
    ["missing error", { data: { workspace_id: "workspace-c", user_id: "user-1", role: "owner" } }],
    ["missing result", undefined],
  ])("withholds report rights for %s without returning diagnostics", async (_fault, result) => {
    const reader = membershipReader();
    reader.read.mockResolvedValue(result);
    expect(await loadReportPermissions(reader.client, "workspace-c", "user-1")).toEqual({ canWrite: false, canConfigure: false, permissionsUnavailable: true });
    expectScopedRead(reader);
  });

  it("withholds report rights after a thrown read without logging diagnostics", async () => {
    const reader = membershipReader();
    reader.read.mockRejectedValue(new Error("PRIVATE permission diagnostic"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const warningLog = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await loadReportPermissions(reader.client, "workspace-c", "user-1")).toEqual({ canWrite: false, canConfigure: false, permissionsUnavailable: true });
      expectScopedRead(reader);
      expect(errorLog).not.toHaveBeenCalled();
      expect(warningLog).not.toHaveBeenCalled();
    } finally {
      errorLog.mockRestore();
      warningLog.mockRestore();
    }
  });

  it.each([["", "user-1"], ["workspace-c", ""], ["  ", "user-1"], ["workspace-c", "  "]])(
    "does not query with an empty report or user scope %j %j", async (workspaceId, userId) => {
      const reader = membershipReader("owner");
      expect(await loadReportPermissions(reader.client, workspaceId, userId)).toEqual({ canWrite: false, canConfigure: false, permissionsUnavailable: true });
      expect(reader.from).not.toHaveBeenCalled();
    });
});
