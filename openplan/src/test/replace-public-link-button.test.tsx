import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { MeasurePublicShareControl } from "@/components/measures/measure-public-share-control";
import { RtpPublicShareControls } from "@/components/rtp/rtp-public-share-controls";

const ID = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();

type Card = { enabled?: boolean; canWrite?: boolean; token?: string | null };

const CONTROLS = [
  {
    name: "plan",
    endpoint: `/api/rtp-cycles/${ID}/share-token`,
    publicPath: "/plan/",
    publish: "Publish public view",
    unpublish: "Unpublish",
    show: ({ enabled = true, canWrite = true, token = "old-token-12345" }: Card = {}) =>
      render(<RtpPublicShareControls rtpCycleId={ID} initialEnabled={enabled} initialToken={token} canWrite={canWrite} />),
  },
  {
    name: "measure fund",
    endpoint: `/api/measures/${ID}/share-token`,
    publicPath: "/measure/",
    publish: "Publish the oversight page",
    unpublish: "Take it down",
    show: ({ enabled = true, canWrite = true, token = "old-token-12345" }: Card = {}) =>
      render(
        <MeasurePublicShareControl measureId={ID} initialEnabled={enabled} initialToken={token} fiscalYearLabels={[]} canWrite={canWrite} />
      ),
  },
];

function replied(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function askToReplace() {
  fireEvent.click(screen.getByRole("button", { name: "Replace link" }));
  return screen.getByRole("alertdialog");
}

describe.each(CONTROLS)("Replace link on the $name share card", ({ endpoint, publicPath, publish, unpublish, show }) => {
  it("asks first, then shows the new link", async () => {
    fetchMock.mockResolvedValue(replied({ enabled: true, token: "new-token-67890" }));
    show();

    const dialog = askToReplace();
    expect(dialog).toHaveTextContent("The current link will stop working. Replace it?");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace link" }));

    await waitFor(() => expect(screen.getByRole("link", { name: new RegExp(`${publicPath}new-token-67890$`) })).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(endpoint, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentToken: "old-token-12345" }),
    });
    expect(screen.queryByText(/old-token-12345/)).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Link replaced");
    expect(screen.getByRole("button", { name: unpublish })).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it("stops showing a live link when a colleague unpublished the page meanwhile", async () => {
    fetchMock.mockResolvedValue(replied({ enabled: false, token: "new-token-67890", shareUrl: null }));
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Link replaced");
    expect(screen.queryByText(/-token-/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(screen.getByRole("button", { name: publish })).toBeInTheDocument();
  });

  it("lets an editor replace the link of an unpublished page without showing the address", async () => {
    fetchMock.mockResolvedValue(replied({ enabled: false, token: "new-token-67890", shareUrl: null }));
    show({ enabled: false });
    expect(screen.queryByText(/-token-/)).toBeNull();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Link replaced");
    expect(fetchMock).toHaveBeenCalledWith(endpoint, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentToken: "old-token-12345" }),
    });
    expect(screen.queryByText(/-token-/)).toBeNull();

    // Publishing afterwards opens the address the card kept, not the leaked one.
    fetchMock.mockResolvedValue(replied({ enabled: true }));
    fireEvent.click(screen.getByRole("button", { name: publish }));
    expect(await screen.findByRole("link", { name: new RegExp(`${publicPath}new-token-67890$`) })).toBeInTheDocument();
  });

  it("drops \"Link replaced\" once the page is taken down", async () => {
    fetchMock.mockResolvedValueOnce(replied({ enabled: true, token: "new-token-67890" }));
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Link replaced");

    fetchMock.mockResolvedValueOnce(replied({ enabled: false }));
    fireEvent.click(screen.getByRole("button", { name: unpublish }));
    expect(await screen.findByRole("button", { name: publish })).toBeInTheDocument();
    expect(screen.queryByText("Link replaced")).toBeNull();
  });

  it("shows a viewer the link and none of the buttons that change it", () => {
    show({ canWrite: false });
    expect(screen.getByRole("link", { name: new RegExp(`${publicPath}old-token-12345$`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace link" })).toBeNull();
    expect(screen.queryByRole("button", { name: unpublish })).toBeNull();
  });

  it("offers a viewer nothing on an unpublished page, and an editor no Replace link before a link exists", () => {
    const viewer = show({ enabled: false, canWrite: false });
    expect(screen.queryByRole("button", { name: "Replace link" })).toBeNull();
    expect(screen.queryByRole("button", { name: publish })).toBeNull();
    expect(screen.queryByText("Publishing again uses the same link.")).toBeNull();
    viewer.unmount();

    show({ enabled: false, token: null });
    expect(screen.getByRole("button", { name: publish })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace link" })).toBeNull();
  });

  it("does not say the page is off while it is live", () => {
    show();
    expect(screen.queryByText(/Off until|visible outside the workspace/)).toBeNull();
  });

  it("keeps the link when the planner backs out", async () => {
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Keep the current link" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: new RegExp(`${publicPath}old-token-12345$`) })).toBeInTheDocument();
  });

  it("loads a colleague's current link after a conflict and requires another confirmation", async () => {
    fetchMock.mockResolvedValue(replied({ error: "Someone else replaced this link.", token: "current-token", enabled: true }, 409));
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else replaced this link.");
    expect(screen.getByRole("link", { name: new RegExp(`${publicPath}current-token$`) })).toBeInTheDocument();
    expect(screen.queryByText(/old-token-12345/)).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ currentToken: "current-token" });
  });

  it("says so and keeps the old link when the server refuses", async () => {
    fetchMock.mockResolvedValue(
      replied({ error: "The link was not replaced. The current link still works. Reload the page and try again." }, 409)
    );
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The link was not replaced. The current link still works.");
    expect(screen.getByRole("link", { name: new RegExp(`${publicPath}old-token-12345$`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace link" })).toBeEnabled();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says the page may already be down when no reply came back", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    fireEvent.click(screen.getByRole("button", { name: unpublish }));
    expect(await screen.findByRole("alert")).toHaveTextContent("OpenPlan did not receive a response while trying to update public sharing.");
  });

  it("says the link may already be replaced when no reply came back", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("OpenPlan did not receive a response while trying to replace the link.");
    expect(alert).toHaveTextContent("The action may have completed and saved changes.");
    expect(alert).not.toHaveTextContent(/failed to fetch/i);
    expect(screen.getByRole("button", { name: "Replace link" })).toBeEnabled();
    expect(screen.queryByRole("status")).toBeNull();
  });
});
