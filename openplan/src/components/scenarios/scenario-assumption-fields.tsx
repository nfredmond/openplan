"use client";

import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DEFAULT_TRIP_GEN_RATE_BY_KEY, DEFAULT_TRIP_GEN_RATES, TRIP_GEN_UNIT_LABELS, type TripGenRate } from "@/lib/models/ite-rates";
import { TRIP_GEN_COMPARISON_BASES } from "@/lib/models/ite-trip-generation";
import { isGuidedRow, type AssumptionDraft, type AssumptionRow, type Assumptions } from "@/lib/scenarios/assumption-draft";
import { PLANNER_ASSUMPTION_LABELS, TRIP_COMPARISON_BASIS_LABELS, asRecord } from "@/lib/scenarios/comparison-source-context";

const NAMES = [...new Set(Object.values(PLANNER_ASSUMPTION_LABELS))].sort();

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 flex-1 space-y-1.5">
      <label htmlFor={id} className="break-words text-sm font-medium">{label}</label>
      {children}
    </div>
  );
}

function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon-lg" aria-label={`Remove ${name}`} title="Remove" onClick={onClick}>
      <X />
    </Button>
  );
}

function NumberField({ id, label, value, max, onChange }: {
  id: string;
  label: string;
  value: unknown;
  max?: number;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Input
        id={id}
        type="number"
        min={0}
        max={max}
        step="any"
        value={typeof value === "number" ? value : ""}
        onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))}
      />
    </Field>
  );
}

function TripGenerationFields({ idPrefix, program, onChange }: {
  idPrefix: string;
  program: Assumptions;
  onChange: (program: Assumptions | null) => void;
}) {
  const items: unknown[] = Array.isArray(program.lineItems) ? program.lineItems : [];
  const setItems = (lineItems: unknown[]) => onChange({ ...program, lineItems });
  const [landUse, setLandUse] = useState("");

  return (
    <fieldset className="min-w-0 space-y-4 rounded-[0.5rem] border border-border/70 p-4">
      <legend className="px-1 text-sm font-medium">Trip generation</legend>
      {items.map((saved, index) => {
        const item = asRecord(saved) ?? {};
        const rate = (asRecord(item.rate) ?? DEFAULT_TRIP_GEN_RATE_BY_KEY.get(String(item.rateKey)) ?? item) as Partial<TripGenRate>;
        const name = rate.landUse ?? `Land use ${index + 1}`;
        const unit = rate.unitBasis && TRIP_GEN_UNIT_LABELS[rate.unitBasis];
        const set = (change: Assumptions) => setItems(items.map((other, at) => (at === index ? { ...item, ...change } : other)));
        return (
          <div key={index} role="group" aria-label={name} className="space-y-2 border-b border-border/70 pb-4">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-semibold">{name}</p>
              <RemoveButton name={name} onClick={() => setItems(items.filter((_, at) => at !== index))} />
            </div>
            <div className="grid items-end gap-3 sm:grid-cols-3">
              <NumberField id={`${idPrefix}-use-${index}`} label={unit ? `Quantity (${unit})` : "Quantity"} value={item.quantity} onChange={(quantity) => set({ quantity })} />
              <NumberField id={`${idPrefix}-internal-${index}`} label="Internal capture share (0 to 1)" max={1} value={item.internalCaptureShare} onChange={(internalCaptureShare) => set({ internalCaptureShare })} />
              <NumberField id={`${idPrefix}-passby-${index}`} label="Pass-by share (0 to 1)" max={1} value={item.passByShare} onChange={(passByShare) => set({ passByShare })} />
            </div>
          </div>
        );
      })}
      <div className="flex items-end gap-2">
        <Field id={`${idPrefix}-add-use`} label="Add a land use">
          <select id={`${idPrefix}-add-use`} className="module-select" value={landUse} onChange={(event) => setLandUse(event.target.value)}>
            <option value="">Choose a land use</option>
            {DEFAULT_TRIP_GEN_RATES.map((rate) => <option key={rate.key} value={rate.key}>{rate.landUse}</option>)}
          </select>
        </Field>
        <Button
          type="button"
          variant="outline"
          disabled={!landUse}
          aria-label="Add land use"
          onClick={() => {
            setItems([...items, { rateKey: landUse }]);
            setLandUse("");
          }}
        >
          Add
        </Button>
      </div>
      <div className="grid items-end gap-3 sm:grid-cols-2">
        <NumberField id={`${idPrefix}-trip-length`} label="Average trip length (miles)" value={program.avgTripLengthMiles} onChange={(avgTripLengthMiles) => onChange({ ...program, avgTripLengthMiles })} />
        <Field id={`${idPrefix}-trip-basis`} label="Comparison basis">
          <select
            id={`${idPrefix}-trip-basis`}
            className="module-select"
            value={String(program.comparisonBasis ?? "")}
            onChange={(event) => onChange({ ...program, comparisonBasis: event.target.value })}
          >
            <option value="">Choose a basis</option>
            {TRIP_GEN_COMPARISON_BASES.map((basis) => <option key={basis} value={basis}>{TRIP_COMPARISON_BASIS_LABELS[basis]}</option>)}
          </select>
        </Field>
      </div>
      <Button type="button" variant="outline" size="sm" onClick={() => onChange(null)}>Remove trip generation</Button>
    </fieldset>
  );
}

/** The assumptions of one scenario entry, one labelled line each. */
export function ScenarioAssumptionFields({ idPrefix, draft, onChange }: {
  idPrefix: string;
  draft: AssumptionDraft;
  onChange: (draft: AssumptionDraft) => void;
}) {
  const nextId = useRef(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const { rows, program } = draft;
  const setRow = (id: string, change: Partial<AssumptionRow>) =>
    onChange({ ...draft, rows: rows.map((row) => (row.id === id ? { ...row, ...change } : row)) });
  const remove = (id: string) => {
    onChange({ ...draft, rows: rows.filter((row) => row.id !== id) });
    addButton.current?.focus();
  };

  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="text-sm font-medium">Assumptions</legend>
      <datalist id={`${idPrefix}-names`}>{NAMES.map((name) => <option key={name} value={name} />)}</datalist>
      {rows.map((row, index) => {
        const id = `${idPrefix}-${index}`;
        const props = {
          id,
          value: row.text,
          placeholder: "Not recorded",
          onChange: (event: { target: { value: string } }) => setRow(row.id, { text: event.target.value }),
        };
        const value = row.multiline ? <Textarea rows={3} {...props} /> : <Input {...props} />;
        return (
          <div key={row.id} className="flex items-end gap-2">
            {!row.path ? (
              <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                <Field id={`${id}-name`} label="Name">
                  <Input id={`${id}-name`} list={`${idPrefix}-names`} maxLength={120} autoFocus value={row.label} onChange={(event) => setRow(row.id, { label: event.target.value })} />
                </Field>
                <Field id={id} label="Value">{value}</Field>
              </div>
            ) : row.fixed ? (
              <div className="min-w-0 flex-1 break-words text-sm">
                <p className="font-medium">{row.label}</p>
                <p className="py-2 text-muted-foreground">{row.fixed}</p>
              </div>
            ) : (
              <Field id={id} label={row.label}>{value}</Field>
            )}
            {isGuidedRow(row) ? null : <RemoveButton name={row.label || "assumption"} onClick={() => remove(row.id)} />}
          </div>
        );
      })}
      {program ? (
        <TripGenerationFields idPrefix={`${idPrefix}-trips`} program={program} onChange={(next) => onChange({ ...draft, program: next })} />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          ref={addButton}
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange({ ...draft, rows: [...rows, { id: `new-${nextId.current++}`, path: null, label: "", text: "" }] })}
        >
          <Plus /> Add assumption
        </Button>
        {program ? null : (
          <Button type="button" variant="outline" size="sm" onClick={() => onChange({ ...draft, program: { lineItems: [] } })}>
            <Plus /> Add trip generation
          </Button>
        )}
      </div>
    </fieldset>
  );
}
