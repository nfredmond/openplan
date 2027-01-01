import "./helpers/work-program-session";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { confirmDestructiveAction, confirmDialogText, declineConfirmation } from "./helpers/confirm-dialog";
import { TimeEntryRowControls } from "@/components/invoicing/time-entry-row-controls";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { StaffAndRatesPanel } from "@/components/invoicing/staff-and-rates-panel";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const workspaceId = "00000000-0000-4000-8000-000000000001", userId = "00000000-0000-4000-8000-000000000002";
function network() {
 const fetcher = vi.fn(async (_url: string, init?: RequestInit) => new Response(JSON.stringify(init?.method ? {} : { members: [{ userId, email: "synthetic@example.test", role: "member" }] }), { status: 200, headers: { "Content-Type": "application/json" } }));
 vi.stubGlobal("fetch", fetcher); return fetcher;
}
it("creates linked staff through the existing staff API and leaves the selected account alone on edits", async () => {
 const fetcher = network();
 const { unmount } = render(<StaffAndRatesPanel workspaceId={workspaceId} canWrite staff={[]} rateTables={[]} engagements={[]}/>);
 fireEvent.click(screen.getByRole("button", { name: "Add staff" }));
 fireEvent.change(screen.getByLabelText("Staff name"), { target: { value: "Synthetic staff" } });
 await screen.findByRole("option", { name: /synthetic@example.test/ });
 fireEvent.change(screen.getByLabelText("Staff workspace account"), { target: { value: userId } });
 fireEvent.click(screen.getByRole("button", { name: "Create staff record" }));
 await waitFor(() => expect(fetcher.mock.calls.some(([url, init]) => url === "/api/invoicing/staff" && init?.method === "POST")).toBe(true));
 expect(JSON.parse(fetcher.mock.calls.find(([, init]) => init?.method === "POST")![1]!.body as string)).toMatchObject({ workspaceId, name: "Synthetic staff", userId });
 unmount();
 render(<StaffAndRatesPanel workspaceId={workspaceId} canWrite staff={[{ id: "staff", name: "Synthetic staff", title: null, defaultLaborCategory: null, active: true, userId }]} rateTables={[]} engagements={[]}/>);
 fireEvent.click(screen.getByRole("button", { name: "Edit" }));
 await screen.findByRole("option", { name: /synthetic@example.test/ });
 expect(screen.getByLabelText("Workspace account for Synthetic staff")).toHaveValue(userId);
 fireEvent.change(screen.getByLabelText("Title for Synthetic staff"), { target: { value: "Associate planner" } });
 fireEvent.click(screen.getByRole("button", { name: "Save staff record" }));
 await waitFor(() => expect(fetcher.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true));
 expect(JSON.parse(fetcher.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body as string)).toEqual({ workspaceId, title: "Associate planner" });
});
it("saves a rate table's effective date on create and on edit", async () => {
 const fetcher = network();
 const table = { id: "table", name: "2026 rates", engagementId: null, engagementTitle: null, effectiveDate: "2026-01-01", entries: [] };
 render(<StaffAndRatesPanel workspaceId={workspaceId} canWrite staff={[]} rateTables={[table]} engagements={[]}/>);
 expect(screen.getByText("Effective from Jan 1, 2026")).toBeInTheDocument();
 fireEvent.click(screen.getByRole("button", { name: "Add rate table" }));
 fireEvent.change(screen.getByLabelText("Rate table name"), { target: { value: "2027 rates" } });
 fireEvent.change(screen.getByLabelText("Effective from"), { target: { value: "2027-01-01" } });
 fireEvent.click(screen.getByRole("button", { name: "Create rate table" }));
 await waitFor(() => expect(screen.queryByRole("button", { name: "Create rate table" })).toBeNull());
 fireEvent.click(screen.getByRole("button", { name: "Reprice" }));
 fireEvent.change(screen.getByLabelText("Effective from for 2026 rates"), { target: { value: "" } });
 fireEvent.click(screen.getByRole("button", { name: "Save rate table" }));
 await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
 const bodies = fetcher.mock.calls.map(([, init]) => JSON.parse(init!.body as string));
 expect(bodies[0]).toMatchObject({ name: "2027 rates", effectiveDate: "2027-01-01" });
 expect(bodies[1]).toEqual({ workspaceId, effectiveDate: null });
});
it("loads staff account identity in the real projection", () => {
 const page = readFileSync("src/app/(app)/invoicing/_components/receivables-lane.tsx", "utf8");
 const projection = page.match(/\.from\("invoicing_staff"\)\s*\.select\("([^"]+)"\)/)?.[1];
 expect(projection?.split(", ")).toContain("user_id");
 expect(page).toContain("userId: member.user_id");
});

it.each([workspaceId, "00000000-0000-4000-8000-000000000003"])("keeps the program workspace %s when opening staff setup", async (programWorkspaceId) => {
 vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ revisions: [] }), { status: 200 })));
 render(<ReportingPanel canWrite programId="00000000-0000-4000-8000-000000000004" workspaceId={programWorkspaceId} userId={userId}/>);
 await screen.findByText("Save the work program before you enter time or costs. Adopt it before you issue a report.");
 const target = new URL(screen.getByRole("link", { name: "Staff and account setup" }).getAttribute("href")!, "http://localhost");
 expect(target.pathname).toBe("/invoicing");
 expect(target.searchParams.get("workspaceId")).toBe(programWorkspaceId);
 expect(target.searchParams.get("direction")).toBe("receivables");
 expect(target.hash).toBe("#staff-time-access");
});

it.each([false, true])("routes mapped time corrections through the work program, billed=%s", (billed) => {
 const programId = "00000000-0000-4000-8000-000000000004";
 render(<TimeEntryRowControls workspaceId={workspaceId} timeEntryId="time" workProgramId={programId} entryDate="2026-08-01" hours={2} billable={false} billed={billed} canWrite/>);
 expect(screen.getByRole("link", { name: "Correct in work program" })).toHaveAttribute("href", `/programs/${programId}/work-program#actual-work`);
 expect(screen.queryByRole("button", { name: "Correct" })).not.toBeInTheDocument();
 expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
 const page = readFileSync("src/app/(app)/invoicing/_components/receivables-lane.tsx", "utf8");
 expect(page.match(/\.from\("invoicing_time_entries"\)\s*\.select\("([^"]+)"\)/)?.[1].split(", ")).toContain("work_program_id");
 expect(page).toContain("workProgramId={entry.work_program_id}");
});

it("asks before removing a time entry, and removes nothing when declined", async () => {
 const fetcher = network();
 const removals = () => fetcher.mock.calls.filter(([, init]) => init?.method === "DELETE");
 render(<TimeEntryRowControls workspaceId={workspaceId} timeEntryId="contract-time" entryDate="2026-08-01" hours={2.5} billable billed={false} canWrite/>);
 fireEvent.click(screen.getByRole("button", { name: "Remove" }));
 expect(await confirmDialogText()).toContain("2.5 hours on Aug 1, 2026. This cannot be undone.");
 await declineConfirmation();
 expect(removals()).toHaveLength(0);
 fireEvent.click(screen.getByRole("button", { name: "Remove" }));
 await confirmDestructiveAction("Remove entry");
 await waitFor(() => expect(removals()).toHaveLength(1));
 expect(removals()[0][0]).toBe(`/api/invoicing/time-entries/contract-time?workspaceId=${workspaceId}`);
});

it("preserves ordinary unbilled contract corrections and billed-entry protection", async () => {
 const fetcher = network();
 const { unmount } = render(<TimeEntryRowControls workspaceId={workspaceId} timeEntryId="contract-time" entryDate="2026-08-01" hours={2} billable billed={false} canWrite/>);
 fireEvent.click(screen.getByRole("button", { name: "Correct" }));
 fireEvent.change(screen.getByLabelText("Corrected hours"), { target: { value: "3.5" } });
 fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
 await waitFor(() => expect(fetcher.mock.calls.some(([url, init]) => url === "/api/invoicing/time-entries/contract-time" && init?.method === "PATCH")).toBe(true));
 expect(JSON.parse(fetcher.mock.calls.find(([, init]) => init?.method === "PATCH")![1]!.body as string)).toEqual({ workspaceId, hours: 3.5 });
 unmount();
 render(<TimeEntryRowControls workspaceId={workspaceId} timeEntryId="billed-contract-time" entryDate="2026-08-01" hours={2} billable billed canWrite/>);
 expect(screen.queryByRole("button", { name: "Correct" })).not.toBeInTheDocument();
 expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
});
