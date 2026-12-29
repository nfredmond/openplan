"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

const AnnounceInRegister = createContext<(text: string) => void>(() => undefined);

/** Says something above the list, for a row that is about to leave it. */
export function useRegisterNotice() {
  return useContext(AnnounceInRegister);
}

/**
 * A list whose rows can be removed. A removed row takes its own message and
 * its focus with it, so the list says what happened and brings the view and
 * the focus to that sentence, clear of the bar fixed above the page.
 */
export function RegisterWithNotice({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  const sentence = useRef<HTMLParagraphElement>(null);
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  const announce = useCallback((text: string) => setNotice({ text }), []);

  useEffect(() => {
    if (!notice) return;
    sentence.current?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a browser always does.
    sentence.current?.scrollIntoView?.({ block: "nearest" });
  }, [notice]);

  return (
    <article aria-label={label} className={className}>
      <div role="status">
        {notice ? (
          <p ref={sentence} tabIndex={-1} className="mb-3 scroll-mt-24 text-sm text-emerald-700 outline-none dark:text-emerald-300">
            {notice.text}
          </p>
        ) : null}
      </div>
      <AnnounceInRegister.Provider value={announce}>{children}</AnnounceInRegister.Provider>
    </article>
  );
}
