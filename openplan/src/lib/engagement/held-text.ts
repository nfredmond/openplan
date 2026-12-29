/** One browser key, and the exact text a form last read from it or put there. Null is an empty key. */
export type HeldText = { key: string; text: string | null };

/**
 * The one way the public forms replace or remove a draft, a reply or a resume
 * key kept in this browser. Null removes it.
 *
 * It happens only while the browser still has exactly the text the form held.
 * Otherwise another tab, or a later visit, wrote something newer and that stays.
 * `typed` is for words just typed here, which are the newest there are.
 */
export function replaceHeld(held: HeldText, next: string | null, typed = false): "done" | "newer" | "blocked" {
  try {
    const stored = window.localStorage.getItem(held.key);
    if (stored !== next) {
      if (!typed && stored !== held.text) return "newer";
      if (next === null) window.localStorage.removeItem(held.key);
      else window.localStorage.setItem(held.key, next);
      // Some browsers drop a write without saying so.
      if (window.localStorage.getItem(held.key) !== next) return "blocked";
    }
    held.text = next;
    return "done";
  } catch {
    return "blocked";
  }
}
