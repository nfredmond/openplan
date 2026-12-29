"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

/** The last thing that changed on the claims list, or on the form below it. Only that one is announced. */
type Activity = { by: "form" } | { by: "list"; text: string | null; takeFocus?: boolean };

const ClaimActivityContext = createContext<{ latest: Activity | null; report: (activity: Activity) => void }>({
  latest: null,
  report: () => undefined,
});

export const useClaimActivity = () => useContext(ClaimActivityContext);

/** Holds the claims list and the new claim form, so a discarded claim can be reported after its card is gone. */
export function ClaimActivity({ children }: { children: ReactNode }) {
  const [latest, report] = useState<Activity | null>(null);
  const value = useMemo(() => ({ latest, report }), [latest]);
  return <ClaimActivityContext.Provider value={value}>{children}</ClaimActivityContext.Provider>;
}

/** Says at the top of the claims list what happened to a claim that is no longer in it. */
export function ClaimListNote() {
  const { latest } = useClaimActivity();
  const note = useRef<HTMLParagraphElement | null>(null);
  useEffect(() => {
    if (latest?.by === "list" && latest.takeFocus) note.current?.focus();
  }, [latest]);
  return (
    <p ref={note} tabIndex={-1} role="status" className="mt-4 text-sm text-emerald-700 empty:hidden dark:text-emerald-300">
      {latest?.by === "list" ? latest.text : null}
    </p>
  );
}
