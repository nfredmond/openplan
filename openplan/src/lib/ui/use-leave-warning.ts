"use client";

import { useEffect } from "react";

// Each mounted dirty form owns one registration, even when several share a page.
let unsavedForms = 0;

export function hasUnsavedForms() {
  return unsavedForms > 0;
}

/** Has the browser ask before a reload, a closed tab or a typed address drops unsaved work. */
export function useLeaveWarning(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    unsavedForms++;
    window.addEventListener("beforeunload", warn);
    return () => {
      unsavedForms--;
      window.removeEventListener("beforeunload", warn);
    };
  }, [unsaved]);
}
