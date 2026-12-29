"use client";

import { useEffect } from "react";

/**
 * A browser drops keyboard focus to the page when the focused control is
 * disabled, and every Save button is disabled while it saves. This puts focus
 * back on that control when it is enabled again, unless the person has clicked
 * or tabbed elsewhere. One copy, in the root layout, covers every form.
 */
export function FocusKeeper() {
  useEffect(() => {
    /** The control the person focused, until they click or tab away from it. */
    let last: HTMLElement | null = null;
    /** That control, once it was disabled while it held focus. */
    let held: HTMLElement | null = null;

    function onFocusIn(event: FocusEvent) {
      last = event.target instanceof HTMLElement ? event.target : null;
      held = null;
    }
    function onLeave(event: Event) {
      if (event instanceof KeyboardEvent && event.key !== "Tab") return;
      last = null;
      held = null;
    }
    // The target may be the control or a fieldset around it.
    const observer = new MutationObserver((records) => {
      for (const { target } of records) {
        if (last && target.contains(last) && last.matches(":disabled")) {
          held = last;
        } else if (held && target.contains(held) && !held.matches(":disabled")) {
          const control = held;
          held = null;
          const active = document.activeElement;
          // The person may have scrolled away to read while it saved.
          if (control.isConnected && (!active || active === document.body)) control.focus({ preventScroll: true });
        }
      }
    });

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onLeave, true);
    document.addEventListener("keydown", onLeave, true);
    observer.observe(document.body, { attributes: true, attributeFilter: ["disabled"], subtree: true });
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onLeave, true);
      document.removeEventListener("keydown", onLeave, true);
      observer.disconnect();
    };
  }, []);

  return null;
}
