"use client";

import { useCallback, useRef, useSyncExternalStore } from "react";
import { todayIn, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const noDay = () => "";

/** Follow the workspace clock only while an open form needs an automatic date. */
export function useReimbursementCalendarDay(calendar: WorkspaceCalendar | null, watching = true) {
  const timeZone = calendar?.timeZone;
  const notify = useRef<(() => void) | null>(null);
  const readDay = useCallback(() => timeZone ? todayIn(timeZone) : "", [timeZone]);

  const subscribe = useCallback((onChange: () => void) => {
    if (!timeZone || !watching) return () => {};
    notify.current = onChange;
    const timer = window.setInterval(onChange, 30_000);
    window.addEventListener("focus", onChange);
    document.addEventListener("visibilitychange", onChange);
    return () => {
      notify.current = null;
      window.clearInterval(timer);
      window.removeEventListener("focus", onChange);
      document.removeEventListener("visibilitychange", onChange);
    };
  }, [timeZone, watching]);

  const today = useSyncExternalStore(subscribe, watching ? readDay : noDay, noDay);

  // A date field can receive focus or be submitted between clock updates.
  const refreshToday = useCallback(() => {
    const day = readDay();
    if (day !== today) notify.current?.();
    return day;
  }, [readDay, today]);
  return { today, refreshToday };
}
