import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DashboardDayRefresh } from "@/components/dashboard/dashboard-day-refresh";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const LA = "America/Los_Angeles";

// Blind category: router.refresh is a spy. The lead must check a real route refresh and hydration.
describe("the dashboard refreshes together on the workspace's next day", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    router.refresh.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("makes no request for browser midnight or focus on the same workspace day", () => {
    vi.setSystemTime(new Date("2026-12-31T14:59:59Z")); // One second before Tokyo's New Year.
    render(<DashboardDayRefresh today="2026-12-31" timeZone={LA} />);
    act(() => { vi.advanceTimersByTime(1000); window.dispatchEvent(new Event("focus")); });
    expect(router.refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
  });

  it("requests one page refresh at LA midnight and after the next midnight", () => {
    vi.setSystemTime(new Date("2027-01-01T07:59:59Z"));
    const { rerender } = render(<DashboardDayRefresh today="2026-12-31" timeZone={LA} />);
    act(() => { vi.advanceTimersByTime(999); });
    expect(router.refresh).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    rerender(<DashboardDayRefresh today="2027-01-01" timeZone={LA} />);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(24 * 60 * 60 * 1000); });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("catches a stale mount and a sleeping tab once each, without focus request loops", () => {
    vi.setSystemTime(new Date("2027-01-01T08:00:01Z"));
    render(<DashboardDayRefresh today="2026-12-31" timeZone={LA} />);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2027-01-03T08:00:01Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(router.refresh).toHaveBeenCalledTimes(2);
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["2027-03-14T08:00:00Z", "2027-03-14", 23],
    ["2027-11-07T07:00:00Z", "2027-11-07", 25],
  ])("schedules the next midnight across daylight saving from %s", (instant, day, hours) => {
    vi.setSystemTime(new Date(instant));
    render(<DashboardDayRefresh today={day} timeZone={LA} />);
    act(() => { vi.advanceTimersByTime(hours * 60 * 60 * 1000 - 1); });
    expect(router.refresh).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("reschedules when the workspace calendar changes and cleans up after unmount", () => {
    vi.setSystemTime(new Date("2027-01-01T06:00:00Z"));
    const { rerender, unmount } = render(<DashboardDayRefresh today="2026-12-31" timeZone={LA} />);
    rerender(<DashboardDayRefresh today="2027-01-01" timeZone="Asia/Tokyo" />);
    act(() => { vi.advanceTimersByTime(2 * 60 * 60 * 1000); }); // LA midnight, no longer relevant.
    expect(router.refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(new Date("2027-01-04T06:00:00Z"));
    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(router.refresh).not.toHaveBeenCalled();
  });
});
