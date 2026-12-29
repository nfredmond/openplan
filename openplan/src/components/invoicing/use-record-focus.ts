"use client";

import { useEffect, useRef } from "react";

/**
 * A button that opens a small form, saves or closes one is gone or disabled
 * afterwards, which sends a keyboard user to the top of the page. This puts
 * them in the form's first field when it opens and back on the record when it
 * closes or a save ends, unless they have moved on to something else.
 */
export function useRecordFocus(openForm: string | null, isSaving: boolean) {
  const group = useRef<HTMLDivElement>(null);
  const before = useRef({ openForm, isSaving });
  useEffect(() => {
    const was = before.current;
    before.current = { openForm, isSaving };
    const formChanged = openForm !== was.openForm;
    if (!formChanged && !(was.isSaving && !isSaving)) return;
    const active = document.activeElement;
    if (active && active !== document.body && !group.current?.contains(active)) return;
    const firstField = formChanged && openForm ? group.current?.querySelector<HTMLElement>("input, textarea") : null;
    (firstField ?? group.current)?.focus();
  }, [openForm, isSaving]);
  return group;
}
