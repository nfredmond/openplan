import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const refreshMock = vi.fn();
const signUpMock = vi.fn();
const resendMock = vi.fn();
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
      signUp: signUpMock,
      resend: resendMock,
    },
  }),
}));

import SignUpPage from "@/app/(auth)/sign-up/page";

describe("SignUpPage", () => {
  beforeEach(() => {
    pushMock.mockReset();
    refreshMock.mockReset();
    signUpMock.mockReset();
    signUpMock.mockResolvedValue({ error: null });
    resendMock.mockReset();
    resendMock.mockResolvedValue({ error: null });
    // Snapshot the keys before deleting any of them. `URLSearchParams.forEach`
    // walks a live list, so deleting during the walk shifts the remaining
    // entries under the cursor and silently skips every other one — clearing
    // three keys left `redirect` behind. In file-name order the preceding test
    // happened to set a single key, so the leak was invisible; under
    // `--sequence.shuffle` the three-key test ran first and this file's intent
    // test read its `/reports` redirect.
    for (const key of [...searchParamsValue.keys()]) searchParamsValue.delete(key);
  });

  it("identifies account creation and the email to use", async () => {
    render(<SignUpPage />);

    expect(await screen.findByRole("heading", { level: 1, name: /Create your OpenPlan account/i })).toBeInTheDocument();
    expect(screen.getByText(/work email to create an account/i)).toBeInTheDocument();
    expect(screen.queryByText(/supervised early access/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/establishes the operator account only/i)).not.toBeInTheDocument();
  });

  it("takes an invited person with a live session to the invitation, not to a second sign-in", async () => {
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null });
    searchParamsValue.set("plan", "starter");
    searchParamsValue.set("redirect", "/reports");
    searchParamsValue.set("invite", "invite-token-123");

    render(<SignUpPage />);

    expect(await screen.findByText("You were invited to a workspace.")).toBeInTheDocument();
    expect(screen.queryByText(/link detected/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    // They are joining an agency that already exists, so they name none.
    expect(screen.queryByLabelText(/^Organization$/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(signUpMock).toHaveBeenCalledWith(
        expect.objectContaining({ options: expect.objectContaining({ data: { org_name: "Personal workspace" } }) })
      );
    });

    await waitFor(() => {
      // Creating the account does not accept the invitation. The invitation
      // page asks.
      expect(pushMock).toHaveBeenCalledWith("/invitations/invite-token-123");
    });
  });

  it("uses the workspace name limit before creating the account", async () => {
    render(<SignUpPage />);
    const field = await screen.findByLabelText(/^Organization$/i);
    fireEvent.change(field, { target: { value: "A".repeat(121) } });
    fireEvent.submit(field.closest("form")!);
    expect(signUpMock).not.toHaveBeenCalled();
    expect(screen.getByText(/1 to 120 characters/)).toBeVisible();
    expect(field).not.toHaveAttribute("maxlength");
    expect(field).toHaveValue("A".repeat(121));
    expect(field).toHaveFocus();
    expect(field).toHaveAccessibleDescription(/1 to 120 characters/);
    fireEvent.change(field, { target: { value: "A".repeat(120) } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(signUpMock).toHaveBeenCalledOnce());
  });

  it("still asks everyone else for their organization", async () => {
    render(<SignUpPage />);

    expect(await screen.findByLabelText(/^Organization$/i)).toBeRequired();
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: " Foothill COG " } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(signUpMock).toHaveBeenCalledWith(
        expect.objectContaining({ options: expect.objectContaining({ data: { org_name: "Foothill COG" } }) })
      );
    });
  });

  it("does not ask for an organization when only the redirect names the invitation", async () => {
    searchParamsValue.set("redirect", "/invitations/invite-token-123");
    render(<SignUpPage />);

    expect(await screen.findByText("You were invited to a workspace.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Organization$/i)).not.toBeInTheDocument();
  });

  it("shows the password rule as text on the page, tied to the field", async () => {
    render(<SignUpPage />);

    const password = await screen.findByLabelText(/^Password$/i);
    const rule = screen.getByText("Use at least 8 characters.");
    expect(password).toHaveAttribute("aria-describedby", rule.id);
    // Not only a placeholder, which disappears at the first keystroke.
    expect(password).not.toHaveAttribute("placeholder");
    expect(password).toHaveAttribute("autocomplete", "new-password");
  });

  it("promises no later step that no longer exists", async () => {
    render(<SignUpPage />);

    await screen.findByRole("heading", { level: 1, name: /Create your OpenPlan account/i });
    expect(screen.queryByText(/Choose your workspace right after signing in/i)).not.toBeInTheDocument();
  });

  it("does not follow a redirect that leaves this site", async () => {
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null });
    searchParamsValue.set("redirect", "//elsewhere.example/path");

    render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Nevada County TC" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("shows an email-confirmation notice instead of routing when the project requires confirmation", async () => {
    // Hosted Supabase with confirmations on: signUp returns a user but no
    // session. The old flow routed to a sign-in screen telling the user to use
    // a password that would not work yet.
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: null }, error: null });

    render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Nevada County TC" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    expect(await screen.findByText(/Confirm your email to finish/i)).toBeInTheDocument();
    expect(screen.getByText(/planner@example.com/)).toBeInTheDocument();
    // It does NOT route anywhere: the account cannot sign in yet.
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("tells a person waiting for confirmation to check spam and lets them resend the link", async () => {
    // The hosted sender reaches Gmail with SPF, DKIM and DMARC passing and is
    // still filed as spam. Without this the person waits for mail that never
    // reaches the inbox, with no way to ask for another copy.
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: null }, error: null });

    render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: " planner@example.com " } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Nevada County TC" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    expect(await screen.findByText(/check your spam folder/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Send the link again/i }));

    await waitFor(() => {
      expect(resendMock).toHaveBeenCalledWith(
        expect.objectContaining({ type: "signup", email: "planner@example.com" })
      );
    });
    expect(await screen.findByText(/A new link is on its way/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Send the link again/i })).toBeDisabled();
  });

  it("does not promise a ready workspace before the email is confirmed", async () => {
    render(<SignUpPage />);

    await screen.findByRole("heading", { level: 1, name: /Create your OpenPlan account/i });
    expect(screen.queryByText(/ready immediately/i)).not.toBeInTheDocument();
  });

  it("goes straight to the destination when a session is returned (confirmations off)", async () => {
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null });
    searchParamsValue.set("redirect", "/dashboard");

    render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Nevada County TC" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
    });
    // Never a second login for a person who is already signed in.
    expect(pushMock).not.toHaveBeenCalledWith(expect.stringContaining("/sign-in"));
    expect(screen.queryByText(/Confirm your email to finish/i)).not.toBeInTheDocument();
  });

  it("folds a recognized landing-page intent into the dashboard redirect", async () => {
    // The landing page's two sign-up doors send ?intent=modeling|engagement.
    // Folding it into the redirect target is what carries it through sign-in
    // (and email confirmation) with no cookie, so the first dashboard visit
    // can point the getting-started checklist at the matching step.
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null });
    searchParamsValue.set("intent", "engagement");

    render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Nevada County TC" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard?intent=engagement");
    });
  });

  it("drops an unrecognized intent and never overrides an explicit redirect", async () => {
    signUpMock.mockResolvedValue({ data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null });
    searchParamsValue.set("intent", "modeling");
    searchParamsValue.set("redirect", "/reports");

    render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Nevada County TC" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));

    await waitFor(() => {
      // An explicit redirect wins; the intent is not bolted onto /reports.
      expect(pushMock).toHaveBeenCalledWith("/reports");
    });
  });
});

/**
 * SIGN-UP DOES NOT SAY WHO HAS AN ACCOUNT, AND DOES NOT STRAND WHOEVER HAS ONE.
 *
 * With confirmations on, the provider answers a registered address with a user
 * and no session, and sends no mail. Branching on that would tell any visitor
 * the address is registered, so the notice stays identical for both replies and
 * carries the way forward for a person who already has an account.
 */
describe("SignUpPage replies", () => {
  beforeEach(() => {
    pushMock.mockReset();
    signUpMock.mockReset();
    for (const key of [...searchParamsValue.keys()]) searchParamsValue.delete(key);
  });

  async function submit() {
    const view = render(<SignUpPage />);
    fireEvent.change(screen.getByLabelText(/Work email/i), { target: { value: "planner@example.com" } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText(/^Organization$/i), { target: { value: "Regional Planning Commission" } });
    fireEvent.click(screen.getByRole("button", { name: /Create account/i }));
    return view;
  }

  it("shows the same notice whether or not the address already has an account", async () => {
    signUpMock.mockResolvedValue({ data: { user: { id: "u1", identities: [{ id: "i1" }] }, session: null }, error: null });
    const fresh = await submit();
    const freshNotice = (await screen.findByRole("status")).textContent;
    fresh.unmount();

    signUpMock.mockResolvedValue({ data: { user: { id: "u2", identities: [] }, session: null }, error: null });
    await submit();
    const registeredNotice = (await screen.findByRole("status")).textContent;

    expect(registeredNotice).toBe(freshNotice);
    expect(registeredNotice).toMatch(/Confirm your email to finish/);
    // The person who does have an account is told where to go.
    expect(screen.getByRole("link", { name: "reset your password" })).toHaveAttribute("href", "/forgot-password");
    expect(within(screen.getByRole("status")).getByRole("link", { name: "sign in" })).toHaveAttribute(
      "href",
      "/sign-in?redirect=%2Fdashboard",
    );
  });

  it("explains a refusal in its own words and keeps what was typed", async () => {
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Password should contain at least one character of each: abc, ABC, 012", code: "weak_password", status: 422 },
    });
    await submit();

    const alert = await screen.findByRole("alert");
    // The rule broken here is about kinds of character, so the advice names them.
    expect(alert).toHaveTextContent(
      "That password is not strong enough. Use a longer one with upper and lower case letters, numbers and symbols."
    );
    expect(alert).not.toHaveTextContent(/abc, ABC/);
    expect(screen.getByLabelText(/Work email/i)).toHaveValue("planner@example.com");
    expect(screen.getByLabelText(/^Organization$/i)).toHaveValue("Regional Planning Commission");
    expect(screen.getByRole("button", { name: /Create account/i })).toBeEnabled();
  });

  it("does not repeat the provider when it says the address is registered", async () => {
    // Only a project with confirmations off answers this way.
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "User already registered", code: "user_already_exists", status: 422 },
    });
    await submit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Could not create the account. If you already have one, sign in or reset your password.",
    );
    expect(alert).not.toHaveTextContent(/already registered/i);
  });

  /**
   * The same sentence was plain text. Sign in sat further down the card, and
   * nothing on the page led to a password reset.
   */
  it("links both ways out when the account may already exist, and only then", async () => {
    searchParamsValue.set("redirect", "/reports");
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "User already registered", code: "user_already_exists", status: 422 },
    });
    const first = await submit();

    const alert = within(await screen.findByRole("alert"));
    expect(alert.getByRole("link", { name: "sign in" })).toHaveAttribute("href", "/sign-in?redirect=%2Freports");
    expect(alert.getByRole("link", { name: "reset your password" })).toHaveAttribute("href", "/forgot-password");

    first.unmount();
    signUpMock.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Signups not allowed for this instance", code: "signup_disabled", status: 422 },
    });
    await submit();
    const refused = await screen.findByRole("alert");
    expect(refused).toHaveTextContent("New accounts are turned off on this site.");
    expect(within(refused).queryByRole("link")).toBeNull();
  });
});
