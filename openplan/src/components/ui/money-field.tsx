"use client";

import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { readTypedAmount } from "@/lib/money/typed-amount";

// A parent with multiple actions can block saving, exporting or leaving a draft
// until all the money fields are valid, including rows added or removed in place.
export const MoneyFieldErrors = createContext<Dispatch<SetStateAction<number>> | null>(null);

export function focusInvalidAmount(container: HTMLElement | null) {
  const invalid = container?.querySelector<HTMLInputElement>('input[data-money][aria-invalid="true"]');
  if (!invalid) return false;
  for (let parent = invalid.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
  }
  invalid.focus();
  return true;
}

// Keep punctuation while editing, even though the document only stores numbers.
export function MoneyField({ label, value, onChange, precision = "cents", problemId }: {
  /** The id of a reason the caller shows for refusing this amount. */
  problemId?: string;
  precision?: "cents" | "unitRate";
  label: string; value: number | null; onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  // Typing 1,000 passes through 1, and 1,0. Say what is wrong once the box is left.
  const [left, setLeft] = useState(false);
  const raw = text ?? String(value ?? "");
  // A calculated quantity may have sub-cent precision. Only parse typed edits.
  const parsed = text === null ? { ok: true as const } : readTypedAmount(raw, "amount", precision);
  const setErrors = useContext(MoneyFieldErrors);
  useEffect(() => {
    if (!setErrors || parsed.ok) return;
    setErrors(count => count + 1);
    return () => setErrors(count => count - 1);
  }, [parsed.ok, setErrors]);
  return <label className="block min-w-0 space-y-1 text-sm font-medium">
    <span>{label}</span>
    <input data-money="" className={`w-full min-w-0 rounded-md border ${problemId ? "border-destructive" : "border-input"} bg-background px-3 py-2 text-sm font-normal tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`} aria-label={label} inputMode="decimal" value={raw} aria-invalid={!parsed.ok || !!problemId} aria-describedby={problemId}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const amount = readTypedAmount(next, "amount", precision);
        if (!amount.ok) return;
        setLeft(false);
        onChange(amount.value);
      }}
      onBlur={() => { if (parsed.ok) setText(null); else setLeft(true); }}
    />
    {!parsed.ok && left && <span role="alert">{parsed.message}</span>}
  </label>;
}
