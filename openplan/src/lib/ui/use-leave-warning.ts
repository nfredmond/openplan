"use client";

import { useEffect, useRef } from "react";
import { countAsSaved, formBeingTyped } from "@/lib/ui/unsaved-work";

/**
 * Has the browser ask before a reload, a closed tab or a typed address drops
 * unsaved work, and OpenPlan ask before a workspace switch does.
 */
export function useLeaveWarning(unsaved: boolean) {
  const form = useRef<Element | null>(null);
  useEffect(() => {
    if (!unsaved) {
      if (form.current) countAsSaved(form.current);
      form.current = null;
      return;
    }
    form.current = formBeingTyped();
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}
