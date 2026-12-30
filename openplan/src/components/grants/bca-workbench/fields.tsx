import { MoneyField } from "@/components/ui/money-field";
import { createContext, useContext, useId, type ReactNode } from "react";
/** What the document refuses, by the box it is in. A field that names its `path` marks itself and says why beneath. */
export const BcaProblems = createContext<Readonly<Record<string, string>>>({});
function useProblem(path: string | undefined) {
  const id = useId();
  const problems = useContext(BcaProblems);
  const problem = path === undefined ? undefined : problems[path];
  return { problem, id, marks: problem ? { "aria-invalid": true, "aria-describedby": id } as const : {} };
}
/** The reason sits outside the label, so it does not become part of the box's name. */
function WithProblem({ problem, id, children }: { problem?: string; id: string; children: ReactNode }) {
  return <div className="min-w-0 space-y-1.5">
    {children}
    {problem && <p id={id} className="text-sm text-destructive">{problem}</p>}
  </div>;
}
export function Field({
  label,
  value,
  onChange,
  multiline = false,
  path,
  children,
}: {
  label: string;
  path?: string;
  value?: string;
  onChange?: (value: string) => void;
  multiline?: boolean;
  children?: ReactNode;
}) {
  const { marks, ...reason } = useProblem(path);
  return (
    <WithProblem {...reason}><label className="grid min-w-0 gap-1.5 text-sm font-medium">
      {label}
      {children ??
        (multiline ? (
          <textarea
            {...marks}
            className={`min-h-24 ${inputClass}`}
            value={value ?? ""}
            onChange={(e) => onChange?.(e.target.value)}
          />
        ) : (
          <input
            {...marks}
            className={inputClass}
            value={value ?? ""}
            onChange={(e) => onChange?.(e.target.value)}
          />
        ))}
    </label></WithProblem>
  );
}
export function NumberField({
  money,
  label,
  path,
  value,
  onChange,
}: {
  label: string;
  path?: string;
  money?: "cents" | "unitRate" | false;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const { marks, ...reason } = useProblem(path);
  if (money) return <WithProblem {...reason}><MoneyField label={label} value={value} onChange={onChange} precision={money} problemId={reason.problem && reason.id} /></WithProblem>;
  return (
    <WithProblem {...reason}><Field label={label}>
      <input
        type="number"
        step="any"
        {...marks}
        className={`${inputClass} tabular-nums`}
        value={value ?? ""}
        onChange={(e) =>
          onChange(e.target.value === "" ? null : Number(e.target.value))
        }
      />
    </Field></WithProblem>
  );
}
export const selectClass =
  "w-full rounded-md border border-input bg-background p-2.5 font-normal";
const inputClass = `${selectClass} aria-invalid:border-destructive`;
export const buttonClass =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50";
