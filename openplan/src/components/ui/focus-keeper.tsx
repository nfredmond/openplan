"use client";

import { useEffect } from "react";

/**
 * A browser drops keyboard focus to the page when the focused control is
 * disabled, and every Save button is disabled while it saves. This puts focus
 * back on that control when it is enabled again, unless the person has clicked
 * or tabbed elsewhere. A Save that stays disabled because nothing is left to
 * save gives focus to the field the person came from. One copy, in the root
 * layout, covers every form.
 */
export function FocusKeeper() {
  useEffect(() => {
    /** The control the person focused, until they click or tab away from it. */
    let last: HTMLElement | null = null;
    /** How that control looked then. "Saving…" or a spinner means it is still working. */
    let resting = "";
    /** The last field they were in, until they click. */
    let field: HTMLElement | null = null;
    /** The focused control, once it was disabled while it held focus. */
    let held: HTMLElement | null = null;
    /** Whether its form has looked busy since. */
    let wasBusy = false;
    /** The control focus was last given back to, until the next key or click. */
    let returned: HTMLElement | null = null;

    function onFocusIn(event: FocusEvent) {
      last = event.target instanceof HTMLElement ? event.target : null;
      resting = last?.innerHTML ?? "";
      if (last?.matches("input, select, textarea")) field = last;
      held = null;
      returned = null;
    }
    function onLeave(event: Event) {
      returned = null;
      if (event instanceof KeyboardEvent && event.key !== "Tab") return;
      last = null;
      held = null;
      if (!(event instanceof KeyboardEvent)) field = null;
    }
    function giveFocus(control: HTMLElement) {
      held = null;
      const active = document.activeElement;
      if (!control.isConnected || (active && active !== document.body && !active.matches(":disabled"))) return;
      // The person may have scrolled away to read while it saved.
      control.focus({ preventScroll: true });
      returned = control;
    }
    function settle(control: HTMLElement) {
      if (!control.matches(":disabled")) return giveFocus(control);
      const near = field && control.closest("form, section, article, [role=dialog]")?.contains(field) ? field : null;
      if (!near) return;
      if (near.matches(":disabled") || control.innerHTML !== resting) wasBusy = true;
      // Finished, or enabled again and then disabled when the saved record arrived.
      else if (wasBusy || returned === control) giveFocus(near);
    }
    // The target may be the control or a fieldset around it.
    const observer = new MutationObserver((records) => {
      if (!held && last?.matches(":disabled") && records.some(({ target }) => target.contains(last))) {
        held = last;
        wasBusy = false;
        // Its own label changes back when the save ends.
        observer.observe(held, { childList: true, characterData: true, subtree: true });
      }
      if (held) settle(held);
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
