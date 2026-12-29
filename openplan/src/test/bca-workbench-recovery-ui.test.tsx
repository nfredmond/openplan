import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BcaWorkbench } from "@/components/grants/bca-workbench/workbench";
import { exampleBcaDocument, reviewBcaProjectPlace } from "@/lib/bca/workbench/document";
import { bcaProjectPlace } from "./fixtures/bca/project-place";
import { readBcaDraft } from "@/lib/bca/workbench/draft";
const project = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const key = `openplan:bca:${user}:${project}`;
const props = {projectId:project,projectName:"Synthetic project",userId:user,canSave:true,models:[],modelReadFailed:false,
  projectPlace: { status: "available" as const, snapshot: bcaProjectPlace() }, latestSaved: { status: "none" as const },
  calendar: { timeZone: "America/Denver", source: "workspace_setting" as const }};
beforeEach(() => sessionStorage.clear());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it("keeps unfinished edits and all evidence through unmount and reload", async () => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  sessionStorage.setItem(key, JSON.stringify({document:doc,pending:null}));
  const view = render(<BcaWorkbench {...props}/>);
  fireEvent.change(screen.getByLabelText("Analysis title"), {target:{value:""}});
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem(key)!).document.title).toBe(""));
  view.unmount();
  render(<BcaWorkbench {...props}/>);
  expect(screen.getByLabelText("Analysis title")).toHaveValue("");
  const recovered = JSON.parse(sessionStorage.getItem(key)!).document;
  expect(recovered.flows).toEqual(doc.flows);
  expect(recovered.evidence).toEqual(doc.evidence);
  expect(screen.getByRole("button", {name:"Save a version"})).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Analysis title"), {target:{value:"Repaired title"}});
  expect(screen.getByRole("button", {name:"Save a version"})).toBeEnabled();
});
it("holds a dollar edit through other changes and saves only unambiguous amounts and rates", () => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  sessionStorage.setItem(key, JSON.stringify({document:doc,pending:null}));
  render(<BcaWorkbench {...props}/>);
  fireEvent.click(screen.getByRole("button", {name:"Benefits and costs"}));
  const amount = screen.getAllByLabelText("Build quantity")[0];
  const save = screen.getByRole("button", {name:"Save a version"});
  fireEvent.change(amount, {target:{value:"$1,00"}});
  fireEvent.change(screen.getByLabelText("Benefits not monetized"), {target:{value:"Review pending"}});
  expect(amount).toHaveValue("$1,00");
  expect(save).toBeDisabled();
  expect(screen.getByRole("button", {name:"Download analysis package"})).toBeDisabled();
  expect(screen.getByRole("button", {name:"Results and review"})).toBeDisabled();
  fireEvent.change(amount, {target:{value:"$1,000,000.25"}});
  fireEvent.change(screen.getAllByLabelText("Dollars per quantity unit")[1], {target:{value:"$0.0125"}});
  const draft = JSON.parse(sessionStorage.getItem(key)!).document;
  expect(draft.flows[0].build).toBe(1000000.25);
  expect(draft.flows[1].unitValue).toBe(0.0125);
  expect(draft.qualitativeBenefits).toBe("Review pending");
  expect(save).toBeEnabled();
});
it("marks the box a refusal is about and says why beneath it", () => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  sessionStorage.setItem(key, JSON.stringify({document:doc,pending:null}));
  render(<BcaWorkbench {...props}/>);
  const box = () => screen.getByRole("spinbutton", {name:"Opening year"});
  const typed = box();
  typed.focus();
  fireEvent.change(typed, {target:{value:"2090"}});
  // The same box, still focused: showing the reason must not replace it mid-typing.
  expect(box()).toBe(typed);
  expect(typed).toHaveFocus();
  expect(typed).toBeInvalid();
  const reason = `Choose a year from ${doc.startYear} to ${doc.endYear}, the analysis years.`;
  expect(typed).toHaveAccessibleDescription(reason);
  expect(screen.getByRole("spinbutton", {name:"First analysis year"})).toBeValid();
  expect(screen.getByRole("spinbutton", {name:"Last analysis year"})).toBeValid();
  expect(screen.getByRole("alert")).toHaveTextContent(`Opening year: ${reason}`);
  expect(screen.getByRole("button", {name:"Save a version"})).toBeDisabled();
  fireEvent.change(typed, {target:{value:String(doc.openingYear)}});
  expect(typed).toBeValid();
  expect(screen.getByRole("button", {name:"Save a version"})).toBeEnabled();
  fireEvent.change(screen.getByRole("textbox", {name:"Analysis title"}), {target:{value:""}});
  expect(screen.getByRole("textbox", {name:"Analysis title"})).toHaveAccessibleDescription("Enter a title.");
});
it("marks the stream and year a refusal is about", () => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  sessionStorage.setItem(key, JSON.stringify({document:doc,pending:null}));
  render(<BcaWorkbench {...props}/>);
  fireEvent.click(screen.getByRole("button", {name:"Benefits and costs"}));
  const last = screen.getAllByRole("spinbutton", {name:"Last flow year"});
  fireEvent.change(last[1], {target:{value:String(doc.endYear + 1)}});
  expect(last[0]).toBeValid();
  expect(last[1]).toHaveAccessibleDescription(`“${doc.flows[1].label}” ends after the last analysis year, ${doc.endYear}. Costs must not be clipped.`);
  fireEvent.click(screen.getByRole("button", {name:"Scope and method"}));
  expect(screen.getByRole("alert")).toHaveTextContent(`Benefit or cost 2 end year: “${doc.flows[1].label}” ends after`);
});
it("lists its choices in words and keeps the stored values behind them", () => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  doc.flows[0].rationale = "Counted. [VERIFY] A USDOT per-crash value for fatal or injury crashes was not confirmed against the current guidance.";
  sessionStorage.setItem(key, JSON.stringify({document:doc,pending:null}));
  render(<BcaWorkbench {...props}/>);
  fireEvent.click(screen.getByRole("button", {name:"Evidence"}));
  expect(document.body).not.toHaveTextContent("[VERIFY]");
  const status = screen.getAllByRole("combobox", {name:"Evidence status"})[0];
  fireEvent.change(status, {target:{value:"model-screening"}});
  expect(status).toHaveDisplayValue("Model screening");
  fireEvent.click(screen.getByRole("button", {name:"Benefits and costs"}));
  const unit = screen.getAllByRole("combobox", {name:"Quantity unit"})[0];
  fireEvent.change(unit, {target:{value:"metric-ton"}});
  expect(unit).toHaveDisplayValue("Metric ton");
  expect(screen.getAllByRole("combobox", {name:"Category"})[1]).toHaveDisplayValue("Travel time");
  expect(screen.getAllByRole("textbox", {name:"Calculation and causal explanation"})[0])
    .toHaveValue("Counted. OpenPlan has no confirmed USDOT value for a fatal or injury crash, so it offers none.");
  const saved = JSON.parse(sessionStorage.getItem(key)!).document;
  expect(saved.evidence[0].status).toBe("model-screening");
  expect(saved.flows[0]).toMatchObject({unit:"metric-ton", category:"capital", rationale:doc.flows[0].rationale});
});
it("retains invalid year edits but rejects malformed nested shapes", () => {
  const doc = exampleBcaDocument(project);
  doc.endYear = 1900;
  expect(readBcaDraft(JSON.stringify({document:doc}),project).document?.flows).toEqual(doc.flows);
  expect(readBcaDraft(JSON.stringify({document:{...doc,flows:[{bad:true}]}}),project).unreadable).toBe(true);
});
it("does not overwrite unreadable storage and independently recovers a valid pending save", async () => {
  const doc = exampleBcaDocument(project);
  const raw = JSON.stringify({document:{bad:true},pending:{id,document:doc}});
  sessionStorage.setItem(key,raw);
  render(<BcaWorkbench {...props}/>);
  expect(screen.getByRole("button", {name:"Retry the save"})).toBeDisabled();
  expect(screen.getByLabelText("Analysis title")).toHaveValue(doc.title);
  await waitFor(() => expect(screen.getByRole("button", {name:"Download original and resume draft storage"})).toBeEnabled());
  expect(sessionStorage.getItem(key)).toBe(raw);
});
it("restores an exported retained request and retries its original identity and exact document", async () => {
  const doc = exampleBcaDocument(project);
  const request = {id,document:doc};
  const fetcher = vi.fn().mockResolvedValue({ok:true,json:async()=>({version:{id,created_by:user,created_at:"2026-10-06T00:00:00Z",document_json:doc}})});
  vi.stubGlobal("fetch",fetcher);
  render(<BcaWorkbench {...props}/>);
  fireEvent.change(screen.getByLabelText("Import analysis JSON file"), {target:{files:[{size:100,text:async()=>JSON.stringify(request)}]}});
  await waitFor(()=>expect(screen.getByRole("button", {name:"Retry the save"})).toBeEnabled());
  expect(screen.getByLabelText("Analysis title")).toBeDisabled();
  fireEvent.click(screen.getByRole("button", {name:"Retry the save"}));
  await waitFor(()=>expect(fetcher).toHaveBeenCalledOnce());
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual(request);
  // Midnight UTC on October 6 is the evening of the 5th on the workspace's clock, whatever the reader's.
  expect(await screen.findByText("Saved an immutable version, Oct 5, 2026, 6:00 PM MDT. Further edits create a new version.")).toBeVisible();
  await waitFor(()=>expect(screen.getByRole("button", {name:"Use the current project place"})).toBeEnabled());
  expect(screen.getByRole("button", {name:"Save a version"})).toBeDisabled();
});
it("loads legacy history without binding it and requires explicit review for a successor", async () => {
  const legacy = exampleBcaDocument(project), original = JSON.stringify(legacy);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    versions: [{ id, created_by: user, created_at: "2026-10-19T00:00:00Z", document_json: legacy,
      inputHash: "synthetic-hash", projectPlaceReview: { status: "unbound" } }], hasMore: false, projectPlace: props.projectPlace,
  }) }));
  render(<BcaWorkbench {...props}/>);
  fireEvent.click(screen.getByRole("button", { name: "Saved versions" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Load this version" })).toBeEnabled());
  expect(screen.getByText("Oct 18, 2026, 6:00 PM MDT")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Load this version" }));
  expect(screen.getByLabelText("Affected area and users (analyst narrative)")).toHaveValue(legacy.geography);
  expect(screen.getByRole("button", { name: "Save a version" })).toBeDisabled();
  expect(screen.getByText(/saved without a project place/)).toBeVisible();
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem(key)!).document).toEqual(legacy));
  fireEvent.click(screen.getByRole("button", { name: "Use the current project place" }));
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem(key)!).document.schemaVersion).toBe(2));
  expect(screen.getByLabelText("Affected area and users (analyst narrative)")).toHaveValue(legacy.geography);
  expect(screen.getByRole("button", { name: "Save a version" })).toBeEnabled();
  expect(JSON.stringify(legacy)).toBe(original);
});
it("releases a save whose id already belongs to another analysis, and names the box a document error is in", async () => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  sessionStorage.setItem(key, JSON.stringify({ document: doc, pending: { id, document: doc } }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Already used. Check Saved versions." }, { status: 409 })));
  render(<BcaWorkbench {...props}/>);
  fireEvent.click(screen.getByRole("button", { name: "Retry the save" }));
  expect(await screen.findByText("Already used. Check Saved versions.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save a version" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Analysis title"), { target: { value: "" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Analysis title: Enter a title.");
  expect(screen.getByRole("alert")).not.toHaveTextContent(/too small|expected/i);
});
const moved = {
  status: "drawn" as const, placeSetAt: "2026-10-19T01:02:03Z",
  place: { ...bcaProjectPlace().place, source: "drawn", bbox: { minLon: -120, minLat: 37, maxLon: -119, maxLat: 38 } },
};
it("shows stale retained place and malformed current place without enabling a new save", () => {
  const retained = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  sessionStorage.setItem(key, JSON.stringify({ document: retained, pending: null }));
  const view = render(<BcaWorkbench {...props} projectPlace={{ status: "available", snapshot: {
    ...bcaProjectPlace(), ...moved, projectUpdatedAt: "2026-10-19T01:02:03.123457+00:00",
  } }}/>);
  expect(screen.getByText("The project changed since its place was reviewed.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Save a version" })).toBeDisabled();
  expect(screen.getByLabelText("Affected area and users (analyst narrative)")).toHaveValue(retained.geography);
  view.unmount();
  render(<BcaWorkbench {...props} projectPlace={{ status: "invalid", message: "Malformed project context" }}/>);
  expect(screen.getByText(/The project's place could not be read. Malformed project context/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Use the current project place" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save a version" })).toBeDisabled();
});

it("points a reader who cannot save to the place without a leading review button", () => {
  sessionStorage.setItem(key, JSON.stringify({ document: exampleBcaDocument(project), pending: null }));
  const view = render(<BcaWorkbench {...props} canSave={false}/>);
  expect(screen.getByRole("button", { name: "Use the current project place" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Review the project place" })).toBeNull();
  view.unmount();
  render(<BcaWorkbench {...props}/>);
  expect(screen.getByRole("button", { name: "Review the project place" })).toBeVisible();
});
it.each(["saved", "moved", "moved during the retry", "lost reply", "second conflict"])("retries only a revision-only place conflict once: %s", async (outcome) => {
  const doc = reviewBcaProjectPlace(exampleBcaDocument(project), bcaProjectPlace());
  const snapshot = { ...bcaProjectPlace(), projectUpdatedAt: "2026-10-19T01:02:03.123457+00:00",
    ...(outcome === "moved" ? moved : {}) };
  sessionStorage.setItem(key, JSON.stringify({ document: doc, pending: { id, document: doc } }));
  const calls: Array<{ id: string; document: typeof doc }> = [];
  const retained: unknown[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body));
    calls.push(request);
    retained.push(JSON.parse(sessionStorage.getItem(key)!).pending);
    if (calls.length === 1 || (["second conflict", "moved during the retry"].includes(outcome) && calls.length === 2)) {
      const current = calls.length === 1 ? snapshot : { ...snapshot, projectUpdatedAt: "2026-10-19T01:02:04Z", ...(outcome === "second conflict" ? {} : moved) };
      return Response.json({ error: "Review place", projectPlace: { status: "available", snapshot: current } }, { status: 409 });
    }
    if (outcome === "lost reply") throw new Error("Offline");
    return Response.json({ version: { id: request.id, created_at: "2026-10-20T01:00:00Z", created_by: user, document_json: request.document } });
  });
  const placeMoved = outcome.startsWith("moved");
  render(<BcaWorkbench {...props}/>);
  fireEvent.click(screen.getByRole("button", { name: "Retry the save" }));
  const notice = await screen.findByText(outcome === "saved" ? /place is unchanged/i : placeMoved ? /nothing was saved/i : /request is kept/i);
  expect(notice.textContent).not.toMatch(/\.\./);
  expect(calls).toHaveLength(outcome === "moved" ? 1 : 2);
  if (placeMoved) {
    // One instruction: review, then save. The refused request cannot succeed, so nothing offers to retry it.
    expect(notice).toHaveTextContent("Nothing was saved, because the project's place changed. Review the place, then save.");
    expect(screen.queryByRole("button", { name: "Retry the save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review the project place" }));
    const use = screen.getByRole("button", { name: "Use the current project place" });
    expect(use).toHaveFocus();
    fireEvent.click(use);
    expect(screen.getByRole("button", { name: "Save a version" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Review the project place" })).toBeNull();
  }
  expect(retained).toEqual(calls);
  expect(calls[0]).toEqual({ id, document: doc });
  if (outcome !== "moved") {
    expect(calls[1].id).not.toBe(id);
    expect(calls[1].document).toEqual({ ...doc, projectPlace: snapshot });
  }
  // React flushes the draft-storage effect after rendering the confirmation.
  await waitFor(() => expect(JSON.parse(sessionStorage.getItem(key)!).pending).toEqual(outcome === "saved" || placeMoved ? null : calls.at(-1)));
});
