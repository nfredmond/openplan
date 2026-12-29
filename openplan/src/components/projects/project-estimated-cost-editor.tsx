"use client";

import { readTypedDecimal } from "@/lib/money/typed-amount";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { changedFields } from "@/lib/api/changed-fields";
import { useMemo, useState } from "react";
import type { DocumentLibraryEntry, LinkedDocumentLibraryEntry } from "@/lib/document-library/types";
import { formatProjectEstimate, projectEstimateDecimal } from "@/lib/projects/estimated-cost";
import { uploadKnowledgeBaseFile } from "@/lib/knowledge-base/upload-client";
import { CODE_DID_NOT_LOAD_NEXT_STEP } from "@/lib/ui/code-did-not-load";
import { describeRequestFailure } from "@/lib/http/request-failure";

type ProjectCostRecord = {
  id: string;
  workspace_id: string;
  estimated_cost_amount: number | string | null;
  estimated_cost_currency: string | null;
  estimated_cost_basis_year: number | null;
  estimated_cost_source_document_id: string | null;
};

type ProjectEstimatedCostEditorProps = {
  project: ProjectCostRecord;
  canWrite: boolean;
  documents: Array<Pick<DocumentLibraryEntry, "sourceId" | "id" | "title" | "projectId">>;
  estimateSource: LinkedDocumentLibraryEntry;
};

type CsvPreview = { columns: string[]; rows: string[][]; truncated: boolean };

function suggestedColumn(columns: string[], patterns: RegExp[]): string {
  const index = columns.findIndex((column) => patterns.some((pattern) => pattern.test(column.trim())));
  return index < 0 ? "" : String(index);
}

function currencyFromHeader(header: string): string {
  const match = header.trim().match(/(?:^|[_ (\-])([a-z]{3})\)?$/i);
  return match?.[1]?.toUpperCase() ?? "";
}

/** One reading for a typed amount and a CSV cell: a dollar sign and commas are allowed. */
function exactEstimate(raw: string): string {
  const entered = readTypedDecimal(raw, "estimated cost");
  if (!entered.ok) throw new Error(entered.message);
  if (entered.value === null) throw new Error("Give the estimated cost in dollars and cents, such as $1,250.50.");
  return projectEstimateDecimal(entered.value);
}

async function parseCsvPreview(text: string): Promise<CsvPreview> {
  // Fetched when a CSV is chosen, so the project page does not download the parser to open.
  const { parse: parseCsv } = await import("csv-parse/browser/esm/sync").catch(() => {
    throw new Error(`The CSV reader did not load. ${CODE_DID_NOT_LOAD_NEXT_STEP}`);
  });
  const parsed = parseCsv(text, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  }) as unknown[][];
  const [header = [], ...dataRows] = parsed;
  const columns = header.map((cell, index) => String(cell ?? "").trim() || `Column ${index + 1}`);
  return {
    columns,
    rows: dataRows.slice(0, 200).map((row) => columns.map((_, index) => String(row[index] ?? "").trim())),
    truncated: dataRows.length > 200,
  };
}

export function ProjectEstimatedCostEditor({
  project,
  canWrite,
  documents,
  estimateSource,
}: ProjectEstimatedCostEditorProps) {
  const router = useRouter();
  const [uploadedSources, setUploadedSources] = useState<Array<{ id: string; title: string }>>([]);
  const sourceOptions = useMemo(
    () => {
      const entries = estimateSource.entry ? [...documents, estimateSource.entry] : documents;
      const options = entries
        .filter((entry) => entry.sourceId === "knowledge_base" && entry.projectId === project.id)
        .map((entry) => ({ id: entry.id, title: entry.title }));
      return [...options, ...uploadedSources].filter((entry, index, all) =>
        all.findIndex((item) => item.id === entry.id) === index);
    },
    [documents, estimateSource.entry, project.id, uploadedSources]
  );
  const [amount, setAmount] = useState(project.estimated_cost_amount === null ? "" : String(project.estimated_cost_amount));
  const [currency, setCurrency] = useState(project.estimated_cost_currency ?? "");
  const [priceYear, setPriceYear] = useState(project.estimated_cost_basis_year === null ? "" : String(project.estimated_cost_basis_year));
  const [sourceDocumentId, setSourceDocumentId] = useState(project.estimated_cost_source_document_id ?? "");
  const typed = { amount, currency, priceYear, sourceDocumentId };
  const [saved, setSaved] = useState(typed);
  useLeaveWarning(Object.keys(changedFields(saved, typed)).length > 0);
  const [csvPreview, setCsvPreview] = useState<CsvPreview | null>(null);
  const [nameColumn, setNameColumn] = useState("");
  const [costColumn, setCostColumn] = useState("");
  const [currencyColumn, setCurrencyColumn] = useState("");
  const [candidateName, setCandidateName] = useState<string | null>(null);
  const [rename, setRename] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [feedbackRow, setFeedbackRow] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function chooseCandidate(name: string | null) {
    setCandidateName(name);
    setRename(false);
  }

  async function save(estimatedCost: Record<string, unknown> | null) {
    setSaving(true);
    setFeedbackRow(null);
    setMessage(null);
    try {
      const payload: Record<string, unknown> = { estimatedCost };
      // A candidate row prices this project. Its name is a separate choice.
      if (estimatedCost && candidateName && rename) payload.name = candidateName;
      const response = await fetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not save the estimate.");
      setSaved(typed);
      setMessage(!estimatedCost
        ? "Estimated project cost cleared."
        : payload.name ? "Estimated cost and project name saved." : "Estimated cost saved.");
      chooseCandidate(null);
      router.refresh();
    } catch (error) {
      setMessage(describeRequestFailure(error, "save the estimate"));
    } finally {
      setSaving(false);
    }
  }

  async function uploadCsv(file: File) {
    setUploading(true);
    setFeedbackRow(null);
    setMessage(null);
    try {
      const preview = await parseCsvPreview(await file.text());
      if (preview.columns.length === 0 || preview.rows.length === 0) {
        throw new Error("This CSV has no header and project rows to review.");
      }
      const response = await uploadKnowledgeBaseFile(file, {
        workspaceId: project.workspace_id,
        projectId: project.id,
        docKind: "other",
        contentType: file.type || "text/csv",
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        warning?: string;
        document?: { id: string; title: string };
      };
      if (!response.ok || !body.document) throw new Error(body.error ?? "Could not store the CSV.");
      if (body.warning) throw new Error(body.warning);
      const document = body.document;

      setCsvPreview(preview);
      setNameColumn(suggestedColumn(preview.columns, [/^name$/i, /project.*name/i, /^title$/i]));
      const suggestedCost = suggestedColumn(preview.columns, [/cost/i, /amount/i, /estimate/i]);
      setCostColumn(suggestedCost);
      setCurrencyColumn(suggestedColumn(preview.columns, [/currency/i]));
      if (suggestedCost) setCurrency(currencyFromHeader(preview.columns[Number(suggestedCost)] ?? ""));
      setSourceDocumentId(document.id);
      setUploadedSources((current) => current.some((option) => option.id === document.id)
        ? current
        : [...current, { id: document.id, title: document.title }]);
      chooseCandidate(null);
      setMessage(`${document.title} is stored and indexed. Review one row before applying it.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read this CSV.");
    } finally {
      setUploading(false);
    }
  }

  function selectCandidate(row: string[], index: number) {
    setFeedbackRow(index);
    if (nameColumn === "" || costColumn === "") {
      setMessage("Choose the name and cost columns first.");
      return;
    }
    const name = row[Number(nameColumn)]?.trim() ?? "";
    let parsedAmount: string;
    try {
      parsedAmount = exactEstimate(row[Number(costColumn)] ?? "");
    } catch (error) {
      setMessage(`${name || "Candidate"}: ${error instanceof Error ? error.message : "Could not read the estimate."}`);
      return;
    }
    const selectedCurrency = currencyColumn
      ? (row[Number(currencyColumn)] ?? "").trim().toUpperCase()
      : currency.trim().toUpperCase();
    if (!name || !/^[A-Z]{3}$/.test(selectedCurrency)) {
      setMessage(name ? `${name}: Enter a three-letter currency code.` : "Choose a row with a project name.");
      return;
    }
    setAmount(parsedAmount);
    setCurrency(selectedCurrency);
    chooseCandidate(name);
    setMessage(`${name} selected. Save below to use its cost for this project.`);
  }

  function submitEstimate() {
    setFeedbackRow(null);
    try {
      const exactAmount = exactEstimate(amount);
      const year = priceYear.trim();
      if (year && (!/^\d{4}$/.test(year) || Number(year) < 1800 || Number(year) > 3000)) {
        throw new Error("Enter one whole price year from 1800 through 3000, or leave it unknown.");
      }
      void save({ amount: exactAmount, currency: currency.trim().toUpperCase(), basisYear: year ? Number(year) : null, sourceDocumentId: sourceDocumentId || null });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not read the estimate.");
    }
  }

  const currentSource = estimateSource.entry;
  const sourceDisclosure = estimateSource.status === "pending"
    ? "The linked source document is not available yet because the document schema is pending."
    : estimateSource.status === "failed"
      ? "The linked source document could not be checked. Try again when the connection or access recovers."
      : project.estimated_cost_source_document_id
        ? "The linked source document is missing or is not readable for this project."
        : "No source document linked.";

  return (
    <article className="module-section-surface min-w-0 max-w-full" aria-labelledby="estimated-project-cost-heading">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 id="estimated-project-cost-heading" className="module-section-title">Planning-level cost estimate</h2>
          <p className="module-section-description">
            Separate from the funding need, awards and project budget below.
          </p>
        </div>
      </div>

      {project.estimated_cost_amount !== null && project.estimated_cost_currency ? (
        <div className="mt-4 rounded-lg border bg-background/70 p-3 text-sm">
          <p className="font-semibold">{formatProjectEstimate(project.estimated_cost_amount, project.estimated_cost_currency)}</p>
          <p className="text-muted-foreground">
            {project.estimated_cost_basis_year ? `Price year ${project.estimated_cost_basis_year}. ` : "Price year not entered. "}
            {currentSource
              ? `Source: ${currentSource.title}.`
              : sourceDisclosure}
          </p>
          {currentSource ? (
            currentSource.downloadHref ? (
              <a className="mt-2 inline-block break-words font-medium underline" href={currentSource.downloadHref}>
                Open supporting cost estimate
              </a>
            ) : (
              <p className="mt-2 text-muted-foreground">The linked source has no stored original file to open.</p>
            )
          ) : null}
        </div>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">No planning-level cost estimate has been entered.</p>
      )}

      {canWrite ? (
        <>
          <section className="mt-5 min-w-0 rounded-lg border bg-secondary p-4" aria-labelledby="csv-project-candidate-heading">
            <h3 id="csv-project-candidate-heading" className="font-semibold">Project candidate import</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              OpenPlan stores and indexes the file, then lets you review one row before you use its cost.
            </p>
            <label className="mt-3 grid max-w-md gap-1 text-sm">
              Project candidates CSV
              <input className="max-w-full min-w-0 rounded-md border bg-background px-3 py-2" type="file" accept=".csv,text/csv" disabled={uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadCsv(file); }} />
            </label>
            {uploading ? <p className="mt-2 text-sm text-muted-foreground">Reading and storing the CSV…</p> : null}

            {csvPreview ? (
              <div className="mt-4 space-y-3">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {([
                    ["Project name column", nameColumn, setNameColumn, true],
                    ["Estimated cost column", costColumn, setCostColumn, true],
                    ["Currency column", currencyColumn, setCurrencyColumn, false],
                  ] as const).map(([label, selected, setter, required]) => (
                    <label className="grid gap-1 text-sm" key={String(label)}>
                      {label}{required ? " (required)" : " (optional)"}
                      <select className="rounded-md border bg-background px-3 py-2" value={String(selected)} onChange={(event) => { setFeedbackRow(null); setMessage(null); (setter as (value: string) => void)(event.target.value); }}>
                        <option value="">Choose a column</option>
                        {csvPreview.columns.map((column, index) => <option key={`${column}-${index}`} value={index}>{column}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="overflow-x-auto rounded-md border bg-background">
                  <table className="min-w-full text-left text-sm">
                    <thead><tr>{csvPreview.columns.map((column, index) => <th className="border-b px-3 py-2 font-medium" key={`${column}-${index}`}>{column}</th>)}<th className="border-b px-3 py-2">Review</th></tr></thead>
                    <tbody>{csvPreview.rows.map((row, rowIndex) => <tr className="border-b last:border-0" key={rowIndex}>{row.map((cell, cellIndex) => <td className="px-3 py-2" key={cellIndex}>{cell || "—"}</td>)}<td className="px-3 py-2"><button className="rounded-md border px-2 py-1 whitespace-nowrap" type="button" onClick={() => selectCandidate(row, rowIndex)}>Use this candidate</button>
                      {feedbackRow === rowIndex && message ? <p className="mt-2 w-44 break-words text-sm" role="status">{message}</p> : null}</td></tr>)}</tbody>
                  </table>
                </div>
                {csvPreview.truncated ? <p className="text-sm text-muted-foreground">Showing the first 200 rows. The complete file is stored and indexed.</p> : null}
              </div>
            ) : null}
          </section>

          <form className="mt-4 grid min-w-0 gap-3 md:grid-cols-4" onSubmit={(event) => { event.preventDefault(); submitEstimate(); }}>
            <label className="grid gap-1 text-sm">Amount<input className="rounded-md border bg-background px-3 py-2" inputMode="decimal" required min="0.01" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            <label className="grid gap-1 text-sm">Currency<input className="rounded-md border bg-background px-3 py-2" required minLength={3} maxLength={3} placeholder="USD" value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} /></label>
            <label className="grid gap-1 text-sm">Price year (optional)<input className="rounded-md border bg-background px-3 py-2" type="number" min={1800} max={3000} value={priceYear} onChange={(event) => setPriceYear(event.target.value)} /></label>
            <label className="grid gap-1 text-sm">Source document (optional)<select className="rounded-md border bg-background px-3 py-2" value={sourceDocumentId} onChange={(event) => setSourceDocumentId(event.target.value)}><option value="">No document linked</option>{sourceDocumentId && !sourceOptions.some((option) => option.id === sourceDocumentId) ? <option value={sourceDocumentId}>Linked source unavailable</option> : null}{sourceOptions.map((option) => <option key={option.id} value={option.id}>{option.title}</option>)}</select></label>
            {candidateName ? (
              <label className="flex items-start gap-2 text-sm md:col-span-4">
                <input type="checkbox" className="mt-1" checked={rename} onChange={(event) => setRename(event.target.checked)} />
                <span className="min-w-0 break-words">Also rename this project to {candidateName}</span>
              </label>
            ) : null}
            <div className="flex flex-wrap items-center gap-2 md:col-span-4">
              <button className="rounded-md bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60" type="submit" disabled={saving}>{saving ? "Saving…" : "Save estimated cost"}</button>
              {project.estimated_cost_amount !== null ? <button className="rounded-md border px-3 py-2 text-sm" type="button" disabled={saving} onClick={() => void save(null)}>Clear estimate</button> : null}
              {feedbackRow === null && message ? <p className="text-sm text-muted-foreground" role="status">{message}</p> : null}
            </div>
          </form>
        </>
      ) : null}
    </article>
  );
}
