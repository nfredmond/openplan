import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AssistantPreview, AssistantQuickLink, AssistantResponse } from "@/lib/assistant/catalog";
const navigation = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { AppCopilot, preloadAppCopilotPanel } from "@/components/assistant/app-copilot";

const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";

const approvalQuickLink: AssistantQuickLink = {
  id: "create-funding-opportunity",
  label: "Create the SS4A opportunity record",
  href: "/funding",
  targetKind: "workspace",
  actionClass: "review_controls",
  executionMode: "future_agent_action",
  priority: "primary",
  executeAction: {
    kind: "create_funding_opportunity",
    title: "SS4A Implementation Grant",
  },
};

const previewFixture: AssistantPreview = {
  kind: "workspace",
  title: "Foothill COG",
  summary: "Grounded workspace summary.",
  stats: [],
  facts: ["One project is active."],
  suggestedActions: [],
  quickLinks: [approvalQuickLink],
};

const deterministicResponse: AssistantResponse = {
  workflowId: "workspace-overview",
  label: "Workspace overview",
  title: "Deterministic workspace brief",
  summary: "Templated summary of the workspace.",
  findings: ["Finding one"],
  nextSteps: ["Next step one"],
  evidence: ["Evidence one"],
};

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type FetchRoute = (input: string, init?: RequestInit) => Promise<Response> | Response | null;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Build a UI-message-protocol SSE response body from chunk objects. */
function sseResponse(chunks: Array<Record<string, unknown>>, options?: { omitDone?: boolean }) {
  const body =
    chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + (options?.omitDone ? "" : "data: [DONE]\n\n");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function textReplyResponse(text: string) {
  return sseResponse([
    { type: "start" },
    { type: "text-start", id: "t1" },
    { type: "text-delta", id: "t1", delta: text },
    { type: "text-end", id: "t1" },
    { type: "finish" },
  ]);
}

describe("AppCopilot", () => {
  const fetchMock = vi.fn();
  let chatRoute: FetchRoute;

  // The drawer's code is fetched apart from the button. These tests press the
  // button and read the drawer in the same tick, which is what a planner gets
  // once hover or focus has warmed it. The cold press is covered in
  // app-copilot-launcher.test.tsx.
  beforeAll(async () => {
    await preloadAppCopilotPanel();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    navigation.pathname = "/";
    Element.prototype.scrollIntoView = vi.fn();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.stubGlobal("fetch", fetchMock);

    chatRoute = () => textReplyResponse("Here is a grounded AI reply.");

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/assistant/context")) {
        return jsonResponse({ preview: previewFixture, chatAvailable: true });
      }
      if (url.startsWith("/api/assistant/chat")) {
        const routed = await chatRoute(url, init);
        if (routed) return routed;
      }
      if (url.startsWith("/api/assistant/actions/approvals")) {
        return jsonResponse({ approvalId: "approval-1", inputHash: "hash-1" });
      }
      if (url.startsWith("/api/assistant/providers/chat")) {
        return jsonResponse({ options: [], turns: [] });
      }
      if (url.startsWith("/api/assistant")) {
        return jsonResponse({ response: deterministicResponse });
      }
      if (url.startsWith("/api/funding-opportunities")) {
        return jsonResponse({ opportunity: { id: "new-opportunity" } }, 201);
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
  });

  function proposalReplyResponse() {
    return sseResponse([
      { type: "start" },
      { type: "tool-input-start", toolCallId: "call-2", toolName: "propose_create_funding_opportunity" },
      {
        type: "tool-output-available",
        toolCallId: "call-2",
        output: {
          status: "proposed",
          kind: "create_funding_opportunity",
          payload: { kind: "create_funding_opportunity", title: "SS4A Implementation Grant" },
          approval: "approval_required",
          description: "Creates a new funding opportunity record in this workspace.",
        },
      },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "I prepared a proposal for your approval." },
      { type: "text-end", id: "t1" },
      { type: "finish" },
    ]);
  }

  async function streamProposalReply() {
    chatRoute = () => proposalReplyResponse();

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Create the SS4A opportunity" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approve & run" })).toBeInTheDocument();
    });
  }

  async function openPanel() {
    render(<AppCopilot userId="planner" workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />);

    fireEvent.click(screen.getByRole("button", { name: "Planner Agent" }));

    await waitFor(() => {
      expect(screen.getAllByText("Grounded workspace summary.").length).toBeGreaterThan(0);
    });
  }

  it("preserves a question typed while the initial context is loading", async () => {
    let resolveContext!: (response: Response) => void;
    const context = new Promise<Response>(resolve => { resolveContext = resolve; });
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => String(input).startsWith("/api/assistant/context") ? context : originalFetch(input, init));
    render(<AppCopilot userId="planner" workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />);
    fireEvent.click(screen.getByRole("button", { name: "Planner Agent" }));
    const input = screen.getByPlaceholderText(/Ask about project status/);
    fireEvent.change(input, { target: { value: "Keep this question while loading" } });
    expect(screen.getByRole("button", { name: /Send/ })).toBeDisabled();
    await act(async () => resolveContext(jsonResponse({ preview: previewFixture })));
    expect(input).toHaveValue("Keep this question while loading");
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    await screen.findByText("Here is a grounded AI reply.");
    const chat = fetchMock.mock.calls.find(call => String(call[0]).startsWith("/api/assistant/chat"));
    expect(JSON.parse(String(chat![1]?.body)).question).toBe("Keep this question while loading");
  });

  it("clears the old case's draft at a context switch while preserving a newly typed question", async () => {
    const view = render(<AppCopilot userId="planner" workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />);
    fireEvent.click(screen.getByRole("button", { name: "Planner Agent" }));
    await screen.findAllByText("Grounded workspace summary.");
    const input = screen.getByPlaceholderText(/Ask about project status/);
    fireEvent.change(input, { target: { value: "Old case question" } });
    let resolveContext!: (response: Response) => void;
    const context = new Promise<Response>(resolve => { resolveContext = resolve; });
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url, init) => String(url).startsWith("/api/assistant/context") ? context : originalFetch(url, init));
    view.rerender(<AppCopilot userId="planner" workspaceId="33333333-3333-4333-8333-333333333333" workspaceName="New case" />);
    await waitFor(() => expect(input).toHaveValue(""));
    fireEvent.change(input, { target: { value: "New case question" } });
    await act(async () => resolveContext(jsonResponse({ preview: { ...previewFixture, title: "New case" } })));
    expect(input).toHaveValue("New case question");
  });

  it("keeps one person's pins, snoozes and notes from the next person on this browser", async () => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    const openAs = async (userId: string) => {
      const view = render(<AppCopilot userId={userId} workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />);
      fireEvent.click(screen.getByRole("button", { name: "Planner Agent" }));
      await screen.findAllByText("Grounded workspace summary.");
      return view;
    };
    const note = () => screen.queryByLabelText(`Note on ${approvalQuickLink.label}`);
    let view = await openAs("planner");
    fireEvent.click(screen.getByRole("button", { name: "Pin" }));
    fireEvent.change(note()!, { target: { value: "Wait for the board" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Until I bring it back" })[0]);
    view.unmount();

    view = await openAs("colleague");
    expect(note()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Snooze for now" }));
    expect(note()).toHaveValue("");
    view.unmount();

    await openAs("planner");
    expect(note()).toHaveValue("Wait for the board");
    expect(screen.getByRole("button", { name: "Unpin" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bring back" })).toBeInTheDocument();
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  describe("loading the page summary", () => {
    const contextCalls = () => fetchMock.mock.calls.filter((call) => String(call[0]).startsWith("/api/assistant/context"));
    const closeDrawer = () => fireEvent.click(screen.getByRole("button", { name: "Close Planner Agent" }));
    // A new element each time: handing React the same one again skips the render, and the page change with it.
    const copilot = () => <AppCopilot userId="planner" workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />;

    function deferContext(when: (url: string) => boolean) {
      let release!: (response: Response) => void;
      const pending = new Promise<Response>((resolve) => { release = resolve; });
      const baseFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((input, init) => {
        const url = String(input);
        return url.startsWith("/api/assistant/context") && when(url) ? pending : baseFetch(input, init);
      });
      return release;
    }

    it("asks for nothing until the drawer is opened, then once, and keeps the conversation across a close", async () => {
      const view = render(copilot());
      for (const pathname of ["/rtp", "/plans/plan-1"]) {
        navigation.pathname = pathname;
        view.rerender(copilot());
      }
      await act(async () => { await Promise.resolve(); });
      expect(fetchMock, "a closed drawer sends no request on any page").not.toHaveBeenCalled();

      const launcher = screen.getByRole("button", { name: "Planner Agent" });
      fireEvent.click(launcher);
      await screen.findAllByText("Grounded workspace summary.");
      expect(contextCalls()).toHaveLength(1);
      expect(String(contextCalls()[0][0]), "the open drawer loads the page the planner is on").toContain("kind=plan&id=plan-1");

      fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), { target: { value: "Where should I focus?" } });
      fireEvent.click(screen.getByRole("button", { name: /Send/ }));
      await screen.findByText("Here is a grounded AI reply.");

      closeDrawer();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      fireEvent.click(launcher);
      expect(screen.getByText("Here is a grounded AI reply.")).toBeInTheDocument();
      expect(screen.getByText("Where should I focus?")).toBeInTheDocument();
      expect(contextCalls(), "reopening on the same page asks again for nothing").toHaveLength(1);
    });

    it("never shows the last page's summary after the planner moves on with the drawer closed", async () => {
      const releaseRtp = deferContext((url) => url.includes("kind=rtp_registry"));
      const view = render(copilot());
      const launcher = screen.getByRole("button", { name: "Planner Agent" });
      fireEvent.click(launcher);
      await screen.findAllByText("Grounded workspace summary.");
      closeDrawer();

      navigation.pathname = "/rtp";
      view.rerender(copilot());
      await act(async () => { await Promise.resolve(); });
      expect(contextCalls(), "moving on with the drawer closed asks for nothing").toHaveLength(1);

      fireEvent.click(launcher);
      expect(screen.queryByText("Grounded workspace summary.")).not.toBeInTheDocument();
      expect(screen.getByText(/Loading Planner Agent context/)).toBeInTheDocument();
      expect(contextCalls()).toHaveLength(2);
      await act(async () => releaseRtp(jsonResponse({ preview: { ...previewFixture, kind: "rtp_registry", summary: "Two plan cycles are open." } })));
      expect(screen.getAllByText("Two plan cycles are open.").length).toBeGreaterThan(0);
      expect(screen.queryByText("Grounded workspace summary.")).not.toBeInTheDocument();
    });

    it("drops a summary that arrives for a page the planner has already left", async () => {
      const releaseHome = deferContext((url) => url.includes("kind=workspace"));
      const view = render(copilot());
      const launcher = screen.getByRole("button", { name: "Planner Agent" });
      fireEvent.click(launcher);
      closeDrawer();
      navigation.pathname = "/rtp";
      view.rerender(copilot());
      await act(async () => releaseHome(jsonResponse({ preview: { ...previewFixture, summary: "Late summary of the page left behind." } })));

      fireEvent.click(launcher);
      expect(screen.queryByText("Late summary of the page left behind."), "not even while the new page loads").not.toBeInTheDocument();
      await screen.findAllByText("Grounded workspace summary.");
      expect(screen.queryByText("Late summary of the page left behind.")).not.toBeInTheDocument();
    });

    it.each([
      { way: "an AI reply", key: true, path: "/api/assistant/chat", late: () => textReplyResponse("Late reply for the page left behind."), lateText: "Late reply for the page left behind." },
      { way: "a standard summary", key: false, path: "/api/assistant", late: () => jsonResponse({ response: deterministicResponse }), lateText: "Deterministic workspace brief" },
      { way: "a suggested question", key: true, path: "/api/assistant", late: () => jsonResponse({ response: deterministicResponse }), lateText: "Deterministic workspace brief" },
    ])("drops $way that arrives for a page the planner has already left, and keeps what they typed since", async ({ way, key, path, late, lateText }) => {
      let release!: (response: Response) => void;
      const pending = new Promise<Response>((resolve) => { release = resolve; });
      const preview = { ...previewFixture, suggestedActions: [{ id: "workspace-overview", label: "Summarize this workspace", description: "", prompt: "Summarize this workspace." }] };
      const baseFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((input, init) => {
        const url = String(input);
        if (url.startsWith("/api/assistant/context")) return Promise.resolve(jsonResponse({ preview, chatAvailable: key }));
        return url === path && init?.method === "POST" ? pending : baseFetch(input, init);
      });
      const view = render(copilot());
      fireEvent.click(screen.getByRole("button", { name: "Planner Agent" }));
      await screen.findAllByText("Grounded workspace summary.");
      const input = screen.getByPlaceholderText(/Ask about project status/);
      const send = screen.getByRole("button", { name: /Send/ });

      if (way === "a suggested question") {
        fireEvent.click(screen.getByRole("button", { name: "Summarize this workspace" }));
      } else {
        fireEvent.change(input, { target: { value: "Asked on the page left behind" } });
        fireEvent.click(send);
      }
      await waitFor(() => expect(fetchMock.mock.calls.some((call) => String(call[0]) === path)).toBe(true));

      navigation.pathname = "/rtp";
      view.rerender(copilot());
      await waitFor(() => expect(contextCalls()).toHaveLength(2));
      await screen.findAllByText("Grounded workspace summary.");
      fireEvent.change(input, { target: { value: "Typed on the new page" } });

      await act(async () => release(late()));
      await waitFor(() => expect(send, "the wait for the old reply is over").not.toBeDisabled());
      expect(screen.queryByText(lateText)).not.toBeInTheDocument();
      expect(screen.queryByText("Asked on the page left behind")).not.toBeInTheDocument();
      expect(input).toHaveValue("Typed on the new page");
    });

    it("finishes a load the planner closed the drawer on", async () => {
      const release = deferContext(() => true);
      render(copilot());
      const launcher = screen.getByRole("button", { name: "Planner Agent" });
      fireEvent.click(launcher);
      expect(screen.getByText(/Loading Planner Agent context/)).toBeInTheDocument();
      closeDrawer();
      await act(async () => release(jsonResponse({ preview: previewFixture })));

      fireEvent.click(launcher);
      expect(screen.getAllByText("Grounded workspace summary.").length).toBeGreaterThan(0);
      expect(contextCalls()).toHaveLength(1);
    });

    it("tries again on the next open after a load fails", async () => {
      const baseFetch = fetchMock.getMockImplementation()!;
      let failed = false;
      fetchMock.mockImplementation(async (input, init) => {
        if (failed || !String(input).startsWith("/api/assistant/context")) return baseFetch(input, init);
        failed = true;
        return jsonResponse({ error: "The summary could not be read." }, 500);
      });
      render(copilot());
      const launcher = screen.getByRole("button", { name: "Planner Agent" });
      fireEvent.click(launcher);
      expect(await screen.findByText("The summary could not be read.")).toBeInTheDocument();
      expect(contextCalls()).toHaveLength(1);

      closeDrawer();
      fireEvent.click(launcher);
      await screen.findAllByText("Grounded workspace summary.");
      expect(screen.queryByText("The summary could not be read.")).not.toBeInTheDocument();
      expect(contextCalls()).toHaveLength(2);
    });
  });

  it("streams a free-text reply into the chat area", async () => {
    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Where should I focus this week?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText("Here is a grounded AI reply.")).toBeInTheDocument();
    });

    const chatCall = fetchMock.mock.calls.find((call) => String(call[0]).startsWith("/api/assistant/chat"));
    expect(chatCall).toBeDefined();
    const chatBody = JSON.parse(String((chatCall![1] as RequestInit).body)) as {
      question: string;
      kind: string;
      timeZone: string;
    };
    expect(chatBody.question).toBe("Where should I focus this week?");
    expect(chatBody.kind).toBe("workspace");
    // The server dates the agent's "today" in this zone, not in UTC.
    expect(chatBody.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(screen.queryByText(/No AI key is set for this chat/)).not.toBeInTheDocument();
    expect(screen.getByText(/Typed questions go to the AI/)).toBeInTheDocument();
  });

  describe("a workspace with no AI key", () => {
    const calls = (path: string) => fetchMock.mock.calls.filter(
      (call) => String(call[0]) === path && (call[1] as RequestInit | undefined)?.method === "POST"
    );
    const ask = (question: string) => {
      fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), { target: { value: question } });
      fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    };
    const keyNote = () => screen.queryByText(/No AI key is set for this chat/);
    const contextCalls = () => fetchMock.mock.calls.filter((call) => String(call[0]).startsWith("/api/assistant/context"));
    const closeDrawer = () => fireEvent.click(screen.getByRole("button", { name: "Close Planner Agent" }));
    // jsdom cannot follow a link. The drawer's own handler still runs.
    const follow = (link: HTMLElement) => {
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
      fireEvent.click(link);
    };

    it("says so before any question and sends each typed question once, to the standard summary", async () => {
      const baseFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input, init) => String(input).startsWith("/api/assistant/context")
        ? jsonResponse({ preview: previewFixture, chatAvailable: false })
        : baseFetch(input, init));

      await openPanel();

      expect(keyNote(), "the note is there before anything is asked").toBeInTheDocument();
      expect(screen.queryByText(/Typed questions go to the AI/)).not.toBeInTheDocument();
      // It claims nothing about other saved connections, which "Ask with a saved API" can still use.
      expect(screen.queryByText(/no AI key/)).not.toBeInTheDocument();
      // The link lands on the section of the workspace page that holds the key form.
      expect(screen.getByRole("link", { name: "adds an Anthropic key" })).toHaveAttribute("href", "/workspace#workspace-integrations");
      expect(keyNote()!.className, "a quiet line, not a warning").not.toMatch(/status-warn|status-urgent/);
      expect(fetchMock.mock.calls.some((call) => String(call[0]).startsWith("/api/assistant/chat"))).toBe(false);

      ask("Where should I focus this week?");
      await screen.findByText("Deterministic workspace brief");
      expect(calls("/api/assistant")).toHaveLength(1);
      expect(JSON.parse(String(calls("/api/assistant")[0][1]?.body)).question).toBe("Where should I focus this week?");
      expect(calls("/api/assistant/chat"), "no request the server would only refuse").toHaveLength(0);
      expect(screen.getByPlaceholderText(/Ask about project status/)).toHaveValue("");
    });

    it.each(["adds an Anthropic key", "Action log"])("closes the drawer when the %s link is followed, so the page it opens can be used", async (name) => {
      const baseFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input, init) => String(input).startsWith("/api/assistant/context")
        ? jsonResponse({ preview: previewFixture, chatAvailable: false })
        : baseFetch(input, init));
      await openPanel();
      expect(screen.getByRole("dialog")).toBeInTheDocument();

      follow(screen.getByRole("link", { name }));
      expect(screen.queryByRole("dialog"), "the drawer covers a phone screen, and blocks the page on any screen").not.toBeInTheDocument();
    });

    it("asks again when reopened, so a key an owner just added is used without a reload", async () => {
      let keySaved = false;
      const baseFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input, init) => String(input).startsWith("/api/assistant/context")
        ? jsonResponse({ preview: previewFixture, chatAvailable: keySaved })
        : baseFetch(input, init));
      const copilot = () => <AppCopilot userId="planner" workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />;
      navigation.pathname = "/dashboard";
      const view = render(copilot());
      const launcher = screen.getByRole("button", { name: "Planner Agent" });
      fireEvent.click(launcher);
      await screen.findAllByText("Grounded workspace summary.");
      ask("Where should I focus this week?");
      await screen.findByText("Deterministic workspace brief");
      expect(calls("/api/assistant/chat")).toHaveLength(0);

      // Still no key: reopening asks, keeps the line and keeps the conversation.
      closeDrawer();
      fireEvent.click(launcher);
      await waitFor(() => expect(contextCalls()).toHaveLength(2));
      expect(keyNote()).toBeInTheDocument();
      expect(screen.getByText("Deterministic workspace brief")).toBeInTheDocument();

      // The owner follows the link to the workspace page, which has the same target, and saves a key there.
      follow(screen.getByRole("link", { name: "adds an Anthropic key" }));
      navigation.pathname = "/workspace";
      view.rerender(copilot());
      keySaved = true;
      fireEvent.click(launcher);
      await waitFor(() => expect(keyNote()).not.toBeInTheDocument());
      expect(screen.getByText(/Typed questions go to the AI/)).toBeInTheDocument();
      expect(contextCalls()).toHaveLength(3);
      expect(screen.getByText("Deterministic workspace brief"), "the conversation is kept").toBeInTheDocument();

      ask("And with the AI?");
      await screen.findByText("Here is a grounded AI reply.");
      expect(calls("/api/assistant/chat")).toHaveLength(1);
      expect(calls("/api/assistant")).toHaveLength(1);

      // With a key, reopening asks for nothing.
      closeDrawer();
      fireEvent.click(launcher);
      await act(async () => { await Promise.resolve(); });
      expect(contextCalls()).toHaveLength(3);
    });

    it("falls back when the key goes away after the page loaded, and stops asking the chat route", async () => {
      chatRoute = () => jsonResponse({ error: "ai_offline" }, 503);

      await openPanel();
      expect(keyNote()).not.toBeInTheDocument();
      expect(screen.getByText(/Typed questions go to the AI/)).toBeInTheDocument();

      ask("Where should I focus this week?");
      await screen.findByText("Deterministic workspace brief");
      expect(keyNote()).toBeInTheDocument();
      expect(calls("/api/assistant/chat")).toHaveLength(1);
      expect(calls("/api/assistant")).toHaveLength(1);

      ask("And next week?");
      await waitFor(() => expect(calls("/api/assistant")).toHaveLength(2));
      expect(calls("/api/assistant/chat"), "the refusal is remembered").toHaveLength(1);
    });
  });

  describe("a built-in reply", () => {
    const reply = {
      workflowId: "workspace-funding", label: "Funding", title: "Funding for Foothill COG",
      summary: "1 project has awards not fully invoiced.", note: "No AI read this question.",
      findings: ["Finish the work in [Main Street](/projects/p1#project-invoices)."],
      nextSteps: ["Open [the report](/reports/r1) to check the packet."], evidence: [],
      quickLinks: ["One", "Two", "Three", "Four"].map((name) => ({ id: name, label: `Open page ${name}`, href: `/grants?view=${name}` })),
    };
    const answerWith = (response: unknown) => {
      const baseFetch = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (input, init) => {
        if (String(input).startsWith("/api/assistant/context")) return jsonResponse({ preview: previewFixture, chatAvailable: false });
        return String(input) === "/api/assistant" ? (response instanceof Response ? response : jsonResponse({ response })) : baseFetch(input, init);
      });
    };
    const ask = (question: string) => {
      fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), { target: { value: question } });
      fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    };
    const scrolledTo = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts.map((element) => (element as Element).textContent);

    it("comes into view with its question, and a screen reader hears both steps", async () => {
      answerWith(reply);
      await openPanel();
      const status = within(screen.getByRole("dialog")).getAllByRole("status").find((element) => element.classList.contains("sr-only"))!;
      expect(status).toHaveTextContent("");
      expect(scrolledTo(), "opening the drawer stays at the top").toEqual([]);

      ask("What is unpaid?");
      expect(status).toHaveTextContent("Preparing a reply.");
      expect(scrolledTo()).toEqual([expect.stringContaining("What is unpaid?")]);

      await screen.findByText("Funding for Foothill COG");
      expect(status).toHaveTextContent("Reply ready: Funding for Foothill COG");
      // The scroll is an effect, so it can land just after the reply's text.
      await waitFor(() =>
        expect(scrolledTo()).toEqual([expect.stringContaining("What is unpaid?"), expect.stringContaining("What is unpaid?")])
      );
    });

    it("shows named links that close the drawer, no raw address, no empty section and three actions first", async () => {
      answerWith(reply);
      await openPanel();
      ask("What is unpaid?");
      await screen.findByText("No AI read this question.");
      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).not.toContain("/reports/r1");
      expect(dialog.textContent).not.toContain("](");
      expect(screen.getByRole("link", { name: "the report" })).toHaveAttribute("href", "/reports/r1");
      expect(screen.queryByText("What this is based on")).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Open: Open page Four" }).closest("details"), "the first three show").toBeNull();
      expect(screen.getByRole("link", { name: "Open: Open page Two" }).closest("details"), "the last is folded").not.toBeNull();

      const link = screen.getByRole("link", { name: "Main Street" });
      expect(link).toHaveAttribute("href", "/projects/p1#project-invoices");
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
      fireEvent.click(link);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("shows a failure beside the question, and keeps the typed text", async () => {
      answerWith(jsonResponse({ error: "Could not build the summary. Try again." }, 500));
      await openPanel();
      ask("What is unpaid?");
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent("Could not build the summary. Try again.");
      expect(scrolledTo().at(-1)).toContain("Could not build the summary.");
      const asked = screen.getByText("What is unpaid?", { selector: "p" });
      expect(asked.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.getByPlaceholderText(/Ask about project status/)).toHaveValue("What is unpaid?");
    });
  });

  it("lists suggested actions without counters of nothing or internal terms", async () => {
    await openPanel();
    const text = screen.getByRole("dialog").textContent ?? "";
    expect(text).toContain("Suggested actions");
    expect(text).not.toMatch(/Operations summary|Execution status|navigation surface|Navigate only|tracked operation|Local queue|Pinned · 0|Snoozed · 0|Triage/i);
  });

  it("shows a retry affordance when the stream fails mid-reply", async () => {
    const failingStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode('data: {"type":"text-delta","id":"t1","delta":"Partial rep"}\n\n')
        );
        controller.error(new Error("network dropped"));
      },
    });
    chatRoute = () => new Response(failingStream, { status: 200, headers: { "content-type": "text/event-stream" } });

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Where should I focus this week?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    });

    // Retrying issues a fresh chat request without duplicating the user prompt.
    chatRoute = () => textReplyResponse("Recovered reply.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByText("Recovered reply.")).toBeInTheDocument();
    });
    expect(screen.getAllByText("Where should I focus this week?")).toHaveLength(1);
  });

  it("surfaces an explicit error frame with retry (no more silent empty body)", async () => {
    chatRoute = () =>
      sseResponse([{ type: "start" }, { type: "error", errorText: "The Planner Agent reply failed mid-stream. The model may be busy. Try again." }]);

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Where should I focus this week?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(
        screen.getByText("The Planner Agent reply failed mid-stream. The model may be busy. Try again.")
      ).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("treats a finished stream with no text and no proposals as a retryable empty reply", async () => {
    chatRoute = () => sseResponse([{ type: "start" }, { type: "finish" }]);

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Where should I focus this week?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText(/came back empty/)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("renders compact tool-activity chips for tool calls in the streaming bubble", async () => {
    chatRoute = () =>
      sseResponse([
        { type: "start" },
        { type: "tool-input-start", toolCallId: "call-1", toolName: "list_funding_opportunities" },
        {
          type: "tool-output-available",
          toolCallId: "call-1",
          output: { status: "ok", opportunityCount: 3, opportunities: [] },
        },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Three opportunities are open." },
        { type: "text-end", id: "t1" },
        { type: "finish" },
      ]);

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "What funding is open?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText("Three opportunities are open.")).toBeInTheDocument();
    });
    expect(screen.getByText("Looked up: 3 funding opportunities")).toBeInTheDocument();
  });

  it("renders a proposal card from a propose_* tool output without executing anything", async () => {
    chatRoute = () =>
      sseResponse([
        { type: "start" },
        { type: "tool-input-start", toolCallId: "call-2", toolName: "propose_create_funding_opportunity" },
        {
          type: "tool-output-available",
          toolCallId: "call-2",
          output: {
            status: "proposed",
            kind: "create_funding_opportunity",
            payload: { kind: "create_funding_opportunity", title: "SS4A Implementation Grant" },
            approval: "approval_required",
            description: "Creates a new funding opportunity record in this workspace.",
          },
        },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "I prepared a proposal for your approval." },
        { type: "text-end", id: "t1" },
        { type: "finish" },
      ]);

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Create the SS4A opportunity" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByRole("group", { name: /Proposed action: create funding opportunity/ })).toBeInTheDocument();
    });
    expect(screen.getAllByText("Creates a new funding opportunity record in this workspace.").length).toBeGreaterThan(0);
    expect(screen.getByText("SS4A Implementation Grant")).toBeInTheDocument();
    // Proposing must not have executed anything: no mutation endpoints were hit.
    const mutatingCall = fetchMock.mock.calls.find((call) => {
      const url = String(call[0]);
      const method = (call[1] as RequestInit | undefined)?.method ?? "GET";
      return url.startsWith("/api/funding-opportunities") && method !== "GET";
    });
    expect(mutatingCall).toBeUndefined();
  });

  it("shows model-authored free text in full on the card and echoes the whole payload in the approval sheet", async () => {
    const projectId = "44444444-4444-4444-8444-444444444444";
    const longNotes =
      "First sentence of the model-authored submittal notes. Second sentence carrying a substantive claim the planner is accountable for. Third sentence that a truncated chip would have hidden entirely from review.";
    chatRoute = () =>
      sseResponse([
        { type: "start" },
        { type: "tool-input-start", toolCallId: "call-3", toolName: "propose_create_project_record" },
        {
          type: "tool-output-available",
          toolCallId: "call-3",
          output: {
            status: "proposed",
            kind: "create_project_record",
            payload: {
              kind: "create_project_record",
              projectId,
              recordType: "submittal",
              title: "Authorization packet",
              notes: longNotes,
            },
            approval: "approval_required",
            description: "Creates a delivery record on a project in this workspace.",
          },
        },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "I prepared a submittal record proposal." },
        { type: "text-end", id: "t1" },
        { type: "finish" },
      ]);

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Record the authorization packet submittal" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Approve & run" })).toBeInTheDocument();
    });

    // The proposal card renders the model-authored free text in full, unclamped.
    expect(screen.getByText(longNotes)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Approve & run" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Approve Planner Agent action" })).toBeInTheDocument();
    });
    // The approval sheet echoes EVERY payload field in full before the Approve
    // button — the planner never approves text they were not shown.
    const sheet = within(screen.getByRole("dialog", { name: "Approve Planner Agent action" }));
    expect(sheet.getByText("Approval details")).toBeInTheDocument();
    expect(sheet.getByText(longNotes)).toBeInTheDocument();
    expect(sheet.getByText("Authorization packet")).toBeInTheDocument();
    expect(sheet.getByText(projectId)).toBeInTheDocument();
    expect(sheet.getByText("submittal")).toBeInTheDocument();

    // Nothing executed while the disclosure was on screen.
    fireEvent.click(sheet.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Approve Planner Agent action" })).not.toBeInTheDocument();
    });
    const approvalCall = fetchMock.mock.calls.find((call) => String(call[0]).startsWith("/api/assistant/actions/approvals"));
    expect(approvalCall).toBeUndefined();
  });

  it("shows planners the action's title, never its internal id, workflow id or audit code", async () => {
    // A live look at the panel on 2026-10-11 found every action button ending
    // in an internal id ("Run in panel · workspace-brief-agent") and an audit
    // code printed under it ("assistant.operation.workspace.brief_agent").
    const baseFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith("/api/assistant/context")) {
        return jsonResponse({ preview: { ...previewFixture, quickLinks: [{
          ...approvalQuickLink,
          auditEvent: "planner_agent.create_funding_opportunity",
          workflowId: "workspace-advance-funding-opportunity",
        }] } });
      }
      return baseFetch(input, init);
    });
    await openPanel();

    expect(screen.getByRole("button", { name: "Run now: Create the SS4A opportunity record" })).toBeInTheDocument();
    const shown = document.body.textContent ?? "";
    expect(shown).not.toContain("create-funding-opportunity");
    expect(shown).not.toContain("planner_agent.create_funding_opportunity");
    expect(shown).not.toContain("workspace-advance-funding-opportunity");
  });

  it("describes a running and finished action in plain words", async () => {
    let finishApproval!: (response: Response) => void;
    const baseFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).startsWith("/api/assistant/actions/approvals")
        ? new Promise<Response>((resolve) => { finishApproval = resolve; })
        : baseFetch(input, init)
    );
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Run now: Create the SS4A opportunity record" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve action" }));

    expect(await screen.findByText("Latest action")).toBeInTheDocument();
    expect(screen.getByText("Recent actions")).toBeInTheDocument();
    expect(screen.getAllByText("Working on this now.")).toHaveLength(2);
    expect(screen.getByText("Preparing a reply…")).toBeInTheDocument();
    const internalWords = /in-panel|in panel|traceability|grounded (?:workflow|response|context|assistant|Planner)/i;
    expect(document.body.textContent).not.toMatch(internalWords);

    await act(async () => finishApproval(jsonResponse({ approvalId: "approval-1", inputHash: "hash-1" })));
    await waitFor(() => expect(screen.queryByText("Working on this now.")).not.toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(internalWords);
  });

  it("opens the in-panel approval sheet with the action description and cancels on Escape", async () => {
    await openPanel();

    fireEvent.click(screen.getByRole("button", { name: "Run now: Create the SS4A opportunity record" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Approve Planner Agent action" })).toBeInTheDocument();
    });
    const sheet = within(screen.getByRole("dialog", { name: "Approve Planner Agent action" }));
    expect(sheet.getByText("Create the SS4A opportunity record")).toBeInTheDocument();
    expect(sheet.getByText("Creates a new funding opportunity record in this workspace.")).toBeInTheDocument();
    // The planner is told it is a real, logged change, without the audit code.
    expect(sheet.getByText(/makes a real change in OpenPlan and is logged/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Approve Planner Agent action" }).textContent).not.toContain("planner_agent.");

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Approve Planner Agent action" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getAllByText("Planner Agent action approval was cancelled.").length).toBeGreaterThan(0);
    });
  });

  // jsdom can check event cancellation and retained DOM state, but cannot prove
  // native Escape defaults, native focus containment, geometry or scrolling.
  it("prevents Escape default during exact draft approval and renews the same retained intent without POSTs", async () => {
    const projectId = "33333333-3333-4333-8333-333333333333";
    const turnId = "44444444-4444-4444-8444-444444444444";
    const intentId = "55555555-5555-4555-8555-555555555555";
    navigation.pathname = `/projects/${projectId}`;
    const action = { kind: "create_project_record", projectId, recordType: "submittal", title: "Synthetic retained draft",
      submittalType: "progress_report", notes: "Complete original synthetic notes for planner review. No business record is authorized by dismissal.", status: "draft" };
    const status = { intentId, state: "proposed", executionState: "not_requested", receiptState: "not_checked", originalApprovalId: null, recoveryHref: "/assistant-activity" };
    const review = { intentId, workspaceId: WORKSPACE_ID, action, executableHash: "a".repeat(64), grantDigest: "b".repeat(64) };
    let intentReadCount = 0;
    let holdCancellationRefresh = false, cancellationRefreshStarted = false;
    let finishCancellationRefresh!: () => void;
    const cancellationRefresh = new Promise<void>(resolve => { finishCancellationRefresh = resolve; });
    let finishCancellationStatus!: (response: Response) => void;
    const cancellationStatus = new Promise<Response>(resolve => { finishCancellationStatus = resolve; });
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => {
      const url = String(input);
      if (url.startsWith("/api/assistant/providers/chat")) {
        if ((init as RequestInit | undefined)?.method === "POST") throw new Error("No chat write is authorized during retained review");
        if (url.includes("operation=options")) return jsonResponse({ options: [] });
        if (url.includes("operation=history")) return jsonResponse({ turns: [{ id: turnId, state: "succeeded" }] });
        if (url.includes("/intents?")) {
          intentReadCount += 1;
          return intentReadCount === 2 ? cancellationStatus : jsonResponse({ status, review });
        }
        const retained = () => jsonResponse({ released: true, turnId, state: "succeeded", cursor: 0, complete: true, events: [],
          texts: [{ stepId: "original-step", text: "Original retained answer.", terminal: "stop", receiptHash: "c".repeat(64) }], intents: [status] });
        if (holdCancellationRefresh) {
          holdCancellationRefresh = false; cancellationRefreshStarted = true;
          return cancellationRefresh.then(retained);
        }
        return retained();
      }
      return originalFetch(input, init);
    });
    await openPanel();
    const parent = screen.getByRole("dialog");
    expect(parent.tagName).toBe("DIALOG");
    fireEvent.click(await screen.findByRole("button", { name: "Ask with a saved API" }));
    const turns = await screen.findByLabelText("Saved chats");
    fireEvent.change(turns, { target: { value: turnId } });
    const reviewButton = await screen.findByRole("button", { name: "Review exact draft submittal" });
    reviewButton.focus();
    fireEvent.click(reviewButton);
    const sheetElement = await screen.findByRole("dialog", { name: "Approve Planner Agent action" });
    const sheet = within(sheetElement);
    expect(sheetElement.tagName, "approval uses the existing native modal shell").toBe("DIALOG");
    expect(sheetElement).toHaveAttribute("open");
    const cancel = sheet.getByRole("button", { name: "Cancel" });
    expect(cancel, "initial approval focus belongs on the safe Cancel control").toHaveFocus();
    const payload = sheet.getByText("Approval details").nextElementSibling as HTMLElement;
    expect(payload, "full original payload is keyboard scrollable").toHaveAttribute("tabindex", "0");
    const approve = sheet.getByRole("button", { name: "Approve action" });
    approve.focus();
    fireEvent.keyDown(approve, { key: "Tab" });
    expect(payload).toHaveFocus();
    fireEvent.keyDown(payload, { key: "Tab", shiftKey: true });
    expect(approve).toHaveFocus();
    for (const value of [projectId, action.recordType, action.title, action.notes, action.submittalType, action.status]) {
      expect(sheet.getByText(value, { exact: true })).toBeInTheDocument();
    }
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    fireEvent(sheet.getByRole("button", { name: "Cancel" }), escape);
    expect(escape.defaultPrevented, "active approval must cancel the native Escape default").toBe(true);
    await waitFor(() => expect(sheetElement).not.toBeInTheDocument());
    await waitFor(() => expect(intentReadCount).toBe(2));
    expect(reviewButton, "review stays disabled while cancellation status is pending").toBeDisabled();
    expect(reviewButton).not.toHaveFocus();
    const retainedPanel = screen.getByRole("region", { name: "Saved API Planner Agent chat" });
    expect(retainedPanel, "pending cancellation has a programmatic focus target").toHaveAttribute("tabindex", "-1");
    expect(retainedPanel, "status-pending focus stays on the retained panel").toHaveFocus();
    expect(parent, "status-pending focus stays inside the native parent").toContainElement(document.activeElement as HTMLElement);
    expect(sheetElement).not.toContainElement(document.activeElement as HTMLElement);
    holdCancellationRefresh = true;
    await act(async () => finishCancellationStatus(jsonResponse({ status, review })));
    await waitFor(() => expect(cancellationRefreshStarted).toBe(true));
    expect(reviewButton, "review stays disabled while the retained refresh is pending").toBeDisabled();
    expect(retainedPanel, "refresh-pending focus stays on the retained panel").toHaveFocus();
    expect(parent, "refresh-pending focus stays inside the native parent").toContainElement(document.activeElement as HTMLElement);
    expect(sheetElement).not.toContainElement(document.activeElement as HTMLElement);
    await act(async () => finishCancellationRefresh());
    await waitFor(() => expect(reviewButton).toBeEnabled());
    await waitFor(() => expect(reviewButton, "cancellation restores the original enabled review control").toHaveFocus());
    expect(parent).toBeInTheDocument();
    expect(parent).toHaveAttribute("open");
    expect(turns).toHaveValue(turnId);
    expect(screen.getByText("Original retained answer.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(0);

    // Renew the original review in the same mounted panel, then cancel normally.
    fireEvent.click(reviewButton);
    const renewed = within(await screen.findByRole("dialog", { name: "Approve Planner Agent action" }));
    expect(renewed.getByText(action.notes)).toBeInTheDocument();
    const intentReads = fetchMock.mock.calls.filter(call => String(call[0]).includes("/intents?"));
    expect(intentReads.length).toBeGreaterThanOrEqual(3);
    expect(intentReads.every(call => String(call[0]).includes(`intentId=${intentId}&review=true`))).toBe(true);
    fireEvent.click(renewed.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Approve Planner Agent action" })).not.toBeInTheDocument());
    await waitFor(() => expect(reviewButton).toBeEnabled());
    await waitFor(() => expect(reviewButton, "Cancel button also restores the same review control").toHaveFocus());
    expect(fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(0);

    const ordinaryEscape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    fireEvent(window, ordinaryEscape);
    expect(ordinaryEscape.defaultPrevented, "Escape without approval must remain available to the native dialog").toBe(false);
    fireEvent(parent, new Event("cancel", { cancelable: true }));
    expect(parent).not.toBeInTheDocument();
  });

  it("does not swallow Escape when the Planner Agent has no pending approval", async () => {
    render(<AppCopilot userId="planner" workspaceId={WORKSPACE_ID} workspaceName="Foothill COG" />);
    const launcher = screen.getByRole("button", { name: "Planner Agent" });
    launcher.focus();
    fireEvent.click(launcher);
    await screen.findAllByText("Grounded workspace summary.");
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    // Window dispatch isolates the app capture listener from the existing jsdom
    // dialog shim. It does not stand in for the browser's native cancel action.
    fireEvent(window, escape);
    expect(escape.defaultPrevented).toBe(false);
    const parent = screen.getByRole("dialog");
    fireEvent(parent, new Event("cancel", { cancelable: true }));
    expect(parent).not.toBeInTheDocument();
    expect(launcher, "ordinary parent dismissal returns focus to its launcher").toHaveFocus();
  });

  it("runs an approved chat proposal through the existing approval modal and registry dispatch", async () => {
    await streamProposalReply();

    fireEvent.click(screen.getByRole("button", { name: "Approve & run" }));

    // The EXISTING in-panel approval sheet gates the proposal.
    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Approve Planner Agent action" })).toBeInTheDocument();
    });
    const sheet = within(screen.getByRole("dialog", { name: "Approve Planner Agent action" }));
    expect(sheet.getByText("Chat proposal · create funding opportunity")).toBeInTheDocument();
    expect(sheet.getByText("Creates a new funding opportunity record in this workspace.")).toBeInTheDocument();

    fireEvent.click(sheet.getByRole("button", { name: "Approve action" }));

    await waitFor(() => {
      expect(screen.getByText(/Approved and executed/)).toBeInTheDocument();
    });

    // Approval evidence was minted for the exact proposal payload.
    const approvalCall = fetchMock.mock.calls.find((call) => String(call[0]).startsWith("/api/assistant/actions/approvals"));
    expect(approvalCall).toBeDefined();
    const approvalBody = JSON.parse(String((approvalCall![1] as RequestInit).body)) as {
      workspaceId: string;
      requireApproval: boolean;
      action: { kind: string; title: string };
    };
    expect(approvalBody.workspaceId).toBe(WORKSPACE_ID);
    expect(approvalBody.requireApproval).toBe(true);
    expect(approvalBody.action).toEqual({ kind: "create_funding_opportunity", title: "SS4A Implementation Grant" });

    // The registry effect executed with the proposal payload and approval headers.
    const executeCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === "/api/funding-opportunities" && (call[1] as RequestInit | undefined)?.method === "POST"
    );
    expect(executeCall).toBeDefined();
    const executeInit = executeCall![1] as RequestInit;
    expect(JSON.parse(String(executeInit.body))).toMatchObject({ title: "SS4A Implementation Grant" });
    const headers = executeInit.headers as Record<string, string>;
    expect(headers["x-openplan-assistant-approval-id"]).toBe("approval-1");
    expect(headers["x-openplan-assistant-input-hash"]).toBe("hash-1");
    expect(headers["x-openplan-assistant-execution-source"]).toBe("planner_agent_quick_link");
  });

  it("hands a retained provider draft to the same explicit approval and receipt path only once in this conversation", async () => {
    const projectId = "33333333-3333-4333-8333-333333333333", turnId = "44444444-4444-4444-8444-444444444444";
    navigation.pathname = `/projects/${projectId}`;
    const payload = { kind: "create_project_record", recordType: "submittal", projectId, title: "Synthetic provider draft", submittalType: "other", notes: "Original retained provider notes." };
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => {
      const url = String(input);
      if (url.startsWith("/api/assistant/providers/connections")) return jsonResponse({ connections: [] });
      if (url.startsWith("/api/assistant/providers/turns")) return jsonResponse({ turns: [{ id: turnId, request_id: turnId, workspace_id: WORKSPACE_ID, project_id: projectId,
        provider: "codex", model_id: "fixture-model", auth_mode: "chatgpt", question: "Draft a submittal", packet_hash: "a".repeat(64), state: "succeeded", failure_code: null, created_at: "2026-09-10T00:00:00Z",
        result: { answer: "Synthetic retained answer.", citations: [{ id: `project:${projectId}`, href: `/projects/${projectId}`, label: "Synthetic project" }],
          proposal: { status: "proposed", kind: "create_project_record", approval: "approval_required", description: "Create a draft submittal.", payload } } }] });
      if (url === `/api/projects/${projectId}/records`) return jsonResponse({ record: { id: "synthetic-record" } }, 201);
      return originalFetch(input, init);
    });
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: "Ask about this project with your own AI" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review draft submittal in conversation" }));
    expect(fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Ask about this project with your own AI" }));
    fireEvent.click(await screen.findByRole("button", { name: "Review draft submittal in conversation" }));
    expect(screen.getAllByRole("button", { name: "Approve & run" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Approve & run" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Approve Planner Agent action" }));
    expect(sheet.getByText("Original retained provider notes.")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(call => (call[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(0);
    fireEvent.click(sheet.getByRole("button", { name: "Approve action" }));
    await screen.findByText(/Approved and executed/);
    const approvalCall = fetchMock.mock.calls.find(call => String(call[0]) === "/api/assistant/actions/approvals")!;
    expect(JSON.parse(String((approvalCall[1] as RequestInit).body)).action).toEqual(payload);
    const writes = fetchMock.mock.calls.filter(call => String(call[0]) === `/api/projects/${projectId}/records`);
    expect(writes).toHaveLength(1);
    expect((writes[0][1] as RequestInit).headers).toMatchObject({ "x-openplan-assistant-approval-id": "approval-1", "x-openplan-assistant-input-hash": "hash-1" });
  });

  it("directs an interrupted approved HOLD to its retained result without claiming rollback", async () => {
    const payload = { kind: "record_stage_gate_hold", workspaceId: WORKSPACE_ID, projectId: "33333333-3333-4333-8333-333333333333", gateId: "G01_INITIATION_AUTHORIZATION", rationale: "Synthetic missing approval" };
    chatRoute = () => sseResponse([
      { type: "start" },
      { type: "tool-input-start", toolCallId: "hold", toolName: "propose_record_stage_gate_hold" },
      { type: "tool-output-available", toolCallId: "hold", output: { status: "proposed", kind: payload.kind, payload, approval: "approval_required", description: "Record a HOLD for missing approval." } },
      { type: "finish" },
    ]);
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => String(input) === "/api/stage-gates/decisions" ? Promise.reject(new Error("Response connection lost")) : originalFetch(input, init));
    await openPanel();
    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), { target: { value: "Hold the project gate" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve & run" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Approve Planner Agent action" }));
    fireEvent.click(sheet.getByRole("button", { name: "Approve action" }));
    expect(await screen.findByRole("link", { name: "Check approved HOLD result" })).toHaveAttribute("href", "/assistant-activity#approved-holds");
    expect(screen.getByText(/Check the saved record before trying again/)).toHaveTextContent("Response connection lost");
    expect(screen.queryByText(/Nothing further was changed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve & run" })).toBeNull();
    expect(fetchMock.mock.calls.filter(call => String(call[0]) === "/api/stage-gates/decisions")).toHaveLength(1);
  });

  it("directs an interrupted approved submittal to its retained result without claiming rollback", async () => {
    const payload = { kind: "create_project_record", projectId: "33333333-3333-4333-8333-333333333333", recordType: "submittal", title: "Synthetic invoice backup" };
    chatRoute = () => sseResponse([
      { type: "start" },
      { type: "tool-input-start", toolCallId: "hold", toolName: "propose_create_project_record" },
      { type: "tool-output-available", toolCallId: "hold", output: { status: "proposed", kind: payload.kind, payload, approval: "approval_required", description: "Create a synthetic submittal." } },
      { type: "finish" },
    ]);
    const originalFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((input, init) => String(input) === "/api/projects/33333333-3333-4333-8333-333333333333/records" ? Promise.reject(new Error("Response connection lost")) : originalFetch(input, init));
    await openPanel();
    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), { target: { value: "Create a project submittal" } });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve & run" }));
    const sheet = within(await screen.findByRole("dialog", { name: "Approve Planner Agent action" }));
    fireEvent.click(sheet.getByRole("button", { name: "Approve action" }));
    expect(await screen.findByRole("link", { name: "Check approved submittal result" })).toHaveAttribute("href", "/assistant-activity#approved-submittals");
    expect(screen.getByText(/Check the saved record before trying again/)).toHaveTextContent("Response connection lost");
    expect(screen.queryByText(/Nothing further was changed/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve & run" })).toBeNull();
    expect(fetchMock.mock.calls.filter(call => String(call[0]) === "/api/projects/33333333-3333-4333-8333-333333333333/records")).toHaveLength(1);
  });

  it("leaves no execution behind a rejected proposal approval", async () => {
    await streamProposalReply();

    fireEvent.click(screen.getByRole("button", { name: "Approve & run" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Approve Planner Agent action" })).toBeInTheDocument();
    });
    fireEvent.click(within(screen.getByRole("dialog", { name: "Approve Planner Agent action" })).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Approve Planner Agent action" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getAllByText("Planner Agent action approval was cancelled.").length).toBeGreaterThan(0);
    });

    // The card returns to pending — approvable again, nothing executed.
    expect(screen.getByRole("button", { name: "Approve & run" })).toBeInTheDocument();
    const approvalCall = fetchMock.mock.calls.find((call) => String(call[0]).startsWith("/api/assistant/actions/approvals"));
    expect(approvalCall).toBeUndefined();
    const executeCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === "/api/funding-opportunities" && (call[1] as RequestInit | undefined)?.method === "POST"
    );
    expect(executeCall).toBeUndefined();
  });

  it("places the modal outside shell stacking contexts and gives conversation its own scroll region", async () => {
    await openPanel();
    expect(screen.getByRole("dialog").parentElement).toBe(document.body);
    expect(screen.getByRole("region", { name: "Planner Agent conversation" })).toHaveAttribute("tabindex", "0");
  });

  it.each(["effect", "prompt"] as const)("distinguishes a refused %s from a completed request", async (failureAt) => {
    const baseFetch = fetchMock.getMockImplementation()!;
    let writes = 0;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/reports/synthetic-report/generate")) {
        writes += 1;
        return jsonResponse(failureAt === "effect" ? { error: "synthetic effect refused" } : {}, failureAt === "effect" ? 409 : 200);
      }
      if (url.startsWith("/api/assistant/context")) return jsonResponse({ preview: { ...previewFixture,
        quickLinks: [{ ...approvalQuickLink, id: "generate-report", executeAction: {
          kind: "generate_report_artifact", reportId: "synthetic-report", postActionPrompt: "Review result" } }] } });
      if (url === "/api/assistant") return jsonResponse({ error: "synthetic prompt unavailable" }, 503);
      return baseFetch(input, init);
    });
    await openPanel();
    fireEvent.click(screen.getByRole("button", { name: /^Run now: / }));
    if (failureAt === "effect") {
      await waitFor(() => expect(screen.getAllByText("Failed", { exact: true })).toHaveLength(2));
      expect(screen.queryByRole("button", { name: "Refresh context" })).not.toBeInTheDocument();
    } else {
      expect(await screen.findByRole("button", { name: "Refresh context" })).toBeEnabled();
      expect(screen.getAllByText(/follow-up failed \(post action prompt\)/)).toHaveLength(2);
      expect(screen.getAllByText("Completed", { exact: true })).toHaveLength(2);
    }
    expect(writes).toBe(1);
  });

  it.each(["quick link", "chat proposal"] as const)("keeps the %s completed and retries only context after refresh failure", async (entryPoint) => {
    let writes = 0;
    let failRefresh = false;
    const action = { kind: "generate_report_artifact", reportId: "synthetic-report" };
    const baseFetch = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/api/reports/synthetic-report/generate")) {
        writes += 1;
        failRefresh = true;
        return jsonResponse({ warnings: [] });
      }
      if (url.startsWith("/api/assistant/context")) {
        if (failRefresh) return jsonResponse({ error: "synthetic cancelled context read" }, 503);
        return jsonResponse({ preview: { ...previewFixture, quickLinks: [{ ...approvalQuickLink,
          id: "generate-report", label: "Generate synthetic report", executeAction: action }] } });
      }
      return baseFetch(input, init);
    });
    await openPanel();
    if (entryPoint === "quick link") {
      fireEvent.click(screen.getByRole("button", { name: /^Run now: / }));
    } else {
      chatRoute = () => sseResponse([
        { type: "start" },
        { type: "tool-input-start", toolCallId: "report-call", toolName: "propose_generate_report_artifact" },
        { type: "tool-output-available", toolCallId: "report-call", output: {
          status: "proposed", kind: action.kind, payload: action, approval: "safe", description: "Generate the synthetic report." } },
        { type: "finish" },
      ]);
      fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), { target: { value: "Generate report" } });
      fireEvent.click(screen.getByRole("button", { name: /Send/ }));
      fireEvent.click(await screen.findByRole("button", { name: "Approve & run" }));
      const sheet = within(await screen.findByRole("dialog", { name: "Approve Planner Agent action" }));
      fireEvent.click(sheet.getByRole("button", { name: "Approve action" }));
    }
    const retry = await screen.findByRole("button", { name: "Refresh context" });
    expect(writes).toBe(1);
    expect(screen.getAllByText(/The action request succeeded, but its follow-up failed/).length).toBeGreaterThan(0);
    expect(screen.queryByText("Failed", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve & run" })).not.toBeInTheDocument();
    if (entryPoint === "quick link") expect(screen.getAllByText("Completed", { exact: true })).toHaveLength(2);
    else expect(screen.getByText(/Approved and executed/)).toBeInTheDocument();

    // Another unavailable context read must leave recovery available, without a write.
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh context" })).toBeEnabled());
    expect(writes).toBe(1);
    failRefresh = false;
    fireEvent.click(screen.getByRole("button", { name: "Refresh context" }));
    expect(await screen.findByText(/Context refreshed. The completed action was not repeated/)).toBeInTheDocument();
    expect(writes).toBe(1);
    expect(screen.queryByRole("button", { name: "Approve & run" })).not.toBeInTheDocument();
  });

  it("dismissing a proposal records the dismissal and executes nothing", async () => {
    await streamProposalReply();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    await waitFor(() => {
      expect(screen.getByText(/Dismissed. No change was made\./)).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: "Approve & run" })).not.toBeInTheDocument();
    const executeCall = fetchMock.mock.calls.find(
      (call) => String(call[0]) === "/api/funding-opportunities" && (call[1] as RequestInit | undefined)?.method === "POST"
    );
    expect(executeCall).toBeUndefined();
  });

  it("surfaces the cost-threshold warning from finish metadata as a final annotation", async () => {
    chatRoute = () =>
      sseResponse([
        { type: "start" },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "A heavy but complete answer." },
        { type: "text-end", id: "t1" },
        {
          type: "finish",
          messageMetadata: {
            costWarning: { thresholdKind: "single_call", thresholdUsd: 0.5, estimatedCostUsd: 0.75 },
          },
        },
      ]);

    await openPanel();

    fireEvent.change(screen.getByPlaceholderText(/Ask about project status/), {
      target: { value: "Audit everything at once" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send/ }));

    await waitFor(() => {
      expect(screen.getByText("A heavy but complete answer.")).toBeInTheDocument();
    });
    expect(screen.getByText(/estimated at ~\$0\.75/)).toBeInTheDocument();
    expect(screen.getByText(/\$0\.50 review threshold/)).toBeInTheDocument();
  });

  it("cancels the approval sheet from the Cancel button", async () => {
    await openPanel();

    fireEvent.click(screen.getByRole("button", { name: "Run now: Create the SS4A opportunity record" }));

    await waitFor(() => {
      expect(screen.getByRole("dialog", { name: "Approve Planner Agent action" })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Approve Planner Agent action" })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getAllByText("Planner Agent action approval was cancelled.").length).toBeGreaterThan(0);
    });
  });
});
