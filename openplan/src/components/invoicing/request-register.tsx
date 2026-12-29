"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

const AnnounceInRegister = createContext<(notice: string) => void>(() => undefined);

/** Says something above the list, for a row that is about to leave it. */
export function useRegisterNotice() {
  return useContext(AnnounceInRegister);
}

/**
 * The reimbursement request list. A deleted row takes its own message and its
 * focus with it, so the list keeps both.
 */
export function RequestRegister({ className = "", children }: { className?: string; children: ReactNode }) {
  const register = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const announce = useCallback((text: string) => {
    setNotice(text);
    register.current?.focus();
  }, []);

  return (
    <article ref={register} tabIndex={-1} aria-label="Reimbursement requests" className={`${className} focus:outline-none`}>
      <div role="status">
        {notice ? <p className="mb-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p> : null}
      </div>
      <AnnounceInRegister.Provider value={announce}>{children}</AnnounceInRegister.Provider>
    </article>
  );
}
