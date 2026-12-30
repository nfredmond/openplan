// @vitest-environment jsdom
import { randomUUID } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WorkProgramSources } from "@/components/programs/work-program/sources";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { ReimbursementPanel } from "@/components/programs/work-program/reimbursement-panel";
import { SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { fixture, packetFixture } from "./helpers/owp-reimbursement-fixture";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });
const programId = randomUUID(), userId = randomUUID();
const history = { claims: [], reports: [], events: [] };
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const retry = () => screen.getByRole("button", { name: "Retry" });

it.each(["reporting", "reimbursement"] as const)("binds %s saves and exact retries to the editor even after a failed read", async section => {
  const key = `owp-${section}-pending:${userId}:${programId}`;
  const requests: RequestInit[] = [];
  const data = { ...history, canManage: false, staff: [], revisions: [{ id: randomUUID(), revision: 1, content_json: { elements: [] } }] };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    requests.push(init);
    if (init.method === "POST") return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    return requests.length === 1 ? Response.json(data) : Response.json({ error: "History unavailable" }, { status: 503 });
  }));
  const form = (editor: string) => section === "reporting"
    ? <ReportingPanel userId={editor} programId={programId} workspaceId="team" canWrite/>
    : <ReimbursementPanel userId={editor} programId={programId} reports={[]}/>;
  const view = render(form(userId));
  fireEvent.click(await screen.findByRole("button", { name: section === "reporting" ? "Save entry" : "Save packet draft" }));
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  expect(retry()).toBeEnabled();
  const original = localStorage.getItem(key);
  expect(original).toBe(requests[1].body);
  view.rerender(form("someone-else"));
  await screen.findByText("History unavailable");
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  view.rerender(form(userId));
  await waitFor(() => expect(retry()).toBeEnabled());
  click("Retry");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  expect(retry()).toBeEnabled();
  expect(localStorage.getItem(key)).toBe(original);
  expect(requests.filter(r => r.method === "POST").map(r => r.body)).toEqual([original, original]);
  expect(requests.map(r => new Headers(r.headers).get("x-openplan-expected-user"))).toEqual([userId, userId, "someone-else", userId, userId]);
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
  const title = screen.getByLabelText("Packet title");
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

it("keeps changed-account instructions by Retry when a late history read fails", async () => {
  const historyRead = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => init.method === "POST"
    ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) : historyRead.promise));
  render(<ReimbursementPanel userId={userId} programId={programId} reports={[]}/>);
  click("Save packet draft");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  await act(async () => historyRead.resolve(Response.json({ error: "History unavailable" }, { status: 503 })));
  expect(screen.getByText(SIGNED_IN_AS_ANOTHER.error)).toBeInTheDocument();
  expect(retry()).toBeEnabled();
});

it("keeps the new packet review note when retry confirms the original", async () => {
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
  const note = screen.getByLabelText("Review note, or the receipt from the funder");
  fireEvent.change(note, { target: { value: "Original" } });
  click("Freeze packet for review");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  fireEvent.change(note, { target: { value: "New" } });
  click("Retry");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(posts).toEqual([expect.objectContaining({ note: "Original" }), posts[0]]);
  expect(note).toHaveValue("New");
});

it("keeps edits made while a period review and a rate are being saved", async () => {
  const { snapshot } = fixture();
  const data = { ...history, canManage: true, staff: [], revisions: [snapshot.baseline], periods: [{ ...snapshot.period, state: "draft" }] };
  let receipt = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (init.method === "POST") return receipt.promise;
    return Response.json(url.endsWith("/reimbursement") ? history : data);
  }));
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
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
  fireEvent.change(screen.getByLabelText("PDF in Documents"), { target: { value: "doc" } });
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
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
  const hours = await screen.findByLabelText("Hours");
  fireEvent.change(hours, { target: { value: "3" } });
  localStorage.setItem(`owp-reporting-pending:${userId}:${programId}`, JSON.stringify(command));
  click("Save entry");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  const warning = await screen.findByText(/earlier.*saved.*still unsaved/i);
  expect(posts).toEqual([command]);
  if (status === 403) expect(warning.textContent).toContain(SIGNED_IN_AS_ANOTHER.error);
  if ([401, 403, 404].includes(status)) {
    expect(screen.queryByLabelText("Hours")).toBeNull();
    click("Reload entries");
  }
  expect(await screen.findByLabelText("Hours")).toHaveValue("3");
  expect(screen.getByLabelText("Hours")).toBeEnabled();
  click("Save entry");
  await waitFor(() => expect(screen.getByLabelText("Hours")).toHaveValue(""));
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatchObject({ hours: "3", requestId: expect.any(String) });
  expect(posts[1]).not.toMatchObject({ requestId: command.requestId });
});

it("retires the entry and its request ID when its own retry succeeds before access is lost", async () => {
  const { snapshot } = fixture();
  const posts: { requestId: string; hours: string }[] = [];
  let reads = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return posts.length === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) : Response.json({});
    }
    if (++reads === 2) return Response.json({ error: "Unauthorized" }, { status: 401 });
    return Response.json({ canManage: false, staff: [], revisions: [snapshot.baseline] });
  }));
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
  fireEvent.change(await screen.findByLabelText("Hours"), { target: { value: "4" } });
  click("Save entry");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  click("Retry");
  await screen.findByText(/Reporting unavailable/);
  click("Reload entries");
  expect(await screen.findByLabelText("Hours")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Hours"), { target: { value: "2" } });
  click("Save entry");
  await waitFor(() => expect(screen.getByLabelText("Hours")).toHaveValue(""));
  expect(posts[1]).toEqual(posts[0]);
  expect(posts[2].hours).toBe("2");
  expect(posts[2].requestId).not.toBe(posts[0].requestId);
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
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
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
  const panel = (owner: string, canWrite = true) => <ReportingPanel userId={owner} programId={programId} workspaceId="team" canWrite={canWrite}/>;
  const view = render(panel(userId));
  const fields = [["Hours", "3"], ["Reporting period name", "Private period"], ["Packet title", "Private packet"], ["Where the rate comes from", "Private rate"]];
  for (const [label, value] of fields) fireEvent.change(await screen.findByLabelText(label), { target: { value } });
  view.rerender(panel(userId, false));
  for (const [label] of fields) expect(screen.queryByLabelText(label)).toBeNull();
  view.rerender(panel("someone-else"));
  for (const [label] of fields) expect(await screen.findByLabelText(label)).toHaveValue("");
  manager = false;
  view.rerender(panel(userId));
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
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  fireEvent.change(screen.getByLabelText("Packet title"), { target: { value: "Unsent" } });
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
function periodEditor(post: (index: number) => Response | Promise<Response>, nextVersion = 6, state = "draft", offline = false) {
  const { snapshot } = fixture();
  const august = { ...snapshot.period, state };
  const september = { ...august, id: randomUUID(), name: "September", version: nextVersion };
  const posts: unknown[] = [];
  const data = { ...history, canManage: true, staff: [], revisions: [snapshot.baseline], periods: [august, september] };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method !== "POST") {
      if (offline && posts.length) return Response.json({ error: "Offline" }, { status: 503 });
      return Response.json(url.endsWith("/reimbursement") ? history : data);
    }
    posts.push(JSON.parse(String(init.body)));
    return post(posts.length);
  });
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
  return { posts, august, september };
}

it.each([["Freeze report for review", 6], ["Save reporting period", 1]] as const)("leaves the newly selected period alone when August completes via %s", async (button, version) => {
  const receipt = Promise.withResolvers<Response>();
  const { posts, august, september } = periodEditor(() => receipt.promise, version);
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "August note" } });
  click(button);
  await waitFor(() => expect(posts).toHaveLength(1));
  click("September · Draft");
  expect(screen.getByLabelText(actionLabel)).toHaveValue("");
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "September note" } });
  await act(async () => receipt.resolve(Response.json({ periodId: august.id, version: 2 })));
  expect(screen.getByLabelText("Reporting period name")).toHaveValue("September");
  expect(screen.queryByRole("button", { name: "Issue reviewed report" })).toBeNull();
  click("Freeze report for review");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ kind: "review", periodId: september.id, expectedVersion: version, note: "September note" });
});

it("keeps the newer version selected while an earlier review waits for retry", async () => {
  const { posts, august } = periodEditor(index => index === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 })
    : Response.json({ periodId: august.id, version: 2 }));
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Original note" } });
  click("Freeze report for review");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  Object.assign(august, { version: 3, state: "returned" });
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Returned for changes" }));
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "New review" } });
  Object.assign(august, { version: 2, state: "review" });
  click("Retry");
  await waitFor(() => expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled());
  expect(posts).toHaveLength(2);
  expect(screen.getByLabelText(actionLabel)).toHaveValue("New review");
  expect(screen.getByRole("button", { name: "Freeze report for review" })).toBeEnabled();
});

it.each([2, 4])("uses authorized period history at version %i after retrying a freeze", async version => {
  const { posts, august } = periodEditor(index => index === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 })
    : Response.json({ periodId: august.id, version: 2 }));
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Freeze" } });
  click("Freeze report for review");
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Later note" } });
  Object.assign(august, { version, state: "review" });
  click("Retry");
  await screen.findByRole("button", { name: "Synthetic August · In review" });
  expect(posts).toEqual([expect.objectContaining({ expectedVersion: 1, note: "Freeze" }), posts[0]]);
  expect(screen.getByLabelText(actionLabel)).toHaveValue("Later note");
  expect(screen.queryByRole("button", { name: "Freeze report for review" })).toBeNull();
  click("Issue reviewed report");
  await waitFor(() => expect(posts).toHaveLength(3));
  expect(posts[2]).toMatchObject({ kind: "issue", periodId: august.id, expectedVersion: version, note: "Later note" });
});

function packetEditor(read: (index: number) => Response | Promise<Response>, retryFirst = false, firstPost?: Promise<Response>) {
  const { draft, report } = packetFixture();
  const first = { id: randomUUID(), version: 3, state: "draft", draft };
  const second = { ...first, id: randomUUID(), version: 6, draft: { ...draft, title: "Second private packet" } };
  const packets = () => Response.json({ ...history, claims: [first, second] });
  const posts: unknown[] = [];
  let entries = 0, reads = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      if (firstPost && posts.length === 1) return firstPost;
      if (retryFirst && posts.length === 1) return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
      first.version = 4;
      return Response.json({ claimId: first.id, state: "draft", version: 4, reportId: null });
    }
    if (url.endsWith("/reimbursement")) return ++reads === 1 ? packets() : read(reads);
    if (++entries === 2) return new Response(null, { status: 401 });
    return Response.json({ ...history, canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [] });
  });
  render(<ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite/>);
  return { first, second, packets, posts };
}

it.each([false, true])("ignores a packet refresh from a replaced editor (retry %s)", async retryFirst => {
  const late = Promise.withResolvers<Response>(), started = vi.fn();
  const { packets, posts, second } = packetEditor(index => {
    if (index !== 2) return packets();
    started();
    return late.promise;
  }, retryFirst);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  click("Save packet draft");
  if (retryFirst) {
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    click("Retry");
  }
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: /Second private packet/ }));
  fireEvent.change(screen.getByLabelText("Packet title"), { target: { value: "Later draft" } });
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
  fireEvent.change(screen.getByLabelText("Packet title"), { target: { value: "Local changes" } });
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
  click("Reload packet history");
  await screen.findByText("Offline");
  hidden();
  click("Reload packet history");
  await screen.findByText(/Second private packet/);
  expect(screen.getByLabelText("Packet title")).toHaveValue("Local changes");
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
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Ready" } });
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
  fireEvent.change(screen.getByLabelText("Period notes"), { target: { value: "Add a receipt" } });
  fireEvent.click(freeze);
  expect(posts).toHaveLength(0);
  click("Save reporting period");
  await waitFor(() => expect(freeze).toBeEnabled());
  expect(posts[0]).toMatchObject({ kind: "period", note: "Add a receipt", expectedVersion: 1 });
  fireEvent.click(freeze);
  await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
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
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Fix missing expense" } });
  click(kind === "return" ? "Return for changes" : "Start corrected version");
  await waitFor(() => expect(screen.getByLabelText("Reporting period name")).toBeEnabled());
  fireEvent.change(screen.getByLabelText("Reporting period name"), { target: { value: "Renamed" } });
  click("Save reporting period");
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({ kind: "period", note: "Recorded instructions", expectedVersion: 4 });
});

it("uses the confirmed return note if the following read fails", async () => {
  const { posts } = periodEditor(() => Response.json({ version: 2 }), 6, "review", true);
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Fix missing expense" } });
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
  fireEvent.change(screen.getByLabelText("Packet title"), { target: { value: "Unsent edits" } });
  click("Reload packet history");
  await waitFor(() => expect(screen.queryByLabelText("Packet title")).toBeNull());
  await act(async () => { click("Reload packet history"); });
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
  const panel = (canWrite: boolean) => <ReportingPanel userId={userId} programId={programId} workspaceId="team" canWrite={canWrite}/>;
  const view = render(panel(true));
  fireEvent.click(await screen.findByRole("button", { name: /^Synthetic August/ }));
  fireEvent.change(screen.getByLabelText(actionLabel), { target: { value: "Fix missing expense" } });
  click("Return for changes");
  await waitFor(() => expect(started).toHaveBeenCalledOnce());
  view.rerender(panel(false));
  view.rerender(panel(true));
  expect(await screen.findByLabelText("Period notes")).toHaveValue("Fix missing expense");
  fireEvent.change(screen.getByLabelText("Period notes"), { target: { value: "New edits" } });
  await act(async () => late.resolve(Response.json(data)));
  expect(screen.getByLabelText("Period notes")).toHaveValue("New edits");
});

it("discards an old receipt after the replacement editor retried and moved on", async () => {
  const late = Promise.withResolvers<Response>();
  const read = vi.fn((): Response => packets());
  const { first, packets, posts } = packetEditor(read, false, late.promise);
  fireEvent.click(await screen.findByRole("button", { name: /Synthetic packet/ }));
  click("Save packet draft");
  await waitFor(() => expect(posts).toHaveLength(1));
  click("Reload entries");
  await screen.findByText(/Reporting unavailable/);
  click("Reload entries");
  fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.getByRole("button", { name: /Second private packet/ })).toBeEnabled());
  expect(posts[1]).toEqual(posts[0]);
  fireEvent.click(screen.getByRole("button", { name: /Second private packet/ }));
  fireEvent.change(screen.getByLabelText("Packet title"), { target: { value: "New edits" } });
  await act(async () => late.resolve(Response.json({ claimId: first.id, state: "draft", version: 4, reportId: null })));
  expect(screen.getByLabelText("Packet title")).toHaveValue("New edits");
  expect(read).toHaveBeenCalledTimes(2);
});

it.each([false, true])("keeps the submitted fields when the same period reopens before a failed refresh (retry %s)", async retryFirst => {
  const receipt = Promise.withResolvers<Response>();
  const { posts } = periodEditor(index => retryFirst && index === 1 ? Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) : receipt.promise, 6, "draft", true);
  fireEvent.click(await screen.findByRole("button", { name: "Synthetic August · Draft" }));
  fireEvent.change(screen.getByLabelText("Period notes"), { target: { value: "Submitted fields" } });
  click("Save reporting period");
  await waitFor(() => expect(posts).toHaveLength(1));
  if (retryFirst) await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
  click("Synthetic August · Draft");
  if (retryFirst) click("Retry");
  await act(async () => receipt.resolve(Response.json({ version: 2 })));
  await screen.findByText(/entries could not be refreshed/);
  expect(screen.getByLabelText("Period notes")).toHaveValue("Submitted fields");
  click("Save reporting period");
  await waitFor(() => expect(posts.at(-1)).toMatchObject({ expectedVersion: 2, note: "Submitted fields" }));
});
