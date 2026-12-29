import { useCallback, useEffect, useRef } from "react";

/**
 * KEEPS THE KEYBOARD WHERE THE PERSON WAS WORKING.
 *
 * A browser drops focus to the page body when the focused control is disabled,
 * moved in the list or removed, and the person has to tab back from the top.
 *
 * Put `container` on a wrapper and `data-focus-key` on the controls inside it.
 * Call `returnFocus` beside the state change that finishes the action. The
 * first named control that exists and can be used gets the focus. Focus the
 * person has already put somewhere else is left alone.
 */
export function useFocusReturn<T extends HTMLElement>() {
  const container = useRef<T>(null);
  const wanted = useRef<string[]>([]);

  useEffect(() => {
    if (wanted.current.length === 0) return;
    const keys = wanted.current;
    wanted.current = [];
    const active = document.activeElement;
    if (active && active !== document.body && !active.matches(":disabled")) return;
    const controls = Array.from(
      container.current?.querySelectorAll<HTMLElement>("[data-focus-key]:not(:disabled)") ?? []
    );
    for (const key of keys) {
      const control = controls.find((candidate) => candidate.dataset.focusKey === key);
      if (control) return control.focus();
    }
  });

  const returnFocus = useCallback((...keys: string[]) => {
    wanted.current = keys;
  }, []);

  return [container, returnFocus] as const;
}
