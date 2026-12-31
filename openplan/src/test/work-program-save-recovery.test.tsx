// @vitest-environment jsdom
import { randomUUID } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkProgramSources } from "@/components/programs/work-program/sources";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { ReimbursementPanel } from "@/components/programs/work-program/reimbursement-panel";
import { actualCommandSchema, managementCommandSchema, type ActualCommand } from "@/lib/programs/work-program/reporting";
import { reimbursementCommandSchema, type ReimbursementCommand, type ReimbursementClaim } from "@/lib/programs/work-program/reimbursement";
import { SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { HELD_SAVE } from "@/lib/http/recoverable-save";
import { fixture, packetFixture } from "./helpers/owp-reimbursement-fixture";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });
const programId = randomUUID(), userId = randomUUID();
const history = { claims: [], reports: [], events: [] };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const panel = (canWrite = true, owner: string = userId) => <ReportingPanel userId={owner} programId={programId} workspaceId="team" canWrite={canWrite}/>;
const retry = () => screen.getByRole("button", { name: "Retry" });

it.each([401, 403, 404, 409])("withdraws all private work on access loss, including a packet read already in flight (%i)", async status => {
  const { report, draft } = packetFixture();
  const key = `owp-decisions:team:${programId}:${userId}`;
  const copy = { requestId: randomUUID(), label: "Packet", packet: true, text: "Private allocation" };
  sessionStorage.setItem(key, JSON.stringify({ refused: [copy] }));
  const late = Promise.withResolvers<Response>();
  const packets = () => Response.json({ ...history, claims: [{ id: randomUUID(), version: 2, state: "draft", draft }] });
  let reads = 0, manager = true;
  const posts: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(String(init.body));
      return Response.json(status === 403 ? SIGNED_IN_AS_ANOTHER : { error: "Refused" }, { status });
    }
    if (url.endsWith("/reimbursement")) return ++reads === 2 ? late.promise : packets();
    return Response.json({ ...history, canManage: manager, staff: [], revisions: [report.snapshot.baseline], periods: [] });
  });
  const view = render(panel());
  const label = "Earlier financial draft";
  expect(await screen.findByLabelText(label)).toHaveValue(copy.text);
  type("Description", "Private entry");
  type("Packet title", "Private packet");
  click("Reload packet history");
  click("Save entry");
  await screen.findByText(status === 403 ? SIGNED_IN_AS_ANOTHER.error : "Refused");
  await act(async () => late.resolve(packets()));
  if (status === 409) {
    expect(screen.getByLabelText(label)).toHaveValue(copy.text);
    expect(screen.getByLabelText("Description")).toHaveValue("Private entry");
    return;
  }
  const withdrawn = () => {
    for (const field of [label, "Description", "Packet title", "Reconciliation source report"]) expect(screen.queryByLabelText(field)).toBeNull();
    expect(screen.queryByText("Discard this copy")).toBeNull();
    expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
  };
  withdrawn();
  fireEvent(window, new StorageEvent("storage", { key: "unrelated", newValue: "changed" }));
  withdrawn();
  manager = false;
  view.rerender(panel(true, randomUUID()));
  await screen.findByLabelText("Hours");
  expect(screen.queryByDisplayValue("Private entry")).toBeNull();
  expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
  expect(screen.queryByText("Discard this copy")).toBeNull();
  view.rerender(panel());
  await screen.findByLabelText("Hours");
  expect(screen.queryByLabelText(label)).toBeNull();
  manager = true;
  click("Reload entries");
  expect(await screen.findByLabelText(label)).toHaveValue(copy.text);
  expect(screen.getByLabelText("Packet title")).toHaveValue("Private packet");
  expect(screen.getByLabelText("Description")).toHaveValue("Private entry");
  expect(posts).toHaveLength(1);
});

async function reauthorize(section = "entries") {
  expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
  click("Reload " + section);
  await screen.findByRole("button", { name: "Retry" });
}

it.each(["reporting", "reimbursement"] as const)("binds %s saves and exact retries to the editor even after a failed read", async section => {
  const key = `owp-${section}-pending:${userId}:${programId}`;
  const requests: RequestInit[] = [];
  const data = { ...history, canManage: false, staff: [], revisions: [{ id: randomUUID(), revision: 1, content_json: { elements: [] } }] };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init);
    if (init.method === "POST") return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    return [1, 5].includes(requests.length) ? Response.json(data) : Response.json({ error: "History unavailable" }, { status: 503 });
  }));
  const form = (editor: string) => section === "reporting"
    ? <ReportingPanel userId={editor} programId={programId} workspaceId="team" canWrite/>
    : <ReimbursementPanel userId={editor} programId={programId} reports={[]}/>;
  const view = render(form(userId));
  fireEvent.click(await screen.findByRole("button", { name: section === "reporting" ? "Save entry" : "Save packet draft" }));
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
  const original = localStorage.getItem(key);
  expect(original).toBe(requests[1].body);
  view.rerender(form("someone-else"));
  await screen.findByText("History unavailable");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  view.rerender(form(userId));
  await screen.findByText("History unavailable");
  await reauthorize(section === "reporting" ? "entries" : "packet history");
  click("Retry");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
  expect(localStorage.getItem(key)).toBe(original);
  expect(requests.filter(r => r.method === "POST").map(r => r.body)).toEqual([original, original]);
  expect(requests.map(r => new Headers(r.headers).get("x-openplan-expected-user"))).toEqual([userId, userId, "someone-else", userId, userId, userId]);
});

it.each([true, false])("keeps the unsent packet after another tab's retry succeeds (history available %s)", async available => {
  const { draft } = packetFixture();
  const other = { kind: "save", claimId: randomUUID(), requestId: randomUUID(), expectedVersion: 0, draft };
  const key = `owp-reimbursement-pending:${userId}:${programId}`;
  const posts: typeof other[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      if (posts.length === 1) return Response.json({}, { status: 503 });
      return Response.json({ claimId: posts.at(-1)!.claimId, state: "draft", version: 1, reportId: null });
    }
    if (!posts.length) return Response.json(history);
    if (!available) throw new TypeError("Failed to fetch");
    return Response.json({ ...history, claims: [{ id: other.claimId, version: 1, state: "draft", draft }] });
  }));
  render(<ReimbursementPanel userId={userId} programId={programId} reports={[]}/>);
  const title = await screen.findByLabelText("Packet title");
  fireEvent.change(title, { target: { value: "Local Y" } });
  localStorage.setItem(key, JSON.stringify(other));
  click("Save packet draft");
  await screen.findByRole("button", { name: "Retry" });
  expect(posts).toHaveLength(0);
  click("Retry");
  await waitFor(() => expect(retry()).toBeEnabled());
  click("Retry");
  await waitFor(() => expect(title).toBeEnabled());
  expect(title).toHaveValue("Local Y");
  expect(screen.getByText(/earlier.*saved.*still unsaved/i)).toBeInTheDocument();
  expect(localStorage.getItem(key)).toBeNull();
  click("Save packet draft");
  await waitFor(() => expect(title).toBeEnabled());
  expect(posts).toHaveLength(3);
  expect(screen.getByText(/Packet status: Draft. Saved version 1/)).toBeInTheDocument();
  expect(posts.slice(0, 2)).toEqual([other, other]);
  expect(posts[2]).toMatchObject({ expectedVersion: 0, draft: { title: "Local Y" } });
  expect(posts[2].claimId).not.toBe(other.claimId);
});

it("keeps changed-account instructions and withdraws Retry when a late history read fails", async () => {
  const historyRead = Promise.withResolvers<Response>();
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => init.method === "POST"
    ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) : ++reads === 1 ? Response.json(history) : historyRead.promise));
  render(<ReimbursementPanel userId={userId} programId={programId} reports={[]}/>);
  await screen.findByLabelText("Packet title");
  click("Reload packet history");
  click("Save packet draft");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  await act(async () => historyRead.resolve(Response.json({ error: "History unavailable" }, { status: 503 })));
  expect(screen.getByText(SIGNED_IN_AS_ANOTHER.error)).toBeInTheDocument();
  expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
});

it.each([false, true])("keeps packet evidence with its own claim through a new save (retry %s)", async retryFirst => {
  const { draft, report } = packetFixture(), posts: ReimbursementCommand[] = [];
  const first: ReimbursementClaim = { id: randomUUID(), version: 3, state: "draft", draft, current_report_id: null };
  const claims = [first];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ ...history, claims });
    const command = reimbursementCommandSchema.parse(JSON.parse(String(init.body)));
    posts.push(command);
    if (retryFirst && posts.length === 1) return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    if (command.kind === "save") claims.push({ ...first, id: command.claimId, version: 1, draft: command.draft });
    return Response.json({ claimId: command.claimId, version: command.expectedVersion + 1, state: command.kind === "save" ? "draft" : "reviewed", reportId: null });
  });
  render(<ReimbursementPanel userId={userId} programId={programId} reports={[report]}/>);
  const label = "Review note, or the receipt from the funder";
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  type(label, "Receipt for X only");
  click("New reimbursement packet");
  type("Packet title", "New packet");
  type("Issued source report", report.id);
  type("Funding agreement and approved amount", draft.authorityEvidence);
  type("Forms the funder requires", draft.formEvidence);
  type("Eligible cost 1", "0");
  type("Eligibility evidence 1", "Ineligible");
  click("Save packet draft");
  if (retryFirst) {
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    await reauthorize("packet history");
    click("Retry");
  }
  await screen.findByText(/Saved version 1/);
  expect(screen.getByLabelText(label)).toHaveValue("");
  expect(screen.getByRole("button", { name: "Freeze packet for review" })).toBeDisabled();
  type(label, "Evidence for Y");
  click("Freeze packet for review");
  await screen.findByText(/Saved version 2/);
  expect(posts.slice(0, -1)).toEqual(retryFirst ? [posts[0], posts[0]] : [posts[0]]);
  expect(posts.at(-1)).toMatchObject({ kind: "review", claimId: claims[1].id, expectedVersion: 1, note: "Evidence for Y" });
  expect(screen.getByLabelText(label)).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: /Synthetic packet/ }));
  expect(screen.getByLabelText(label)).toHaveValue("Receipt for X only");
});

it.each(["New", "Original"])("keeps a later packet review edit (%s) when retry confirms the original", async later => {
  const { draft } = packetFixture();
  const claim = { id: randomUUID(), version: 1, state: "draft", draft };
  const posts: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({ ...history, claims: [claim] });
    posts.push(JSON.parse(String(init.body)));
    return posts.length === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 })
      : Response.json({ claimId: claim.id, version: 2, state: "reviewed", reportId: null });
  }));
  render(<ReimbursementPanel userId={userId} programId={programId} reports={[]}/>);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  let note = screen.getByLabelText("Review note, or the receipt from the funder");
  fireEvent.change(note, { target: { value: "Original" } });
  click("Freeze packet for review");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  await reauthorize("packet history");
  note = screen.getByLabelText("Review note, or the receipt from the funder");
  fireEvent.change(note, { target: { value: "" } });
  fireEvent.change(note, { target: { value: later } });
  click("Retry");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(posts).toEqual([expect.objectContaining({ note: "Original" }), posts[0]]);
  expect(note).toHaveValue(later);
});

it("keeps edits made while a period review and a rate are being saved", async () => {
  let receipt = Promise.withResolvers<Response>();
  periodEditor(() => receipt.promise);
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  for (const [label, save] of [["Review, return, issue or correction note", "Freeze report for review"], ["Where the rate comes from", "Save rate"]]) {
    const field = screen.getByLabelText(label);
    receipt = Promise.withResolvers<Response>();
    fireEvent.change(field, { target: { value: "Original" } });
    click(save);
    fireEvent.change(field, { target: { value: "New" } });
    await act(async () => receipt.resolve(Response.json({})));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled());
    expect.soft(field).toHaveValue("New");
  }
});

it("binds the repeated source attachment to the original editor", async () => {
  const posts: RequestInit[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json({});
    posts.push(init);
    return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
  }));
  render(<WorkProgramSources programId={programId} userId={userId} workspaceId="team" documents={[{ id: "doc", title: "Source" }]}
    canWrite sources={[]} onAttached={vi.fn()} onPropose={vi.fn()} onSelectVersion={vi.fn()}/>);
  type("PDF in Documents", "doc");
  click("Add document");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  click("Add document");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  expect(posts.map(r => new Headers(r.headers).get("x-openplan-expected-user"))).toEqual([userId, userId]);
  expect(posts[1].body).toBe(posts[0].body);
});

it.each([200, 401, 403, 404, 503])("keeps the typed entry distinct from a held reporting save after a %s refresh", async status => {
  const { command, snapshot } = fixture(), posts: unknown[] = [];
  const data = { canManage: false, staff: [], revisions: [snapshot.baseline] };
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method !== "POST" && ++reads === 2 && status !== 200) {
      return Response.json(status === 403 ? SIGNED_IN_AS_ANOTHER : { error: "Unavailable" }, { status });
    }
    if (init.method !== "POST") return Response.json(data);
    posts.push(JSON.parse(String(init.body)));
    return Response.json({});
  }));
  render(panel());
  const hours = await screen.findByLabelText("Hours");
  fireEvent.change(hours, { target: { value: "3" } });
  localStorage.setItem(`owp-reporting-pending:${userId}:${programId}`, JSON.stringify(command));
  click("Save entry");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  if ([401, 403, 404].includes(status)) {
    await screen.findByText(status === 403 ? SIGNED_IN_AS_ANOTHER.error : "Unavailable");
    expect(screen.queryByLabelText("Hours")).toBeNull();
    click("Reload entries");
  } else await screen.findByText(/earlier.*saved.*still unsaved/i);
  expect(posts).toEqual([command]);
  expect(await screen.findByLabelText("Hours")).toHaveValue("3");
  expect(screen.getByLabelText("Hours")).toBeEnabled();
  click("Save entry");
  await waitFor(() => expect(screen.getByLabelText("Hours")).toHaveValue(""));
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatchObject({ hours: "3", requestId: expect.any(String) });
  expect(posts[1]).not.toMatchObject({ requestId: command.requestId });
});

async function recoverAfterExternalRetry(view: ReturnType<typeof render>, late: PromiseWithResolvers<Response>, next?: ActualCommand) {
  view.rerender(panel(false));
  expect(screen.queryByLabelText("Hours")).toBeNull();
  const key = `owp-reporting-pending:${userId}:${programId}`;
  expect(localStorage.getItem(key)).not.toBeNull();
  const other = render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByText(/earlier.*saved.*still unsaved/i);
  expect(localStorage.getItem(key)).toBeNull();
  other.unmount();
  await act(async () => late.resolve(Response.json({}, { status: 503 })));
  if (next) localStorage.setItem(key, JSON.stringify(next));
  view.rerender(panel());
  expect(await screen.findByLabelText("Hours")).toBeDisabled();
}

it.each([
  "post", "history", "retry", "restored", "replacement", "external", "external before restore", "external after restore",
] as const)("retires both entry IDs across access loss during %s", async phase => {
  const { snapshot } = fixture(), posts: ActualCommand[] = [];
  const late = Promise.withResolvers<Response>(), delay = vi.fn(() => late.promise);
  const data = { ...history, canManage: phase === "history", staff: [], revisions: [snapshot.baseline], periods: [] };
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/reimbursement")) return Response.json(history);
    if (init.method === "POST") {
      posts.push(actualCommandSchema.parse(JSON.parse(String(init.body))));
      if (posts.length === 1) {
        if (phase === "retry") return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
        if (phase !== "history") return delay();
      }
      return Response.json({});
    }
    if (++reads === 2) {
      if (phase === "history") return delay();
      if (phase === "retry") return new Response(null, { status: 401 });
    }
    return Response.json(data);
  });
  const view = render(panel());
  function enter(hours: string) {
    for (const label of ["ID in your own books", "Where this comes from", "Description"]) type(label, "Synthetic " + hours);
    type("Hours", hours);
    click("Save entry");
  }
  await screen.findByLabelText("Hours");
  enter("4");
  await waitFor(() => expect(posts[0]?.hours).toBe("4"));
  const expected = [posts[0]];
  if (phase === "retry") {
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    click("Reload entries");
    await screen.findByText(/Reporting unavailable/);
    await reauthorize();
    click("Retry");
    await waitFor(() => expect(screen.getByLabelText("Hours")).toBeEnabled());
    expected.push(posts[0]);
  } else if (phase.startsWith("external")) {
    const next = fixture().command;
    await recoverAfterExternalRetry(view, late, phase === "external before restore" ? next : undefined);
    expected.push(posts[0]);
    if (phase === "external after restore") {
      localStorage.setItem(`owp-reporting-pending:${userId}:${programId}`, JSON.stringify(next));
      click("Retry");
      await screen.findByText(HELD_SAVE);
    }
    if (phase !== "external") {
      click("Retry");
      await screen.findByText(/earlier.*saved.*still unsaved/i);
      expected.push(next);
      expect(screen.getByLabelText("Hours")).toBeDisabled();
    }
    click("Retry");
    await waitFor(() => expect(screen.getByLabelText("Hours")).toBeEnabled());
    expected.push(posts[0]);
  } else {
    await waitFor(() => expect(delay).toHaveBeenCalledOnce());
    view.rerender(panel(false));
    expect(screen.queryByLabelText("Hours")).toBeNull();
    if (phase === "replacement" || phase === "restored") {
      view.rerender(panel());
      await screen.findByRole("button", { name: "Retry" });
    }
    if (phase === "replacement") {
      click("Retry");
      expected.push(posts[0]);
      await waitFor(() => expect(screen.getByLabelText("Hours")).toHaveValue(""));
      type("Hours", "3");
    }
    await act(async () => late.resolve(Response.json(data)));
    view.rerender(panel());
  }
  expect.soft(await screen.findByLabelText("Hours")).toHaveValue(phase === "replacement" ? "3" : "");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  enter("2");
  await waitFor(() => expect(posts.at(-1)?.hours).toBe("2"));
  expect(posts.slice(0, -1)).toEqual(expected);
  expect.soft(posts.at(-1)?.requestId).not.toBe(posts[0].requestId);
  expect(posts.at(-1)?.entryId).not.toBe(posts[0].entryId);
  await waitFor(() => expect(screen.getByLabelText("Hours")).toHaveValue(""));
});

it("withdraws entries even when an access refusal has no JSON and keeps a held packet separate across the reload", async () => {
  const { draft, report } = packetFixture();
  const other = { kind: "save", claimId: randomUUID(), requestId: randomUUID(), expectedVersion: 0, draft };
  const posts: unknown[] = [];
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ claimId: other.claimId, state: "draft", version: 1, reportId: null });
    }
    if (url.endsWith("/reimbursement")) return Response.json(history);
    if (++reads === 2) return new Response(null, { status: 401 });
    return Response.json({ ...history, canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [] });
  }));
  render(panel());
  fireEvent.change(await screen.findByLabelText("Packet title"), { target: { value: "Unsent packet" } });
  localStorage.setItem(`owp-reimbursement-pending:${userId}:${programId}`, JSON.stringify(other));
  click("Save packet draft");
  await screen.findByRole("button", { name: "Retry" });
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  expect(screen.queryByLabelText("Packet title")).toBeNull();
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByText(/earlier.*saved.*still unsaved/i);
  expect(posts).toEqual([other]);
  expect(screen.getByLabelText("Packet title")).toHaveValue("Unsent packet");
  expect(screen.queryByText(/Saved version 1/)).toBeNull();
});

it("withdraws private entries on access loss and restores drafts only to their owner and role", async () => {
  const { snapshot } = fixture();
  let manager = true;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/reimbursement")) return Response.json(history);
    return Response.json({ ...history, canManage: manager, staff: [], revisions: [snapshot.baseline], periods: [] });
  }));
  const view = render(panel());
  const fields = [["Hours", "3"], ["Reporting period name", "Private period"], ["Packet title", "Private packet"], ["Where the rate comes from", "Private rate"]];
  for (const [label, value] of fields) fireEvent.change(await screen.findByLabelText(label), { target: { value } });
  view.rerender(panel(false));
  for (const [label] of fields) expect(screen.queryByLabelText(label)).toBeNull();
  view.rerender(panel(true, "someone-else"));
  for (const [label] of fields) expect(await screen.findByLabelText(label)).toHaveValue("");
  manager = false;
  view.rerender(panel());
  expect(await screen.findByLabelText("Hours")).toHaveValue("");
  expect(screen.queryByLabelText("Packet title")).toBeNull();
  manager = true;
  click("Reload entries");
  await screen.findByLabelText("Packet title");
  for (const [label, value] of fields) expect(screen.getByLabelText(label)).toHaveValue(value);
  expect(localStorage.length).toBe(0);
});

it.each([[401, 200], [403, 503], [404, 200]])("keeps a versioned packet separate from an unseen retry after access %i and history %i", async (status, historyStatus) => {
  const { draft, report } = packetFixture();
  const selected = { id: randomUUID(), version: 3, state: "draft", draft };
  const other = { kind: "save", claimId: randomUUID(), requestId: randomUUID(), expectedVersion: 0, draft: { ...draft, title: "Earlier" } };
  const key = `owp-reimbursement-pending:${userId}:${programId}`;
  const posts: typeof other[] = [];
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      const command = JSON.parse(String(init.body));
      posts.push(command);
      return Response.json({ claimId: command.claimId, version: command.expectedVersion + 1, state: "draft", reportId: null });
    }
    if (url.endsWith("/reimbursement")) {
      if (posts.length && historyStatus === 503) return Response.json({ error: "Unavailable" }, { status: 503 });
      return Response.json({ ...history, claims: [selected, ...(posts.length ? [{ ...selected, id: other.claimId, version: 1, draft: other.draft }] : [])] });
    }
    if (++reads === 2) return Response.json({ error: "Unavailable" }, { status });
    return Response.json({ ...history, canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [] });
  });
  render(panel());
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  type("Packet title", "Unsent");
  localStorage.setItem(key, JSON.stringify(other));
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  expect(screen.queryByLabelText("Packet title")).toBeNull();
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getByLabelText("Packet title")).toBeEnabled());
  expect(posts).toEqual([other]);
  expect(localStorage.getItem(key)).toBeNull();
  expect.soft(screen.getByLabelText("Packet title")).toHaveValue("Unsent");
  click("Save packet draft");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ claimId: selected.id, expectedVersion: 3, draft: { title: "Unsent" } });
});

const actionLabel = "Review, return, issue or correction note";
it.each([
  ["period", 400, "  New review  "], ["packet", 400, "  New review  "],
  ["period", 200, ""], ["packet", 200, ""],
  ["period", 200, "  New review  "], ["packet", 200, "  Original  "],
] as const)("recovers only the unsaved %s note after remount and retry (%i, %s)", async (section, status, later) => {
  const { snapshot } = fixture(), { draft } = packetFixture();
  const period = { ...snapshot.period, state: "draft" }, claim = { id: randomUUID(), version: 1, state: "draft", draft };
  const packet = section === "packet", posts: string[] = [];
  const label = packet ? "Review note, or the receipt from the funder" : actionLabel;
  const open = async () => fireEvent.click(await screen.findByRole("button", { name: packet ? /^Synthetic packet/ : /^Synthetic August/ }));
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method !== "POST") return Response.json(url.endsWith("/reimbursement") ? { ...history, claims: [claim] }
      : { ...history, canManage: true, staff: [], revisions: [snapshot.baseline], periods: [period] });
    posts.push(String(init.body));
    if (posts.length === 1) return Response.json({}, { status: 503 });
    if (status === 200) Object.assign(packet ? claim : period, { version: 2, state: packet ? "reviewed" : "review" });
    return Response.json({ periodId: period.id, claimId: claim.id, version: 2, state: claim.state }, { status });
  });
  const view = render(panel());
  await open();
  type(label, "  Original  ");
  click(packet ? "Freeze packet for review" : "Freeze report for review");
  await screen.findByRole("button", { name: "Retry" });
  if (later) { type(label, ""); type(label, later); }
  view.unmount();
  // A different tab can settle the shared request before this tab reopens.
  if (!later) localStorage.removeItem(`owp-${packet ? "reimbursement" : "reporting"}-pending:${userId}:${programId}`);
  const reopened = render(panel());
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(JSON.parse(posts[0])).toMatchObject({ kind: "review", expectedVersion: 1, note: "  Original  " });
  reopened.unmount();
  render(panel());
  await open();
  expect(screen.getByLabelText(label)).toHaveValue(later);
  if (status === 400) {
    const earlier = screen.getByText(packet ? "Earlier note for “Freeze packet for review” · version 1" : "Earlier note for “Freeze report for review” · version 1");
    expect(earlier.parentElement!.querySelector("p")!.textContent).toBe("  Original  ");
  } else expect(screen.queryByText(/Earlier note for/)).toBeNull();
});

function periodEditor(post: (index: number) => Response | Promise<Response>, nextVersion = 6, state = "draft", offline = false) {
  const { snapshot } = fixture();
  const august = { ...snapshot.period, state };
  const september = { ...august, id: randomUUID(), name: "September", state: "draft", version: nextVersion };
  const posts: unknown[] = [];
  let deny = false, reauthorizing = false;
  const data = { ...history, canManage: true, staff: [], revisions: [snapshot.baseline], periods: [august, september] };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method !== "POST") {
      if (deny) { deny = false; return Response.json({}, { status: 403 }); }
      if (offline && posts.length && !reauthorizing) return Response.json({ error: "Offline" }, { status: 503 });
      return Response.json(url.endsWith("/reimbursement") ? history : data);
    }
    posts.push(JSON.parse(String(init.body)));
    const response = await post(posts.length);
    reauthorizing = response.status === 403;
    return response;
  });
  const view = render(panel());
  return { posts, august, september, view, denyRead: () => { deny = true; } };
}

it.each(["review", "returned"])("keeps a refused freeze separate from a newer %s version", async state => {
  const { august, posts, denyRead } = periodEditor(i => Response.json({}, { status: i === 1 ? 409 : 200 }));
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  type(actionLabel, "Internal review only");
  click("Freeze report for review");
  await waitFor(() => expect(screen.getByRole("button", { name: "Reload entries" })).toBeEnabled());
  expect(screen.getByLabelText(actionLabel)).toHaveValue("Internal review only");
  denyRead();
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  expect(screen.queryByDisplayValue("Internal review only")).toBeNull();
  Object.assign(august, { state, version: 2 });
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  const next = state === "review" ? "Issue reviewed report" : "Freeze report for review";
  expect(screen.getByRole("button", { name: next })).toBeDisabled();
  expect(screen.getByText("Internal review only")).toBeInTheDocument();
  type(actionLabel, "New decision");
  click(next);
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(managementCommandSchema.parse(posts[1])).toMatchObject({ expectedVersion: 2, note: "New decision" });
});

it("does not issue with a refused return note on the same version", async () => {
  periodEditor(() => Response.json({}, { status: 409 }), 6, "review");
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  type(actionLabel, "Missing evidence");
  click("Return for changes");
  await waitFor(() => expect(screen.getByRole("button", { name: "Return for changes" })).toBeEnabled());
  expect(screen.getByRole("button", { name: "Issue reviewed report" })).toBeDisabled();
  type(actionLabel, "Authorized to issue");
  expect(screen.getByRole("button", { name: "Issue reviewed report" })).toBeEnabled();
});

it.each([
  [200, ""], [200, "52"], [200, "45"], [422, ""],
] as const)("restores only unsaved rate edits after denial, remount and retry (%i, later edit %s)", async (status, later) => {
  const { snapshot } = fixture(), staffId = randomUUID(), posts: string[] = [];
  let deny = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/reimbursement")) return Response.json(history);
    if (init.method === "POST") {
      posts.push(String(init.body));
      return Response.json({}, { status: posts.length === 1 ? 503 : status });
    }
    return deny ? Response.json({}, { status: 403 }) : Response.json({ ...history, canManage: true,
      staff: [{ id: staffId, name: "Synthetic staff" }], revisions: [snapshot.baseline], periods: [] });
  });
  const view = render(panel());
  const cost = "Hourly cost, not billing rate";
  const rates = await screen.findByText("Cost rates, private");
  fireEvent.click(rates);
  fireEvent.change(within(rates.parentElement!).getByLabelText("Staff"), { target: { value: staffId } });
  type("From", "2026-08-01");
  type("To", "2026-08-31");
  type(cost, "45");
  type("Where the rate comes from", "Payroll");
  click("Save rate");
  await screen.findByRole("button", { name: "Retry" });
  if (later) { type(cost, ""); type(cost, later); }
  deny = true;
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  expect(screen.queryByLabelText(cost)).toBeNull();
  view.unmount();
  const original = managementCommandSchema.parse(JSON.parse(posts[0]));
  expect(original).toMatchObject({ kind: "rate", hourlyCost: "45" });
  const other = later === "52" ? JSON.stringify({ ...original, requestId: randomUUID(), rateId: randomUUID(), hourlyCost: "61" }) : null;
  if (other) localStorage.setItem(`owp-reporting-pending:${userId}:${programId}`, other);
  const reopened = render(panel());
  await screen.findByText(/Reporting unavailable/);
  expect(screen.queryByDisplayValue("Payroll")).toBeNull();
  deny = false;
  reopened.rerender(panel(true, "another manager"));
  expect(await screen.findByLabelText(cost)).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  reopened.rerender(panel());
  expect(await screen.findByLabelText(cost)).toHaveValue(later || "45");
  if (other) {
    click("Retry");
    await screen.findByText(/earlier.*saved.*still unsaved/i);
    expect(screen.getByLabelText(cost)).toHaveValue(later);
  }
  click("Retry");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(posts).toEqual(other ? [posts[0], other, posts[0]] : [posts[0], posts[0]]);
  const remaining = later || (status === 422 ? "45" : "");
  expect(screen.getByLabelText(cost)).toHaveValue(remaining);
  expect(screen.getByLabelText("Where the rate comes from")).toHaveValue(remaining ? "Payroll" : "");
  reopened.unmount();
  render(panel());
  expect(await screen.findByLabelText(cost)).toHaveValue(remaining);
});

it("keeps a refused packet return out of submission and later versions", async () => {
  const { draft, report } = packetFixture();
  const claim = { id: randomUUID(), version: 2, state: "reviewed", draft };
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => init.method === "POST"
    ? Response.json({}, { status: 409 }) : Response.json({ ...history, claims: [claim] }));
  render(<ReimbursementPanel userId={userId} programId={programId} reports={[report]}/>);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  const label = "Review note, or the receipt from the funder";
  type(label, "Needs changes");
  click("Record return for correction");
  await waitFor(() => expect(screen.getByRole("button", { name: "Record return for correction" })).toBeEnabled());
  expect(screen.getByRole("button", { name: "Record that it was sent" })).toBeDisabled();
  Object.assign(claim, { state: "submitted", version: 3 });
  click("Reload packet history");
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet.*Submitted/ }));
  expect(screen.getByLabelText(label)).toHaveValue("");
  expect(screen.getByText("Needs changes")).toBeInTheDocument();
});

it.each([
  ["Save reporting period", "draft", "draft", "Freeze report for review", 1],
  ["Freeze report for review", "draft", "review", "Issue reviewed report", 6],
  ["Issue reviewed report", "review", "issued", "Start corrected version", 6],
  ["Return for changes", "review", "returned", "Freeze report for review", 6],
  ["Start corrected version", "issued", "correcting", "Freeze report for review", 6],
] as const)("settles August independently of September during %s", async (button, state, next, following, version) => {
  const receipt = Promise.withResolvers<Response>();
  const { posts, august, september } = periodEditor(index => index === 1 ? receipt.promise : Response.json({}), version, state);
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  type(actionLabel, "August note");
  click(button);
  await waitFor(() => expect(posts).toHaveLength(1));
  click("September · Draft");
  expect(screen.getByLabelText(actionLabel)).toHaveValue("");
  type(actionLabel, "September note");
  Object.assign(august, { version: 2, state: next });
  await act(async () => receipt.resolve(Response.json({ periodId: august.id, version: 2 })));
  expect(screen.getByLabelText("Reporting period name")).toHaveValue("September");
  expect(screen.queryByRole("button", { name: "Issue reviewed report" })).toBeNull();
  expect(screen.getByLabelText(actionLabel)).toHaveValue("September note");
  click("Freeze report for review");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ kind: "review", periodId: september.id, expectedVersion: version, note: "September note" });
  fireEvent.click(screen.getByRole("button", { name: /^Synthetic August/ }));
  if (button === "Save reporting period") {
    expect(screen.getByLabelText(actionLabel)).toHaveValue("August note");
  } else {
    expect(posts[0]).toMatchObject({ periodId: august.id, note: "August note" });
    expect(screen.getByLabelText(actionLabel)).toHaveValue("");
    expect(screen.getByRole("button", { name: following })).toBeDisabled();
  }
});

it("keeps the newer version selected while an earlier review waits for retry", async () => {
  const { posts, august } = periodEditor(index => index === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 })
    : Response.json({ periodId: august.id, version: 2 }));
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  type(actionLabel, "Original note");
  click("Freeze report for review");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  Object.assign(august, { version: 3, state: "returned" });
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Returned for changes" }));
  type(actionLabel, "New review");
  Object.assign(august, { version: 2, state: "review" });
  click("Retry");
  await waitFor(() => expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled());
  expect(posts).toHaveLength(2);
  expect(screen.getByLabelText(actionLabel)).toHaveValue("New review");
  expect(screen.getByRole("button", { name: "Freeze report for review" })).toBeEnabled();
});

it.each([
  ["stay", 2], ["stay", 4], ["switch back", 2], ["switch back", 4], ["switch back offline", 2],
] as const)("uses the selected period at retry completion (%s, version %i)", async (selection, version) => {
  const receipt = Promise.withResolvers<Response>();
  const { posts, august } = periodEditor(index => index === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 })
    : index === 2 ? receipt.promise : Response.json({}), 6, "draft", selection === "switch back offline");
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  type(actionLabel, "Freeze");
  click("Freeze report for review");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  await reauthorize();
  type(actionLabel, "Later note");
  if (selection !== "stay") click("September · Draft");
  click("Retry");
  await waitFor(() => expect(posts).toHaveLength(2));
  if (selection !== "stay") click("Synthetic August · Draft");
  Object.assign(august, { version, state: "review" });
  await act(async () => receipt.resolve(Response.json({ periodId: august.id, version: 2 })));
  if (selection === "switch back offline") await screen.findByText(/entries could not be refreshed/);
  else await screen.findByRole("button", { name: "Synthetic August · In review" });
  expect(posts).toEqual([expect.objectContaining({ expectedVersion: 1, note: "Freeze" }), posts[0]]);
  expect(screen.getByLabelText(actionLabel)).toHaveValue("Later note");
  expect(screen.queryByRole("button", { name: "Freeze report for review" })).toBeNull();
  click("Issue reviewed report");
  await waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[2]).toMatchObject({ kind: "issue", periodId: august.id, expectedVersion: version, note: "Later note" });
});

it.each(["", "Later evidence"])("settles an external freeze after access returns and keeps only later evidence (%s)", async later => {
  const late = Promise.withResolvers<Response>();
  const { view, posts, august } = periodEditor(index => {
    if (index === 1) return late.promise;
    Object.assign(august, { state: "review", version: 2 });
    return Response.json({ periodId: august.id, version: 2 });
  });
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  type(actionLabel, "Internal review only");
  click("Freeze report for review");
  await waitFor(() => expect(posts).toHaveLength(1));
  if (later) type(actionLabel, later);
  await recoverAfterExternalRetry(view, late);
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · In review" }));
  expect(screen.getByRole("button", { name: "Issue reviewed report" })).toBeDisabled();
  click("Retry");
  await waitFor(() => expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled());
  expect(posts).toEqual([expect.objectContaining({ kind: "review", note: "Internal review only" }), posts[0], posts[0]]);
  expect(screen.getByLabelText(actionLabel)).toHaveValue(later);
  if (!later) {
    expect(screen.getByRole("button", { name: "Issue reviewed report" })).toBeDisabled();
    type(actionLabel, "Approved for issue");
  }
  click("Issue reviewed report");
  await waitFor(() => expect(posts).toHaveLength(4));
  expect(managementCommandSchema.parse(posts[3])).toMatchObject({ kind: "issue", periodId: august.id, expectedVersion: 2, note: later || "Approved for issue" });
});

function packetEditor(read: (index: number) => Response | Promise<Response>, retryFirst = false, firstPost?: Promise<Response>) {
  const { draft, report } = packetFixture();
  const first = { id: randomUUID(), version: 3, state: "draft", draft };
  const second = { ...first, id: randomUUID(), version: 6, draft: { ...draft, title: "Second private packet" } };
  const packets = () => Response.json({ ...history, claims: [first, second] });
  const posts: unknown[] = [];
  let deny = false, reads = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      if (firstPost && posts.length === 1) return firstPost;
      if (retryFirst && posts.length === 1) return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
      first.version = 4;
      return Response.json({ claimId: first.id, state: "draft", version: 4, reportId: null });
    }
    if (url.endsWith("/reimbursement")) {
      if (retryFirst && posts.length === 1) return packets();
      return ++reads === 1 ? packets() : read(reads);
    }
    if (deny) { deny = false; return new Response(null, { status: 401 }); }
    return Response.json({ ...history, canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [] });
  });
  render(panel());
  return { first, second, packets, posts, denyEntries: () => { deny = true; } };
}

it.each([false, true])("ignores a packet refresh from a replaced editor (retry %s)", async retryFirst => {
  const late = Promise.withResolvers<Response>(), started = vi.fn();
  const { packets, posts, second, denyEntries } = packetEditor(index => {
    if (index !== 2) return packets();
    started();
    return late.promise;
  }, retryFirst);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  click("Save packet draft");
  if (retryFirst) {
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    await reauthorize();
    click("Retry");
  }
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  denyEntries();
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: /Second private packet/ }));
  type("Packet title", "Later draft");
  await act(async () => late.resolve(packets()));
  expect(screen.getByLabelText("Packet title")).toHaveValue("Later draft");
  click("Save packet draft");
  await waitFor(() => expect(posts.at(-1)).toMatchObject({ claimId: second.id, expectedVersion: 6, draft: { title: "Later draft" } }));
});

it.each([401, 403, 404])("withdraws packet records on %i until a newer authorized read, preserving edits", async status => {
  const late = Promise.withResolvers<Response>();
  const { packets } = packetEditor(index => {
    if (index === 2) return status === 403
      ? Object.assign(packets(), { json: async () => (await late.promise).json() })
      : late.promise;
    if (index === 3) return status === 403 ? Response.json(SIGNED_IN_AS_ANOTHER, { status }) : new Response(null, { status });
    if (index === 4) return Response.json({ error: "Offline" }, { status: 503 });
    return packets();
  });
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  type("Packet title", "Local changes");
  click("Reload packet history");
  await act(async () => { click("Reload packet history"); });
  const hidden = () => {
    expect(screen.queryByText(/Second private packet/)).toBeNull();
    expect(screen.queryByText(/Synthetic packet/)).toBeNull();
    expect(screen.queryByLabelText("Packet title")).toBeNull();
  };
  hidden();
  await act(async () => late.resolve(packets()));
  hidden();
  click("Reload entries");
  await screen.findByText("Offline");
  hidden();
  click("Reload packet history");
  await screen.findByText(/Second private packet/);
  expect(screen.getByLabelText("Packet title")).toHaveValue("Local changes");
});

it("ignores a superseded packet denial after a newer authorized read", async () => {
  const late = Promise.withResolvers<Response>();
  const { packets } = packetEditor(index => index === 2 ? late.promise : packets());
  await screen.findByLabelText("Packet title");
  type("Packet title", "Owner edit");
  click("Reload packet history");
  await act(async () => { click("Reload packet history"); });
  await act(async () => late.resolve(new Response(null, { status: 403 })));
  expect(screen.getByLabelText("Packet title")).toHaveValue("Owner edit");
});

it("does not roll a confirmed packet back to an older history version", async () => {
  const { first, posts } = packetEditor(() => Response.json({ ...history, claims: [{ ...first, version: 3 }] }));
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  click("Save packet draft");
  await screen.findByText("Saved.");
  click("Save packet draft");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ claimId: first.id, expectedVersion: 4 });
});

it("requires period edits to be saved before review and retains the review note through save and retry", async () => {
  const { posts, august } = periodEditor(index => {
    if (index === 2) return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    Object.assign(august, { note: "Add a receipt", version: index === 1 ? 2 : 3, state: index === 1 ? "draft" : "review" });
    return Response.json({ periodId: august.id, version: august.version });
  });
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  type(actionLabel, "Ready");
  const freeze = screen.getByRole("button", { name: "Freeze report for review" });
  expect(freeze).toBeEnabled();
  for (const label of ["Period notes", "Outstanding work 1", "Reporting period name"]) {
    const field = screen.getByLabelText(label) as HTMLInputElement;
    const original = field.value;
    fireEvent.change(field, { target: { value: "Changed" } });
    expect(freeze).toBeDisabled();
    fireEvent.change(field, { target: { value: original } });
    expect(freeze).toBeEnabled();
  }
  fireEvent.change(screen.getByLabelText(/Entries saved through/), { target: { value: "2026-08-30T11:30" } });
  expect(freeze).toBeDisabled();
  click("Synthetic August · Draft");
  type("Period notes", "Add a receipt");
  fireEvent.click(freeze);
  expect(posts).toHaveLength(0);
  click("Save reporting period");
  await waitFor(() => expect(freeze).toBeEnabled());
  expect(posts[0]).toMatchObject({ kind: "period", note: "Add a receipt", expectedVersion: 1 });
  fireEvent.click(freeze);
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  await reauthorize();
  click("Retry");
  await screen.findByRole("button", { name: "Issue reviewed report" });
  expect(posts[1]).toMatchObject({ kind: "review", expectedVersion: 2, note: "Ready" });
  expect(posts[2]).toEqual(posts[1]);
  expect(screen.getByLabelText("Period notes")).toHaveValue("Add a receipt");
});

it.each(["return", "correct"] as const)("keeps the recorded %s note and latest version in the next period edit", async kind => {
  const { posts, august } = periodEditor(() => {
    Object.assign(august, { note: "Recorded instructions", state: kind === "return" ? "returned" : "correcting", version: 4 });
    return Response.json({ periodId: august.id, version: 2 });
  }, 6, kind === "return" ? "review" : "issued");
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  type(actionLabel, "Fix missing expense");
  click(kind === "return" ? "Return for changes" : "Start corrected version");
  await waitFor(() => expect(screen.getByLabelText("Reporting period name")).toBeEnabled());
  type("Reporting period name", "Renamed");
  click("Save reporting period");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ kind: "period", note: "Recorded instructions", expectedVersion: 4 });
});

it("uses the confirmed return note if the following read fails", async () => {
  const { posts } = periodEditor(() => Response.json({ version: 2 }), 6, "review", true);
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  type(actionLabel, "Fix missing expense");
  click("Return for changes");
  await screen.findByText(/entries could not be refreshed/);
  click("Save reporting period");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ kind: "period", note: "Fix missing expense", expectedVersion: 2 });
});

it("does not restore a withdrawn claim when a new authorized list omits it", async () => {
  const { first, packets } = packetEditor(index => {
    if (index === 2) return new Response(null, { status: 401 });
    if (index === 3) return Response.json(history);
    return packets();
  });
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  type("Packet title", "Unsent edits");
  click("Reload packet history");
  await waitFor(() => expect(screen.queryByLabelText("Packet title")).toBeNull());
  await act(async () => { click("Reload entries"); });
  expect(screen.queryByDisplayValue("Unsent edits")).toBeNull();
  expect(screen.queryByDisplayValue(first.draft.authorityEvidence)).toBeNull();
  click("Reload packet history");
  await screen.findByText(/Second private packet/);
  expect(screen.getByLabelText("Packet title")).toHaveValue("Unsent edits");
});

it("keeps the confirmed period transition across re-entry while its history is delayed", async () => {
  const { snapshot } = fixture();
  const august = { ...snapshot.period, state: "review" };
  const data = { ...history, canManage: true, staff: [], revisions: [snapshot.baseline], periods: [august] };
  const late = Promise.withResolvers<Response>(), started = vi.fn();
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/reimbursement")) return Response.json(history);
    if (init.method === "POST") {
      Object.assign(august, { version: 2, state: "returned", note: "Fix missing expense" });
      return Response.json({ periodId: august.id, version: 2 });
    }
    if (++reads === 2) { started(); return late.promise; }
    return Response.json(data);
  });
  const view = render(panel());
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  type(actionLabel, "Fix missing expense");
  click("Return for changes");
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  view.rerender(panel(false));
  view.rerender(panel());
  expect(await screen.findByLabelText("Period notes")).toHaveValue("Fix missing expense");
  type("Period notes", "New edits");
  await act(async () => late.resolve(Response.json(data)));
  expect(screen.getByLabelText("Period notes")).toHaveValue("New edits");
});

it("discards an old receipt after the replacement editor retried and moved on", async () => {
  const late = Promise.withResolvers<Response>();
  const read = vi.fn((): Response => packets());
  const { first, packets, posts, denyEntries } = packetEditor(read, false, late.promise);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  click("Save packet draft");
  await waitFor(() => expect(posts).toHaveLength(1));
  denyEntries();
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /Second private packet/ })).toBeEnabled());
  expect(posts[1]).toEqual(posts[0]);
  fireEvent.click(screen.getByRole("button", { name: /Second private packet/ }));
  type("Packet title", "New edits");
  await act(async () => late.resolve(Response.json({ claimId: first.id, state: "draft", version: 4, reportId: null })));
  expect(screen.getByLabelText("Packet title")).toHaveValue("New edits");
  expect(read).toHaveBeenCalledTimes(2);
});

it.each([false, true])("keeps the submitted fields when the same period reopens before a failed refresh (retry %s)", async retryFirst => {
  const receipt = Promise.withResolvers<Response>();
  const { posts } = periodEditor(index => retryFirst && index === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) : receipt.promise, 6, "draft", true);
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  type("Period notes", "Submitted fields");
  click("Save reporting period");
  await waitFor(() => expect(posts).toHaveLength(1));
  if (retryFirst) { await screen.findByText(SIGNED_IN_AS_ANOTHER.error); await reauthorize(); }
  click("Synthetic August · Draft");
  if (retryFirst) click("Retry");
  await act(async () => receipt.resolve(Response.json({ version: 2 })));
  await screen.findByText(/entries could not be refreshed/);
  expect(screen.getByLabelText("Period notes")).toHaveValue("Submitted fields");
  click("Save reporting period");
  await waitFor(() => expect(posts.at(-1)).toMatchObject({ expectedVersion: 2, note: "Submitted fields" }));
});

it.each(["entry", "period", "packet", "rate"])("keeps the exact refused %s for copying after reload", async section => {
  const { report, actual, draft } = packetFixture();
  draft.reportId = report.id;
  const period = { ...report.snapshot.period, version: 2, state: "draft" };
  const claim = { id: randomUUID(), version: 2, state: "draft", draft };
  const posts: string[] = [];
  let canManage = true, offline = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(String(init.body));
      return Response.json({}, { status: posts.length === 1 ? 503 : section === "rate" ? 400 : 409 });
    }
    if (offline && url.endsWith("/reimbursement")) return Response.json({ error: "Packet history offline" }, { status: 503 });
    return Response.json(url.endsWith("/reimbursement") ? { ...history, claims: [claim] } : {
      ...history, canManage, staff: [{ id: actual.staff_id, name: "Planner" }],
      revisions: [report.snapshot.baseline], periods: [period], reports: [report],
    });
  });
  const tab = sessionStorage, evidence = "  Private supporting record  ";
  const first = render(panel());
  await screen.findByLabelText("Hours");
  if (section === "packet") {
    fireEvent.click(await screen.findByRole("button", { name: /^Synthetic packet/ }));
    type("Share amount 1.1", "9.60"); type("Share amount 1.2", "2.75"); type("Share evidence 1.1", evidence);
    click("Save packet draft");
  } else if (section === "period") {
    fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
    type("Remaining cost 1", "86.60"); type("Period notes", evidence);
    click("Save reporting period");
  } else if (section === "entry") {
    type("ID in your own books", "Test"); type("Description", "Labor"); type("Hours", "2");
    type("Amount", "86.60"); type("Where this comes from", evidence);
    click("Save entry");
  } else {
    type("From", "2026-01-01"); type("To", "2025-03-31");
    type("Hourly cost, not billing rate", "86.60"); type("Where the rate comes from", "Earlier");
    vi.stubGlobal("sessionStorage", { getItem: tab.getItem.bind(tab), removeItem: tab.removeItem.bind(tab), setItem() { throw new DOMException("Full"); } });
    type("Where the rate comes from", evidence);
    click("Save rate");
  }
  await screen.findByRole("button", { name: "Retry" });
  expect(posts[0]).toContain(evidence);
  expect(posts[0]).toContain(section === "packet" ? "9.60" : "86.60");
  if (section === "packet") expect(posts[0]).toContain("2.75");
  first.unmount();
  // Another tab can settle the shared slot. A full tab has only that slot.
  if (section !== "rate") localStorage.removeItem(`owp-${section === "packet" ? "reimbursement" : "reporting"}-pending:${userId}:${programId}`);
  period.version++; claim.version++;
  const second = render(panel());
  await screen.findByLabelText("Hours");
  if (section === "rate") type("Where the rate comes from", "Later edit");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await screen.findByText(/retry was refused/i);
  const label = "Earlier financial draft";
  const copy = () => expect(JSON.parse(screen.getByLabelText<HTMLTextAreaElement>(label).value)).toEqual(JSON.parse(posts[0]));
  copy();
  expect(screen.getByLabelText(label)).toHaveAttribute("readonly");
  if (section === "rate") {
    expect(screen.getByLabelText("Where the rate comes from")).toHaveValue("Later edit");
    expect(screen.getByText(/could not update the review notes/)).toBeInTheDocument();
    vi.stubGlobal("sessionStorage", tab);
    fireEvent.click(screen.getByRole("button", { name: /^Synthetic August/ }));
    type(actionLabel, "New note");
  }
  second.unmount();
  canManage = false;
  const third = render(panel());
  await screen.findByLabelText("Hours");
  expect(screen.queryByLabelText(label)).toBeNull();
  canManage = true;
  third.rerender(panel(true, "other user"));
  await screen.findByLabelText("Packet title");
  expect(screen.queryByLabelText(label)).toBeNull();
  offline = section === "packet";
  third.rerender(panel());
  if (offline) {
    await screen.findByText(/Packet history offline/);
    expect(screen.queryByLabelText(label)).toBeNull();
    offline = false;
    click("Reload packet history");
  }
  await screen.findByLabelText(label);
  copy();
  fireEvent.click(screen.getByText("Discard this copy"));
  expect(screen.queryByLabelText(label)).toBeNull();
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
});

it.each(["member", "full tab", "incomplete", "demoted manager"])("shows refused staff time only to its active author (%s)", async mode => {
  const { snapshot } = fixture(), posts: string[] = [];
  const staff = { id: randomUUID(), user_id: userId, active: true, name: "Planner" };
  let canManage = mode === "demoted manager", canWrite = true, offline = false;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (offline) return Response.json({}, { status: 503 });
    if (init.method !== "POST") return Response.json(url.endsWith("/reimbursement") ? history :
      { ...history, canManage, canWrite, staff: [staff], revisions: [snapshot.baseline], periods: [], ownTime: [] });
    posts.push(String(init.body));
    const status = [503, mode === "incomplete" ? 400 : 409, 403][posts.length - 1];
    return Response.json({}, { status });
  });
  const tab = sessionStorage, first = render(panel());
  await screen.findByLabelText("Hours");
  type("ID in your own books", "Field visit");
  if (mode !== "incomplete") type("Description", "Counts");
  type("Hours", "2.75");
  type("Where this comes from", "  Original time log  ");
  fireEvent.change(within(document.getElementById("actual-work")!).getByLabelText("Staff"), { target: { value: staff.id } });
  if (canManage) type("Cost", "unvalued");
  if (mode === "full tab") vi.stubGlobal("sessionStorage", {
    getItem: tab.getItem.bind(tab), removeItem: tab.removeItem.bind(tab), setItem() { throw new DOMException("Full"); },
  });
  click("Save entry");
  await screen.findByRole("button", { name: "Retry" });
  first.unmount();
  vi.stubGlobal("sessionStorage", tab);
  canManage = false;
  if (mode === "member" || mode === "incomplete") localStorage.clear(); // Only the original tab still holds this submission.
  const second = render(panel()), label = "Earlier financial draft";
  await screen.findByLabelText("Hours");
  click("Retry");
  await screen.findByText(/retry was refused/i);
  expect(posts).toEqual([posts[0], posts[0]]);
  const original = JSON.parse(posts[0]);
  expect(original).toMatchObject({ staffId: staff.id, basis: "unvalued", hours: "2.75", amount: null });
  if (mode === "demoted manager") {
    expect(screen.queryByLabelText(label)).toBeNull();
    canManage = true;
    click("Reload entries");
  }
  expect(JSON.parse((await screen.findByLabelText<HTMLTextAreaElement>(label)).value)).toEqual(original);
  second.unmount();
  render(panel());
  expect(screen.queryByLabelText(label)).toBeNull();
  await screen.findByLabelText(label);
  if (mode === "member") {
    offline = true;
    click("Reload entries");
    await waitFor(() => expect(screen.getByText("Reload entries")).toBeEnabled());
    expect(screen.queryByLabelText(label)).toBeNull();
    offline = false;
    click("Reload entries");
    await screen.findByLabelText(label);
    click("Save entry");
    await waitFor(() => expect(screen.queryByLabelText("Hours")).toBeNull());
    expect(screen.queryByLabelText(label)).toBeNull();
  }
  canManage = false;
  for (const [active, linked, write] of [[false, true, true], [true, false, true], [true, true, false]]) {
    staff.active = active; staff.user_id = linked ? userId : randomUUID(); canWrite = write;
    click("Reload entries");
    await waitFor(() => expect(screen.getByText("Reload entries")).toBeEnabled());
    expect(screen.queryByLabelText(label)).toBeNull();
  }
});
