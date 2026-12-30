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

it("keeps the typed entry distinct from a held reporting save", async () => {
  const { command, snapshot } = fixture(), posts: unknown[] = [];
  const data = { canManage: false, staff: [], revisions: [snapshot.baseline] };
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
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
  await screen.findByText(/earlier.*saved.*still unsaved/i);
  expect(posts).toEqual([command]);
  expect(hours).toHaveValue("3");
  expect(hours).toBeEnabled();
});
