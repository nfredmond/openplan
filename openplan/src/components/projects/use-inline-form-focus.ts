"use client";

import { useEffect, useRef, type KeyboardEvent } from "react";

/**
 * Keyboard focus for a small form that opens in place of its button. Opening
 * moves focus to the first field, closing moves it back to the button, and
 * Escape cancels. Without it, focus falls to the top of the page each time.
 */
export function useInlineFormFocus<Trigger extends HTMLElement>(open: boolean, cancel: () => void) {
  const triggerRef = useRef<Trigger>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (open) formRef.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
    else triggerRef.current?.focus();
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    // Escape while composing text belongs to the input method.
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.stopPropagation();
    cancel();
  }

  return { triggerRef, formRef, onKeyDown };
}
