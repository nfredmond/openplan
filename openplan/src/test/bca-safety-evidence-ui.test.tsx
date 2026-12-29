import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BcaWorkbench } from "@/components/grants/bca-workbench/workbench";
import type { BcaSafetyEvidenceRead } from "@/lib/safety/bca-evidence";
import { bcaProjectPlace } from "./fixtures/bca/project-place";

const project = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const key = `openplan:bca:${user}:${project}`;
const safety: BcaSafetyEvidenceRead = { status: "read", plansNotShown: 0, plans: [{
  status: "ready", reportId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", reportTitle: "Local Road Safety Plan",
  ingestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", sourceId: "fars", sourceLabel: "FARS test extract",
  coverage: "Fatal crashes only.", years: [2021, 2022], seriousInjury: "not_in_source", caveats: [], crashesNotLookedUp: 0,
  segments: [{ status: "counted", segmentId: "road:abcdef12:0", segmentLabel: "Main Street", countermeasures: [],
    years: [{ year: 2021, fatalCrashes: 1, seriousInjuryCrashes: null }, { year: 2022, fatalCrashes: 2, seriousInjuryCrashes: null }],
    fatalCrashes: 3, seriousInjuryCrashes: null, fatalities: 4, fatalCrashesWithoutPersonCount: 0 }],
}] };
const props = { projectId: project, projectName: "Synthetic project", userId: user, canSave: true, models: [],
  modelReadFailed: false, projectPlace: { status: "available" as const, snapshot: bcaProjectPlace() }, safety,
  latestSaved: { status: "none" as const } };
const stored = () => JSON.parse(sessionStorage.getItem(key)!).document;

beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("offers stored crashes on the Evidence tab and adds nothing until the planner adds a stream", async () => {
  render(<BcaWorkbench {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
  const panel = screen.getByRole("region", { name: "Crashes on treated segments" });
  expect(within(panel).getByText(/Injury crashes are not in it/)).toBeVisible();
  expect(within(panel).getAllByText("Not in source").length).toBe(3);
  expect(within(panel).getByRole("option", { name: "Serious injuries, persons" })).toBeDisabled();
  await waitFor(() => expect(sessionStorage.getItem(key)).not.toBeNull());
  expect(stored().flows).toHaveLength(0);
  expect(stored().evidence).toHaveLength(0);

  fireEvent.click(within(panel).getByRole("button", { name: "Add safety stream for this segment" }));
  expect(screen.getByText("Enter the crash modification factor; blank is not zero.")).toBeVisible();
  expect(stored().flows).toHaveLength(0);

  fireEvent.change(within(panel).getByLabelText("Crash modification factor (not percent)"), { target: { value: "0.5" } });
  fireEvent.change(within(panel).getByLabelText("CMF Clearinghouse ID"), { target: { value: "4321" } });
  fireEvent.click(within(panel).getByRole("button", { name: "Add safety stream for this segment" }));
  await waitFor(() => expect(stored().flows).toHaveLength(1));
  expect(stored().flows[0]).toMatchObject({ unit: "fatality", noBuild: 2, build: 1, unitValue: null });
});

it("counts the crashes of a plan only when the planner asks, and keeps the count on the other tabs", async () => {
  if (safety.status !== "read") throw new Error("fixture");
  const [ready] = safety.plans;
  const listed = (reportId: string, reportTitle: string, ingestId: string) => ({ status: "not_counted" as const, reportId, reportTitle, ingestId });
  const other = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const first = listed(ready.reportId, ready.reportTitle, ready.ingestId);
  const second = listed(other, "Downtown plan", ready.ingestId);
  const elsewhere = listed("ffffffff-ffff-4fff-8fff-ffffffffffff", "Other acquisition plan", other);
  let answer = (_response: Response) => {};
  const fetcher = vi.fn((_url: string) => new Promise<Response>((resolve) => { answer = resolve; }));
  vi.stubGlobal("fetch", fetcher);
  render(<BcaWorkbench {...props} safety={{ ...safety, plans: [first, second, elsewhere] }} />);
  fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
  const panel = () => screen.getByRole("region", { name: "Crashes on treated segments" });
  expect(within(panel()).queryAllByRole("table")).toHaveLength(0);
  expect(fetcher).not.toHaveBeenCalled();

  fireEvent.click(within(panel()).getByRole("button", { name: "Count crashes: Local Road Safety Plan" }));
  expect(fetcher.mock.calls).toEqual([[`/api/projects/${project}/bca-analyses/safety?ingestId=${ready.ingestId}`]]);
  expect(within(panel()).getByRole("button", { name: "Count crashes: Other acquisition plan" })).toBeDisabled();
  answer(new Response(JSON.stringify({ error: "Saved safety plans could not be read. Try again." }), { status: 503 }));
  // Both plans on that acquisition are waiting for the same count.
  expect((await within(panel()).findAllByRole("alert")).map((alert) => alert.textContent)).toEqual(Array(2).fill("Saved safety plans could not be read. Try again."));

  fireEvent.click(within(panel()).getByRole("button", { name: "Count crashes: Local Road Safety Plan" }));
  // The planner looks at another tab while the count is still running.
  fireEvent.click(screen.getByRole("button", { name: "Results and review" }));
  answer(new Response(JSON.stringify({ ...safety, plans: [ready, { ...ready, reportId: other, reportTitle: "Downtown plan" }, elsewhere] })));
  await waitFor(() => {
    fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
    expect(within(panel()).getAllByRole("table")).toHaveLength(2);
  });
  expect(within(panel()).queryByRole("alert")).toBeNull();
  expect(within(panel()).getAllByRole("button", { name: /^Count crashes/ })).toHaveLength(1);
});

it("offers no count and no stream for a segment that could not be matched, and names an unseparated source", () => {
  if (safety.status !== "read" || safety.plans[0].status !== "ready") throw new Error("fixture");
  const plan = safety.plans[0];
  const unmatched: BcaSafetyEvidenceRead = { status: "read", plansNotShown: 2, plans: [{
    ...plan, seriousInjury: "not_separated",
    segments: [...plan.segments, { status: "unresolved", segmentId: "grid:-14972:6143", segmentLabel: "Half-mile square", countermeasures: [],
      reason: "This segment no longer matches the road lines stored for the project. That is not zero crashes." }],
  }] };
  render(<BcaWorkbench {...props} safety={unmatched} />);
  fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
  const panel = screen.getByRole("region", { name: "Crashes on treated segments" });
  expect(within(panel).getByText(/That is not zero crashes/)).toBeVisible();
  // One counted segment, so one table and one Add button. The unmatched one has neither.
  expect(within(panel).getAllByRole("table")).toHaveLength(1);
  expect(within(panel).getAllByRole("button", { name: "Add safety stream for this segment" })).toHaveLength(1);
  expect(within(panel).getByText(/does not separate the serious ones/)).toBeVisible();
  expect(within(panel).getAllByText("Not separated").length).toBe(3);
  expect(within(panel).queryByText("Not in source")).toBeNull();
  expect(within(panel).getByText(/2 older plans are not shown/)).toBeVisible();
});

it("prints the project place as plain dates and planner words", () => {
  render(<BcaWorkbench {...props} />);
  const panel = screen.getByRole("region", { name: "Project place and retained analysis place" });
  expect(panel.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  expect(panel.textContent).not.toMatch(/insert transaction/);
  expect(within(panel).getByText(/^Current project place:/)).toBeVisible();
});
