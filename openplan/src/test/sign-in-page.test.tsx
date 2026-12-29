import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const refreshMock = vi.fn();
const signInWithPasswordMock = vi.fn();
const resendMock = vi.fn();
const getUserMock = vi.fn();
const searchParamsValue = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  useSearchParams: () => searchParamsValue,
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: signInWithPasswordMock,
      resend: resendMock,
      getUser: getUserMock,
    },
  }),
}));

import SignInPage from "@/app/(auth)/sign-in/page";

describe("SignInPage", () => {
  beforeEach(() => {
    pushMock.mockReset();
    refreshMock.mockReset();
    signInWithPasswordMock.mockReset();
    signInWithPasswordMock.mockResolvedValue({ error: null });
    resendMock.mockReset();
    resendMock.mockResolvedValue({ error: null });
    getUserMock.mockReset();
    getUserMock.mockResolvedValue({ data: { user: null } });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ workspaceId: "workspace-1" }), { status: 200 })));
    // SNAPSHOT THE KEYS BEFORE DELETING THEM.
    //
    // This was `searchParamsValue.forEach((_, key) => …delete(key))`, which
    // mutates the collection it is walking: deleting shifts the remaining
    // entries down and `forEach` skips the next one, so the reset left params
    // behind. Whichever query string the previous test set then bled into this
    // one, and the page took a different branch than the test was describing.
    //
    // Under a fixed order the survivors happened to be harmless. Shuffled, they
    // are not, and a leaked `invite` or `created` is exactly the kind of thing
    // this page branches on.
    for (const key of [...searchParamsValue.keys()]) searchParamsValue.delete(key);
  });

  it("uses the confident, welcoming product voice in the sign-in header", async () => {
    render(<SignInPage />);

    expect(await screen.findByRole("heading", { level: 1, name: /Sign in to your workspace/i })).toBeInTheDocument();
    expect(screen.getByText(/email address associated with your OpenPlan account/i)).toBeInTheDocument();
    expect(screen.queryByText(/supervised/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/operations checkpoint/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Resume work inside the correct workspace/i)).not.toBeInTheDocument();
  });

  it("preserves the redirect target on the create-account link", async () => {
    searchParamsValue.set("redirect", "/reports");

    render(<SignInPage />);

    expect(await screen.findByRole("link", { name: /Create an account/i })).toHaveAttribute(
      "href",
      "/sign-up?redirect=%2Freports",
    );
    // No billing/pricing step, and no founder-provisioning vocabulary.
    expect(screen.queryByText(/provisioned/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/billing|pricing/i)).not.toBeInTheDocument();
  });

  /**
   * A FAILED CONFIRMATION LINK IS NOT A FORGOTTEN PASSWORD.
   *
   * The notice used to answer every failed emailed link with "Request a new
   * reset link". A person who had just signed up and opened a stale
   * confirmation link was sent to reset a password they had not forgotten, on
   * an account that was not confirmed.
   */
  it("explains a failed emailed link and offers a new confirmation email, not only a reset", async () => {
    searchParamsValue.set("auth_error", "expired");
    searchParamsValue.set("redirect", "/reports");

    render(<SignInPage />);

    const notice = await screen.findByRole("alert");
    // One line of reason and one of next steps, not a paragraph and a list.
    expect(notice).toHaveTextContent(
      "This link has expired or was already used.Sign in below, send a new confirmation email or reset your password.",
    );
    expect(notice.querySelector("li")).toBeNull();
    // The reset link is still there for the person who was resetting.
    expect(within(notice).getByRole("link", { name: /reset your password/i })).toHaveAttribute("href", "/forgot-password");

    // No email typed yet: it asks for one and sends nothing.
    fireEvent.click(screen.getByRole("button", { name: /send a new confirmation email/i }));
    expect(await screen.findByText(/Type your email in the form below first/i)).toBeInTheDocument();
    expect(resendMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: /send a new confirmation email/i }));

    await waitFor(() => {
      expect(resendMock).toHaveBeenCalledWith({
        type: "signup",
        email: "planner@example.com",
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/reports")}`,
        },
      });
    });
    expect(await screen.findByText(/a new link is on its way/i)).toBeInTheDocument();
  });

  it.each([
    [
      { status: 400, code: "validation_failed", message: "Unable to validate email address: invalid format" },
      "That is not a valid email address. Check it and try again.",
    ],
    [
      { status: 500, message: "Error sending confirmation email" },
      "The confirmation email could not be sent. Try again in a few minutes.",
    ],
  ])("says what to do when a new confirmation email is refused", async (error, message) => {
    searchParamsValue.set("auth_error", "expired");
    resendMock.mockResolvedValue({ error });
    render(<SignInPage />);
    fireEvent.change(await screen.findByLabelText(/Work email/i), { target: { value: "notanemail" } });
    fireEvent.click(screen.getByRole("button", { name: /send a new confirmation email/i }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(/Work email/i)).toHaveValue("notanemail");
  });

  it("shows no link notice when the URL carries no auth error", async () => {
    render(<SignInPage />);

    await screen.findByRole("heading", { level: 1, name: /Sign in to your workspace/i });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /send a new confirmation email/i })).not.toBeInTheDocument();
  });

  it.each(["//elsewhere.example/path", "https://elsewhere.example", "/\\elsewhere.example"])(
    "does not follow the off-site redirect %s after sign-in",
    async (redirect) => {
      searchParamsValue.set("redirect", redirect);

      render(<SignInPage />);

      fireEvent.change(await screen.findByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
      fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
      fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));

      await waitFor(() => {
        expect(pushMock).toHaveBeenCalledWith("/dashboard");
      });
    },
  );

  it("keeps a same-site redirect with its query string", async () => {
    searchParamsValue.set("redirect", "/dashboard?intent=modeling");

    render(<SignInPage />);

    fireEvent.change(await screen.findByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard?intent=modeling");
    });
    expect(screen.getByLabelText(/^Password$/i)).toHaveAttribute("autocomplete", "current-password");
  });

  it("preserves invite tokens on the create-account link", async () => {
    searchParamsValue.set("redirect", "/dashboard");
    searchParamsValue.set("invite", "invite-token-123");

    render(<SignInPage />);

    expect(await screen.findByText("You were invited to a workspace.")).toBeInTheDocument();
    expect(screen.queryByText(/link detected/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Create an account/i })).toHaveAttribute(
      "href",
      "/sign-up?redirect=%2Fdashboard&invite=invite-token-123",
    );
  });

  /**
   * SIGNING IN IS AUTHENTICATION, NOT A DECISION.
   *
   * This form used to POST the invite token to
   * `/api/workspaces/invitations/accept` the moment sign-in succeeded, so a
   * person who followed an invitation link to SEE what they had been sent
   * joined the workspace by the act of authenticating — never shown its name,
   * the role they had been granted, or who invited them, and with no way to
   * decline. The old test asserted exactly that behaviour, which is why it had
   * to be rewritten rather than deleted: the contract inverted.
   */
  it("takes an invited user to the invitation instead of accepting it for them", async () => {
    searchParamsValue.set("redirect", "/dashboard");
    searchParamsValue.set("invite", "invite-token-123");

    render(<SignInPage />);

    fireEvent.change(await screen.findByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));

    await waitFor(() => {
      expect(signInWithPasswordMock).toHaveBeenCalledWith({
        email: "planner@example.com",
        password: "OpenPlan!2026",
      });
    });

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/invitations/invite-token-123");
    });
    // Nothing was answered on their behalf.
    expect(fetch).not.toHaveBeenCalledWith(
      "/api/workspaces/invitations/accept",
      expect.anything()
    );
  });

  // The invitation page sends a signed-out visitor through sign-up with both
  // values, and "Already joined? Sign in" on a closed link carries only the
  // redirect. Neither may be rewritten.
  it.each([["with", "invite-token-123"], ["without", null]])("honours a redirect to the invitation page %s an invite", async (_, invite) => {
    searchParamsValue.set("redirect", "/invitations/invite-token-123");
    if (invite) searchParamsValue.set("invite", invite);
    else searchParamsValue.delete("invite");

    render(<SignInPage />);

    fireEvent.change(await screen.findByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.click(screen.getByRole("button", { name: /Sign in/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/invitations/invite-token-123");
    });
  });
});

/**
 * L-1 of the hosted review: the notice printed whatever `auth_error` held, so a
 * crafted OpenPlan link could show words of the sender's choosing. Only fixed
 * codes map to copy now.
 */
describe("SignInPage link error copy", () => {
  beforeEach(() => {
    getUserMock.mockReset();
    getUserMock.mockResolvedValue({ data: { user: null } });
    for (const key of [...searchParamsValue.keys()]) searchParamsValue.delete(key);
  });

  it("never shows text taken from the URL", async () => {
    searchParamsValue.set("auth_error", "Your account is locked. Call 555-0100 to restore it.");
    render(<SignInPage />);
    const notice = await screen.findByRole("alert");
    expect(notice).not.toHaveTextContent(/555-0100|locked/);
    expect(notice).toHaveTextContent("This link did not work.");
  });

  /**
   * The browser deletes its key on the first try, so a second click on a used
   * link arrives as `other-browser`. The notice told that person to open the
   * link "in the browser where you asked for it", which they had.
   */
  it("does not blame the browser for a link that may simply have been used", async () => {
    searchParamsValue.set("auth_error", "other-browser");
    render(<SignInPage />);
    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("This link was already used, or was opened in a different browser.");
    expect(notice).not.toHaveTextContent(/where you asked for it/);
  });

  it("tells a person who is still signed in so, and offers no sign-in form", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    searchParamsValue.set("auth_error", "expired");
    render(<SignInPage />);

    expect(await screen.findByRole("heading", { name: "You are already signed in" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/expired or was already used/);
    expect(screen.getByRole("link", { name: "Go to your dashboard" })).toHaveAttribute("href", "/dashboard");
    expect(screen.getByRole("link", { name: "Set a new password" })).toHaveAttribute("href", "/reset-password");
    expect(screen.queryByLabelText(/^Password$/i)).not.toBeInTheDocument();
  });

  /**
   * The session may belong to another account than the link: a planner signed
   * in on a personal account opens an expired work link. The page named nobody
   * and left nothing that could ask for a new link.
   */
  it("names the signed-in account and lets the reader use another one", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "u1", email: "personal@example.com" } } });
    searchParamsValue.set("auth_error", "failed");
    render(<SignInPage />);

    await screen.findByRole("heading", { name: "You are already signed in" });
    expect(screen.getByText("personal@example.com")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /send a new confirmation email/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Use another account" }));

    expect(screen.queryByRole("heading", { name: "You are already signed in" })).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This link did not work.");
    expect(screen.getByRole("button", { name: /send a new confirmation email/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /reset your password/i })).toHaveAttribute("href", "/forgot-password");
    // The keyboard lands in the form the reader asked for.
    expect(screen.getByLabelText(/Work email/i)).toHaveFocus();
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument();
  });

  it("falls back to the form when the session cannot be checked", async () => {
    getUserMock.mockRejectedValue(new Error("offline"));
    searchParamsValue.set("auth_error", "expired");
    render(<SignInPage />);
    expect(await screen.findByLabelText(/^Password$/i)).toBeInTheDocument();
  });
});

/**
 * A REFUSED SIGN-IN SAYS WHAT TO DO NEXT, IN OPENPLAN'S OWN WORDS.
 *
 * The page printed the provider's message. A planner who never opened the
 * confirmation email read the bare words "Email not confirmed" with nothing to
 * press, although the resend action sat in the same component, drawn only when
 * the URL carried `auth_error`.
 */
describe("SignInPage refused sign-in", () => {
  beforeEach(() => {
    pushMock.mockReset();
    signInWithPasswordMock.mockReset();
    resendMock.mockReset();
    resendMock.mockResolvedValue({ error: null });
    getUserMock.mockReset();
    getUserMock.mockResolvedValue({ data: { user: null } });
    for (const key of [...searchParamsValue.keys()]) searchParamsValue.delete(key);
  });

  async function submit(email = "planner@example.com") {
    render(<SignInPage />);
    fireEvent.change(await screen.findByLabelText(/Work email/i), { target: { value: email } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
    return screen.findByRole("alert");
  }

  it("offers a new confirmation email, sent to the typed address, when the email is unconfirmed", async () => {
    signInWithPasswordMock.mockResolvedValue({
      error: { message: "Email not confirmed", code: "email_not_confirmed", status: 400 },
    });
    searchParamsValue.set("redirect", "/reports");

    const notice = await submit();
    expect(notice).toHaveTextContent("Confirm your email first.");
    expect(notice).not.toHaveTextContent("Email not confirmed");

    fireEvent.click(screen.getByRole("button", { name: "Send a new confirmation email" }));
    await waitFor(() => {
      expect(resendMock).toHaveBeenCalledWith({
        type: "signup",
        email: "planner@example.com",
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent("/reports")}`,
        },
      });
    });
    expect(await screen.findByText(/a new link is on its way/i)).toBeInTheDocument();
    // The typed address is still there to sign in with once confirmed.
    expect(screen.getByLabelText(/Work email/i)).toHaveValue("planner@example.com");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("answers a wrong email or password with one sentence and the reset link", async () => {
    signInWithPasswordMock.mockResolvedValue({
      error: { message: "Invalid login credentials", code: "invalid_credentials", status: 400 },
    });

    const notice = await submit();
    expect(notice).toHaveTextContent("That email and password do not match. Try again, or reset your password.");
    expect(notice).not.toHaveTextContent(/invalid login credentials/i);
    expect(screen.getByRole("link", { name: "reset your password" })).toHaveAttribute("href", "/forgot-password");
    // A wrong password is not an unconfirmed address: no resend is offered.
    expect(screen.queryByRole("button", { name: /confirmation email/i })).not.toBeInTheDocument();
  });

  it("never prints provider text for a failure it does not recognise", async () => {
    signInWithPasswordMock.mockResolvedValue({
      error: { message: "Database error querying schema: relation auth.users", code: "unexpected_failure", status: 500 },
    });

    const notice = await submit();
    expect(notice).toHaveTextContent("Could not sign in. Try again.");
    expect(notice).not.toHaveTextContent(/database|schema|auth\.users/i);
    expect(screen.queryByRole("button", { name: /confirmation email/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Sign in$/i })).toBeEnabled();
  });
});
