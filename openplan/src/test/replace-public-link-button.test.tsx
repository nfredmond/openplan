import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { MeasurePublicShareControl } from "@/components/measures/measure-public-share-control";
import { RtpPublicShareControls } from "@/components/rtp/rtp-public-share-controls";

const ID = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();

const CONTROLS = [
  {
    name: "plan",
    endpoint: `/api/rtp-cycles/${ID}/share-token`,
    publicPath: "/plan/",
    show: () => render(<RtpPublicShareControls rtpCycleId={ID} initialEnabled initialToken="old-token-12345" />),
  },
  {
    name: "measure fund",
    endpoint: `/api/measures/${ID}/share-token`,
    publicPath: "/measure/",
    show: () =>
      render(<MeasurePublicShareControl measureId={ID} initialEnabled initialToken="old-token-12345" fiscalYearLabels={[]} canWrite />),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function askToReplace() {
  fireEvent.click(screen.getByRole("button", { name: "Replace link" }));
  return screen.getByRole("alertdialog");
}

describe.each(CONTROLS)("Replace link on the $name share card", ({ endpoint, publicPath, show }) => {
  it("asks first, then shows the new link", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ enabled: true, token: "new-token-67890" }), { status: 200 }));
    show();

    const dialog = askToReplace();
    expect(dialog).toHaveTextContent("The current link will stop working. Replace it?");
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace link" }));

    await waitFor(() => expect(screen.getByRole("link", { name: new RegExp(`${publicPath}new-token-67890$`) })).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(endpoint, { method: "POST" });
    expect(screen.queryByText(/old-token-12345/)).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });

  it("keeps the link when the planner backs out", async () => {
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Keep the current link" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: new RegExp(`${publicPath}old-token-12345$`) })).toBeInTheDocument();
  });

  it("says so and keeps the old link when the server refuses", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "The link was not replaced. The current link still works. Reload the page and try again." }), { status: 409 })
    );
    show();
    fireEvent.click(within(askToReplace()).getByRole("button", { name: "Replace link" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The link was not replaced. The current link still works.");
    expect(screen.getByRole("link", { name: new RegExp(`${publicPath}old-token-12345$`) })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace link" })).toBeEnabled();
  });
});

describe("who is offered Replace link", () => {
  it("is not offered to a viewer of a measure fund", () => {
    render(<MeasurePublicShareControl measureId={ID} initialEnabled initialToken="old-token-12345" fiscalYearLabels={[]} canWrite={false} />);
    expect(screen.getByRole("button", { name: "Copy link" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace link" })).toBeNull();
  });

  it("is not offered while the page is unpublished", () => {
    render(<RtpPublicShareControls rtpCycleId={ID} initialEnabled={false} initialToken="old-token-12345" />);
    expect(screen.queryByRole("button", { name: "Replace link" })).toBeNull();
  });
});
