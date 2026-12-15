"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { addDays } from "@/lib/dashboard/coming-up";
import { instantFromWallClock, todayIn } from "@/lib/time/workspace-calendar";

/** Refresh all server-built dates together when the workspace starts a new day. */
export function DashboardDayRefresh({ today, timeZone }: { today: string; timeZone: string }) {
  const router = useRouter();

  useEffect(() => {
    let observedDay = today;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function checkDay() {
      const now = new Date();
      const currentDay = todayIn(timeZone, now);
      if (currentDay !== observedDay) {
        observedDay = currentDay;
        router.refresh();
      }
      // Convert the next workspace midnight, rather than assuming a 24-hour day.
      const nextMidnight = instantFromWallClock(`${addDays(currentDay, 1)}T00:00`, timeZone);
      clearTimeout(timeout);
      if (nextMidnight) {
        timeout = setTimeout(checkDay, Math.max(1, Date.parse(nextMidnight) - now.getTime()));
      }
    }

    function onVisible() {
      if (document.visibilityState === "visible") checkDay();
    }

    // Also catches a server render that crossed midnight before hydration.
    checkDay();
    window.addEventListener("focus", checkDay);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("focus", checkDay);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, timeZone, today]);

  return null;
}
