"use client";

import { useCallback, useEffect, useState } from "react";
import { todayIn, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/** Keep an open reimbursement form on its workspace day, including after sleep. */
export function useReimbursementCalendarDay(calendar: WorkspaceCalendar | null, watching = true) {
  const timeZone = calendar?.timeZone;
  const [today, setToday] = useState(() => timeZone ? todayIn(timeZone) : "");
  const refreshToday = useCallback(() => {
    const day = timeZone ? todayIn(timeZone) : "";
    setToday(day);
    return day;
  }, [timeZone]);

  useEffect(() => {
    refreshToday();
    if (!timeZone || !watching) return;
    const timer = window.setInterval(refreshToday, 30_000);
    window.addEventListener("focus", refreshToday);
    document.addEventListener("visibilitychange", refreshToday);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshToday);
      document.removeEventListener("visibilitychange", refreshToday);
    };
  }, [timeZone, refreshToday, watching]);

  return { today, refreshToday };
}
