import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicMapSidebar } from "@/components/engagement/public-map-sidebar";
import { resolvePortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { buildPortalMessageBundle } from "@/lib/engagement/portal-i18n/messages";
import { createPortalTranslator } from "@/lib/engagement/portal-i18n/translator";

const translator = createPortalTranslator(buildPortalMessageBundle(resolvePortalLocale({ requested: "en" })));
const fetchMock = vi.fn();

function renderRail(overrides: Partial<ComponentProps<typeof PublicMapSidebar>> = {}) {
  render(
    <PublicMapSidebar campaignTitle="Main Street"
      shareToken="receipt-updates"
      acceptingSubmissions
      categories={[]}
      demographicsEnabled={false}
      emailUpdatesAvailable
      translator={translator}
      geometry={null}
      onClearGeometry={() => {}}
      drawMode="point"
      onDrawModeChange={() => {}}
      mapAvailable={false}
      {...overrides}
    />
  );
}

async function sendComment() {
  await waitFor(() => expect(localStorage.length).toBeGreaterThan(0));
  const next = () => fireEvent.click(screen.getByRole("button", { name: "Next" }));
  next();
  fireEvent.change(document.querySelector("#portal-body")!, { target: { value: "Please add a crossing." } });
  next();
  next();
  next();
  fireEvent.click(screen.getByRole("button", { name: "Send what I wrote" }));
  await screen.findByTestId("portal-sidebar-received");
}

beforeEach(() => {
  localStorage.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) =>
    Response.json(
      url.endsWith("/subscribe")
        ? { success: true, message: "Check your email to confirm your subscription." }
        : { success: true, submissionId: "received-id", receivedAt: "2026-12-25T02:30:00Z" },
      { status: 201 }
    )
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("email updates after a comment is sent", () => {
  it("offers them under the thank-you, and only signs up when the resident asks", async () => {
    renderRail();
    expect(screen.queryByRole("heading", { name: "Email updates" })).toBeNull();
    await sendComment();

    expect(screen.getByRole("heading", { name: "Email updates" })).toBeInTheDocument();
    // The thank-you still takes focus, and nothing is filled in or sent yet.
    expect(document.activeElement?.tagName).toBe("H2");
    expect(document.activeElement).not.toHaveTextContent("Email updates");
    const email = screen.getByLabelText("Your email address");
    expect(email).toHaveValue("");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fireEvent.change(email, { target: { value: "resident@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Email me updates" }));
    expect(await screen.findByText("Check your email to confirm your subscription.")).toBeInTheDocument();
    expect(fetchMock.mock.calls[1][0]).toBe("/api/engage/receipt-updates/subscribe");
  });

  it("offers nothing when the deployment cannot send email", async () => {
    renderRail({ emailUpdatesAvailable: false });
    await sendComment();
    expect(screen.queryByLabelText("Your email address")).toBeNull();
  });

  it("dates the receipt by the agency's clock and names the zone", async () => {
    renderRail({ timeZone: "America/Los_Angeles" });
    await sendComment();
    expect(screen.getByTestId("portal-receipt")).toHaveTextContent(/Dec 24, 2026, 6:30\sPM PST/);
  });

  it("never appears in the staff preview", () => {
    renderRail({ previewMode: true });
    expect(screen.queryByLabelText("Your email address")).toBeNull();
  });
});
