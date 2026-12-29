import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createClient as createRealAuthClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * AN INVITATION WITH NO REFUSAL IS NOT AN INVITATION.
 *
 * `/api/workspaces/invitations/decline` was written, tested, audited and
 * email-matched — and nothing in the product called it. The only way out of an
 * invitation was to ignore it until it expired. Worse, accepting was IMPLICIT:
 * the invite link went to `/sign-up?invite=…`, and the sign-in form POSTed the
 * token to `/accept` on success, so a person who followed the link to see what
 * they had been sent joined a workspace they were never shown.
 *
 * These tests drive the real page and the real decision component, and assert
 * what a person invited to a workspace would actually be able to see and do.
 */

const routerPush = vi.fn();
const routerRefresh = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
  redirect: (url: string) => redirectMock(url),
}));

const getUserMock = vi.fn();
const signOutMock = vi.fn();
const getSessionMock = vi.fn();

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { signOut: signOutMock, getSession: getSessionMock } }),
}));
const loadInvitationByTokenMock = vi.fn();
const getUserByIdMock = vi.fn();
const workspaceMaybeSingleMock = vi.fn();
/** Membership rows the signed-in person may read, filtered as the database would. */
let memberRows: { workspace_id: string; user_id: string; role: string }[] = [];
let memberReadError: { message: string } | null = null;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: getUserMock },
    from: () => ({
      select: () => ({
        eq: (_workspace: string, workspaceId: string) => ({
          eq: (_user: string, userId: string) => ({
            maybeSingle: async () => ({
              data: memberReadError
                ? null
                : (memberRows.find((row) => row.workspace_id === workspaceId && row.user_id === userId) ?? null),
              error: memberReadError,
            }),
          }),
        }),
      }),
    }),
  }),
  createServiceRoleClient: () => ({
    auth: { admin: { getUserById: getUserByIdMock } },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: workspaceMaybeSingleMock }) }),
    }),
  }),
}));

vi.mock("@/lib/workspaces/invitations", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workspaces/invitations")>();
  return {
    ...actual,
    loadInvitationByToken: (...args: unknown[]) => loadInvitationByTokenMock(...args),
  };
});

import InvitationPage from "@/app/(auth)/invitations/[token]/page";

const INVITATION = {
  id: "inv-1",
  workspace_id: "ws-1",
  email: "planner@city.example",
  email_normalized: "planner@city.example",
  role: "member" as const,
  status: "pending" as const,
  token_hash: "hash",
  token_prefix: "hash",
  invited_by_user_id: "user-inviter",
  expires_at: "2099-01-01T00:00:00.000Z",
};

const renderPage = async (token = "invite-token-1234567890123456") =>
  render(await InvitationPage({ params: Promise.resolve({ token }) }));

describe("an invitation can be refused", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getUserMock.mockResolvedValue({ data: { user: { id: "user-1", email: "planner@city.example" } } });
    loadInvitationByTokenMock.mockResolvedValue({ ok: true, invitation: INVITATION });
    getUserByIdMock.mockResolvedValue({ data: { user: { email: "director@city.example" } } });
    workspaceMaybeSingleMock.mockResolvedValue({ data: { name: "City of Example" }, error: null });
    signOutMock.mockResolvedValue({ error: null });
    getSessionMock.mockResolvedValue({ data: { session: null }, error: null });
    vi.stubGlobal("fetch", vi.fn());
    memberRows = [];
    memberReadError = null;
  });

  it("shows what is being offered before either answer is possible", async () => {
    await renderPage();

    // The four facts a person needs to decide, none of which the old flow showed.
    expect(screen.getByText(/Invitation to City of Example/i)).toBeInTheDocument();
    // The role is written as a name, not as the stored lowercase value.
    expect(screen.getByText("Member: Create and edit workspace content.")).toBeInTheDocument();
    expect(screen.getByText("planner@city.example")).toBeInTheDocument();
    expect(screen.getByText("director@city.example")).toBeInTheDocument();

    expect(screen.getByRole("button", { name: /accept and join/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /decline/i })).toBeInTheDocument();
    // The role is the invited person's, not everyone's.
    expect(document.body).toHaveTextContent("Accepting adds your account to this workspace with the role above.");
    expect(document.body).not.toHaveTextContent(/everyone in it/);
  });

  it.each([
    [{ time_zone: "America/Denver" }, "January 11, 2027"],
    [{ time_zone: "Pacific/Auckland" }, "January 12, 2027"],
    // No zone of its own: the day is UTC's, as on the team list, and says so.
    [{ time_zone: null }, "January 12, 2027 (UTC)"],
  ])("gives the closing day on the workspace's calendar, not the reader's: %o", async (workspace, day) => {
    workspaceMaybeSingleMock.mockResolvedValue({ data: { name: "City of Example", ...workspace }, error: null });
    loadInvitationByTokenMock.mockResolvedValue({
      ok: true,
      invitation: { ...INVITATION, expires_at: "2027-01-12T03:00:00.000Z" },
    });
    await renderPage();
    expect(screen.getByText("Open until").nextElementSibling?.textContent).toBe(day);
  });

  it("writes nothing merely because the invitation was opened", async () => {
    await renderPage();

    // Reading an invitation is not answering it. A link preview or a mis-click
    // must not enrol anybody.
    expect(fetch).not.toHaveBeenCalled();
  });

  it("declines through the route that had no caller", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ status: "declined" }),
    });
    await renderPage();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^decline$/i })));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/workspaces/invitations/decline",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(await screen.findByText(/Invitation declined/i)).toBeInTheDocument();
    // A declined invitation is not the end of the road for a signed-in person.
    expect(screen.getByRole("link", { name: "Go to your dashboard" })).toHaveAttribute("href", "/dashboard");
    // Declining must not land them in the workspace they just refused.
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("accepts only when the button is pressed, and then opens the workspace", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ workspaceId: "ws-1" }),
    });
    await renderPage();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /accept and join/i })));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        "/api/workspaces/invitations/accept",
        expect.objectContaining({ method: "POST" })
      );
    });
    expect(routerPush).toHaveBeenCalledWith("/dashboard");
  });

  it("leaves the invitation open when the answer could not be delivered", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    await renderPage();

    await act(async () => fireEvent.click(screen.getByRole("button", { name: /^decline$/i })));

    // Not "declined" — the request never reached the server, so nothing was
    // decided, and the buttons must come back.
    expect(await screen.findByRole("alert")).toHaveTextContent(/unchanged/i);
    expect(screen.getByRole("button", { name: /^decline$/i })).toBeEnabled();
  });

  it.each(["revoked", "accepted", "declined", "expired", "not_found"])(
    "does not ask a signed-out visitor for an account or disclose details for %s",
    async (status) => {
      getUserMock.mockResolvedValue({ data: { user: null } });
      loadInvitationByTokenMock.mockResolvedValue(status === "not_found"
        ? { ok: false, reason: "not_found" }
        : { ok: false, reason: "not_pending", invitation: { ...INVITATION, status } });
      const { container } = await renderPage();
      expect(container).toHaveTextContent("This invitation is no longer open.");
      expect(container).toHaveTextContent(/send a new link/i);
      expect(container).not.toHaveTextContent(/@|City of Example|accepted|declined|revoked|sign up/i);
      // The one way back in for a member, identical whatever the link's state.
      expect(container).toHaveTextContent("Already joined? Sign in");
      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
        "href",
        "/sign-in?redirect=%2Finvitations%2Finvite-token-1234567890123456"
      );
      expect(redirectMock).not.toHaveBeenCalled();
      expect(workspaceMaybeSingleMock).not.toHaveBeenCalled();
      expect(getUserByIdMock).not.toHaveBeenCalled();
    }
  );

  it("sends a signed-out visitor to sign up, keeping the token", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });

    await expect(renderPage("tok-abc")).rejects.toThrow(/REDIRECT:/);
    expect(redirectMock).toHaveBeenCalledWith(
      "/sign-up?invite=tok-abc&redirect=%2Finvitations%2Ftok-abc"
    );
  });

  it("names both addresses when the wrong account is signed in", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "user-2", email: "personal@example.com" } } });

    await renderPage();

    // The ordinary cause is a personal account reading a work invitation, which
    // is fixable — so say which two addresses disagree.
    expect(screen.getByText(/different address/i)).toBeInTheDocument();
    expect(screen.getByText(/planner@city.example/)).toBeInTheDocument();
    expect(screen.getByText(/personal@example.com/)).toBeInTheDocument();
  });

  it("lets the wrong account sign out and come straight back to the same invitation", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "user-2", email: "personal@example.com" } } });
    await renderPage("tok/abc 123");

    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Sign out and use the invited address" }))
    );

    expect(signOutMock).toHaveBeenCalledTimes(1);
    // This browser only: other devices on the personal account stay signed in.
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
    expect(routerPush).toHaveBeenCalledTimes(1);
    const destination = new URL(String(routerPush.mock.calls[0][0]), "http://localhost");
    expect(destination.pathname).toBe("/sign-in");
    expect(destination.searchParams.get("invite")).toBe("tok/abc 123");
    expect(destination.searchParams.get("redirect")).toBe("/invitations/tok%2Fabc%20123");
    // Switching accounts answers nothing.
    expect(fetch).not.toHaveBeenCalled();
  });

  const pressSwitchAccount = async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "user-2", email: "personal@example.com" } } });
    await renderPage();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Sign out and use the invited address" }))
    );
  };

  it("goes on to sign-in when signing out reports an error but the session is gone", async () => {
    // The auth library removes this browser's session before it reports a
    // network or server failure, so the person is already signed out.
    signOutMock.mockResolvedValue({ error: { message: "network" } });
    getSessionMock.mockResolvedValue({ data: { session: null }, error: null });

    await pressSwitchAccount();

    expect(getSessionMock).toHaveBeenCalledTimes(1);
    expect(routerPush).toHaveBeenCalledTimes(1);
    expect(new URL(String(routerPush.mock.calls[0][0]), "http://localhost").pathname).toBe("/sign-in");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stays put and says still signed in only when the session was read back", async () => {
    signOutMock.mockResolvedValue({ error: { message: "lock" } });
    getSessionMock.mockResolvedValue({ data: { session: { access_token: "still-here" } }, error: null });

    await pressSwitchAccount();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not sign you out. You are still signed in. Try again."
    );
    expect(routerPush).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign out and use the invited address" })).toBeEnabled();
  });

  it("does not claim either state when the session cannot be read after a failed sign-out", async () => {
    signOutMock.mockRejectedValue(new Error("storage"));
    getSessionMock.mockResolvedValue({ data: { session: null }, error: { message: "storage" } });

    await pressSwitchAccount();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not sign you out. Try again.");
    expect(alert).not.toHaveTextContent(/still signed in/i);
    expect(routerPush).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sign out and use the invited address" })).toBeEnabled();
  });

  it("matches what the installed auth library does when the sign-out request fails", async () => {
    // The mocks above are only as good as this: the real client, a stored
    // session, and a sign-out request the server answers with a 500.
    const stored = new Map<string, string>();
    stored.set(
      "invitation-test-auth",
      JSON.stringify({
        access_token: "a.b.c",
        refresh_token: "r",
        token_type: "bearer",
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "user-2", email: "personal@example.com" },
      })
    );
    const requests: string[] = [];
    const real = createRealAuthClient("http://auth.invalid", "anon", {
      auth: {
        storage: {
          getItem: (key: string) => stored.get(key) ?? null,
          setItem: (key: string, value: string) => void stored.set(key, value),
          removeItem: (key: string) => void stored.delete(key),
        },
        storageKey: "invitation-test-auth",
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: {
        fetch: async (url: RequestInfo | URL) => {
          requests.push(String(url));
          return new Response(JSON.stringify({ message: "down" }), {
            status: 500,
            headers: { "content-type": "application/json" },
          });
        },
      },
    });
    expect((await real.auth.getSession()).data.session).not.toBeNull();
    signOutMock.mockImplementation((options: { scope: "local" }) => real.auth.signOut(options));
    getSessionMock.mockImplementation(() => real.auth.getSession());

    await pressSwitchAccount();

    expect(requests).toEqual(["http://auth.invalid/auth/v1/logout?scope=local"]);
    expect(await signOutMock.mock.results[0].value).toMatchObject({ error: { status: 500 } });
    expect(stored.has("invitation-test-auth")).toBe(false);
    expect(routerPush).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers no account switch to the invited account itself", async () => {
    await renderPage();
    expect(screen.queryByRole("button", { name: /sign out/i })).toBeNull();
  });

  it("distinguishes an expired invitation from one that was withdrawn", async () => {
    loadInvitationByTokenMock.mockResolvedValue({ ok: false, reason: "expired", invitation: INVITATION });
    const expired = await renderPage();
    expect(expired.container.textContent).toMatch(/has expired/i);
    expect(screen.getByRole("link", { name: "Go to your dashboard" })).toHaveAttribute("href", "/dashboard");
    expired.unmount();

    loadInvitationByTokenMock.mockResolvedValue({ ok: false, reason: "not_pending", invitation: INVITATION });
    const withdrawn = await renderPage();
    expect(withdrawn.container.textContent).toMatch(/no longer open/i);
    expect(screen.getByRole("link", { name: "Go to your dashboard" })).toHaveAttribute("href", "/dashboard");
  });

  describe("opened again after joining", () => {
    beforeEach(() => {
      loadInvitationByTokenMock.mockResolvedValue({
        ok: false,
        reason: "not_pending",
        invitation: { ...INVITATION, status: "accepted" },
      });
      memberRows = [{ workspace_id: "ws-1", user_id: "user-1", role: "member" }];
    });

    it("says so and opens that workspace", async () => {
      (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({}) });
      const page = await renderPage();

      expect(screen.getByRole("heading", { name: "You already joined this workspace" })).toBeInTheDocument();
      expect(page.container.textContent).not.toMatch(/new link|no longer open/i);
      expect(fetch).not.toHaveBeenCalled();

      // The page's only action is a full-size one.
      expect(screen.getByRole("button", { name: "Open City of Example" })).toHaveClass("min-h-11");
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Open City of Example" })));
      expect(fetch).toHaveBeenCalledWith(
        "/api/workspaces/active",
        expect.objectContaining({ method: "POST", body: JSON.stringify({ workspaceId: "ws-1" }) })
      );
      expect(routerPush).toHaveBeenCalledWith("/dashboard");
    });

    it("names no workspace to someone who is not in it", async () => {
      memberRows = [{ workspace_id: "ws-1", user_id: "someone-else", role: "member" }];
      const page = await renderPage();
      expect(page.container.textContent).toMatch(/no longer open/i);
      expect(page.container.textContent).not.toContain("City of Example");
    });

    it("still tells a teammate that a link sent to someone else expired", async () => {
      getUserMock.mockResolvedValue({ data: { user: { id: "user-1", email: "director@city.example" } } });
      loadInvitationByTokenMock.mockResolvedValue({ ok: false, reason: "expired", invitation: INVITATION });
      await renderPage();
      expect(screen.getByRole("heading", { name: "Expired invitation" })).toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "You already joined this workspace" })).not.toBeInTheDocument();
    });

    it("does not call the invitation closed when the membership could not be read", async () => {
      memberReadError = { message: "timeout" };
      await renderPage();
      expect(screen.getByText(/problem on our side/i)).toBeInTheDocument();
    });
  });

  it("does not blame the link when the read itself failed", async () => {
    loadInvitationByTokenMock.mockRejectedValue(new Error("connection reset"));

    await renderPage();

    // "This link is not valid" would send someone to request a replacement that
    // fails identically. A read that FAILED is not an invitation that is gone.
    expect(screen.getByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.getByText(/problem on our side/i)).toBeInTheDocument();
  });

  it("still lets the decision be made when the workspace name is unreadable", async () => {
    workspaceMaybeSingleMock.mockResolvedValue({ data: null, error: { message: "nope" } });

    await renderPage();

    expect(screen.getByText(/Workspace invitation/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /accept and join/i })).toBeInTheDocument();
  });
});
