import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const updateUserMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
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
      getUser: async () => ({ data: { user: { id: "u1" } } }),
      updateUser: updateUserMock,
    },
  }),
}));

import ResetPasswordPage from "@/app/(auth)/reset-password/page";

/**
 * The new-password form printed the provider's message when it refused. It now
 * names the rule in OpenPlan's words, and a session that ended while the form
 * was open leads to a new reset request instead of a retry that cannot work.
 */
describe("ResetPasswordPage refusals", () => {
  beforeEach(() => {
    pushMock.mockReset();
    updateUserMock.mockReset();
  });

  async function submit() {
    render(<ResetPasswordPage />);
    fireEvent.change(await screen.findByLabelText("New password"), { target: { value: "OpenPlan!2026" } });
    fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: "OpenPlan!2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));
  }

  it("names the rule the new password broke, not the provider's sentence", async () => {
    updateUserMock.mockResolvedValue({
      error: { message: "New password should be different from the old password.", code: "same_password", status: 422 },
    });
    await submit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Use a password that is different from your current one.");
    expect(alert).not.toHaveTextContent(/should be different from the old/);
    expect(screen.getByLabelText("New password")).toHaveValue("OpenPlan!2026");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("offers a new reset link when the session ended while the form was open", async () => {
    updateUserMock.mockResolvedValue({ error: { message: "Auth session missing!", status: 400 } });
    await submit();

    expect(await screen.findByRole("heading", { name: "Invalid reset link" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new reset link" })).toHaveAttribute("href", "/forgot-password");
    expect(screen.queryByText(/Auth session missing/)).not.toBeInTheDocument();
  });

  it.each([
    { code: "reauthentication_needed", message: "provider text one" },
    { code: "current_password_required", message: "provider text two" },
  ])("sends a signed-in person to the emailed link when the site refuses with $code", async (error) => {
    updateUserMock.mockResolvedValue({ error: { ...error, status: 400 } });
    await submit();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Sign out, then choose Forgot password? to change it from an emailed link.");
    expect(alert).not.toHaveTextContent(error.message);
    expect(screen.getByLabelText("New password")).toHaveValue("OpenPlan!2026");
  });

  it("still goes to the dashboard when the password is saved", async () => {
    updateUserMock.mockResolvedValue({ error: null });
    await submit();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard"));
  });
});
