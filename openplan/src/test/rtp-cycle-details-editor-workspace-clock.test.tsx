import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RtpCycleDetailsEditor } from "@/components/rtp/rtp-cycle-details-editor";

afterEach(() => vi.unstubAllGlobals());

/**
 * The plan's pages show the review dates on the workspace's calendar. The form
 * read and wrote them on the browser's, so 11 p.m. on June 15 typed in one zone
 * could be shown as June 16.
 */
describe("the review times in the plan details form", () => {
  it("shows and saves them on the workspace clock, and names it", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RtpCycleDetailsEditor
        rtpCycleId="rtp-1" initialTitle="Plan" initialGeographyLabel={null} initialHorizonStartYear={null}
        initialHorizonEndYear={null} initialAdoptionTargetDate="2026-10-01"
        initialPublicReviewOpenAt="2026-05-01T15:00:00+00:00" initialPublicReviewCloseAt={null}
        initialSummary={null} initialAnchorLatitude={null} initialAnchorLongitude={null} calendar={{ timeZone: "America/Denver", source: "workspace_setting" }}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit plan details" }));
    expect(screen.getByLabelText("Public review opens (America/Denver)")).toHaveValue("2026-05-01T09:00");

    fireEvent.change(screen.getByLabelText("Public review closes (America/Denver)"), { target: { value: "2026-06-15T23:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    // The two review times are checked against each other, so they go together.
    // Nothing else was changed, so nothing else is named.
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      publicReviewOpenAt: "2026-05-01T15:00:00.000Z",
      publicReviewCloseAt: "2026-06-16T05:00:00.000Z",
    });
  });
});
