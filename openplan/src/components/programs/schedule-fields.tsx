"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { reviewScheduleCsv, type ImportRow, type Schedule } from "@/lib/programs/schedule";

const size = 10;
type Options = { id: string; name: string }[];

export function ScheduleFields({ value, change, projects, onReview }: {
  value: Schedule; change: (schedule: Schedule) => void; projects: Options; onReview: (active: boolean) => void;
}) {
  const [page, setPage] = useState(0);
  const [review, setReview] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  const { years, lines, limits } = value;
  const allowed = review.flatMap(row => "line" in row ? [row.line] : []);
  const funds = new Set([...lines, ...limits].map(item => item.fund).filter(Boolean));
  const phases = new Set(lines.map(item => item.phase).filter(Boolean));
  const first = Math.min(page, Math.max(0, Math.ceil(lines.length / size) - 1)) * size;

  async function preview(file: File) {
    setError("");
    setBusy(true);
    onReview(true);
    try {
      if (file.size > 2_000_000) throw new Error("Choose a CSV under 2 MB.");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      setReview(await reviewScheduleCsv(text, value));
    } catch (problem) {
      setError(problem instanceof TypeError ? "Save the CSV as UTF-8 and try again." : (problem as Error).message);
      onReview(false);
    } finally { setBusy(false); }
  }

  function closeReview() {
    setReview([]);
    onReview(false);
  }

  function amountFields(group: "limits" | "lines", index: number) {
    const item = value[group][index];
    const edit = (key: "year" | "fund" | "amount", next: string) =>
      change({ ...value, [group]: value[group].map((row, i) => i === index ? { ...row, [key]: next } : row) });
    return <>
      <label>Fund<Input name={`${group}.${index}.fund`} list={id + "funds"} value={item.fund} onChange={e => edit("fund", e.target.value)} /></label>
      <label>Year<select name={`${group}.${index}.year`} className="block h-11 w-full min-w-0 rounded-xl border bg-background px-2" value={item.year} onChange={e => edit("year", e.target.value)}>
        <option value="">Choose year</option>
        {item.year && !years.some(y => y.label === item.year) && <option value={item.year}>{item.year} (removed)</option>}
        {years.map((y,i) => y.label && <option key={i} value={y.label}>{y.label}</option>)}
      </select></label>
      <label>{group === "limits" ? "Limit" : "Amount"}<Input name={`${group}.${index}.amount`} inputMode="decimal" value={item.amount} onChange={e => edit("amount", e.target.value)} /></label>
      <Button type="button" variant="outline" onClick={() => change({ ...value, [group]: value[group].filter((_, i) => i !== index) })}>
        {group === "limits" ? "Remove limit" : "Remove line"}
      </Button>
    </>;
  }

  return <div className="min-w-0 space-y-3 text-sm">
    <fieldset disabled={busy || !!review.length} className="grid min-w-0 gap-3">
      <legend className="font-semibold">Program years</legend>
      {years.map((year, i) => <div key={i} className="grid min-w-0 items-end gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {(["label","start","end"] as const).map((field, j) => <label key={field} className="min-w-0">
          {["Year name","Start date","End date"][j]}
          <Input type={j ? "date" : "text"} name={`years.${i}.${field}`} value={year[field]}
            onChange={e => change({ ...value, years: years.map((y,n) => i === n ? { ...y, [field]: e.target.value } : y) })} />
        </label>)}
        <Button type="button" variant="outline" disabled={years.length === 1}
          onClick={() => change({ ...value, years: years.filter((_,n) => n !== i) })}>Remove year</Button>
      </div>)}
      <Button type="button" className="justify-self-start" variant="outline" disabled={years.length >= 30}
        onClick={() => change({ ...value, years: [...years, { label: "", start: "", end: "" }] })}>Add year</Button>
      <datalist id={id + "funds"}>{[...funds].map(name => <option key={name} value={name} />)}</datalist>
      <datalist id={id + "phases"}>{[...phases].map(name => <option key={name} value={name} />)}</datalist>
      <datalist id={id + "projects"}>{projects.map(project => <option key={project.id} value={project.name} />)}</datalist>
      <h4 className="font-semibold">Fund limits</h4>
      {limits.map((_, i) => <div key={i} className="grid min-w-0 items-end gap-2 sm:grid-cols-2 xl:grid-cols-4">{amountFields("limits", i)}</div>)}
      <Button type="button" variant="outline" className="justify-self-start"
        onClick={() => change({ ...value, limits: [...limits, { fund: "", year: "", amount: "" }] })}>Add limit</Button>
      <h4 className="font-semibold">Project lines ({lines.length})</h4>
      {lines.slice(first, first + size).map((item, n) => {
        const i = first + n;
        function edit(fields: Partial<typeof item>) {
          change({ ...value, lines: lines.map((row, index) => index === i ? { ...row, ...fields } : row) });
        }
        return <fieldset key={i} className="grid min-w-0 items-end gap-2 rounded-xl border p-3 sm:grid-cols-2 xl:grid-cols-3">
          <legend>Line {i + 1}</legend>
          <label>Project<Input name={`lines.${i}.project`} list={id + "projects"} value={item.project} onChange={e => {
            const project = e.target.value, matches = projects.filter(p => p.name === project);
            edit({ project, projectId: matches.length === 1 ? matches[0].id : null });
          }} /></label>
          <label>Phase<Input name={`lines.${i}.phase`} list={id + "phases"} value={item.phase} onChange={e => edit({ phase: e.target.value })} /></label>
          {amountFields("lines", i)}
          {item.projectId && !projects.some(project => project.id === item.projectId) &&
            <Button type="button" variant="outline" onClick={() => edit({ projectId: null })}>Keep name only</Button>}
        </fieldset>;
      })}
      <div className="flex flex-wrap items-center gap-2">
        {lines.length > size && <>
          <Button type="button" variant="outline" disabled={!first} onClick={() => setPage(first / size - 1)}>Previous lines</Button>
          <label>Lines <select className="rounded border bg-background p-2" value={first / size} onChange={e => setPage(Number(e.target.value))}>
            {Array.from({ length: Math.ceil(lines.length / size) }, (_, i) =>
              <option key={i} value={i}>{i * size + 1} to {Math.min(lines.length, (i + 1) * size)}</option>)}
          </select></label>
          <Button type="button" variant="outline" disabled={first + size >= lines.length} onClick={() => setPage(first / size + 1)}>Next lines</Button>
        </>}
        <Button type="button" variant="outline" onClick={() => {
          change({ ...value, lines: [...lines, { project: "", projectId: null, phase: "", fund: "", year: "", amount: "" }] });
          setPage(Math.floor(lines.length / size));
        }}>Add line</Button>
      </div>
      <label className="min-w-0">Import CSV · Project, Phase, Fund, Year, Amount
        <Input type="file" accept=".csv,text/csv" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void preview(file);
        }} />
      </label>
    </fieldset>
    {busy && <p role="status">Reading CSV…</p>}
    {error && <p role="alert">{error}</p>}
    {!!review.length && <section aria-label="CSV review" className="space-y-2">
      <h4 className="font-semibold">CSV review · {allowed.length} to add · {review.length - allowed.length} skipped</h4>
      <ol tabIndex={0} className="max-h-80 overflow-auto [overflow-wrap:anywhere]">
        {review.map(row => <li key={row.row} className="border-t py-2">Row {row.row} · {row.fields.join(" · ")}
          {"error" in row ? <strong className="block text-destructive">Skipped · {row.error}</strong> : <strong className="block">Add</strong>}
        </li>)}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!allowed.length} onClick={() => {
          setPage(Math.floor(lines.length / size));
          change({ ...value, lines: [...lines, ...allowed] });
          closeReview();
        }}>Add reviewed rows</Button>
        <Button type="button" variant="outline" onClick={closeReview}>Cancel import</Button>
      </div>
    </section>}
  </div>;
}
