import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BcaWorkbench } from "@/components/grants/bca-workbench/workbench";
import type { BcaSafetyEvidenceRead } from "@/lib/safety/bca-evidence";
import { bcaProjectPlace } from "./fixtures/bca/project-place";

const project = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const key = `openplan:bca:${user}:${project}`;
const safety: BcaSafetyEvidenceRead = { status: "read", plansNotShown: 0, plans: [{
  status: "ready", reportId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", reportTitle: "Local Road Safety Plan",
  ingestId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", planRevision: "aaaaaaaaaaaa",
  countedAt: "2026-12-29T18:30:00.000Z", roadEdition: "2026-01-01", sourceId: "fars", sourceLabel: "FARS test extract",
  coverage: "Fatal crashes only.", years: [2021, 2022], seriousInjury: "not_in_source", caveats: [], crashesNotLookedUp: 0,
  segments: [{ status: "counted", segmentId: "road:abcdef12:0", segmentLabel: "Main Street", countermeasures: [],
    years: [{ year: 2021, fatalCrashes: 1, seriousInjuryCrashes: null }, { year: 2022, fatalCrashes: 2, seriousInjuryCrashes: null }],
    fatalCrashes: 3, seriousInjuryCrashes: null, fatalities: 4, fatalCrashesWithoutPersonCount: 0 }],
}] };
type Ready = Extract<Extract<BcaSafetyEvidenceRead, { status: "read" }>["plans"][number], { status: "ready" }>;
const ready = (safety as Extract<BcaSafetyEvidenceRead, { status: "read" }>).plans[0] as Ready;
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
  expect(within(panel).getByText(/OpenPlan has no confirmed USDOT value for a fatal or injury crash, so it offers none\./)).toBeVisible();
  expect(panel).not.toHaveTextContent("[VERIFY]");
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
  expect(stored().flows[0].rationale).not.toContain("[VERIFY]");
});

it("counts the crashes of a plan only when the planner asks, and keeps the count on the other tabs", async () => {
  const listed = (reportId: string, reportTitle: string, ingestId: string) => ({ status: "not_counted" as const, reportId, reportTitle, ingestId, planRevision: ready.planRevision });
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
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`/api/projects/${project}/bca-analyses/safety?ingestId=${ready.ingestId}`]);
  expect(within(panel()).getByRole("button", { name: "Count crashes: Other acquisition plan" })).toBeDisabled();
  answer(new Response(JSON.stringify({ error: "Saved safety plans could not be read. Try again." }), { status: 503 }));
  expect(await within(panel()).findByRole("alert")).toHaveTextContent("Saved safety plans could not be read. Try again.");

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

/** A project whose one plan is `plan`, with every count request held until the test answers it. */
function openPlan(plan: Partial<Ready> = {}) {
  const answers: Array<{ url: string; signal: AbortSignal; reply: (read: unknown, status?: number) => void }> = [];
  vi.stubGlobal("fetch", vi.fn((url: string, { signal }: { signal: AbortSignal }) => new Promise<Response>((resolve) => {
    answers.push({ url, signal, reply: (read, status = 200) => resolve(new Response(JSON.stringify(read), { status })) });
  })));
  const offer: Ready = { ...ready, ...plan };
  const shown = render(<BcaWorkbench {...props} safety={{ status: "read", plansNotShown: 0, plans: [offer] }} />);
  const evidence = () => fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
  evidence();
  const panel = () => within(screen.getByRole("region", { name: "Crashes on treated segments" }));
  return { answers, panel, evidence, unmount: shown.unmount };
}
const addStream = (panel: () => ReturnType<typeof within>, button = "Add safety stream for this segment") => {
  fireEvent.change(panel().getByLabelText("Crash modification factor (not percent)"), { target: { value: "0.5" } });
  fireEvent.change(panel().getByLabelText("CMF Clearinghouse ID"), { target: { value: "4321" } });
  fireEvent.click(panel().getByRole("button", { name: button }));
};
const counted = (deaths: number) => ({ segments: [{ ...ready.segments[0], fatalities: deaths }] }) as Partial<Ready>;

it("dates a count, and changes a saved stream only when the planner replaces it", async () => {
  const { answers, panel } = openPlan();
  expect(panel().getByText(/^Counted .*2026.*\. Road edition 2026-01-01\.$/)).toBeVisible();
  addStream(panel);
  await waitFor(() => expect(stored().flows).toHaveLength(1));
  expect(panel().queryByText("Streams to check")).toBeNull();

  fireEvent.click(panel().getByRole("button", { name: "Count again: Local Road Safety Plan" }));
  await act(async () => answers[0].reply({ ...safety, plans: [{ ...ready, ...counted(8), roadEdition: "2027-01-01" }] }));
  expect(panel().getByText("Main Street: recorded fatalities. The new count is different.")).toBeVisible();
  expect(stored().flows[0]).toMatchObject({ noBuild: 2, build: 1 });

  addStream(panel, "Replace the stream for this segment");
  await waitFor(() => expect(stored().flows[0]).toMatchObject({ noBuild: 4, build: 2 }));
  expect(stored().flows).toHaveLength(1);
  expect(panel().queryByText("Streams to check")).toBeNull();
});

it("adds a stream again after the planner removed it, and says its value must be picked", async () => {
  const first = openPlan();
  addStream(first.panel);
  await waitFor(() => expect(stored().flows).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "Benefits and costs" }));
  fireEvent.click(screen.getByRole("button", { name: /^Remove stream/ }));
  await waitFor(() => expect(stored().flows).toHaveLength(0));
  expect(stored().evidence).toHaveLength(2);
  first.evidence();
  addStream(first.panel);
  await waitFor(() => expect(stored().flows).toHaveLength(1));
  expect(screen.getByText(/^Added a safety stream .* Pick a per-person value/)).toBeVisible();
  expect(stored().evidence).toHaveLength(2);
});

it("keeps the count's time in the workspace's time zone, as the panel shows it", async () => {
  // 6:30 p.m. on December 28 in Anchorage is already December 29 in UTC.
  const countedAt = "2026-12-29T03:30:00.000Z";
  render(<BcaWorkbench {...props} calendar={{ timeZone: "America/Anchorage", source: "workspace_setting" }}
    safety={{ status: "read", plansNotShown: 0, plans: [{ ...ready, countedAt }] }} />);
  fireEvent.click(screen.getByRole("button", { name: "Evidence" }));
  const panel = () => within(screen.getByRole("region", { name: "Crashes on treated segments" }));
  const shown = panel().getByText(/^Counted /).textContent!.split(" Road edition")[0];
  expect(shown).toContain("28");
  addStream(panel);
  await waitFor(() => expect(stored().evidence).toHaveLength(2));
  expect(stored().evidence[0].method).toContain(shown);
  expect(stored().evidence[0].method).not.toContain("T03:30");
});

it("says a stream's plan changed after a reload, before anything is counted", async () => {
  const first = openPlan();
  addStream(first.panel);
  await waitFor(() => expect(stored().flows).toHaveLength(1));
  first.unmount();
  const { panel } = openPlan({ status: "not_counted", planRevision: "bbbbbbbbbbbb" } as never);
  expect(await panel().findByText("Main Street: recorded fatalities. Its safety plan changed after this count.")).toBeVisible();
});

it("says the clicked plan is gone when only another plan on its acquisition comes back", async () => {
  const { answers, panel } = openPlan({ status: "not_counted" } as never);
  fireEvent.click(panel().getByRole("button", { name: /^Count crashes/ }));
  await act(async () => answers[0].reply({ ...safety, plans: [{ ...ready, reportId: project, reportTitle: "Downtown plan" }] }));
  expect(panel().getByRole("alert")).toHaveTextContent("That safety plan changed or was removed. This list is now up to date.");
  expect(panel().getByRole("heading", { name: "Downtown plan" })).toBeVisible();
  expect(panel().queryByRole("heading", { name: "Local Road Safety Plan" })).toBeNull();
});

it("runs one count at a time across tabs, and drops the count of a plan that changed since", async () => {
  const other = { ...ready, reportId: project, ingestId: user, reportTitle: "Downtown plan" };
  const { answers, panel, evidence, unmount } = openPlan();
  const again = panel().getByRole("button", { name: /^Count again/ });
  // A double click, before the button is drawn as pending.
  act(() => { again.click(); again.click(); });
  expect(answers).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Results and review" }));
  evidence();
  // The tab was closed and opened, and the count is still the only one.
  expect(panel().getByRole("button", { name: /^Counting crashes/ })).toBeDisabled();
  await act(async () => answers[0].reply({ ...safety, plans: [ready, { ...other, status: "not_counted" }] }));
  fireEvent.click(panel().getByRole("button", { name: "Count crashes: Downtown plan" }));
  await act(async () => answers[1].reply({ ...safety, plans: [{ ...ready, status: "not_counted", planRevision: "bbbbbbbbbbbb" }, other] }));
  // The first plan's count was for another revision, so it is gone.
  expect(panel().getAllByRole("table")).toHaveLength(1);
  expect(panel().getByRole("button", { name: "Count crashes: Local Road Safety Plan" })).toBeEnabled();

  fireEvent.click(panel().getByRole("button", { name: "Count crashes: Local Road Safety Plan" }));
  expect(answers).toHaveLength(3);
  unmount();
  expect(answers[2].signal.aborted).toBe(true);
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
  const panel = screen.getByRole("region", { name: "Project place" });
  expect(panel.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  expect(panel.textContent).not.toMatch(/insert transaction/);
  expect(within(panel).getByText(/^Current project place:/)).toBeVisible();
});
