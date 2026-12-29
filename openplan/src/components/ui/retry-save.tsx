"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** Offers the last save again when nothing came back to say whether it was saved. `what` names the save that will be sent. `refused` when every try was refused, so none was saved. */
export function RetrySave({ what, busy, refused, onRetry, onDismiss }: { what?: string; busy: boolean; refused?: boolean; onRetry: () => void; onDismiss?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-3 rounded border p-3">
    {what && <p className="w-full text-sm font-medium [overflow-wrap:anywhere]">{what}</p>}
    {!refused && <p className="text-sm">Your last save may have gone through. Retry it to find out. It will not be saved twice.</p>}
    <Button disabled={busy} onClick={onRetry}>Retry</Button>
    {onDismiss && <Button variant="outline" disabled={busy} onClick={onDismiss}>I checked, dismiss it</Button>}
  </div>;
}

/** Moves focus to the notices above a form once they have changed. Give `ref` to an element with `tabIndex={-1}`. */
export function useFocusNotice() {
  const ref = useRef<HTMLDivElement>(null), [asked, setAsked] = useState(0);
  useEffect(() => { if (asked) ref.current?.focus(); }, [asked]);
  return { ref, focus: () => setAsked(count => count + 1) };
}
