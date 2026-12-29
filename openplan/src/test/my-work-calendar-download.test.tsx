// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { MyWorkBoard } from "@/components/my-work/my-work-board";
import { MyWorkCalendarDownload } from "@/components/my-work/my-work-calendar-download";
import type { MyWorkScope } from "@/lib/my-work/types";

/**
 * THE CALENDAR BUTTON SAYS WHY THERE IS NO FILE.
 *
 * The server refuses to make a file with dates missing and answers with a
 * sentence. A plain download link would show that sentence as raw text on a
 * blank tab, so the button fetches and puts it on the page.
 */

const button = () => screen.getByRole("button", { name: /calendar file|Preparing/ });

function board(scope: MyWorkScope) {
  render(
    <MyWorkBoard
      scope={scope}
      items={[]}
      perSource={{}}
      limitPerSource={20}
      readFailureSummary={null}
      roster={{ ok: true, members: [] }}
      departedIncludedInUnassigned
      isViewer={false}
      timeZone="UTC"
    />
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the My Work calendar button", () => {
  it("is offered for my work and all projects, carrying the view, and not for unassigned work", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "Nothing is due in the next 12 months." }), { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    board("all_projects");
    fireEvent.click(button());
    await screen.findByRole("alert");
    expect(fetchMock).toHaveBeenCalledWith("/api/my-work/calendar?scope=all_projects", { cache: "no-store" });
    cleanup();

    board("assigned");
    fireEvent.click(button());
    await screen.findByRole("alert");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/my-work/calendar?scope=assigned", { cache: "no-store" });
    cleanup();

    board("unassigned");
    expect(screen.queryByRole("button", { name: /calendar file/ })).toBeNull();
  });

  it("shows the server's sentence when no file was made, and can be tried again", async () => {
    const refusalText = "The next 12 months hold 100 or more milestones. No calendar file was made, because it would be missing dates.";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: refusalText }), { status: 409 })));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<MyWorkCalendarDownload scope="assigned" />);
    fireEvent.click(button());
    expect(button()).toBeDisabled();
    expect(button()).toHaveTextContent("Preparing…");
    expect((await screen.findByRole("alert")).textContent).toBe(refusalText);
    expect(click).not.toHaveBeenCalled();
    expect(button()).toBeEnabled();
    expect(button()).toHaveTextContent("Download calendar file");
  });

  it("saves the file under its name and clears an earlier message", async () => {
    const fetchMock = vi
      .fn<() => Promise<Response>>()
      .mockResolvedValueOnce(new Response("not json", { status: 500 }))
      .mockResolvedValueOnce(new Response("BEGIN:VCALENDAR\r\n", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn(() => "blob:calendar");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const saved: Array<{ href: string; download: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ href: this.href, download: this.download });
    });

    render(<MyWorkCalendarDownload scope="assigned" />);
    fireEvent.click(button());
    expect((await screen.findByRole("alert")).textContent).toBe("The calendar file could not be made. Try again.");

    fireEvent.click(button());
    await waitFor(() => expect(saved).toEqual([{ href: "blob:calendar", download: "openplan-deadlines.ics" }]));
    await waitFor(() => expect(button()).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:calendar");
  });
});
