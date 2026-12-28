"use client";
import { readTypedAmount } from "@/lib/money/typed-amount";
import { useState, type ReactNode } from "react";
export const fieldClass = "w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
export function Field({ label, value, onChange, multiline = false, type = "text" }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean; type?: string }) {
  return <label className="block min-w-0 space-y-1 text-sm font-medium"><span>{label}</span>{multiline ? <textarea className={fieldClass} rows={4} value={value} onChange={(event) => onChange(event.target.value)} /> : <input className={fieldClass} type={type} value={value} onChange={(event) => onChange(event.target.value)} />}</label>;
}
// Keep punctuation while editing, even though the proposal only stores numbers.
export function MoneyField({ label, value, onChange }: {
  label: string; value: number | null; onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  const raw = text ?? String(value ?? "");
  const parsed = readTypedAmount(raw, "amount");
  return <label className="block min-w-0 space-y-1 text-sm font-medium">
    <span>{label}</span>
    <input className={fieldClass} inputMode="decimal" value={raw} aria-invalid={!parsed.ok}
      onChange={(event) => {
        const next = event.target.value;
        setText(next);
        const amount = readTypedAmount(next, "amount");
        if (amount.ok) onChange(amount.value);
      }}
      onBlur={() => { if (parsed.ok) setText(null); }}
    />
    {!parsed.ok && <span role="alert">{parsed.message}</span>}
  </label>;
}

export function SelectField({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return <label className="block min-w-0 space-y-1 text-sm font-medium"><span>{label}</span><select aria-label={label} className={fieldClass} value={value} onChange={(event) => onChange(event.target.value)}>{children}</select></label>;
}
