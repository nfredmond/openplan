"use client";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";

import { typedAmountOrThrow } from "@/lib/money/typed-amount";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { changedFields } from "@/lib/api/changed-fields";
import { AssigneePicker } from "@/components/workspaces/assignee-picker";
import { useEntryRefusal, type Refusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatMoney } from "@/lib/money/format";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { describeRequestFailure } from "@/lib/http/request-failure";

type StaffRow = {
  id: string;
  name: string;
  title: string | null;
  defaultLaborCategory: string | null;
  active: boolean;
  userId?: string | null;
};

type RateTableRow = {
  id: string;
  name: string;
  engagementId: string | null;
  engagementTitle: string | null;
  effectiveDate: string | null;
  entries: Array<{ laborCategory: string; hourlyRate: number }>;
};

type StaffAndRatesPanelProps = {
  workspaceId: string;
  canWrite: boolean;
  staff: StaffRow[];
  rateTables: RateTableRow[];
  engagements: Array<{ id: string; title: string }>;
};

type RateEntryDraft = { key: number; laborCategory: string; hourlyRate: string };

function rateDrafts(entries: RateTableRow["entries"]): RateEntryDraft[] {
  return entries.map((entry, index) => ({
    key: index,
    laborCategory: entry.laborCategory,
    hourlyRate: String(entry.hourlyRate),
  }));
}

function rateEntries(drafts: RateEntryDraft[]) {
  return drafts.flatMap((draft) => {
    const laborCategory = draft.laborCategory.trim();
    const hourlyRate = typedAmountOrThrow(draft.hourlyRate, "hourly rate");
    if (!laborCategory && hourlyRate === null) return [];
    if (!laborCategory || hourlyRate === null) throw new Error("Enter both the labor category and hourly rate.");
    return [{ laborCategory, hourlyRate }];
  });
}

/** The path of a row in what `rateEntries` sends, which leaves blank rows out. */
function entryPaths(drafts: RateEntryDraft[]) {
  const rows = drafts.filter((row) => row.laborCategory.trim() || row.hourlyRate.trim());
  return new Map(rows.map((row, index) => [row.key, `entries.${index}`]));
}

/**
 * Compact management of the two lookup sets behind time billing: the staff
 * roster and the rate tables. Deliberately minimal — a listing plus inline
 * create and inline edit for each; there are no separate pages for these
 * records.
 *
 * THE EDIT HALF WAS MISSING UNTIL 2026-08-12. `PATCH
 * /api/invoicing/staff/[staffId]` and `PATCH
 * /api/invoicing/rate-tables/[rateTableId]` were both built — the rate-table one
 * replacing a whole entry set with a compensating rollback if the insert fails —
 * and neither had a caller anywhere in the product. A firm could add a person
 * and a price and then never change either: a departing staff member stayed
 * Active forever, and next year's rates needed a second table with a
 * near-identical name. Both are the ordinary yearly act of a consultancy, so the
 * controls belong here, next to the listing where the stale value is visible.
 */
export function StaffAndRatesPanel({
  workspaceId,
  canWrite,
  staff,
  rateTables,
  engagements,
}: StaffAndRatesPanelProps) {
  const router = useRouter();
  const [staffSaved,setStaffSaved]=useState(false);
  const [staffOpen, setStaffOpen] = useState(false);
  const staffFocus=useInlineFormFocus<HTMLButtonElement>(staffOpen);
  const [staffName, setStaffName] = useState("");
  const [staffTitle, setStaffTitle] = useState("");
  const [staffUserId, setStaffUserId] = useState<string | null>(null);
  const [staffCategory, setStaffCategory] = useState("");
  const [tableSaved,setTableSaved]=useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const tableFocus=useInlineFormFocus<HTMLButtonElement>(tableOpen);
  const [tableName, setTableName] = useState("");
  const [tableEngagementId, setTableEngagementId] = useState("");
  const [tableEffectiveDate, setTableEffectiveDate] = useState("");
  const [entryDrafts, setEntryDrafts] = useState<RateEntryDraft[]>([{ key: 0, laborCategory: "", hourlyRate: "" }]);
  const paths = entryPaths(entryDrafts);
  const staffRefusal = useEntryRefusal();
  const tableRefusal = useEntryRefusal();
  const [savingStaff, setSavingStaff] = useState(false);
  const [savingTable, setSavingTable] = useState(false);
  const [staffError, setStaffError] = useState<string | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);
  useLeaveWarning(
    (staffOpen && Boolean(staffName || staffTitle || staffUserId || staffCategory)) ||
      (tableOpen &&
        (Boolean(tableName || tableEngagementId || tableEffectiveDate) ||
          entryDrafts.some((draft) => draft.laborCategory || draft.hourlyRate)))
  );

  async function handleCreateStaff(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStaffError(null);
    staffRefusal.clear();
    setSavingStaff(true);
    try {
      const response = await fetch("/api/invoicing/staff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          name: staffName,
          userId: staffUserId ?? undefined,
          title: staffTitle || undefined,
          defaultLaborCategory: staffCategory || undefined,
        }),
      });
      const payload = (await response.json()) as { error?: string; details?: string; problem?: string; field?: string };
      if (!response.ok) {
        if (payload.field && staffRefusal.refuse(payload)) return;
        throw new Error(payload.details || payload.error || "Failed to create staff record");
      }
      setStaffName("");
      setStaffUserId(null);
      setStaffTitle("");
      setStaffCategory("");
      setStaffOpen(false);
      setStaffSaved(true);
      router.refresh();
    } catch (submitError) {
      setStaffError(describeRequestFailure(submitError, "save the staff record"));
    } finally {
      setSavingStaff(false);
    }
  }

  async function handleCreateRateTable(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTableError(null);
    tableRefusal.clear();

    setSavingTable(true);
    try {
      const entries = rateEntries(entryDrafts);
      const response = await fetch("/api/invoicing/rate-tables", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          name: tableName,
          engagementId: tableEngagementId || undefined,
          effectiveDate: tableEffectiveDate || undefined,
          entries: entries.length > 0 ? entries : undefined,
        }),
      });
      const payload = (await response.json()) as { error?: string; details?: string; problem?: string; field?: string };
      if (!response.ok) {
        if (payload.field && tableRefusal.refuse(payload)) return;
        throw new Error(payload.details || payload.error || "Failed to create rate table");
      }
      setTableName("");
      setTableEngagementId("");
      setTableEffectiveDate("");
      setEntryDrafts([{ key: 0, laborCategory: "", hourlyRate: "" }]);
      setTableOpen(false);
      setTableSaved(true);
      router.refresh();
    } catch (submitError) {
      setTableError(describeRequestFailure(submitError, "save the rate table"));
    } finally {
      setSavingTable(false);
    }
  }

  return (
    <div id="staff-time-access" className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3 border border-border/60 bg-background/70 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-muted-foreground">Staff</p>
          {staffSaved && <span role="status" className="text-sm">Saved.</span>}
          {canWrite && !staffOpen ? (
            <button ref={staffFocus.triggerRef} type="button" className="openplan-inline-label" onClick={() => {setStaffSaved(false);setStaffOpen(true);}}>
              Add staff
            </button>
          ) : null}
        </div>

        {staff.length === 0 ? (
          <p className="text-sm text-muted-foreground">No staff recorded yet. Staff need not be OpenPlan users.</p>
        ) : (
          <ul className="space-y-2">
            {staff.map((member) => (
              <StaffRowEditor key={member.id} workspaceId={workspaceId} canWrite={canWrite} member={member} />
            ))}
          </ul>
        )}

        {canWrite && staffOpen ? (
          <form className="border-t border-border/50 pt-3" ref={staffFocus.formRef} onSubmit={handleCreateStaff} {...staffRefusal.pressed}><fieldset disabled={savingStaff} className="min-w-0 space-y-2">
            <div className="grid gap-2 md:grid-cols-3">
              <Input
                aria-label="Staff name"
                name="name"
                value={staffName}
                onChange={(event) => setStaffName(event.target.value)}
                placeholder="Name"
                required
              />
              <Input
                aria-label="Staff title"
                name="title"
                value={staffTitle}
                onChange={(event) => setStaffTitle(event.target.value)}
                placeholder="Title"
              />
              <Input
                aria-label="Default labor category"
                name="defaultLaborCategory"
                value={staffCategory}
                onChange={(event) => setStaffCategory(event.target.value)}
                placeholder="Default labor category"
              />
            </div>
            <p className="text-sm text-muted-foreground">Link a team account so this person can enter their own draft OWP time. No client contract is required.</p>
            <AssigneePicker workspaceId={workspaceId} value={staffUserId} onChange={setStaffUserId} label="Staff workspace account" disabled={savingStaff}/>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="sm">
                {savingStaff ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving…
                  </span>
                ) : (
                  "Create staff record"
                )}
              </Button>
              <button
                type="button"
                className="openplan-inline-label openplan-inline-label-muted"
                onClick={() => { staffRefusal.clear(); setStaffError(null); setStaffOpen(false); }}
              >
                Cancel
              </button>
            </div>
            {staffError && <p role="alert" className="text-sm text-destructive">{staffError}</p>}
          </fieldset></form>
        ) : null}
      </div>

      <div className="space-y-3 border border-border/60 bg-background/70 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-muted-foreground">Rate tables</p>
          {tableSaved && <span role="status" className="text-sm">Saved.</span>}
          {canWrite && !tableOpen ? (
            <button ref={tableFocus.triggerRef} type="button" className="openplan-inline-label" onClick={() => {setTableSaved(false);setTableOpen(true);}}>
              Add rate table
            </button>
          ) : null}
        </div>

        {rateTables.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No rate tables yet. Without one, pulled time has no price and every line needs a manual amount.
          </p>
        ) : (
          <ul className="space-y-2">
            {rateTables.map((table) => (
              <RateTableRowEditor
                key={table.id}
                workspaceId={workspaceId}
                canWrite={canWrite}
                table={table}
                engagements={engagements}
              />
            ))}
          </ul>
        )}

        {canWrite && tableOpen ? (
          <form className="border-t border-border/50 pt-3" ref={tableFocus.formRef} onSubmit={handleCreateRateTable} {...tableRefusal.pressed}><fieldset disabled={savingTable} className="min-w-0 space-y-2">
            <div className="grid gap-2 md:grid-cols-2">
              <Input
                aria-label="Rate table name"
                name="name"
                value={tableName}
                onChange={(event) => setTableName(event.target.value)}
                placeholder="Table name"
                required
              />
              <select
                aria-label="Rate table contract"
                name="engagementId"
                className="module-select"
                value={tableEngagementId}
                onChange={(event) => setTableEngagementId(event.target.value)}
              >
                <option value="">Workspace default table</option>
                {engagements.map((engagement) => (
                  <option key={engagement.id} value={engagement.id}>
                    {engagement.title}
                  </option>
                ))}
              </select>
              <EffectiveFromField label="Effective from" value={tableEffectiveDate} onChange={setTableEffectiveDate} />
            </div>
            {entryDrafts.map((draft, index) => (
              <div key={draft.key} className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                <Input
                  aria-label={`Labor category ${index + 1}`}
                  name={`${paths.get(draft.key) ?? "blank"}.laborCategory`}
                  value={draft.laborCategory}
                  onChange={(event) =>
                    setEntryDrafts((current) =>
                      current.map((row) => (row.key === draft.key ? { ...row, laborCategory: event.target.value } : row))
                    )
                  }
                  placeholder="Labor category"
                />
                <Input
                  aria-label={`Hourly rate ${index + 1}`}
                  name={`${paths.get(draft.key) ?? "blank"}.hourlyRate`}
                  type="text"
                  inputMode="decimal"
                  value={draft.hourlyRate}
                  onChange={(event) =>
                    setEntryDrafts((current) =>
                      current.map((row) => (row.key === draft.key ? { ...row, hourlyRate: event.target.value } : row))
                    )
                  }
                  placeholder="Hourly rate"
                />
                <button
                  type="button"
                  className="openplan-inline-label openplan-inline-label-muted"
                  onClick={() =>
                    setEntryDrafts((current) =>
                      current.length > 1 ? current.filter((row) => row.key !== draft.key) : current
                    )
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="openplan-inline-label"
                onClick={() =>
                  setEntryDrafts((current) => [
                    ...current,
                    { key: (current[current.length - 1]?.key ?? 0) + 1, laborCategory: "", hourlyRate: "" },
                  ])
                }
              >
                Add category
              </button>
              <Button type="submit" size="sm">
                {savingTable ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving…
                  </span>
                ) : (
                  "Create rate table"
                )}
              </Button>
              <button
                type="button"
                className="openplan-inline-label openplan-inline-label-muted"
                onClick={() => { tableRefusal.clear(); setTableError(null); setTableOpen(false); }}
              >
                Cancel
              </button>
            </div>
            {tableError && <p role="alert" className="text-sm text-destructive">{tableError}</p>}
          </fieldset></form>
        ) : null}
      </div>
    </div>
  );
}

function EffectiveFromField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="space-y-1 text-xs font-medium">
      <span>Effective from</span>
      <Input type="date" name="effectiveDate" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />
      <span className="block font-normal text-muted-foreground">Leave blank for your oldest rates.</span>
    </label>
  );
}

/** Shared PATCH shape for both editors: send the change, surface the server's own words. False when `refuse` said it at its box. */
async function patchJson(url: string, body: Record<string, unknown>, fallback: string, refuse: (refusal: Refusal) => boolean): Promise<boolean> {
  const response = await fetch(url, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => null)) as (Refusal & { details?: string }) | null;
  if (!response.ok) {
    if (payload?.field && refuse(payload)) return false;
    throw new Error(payload?.details || payload?.error || fallback);
  }
  return true;
}

/** A person's details as the save sends them. An emptied text clears the field. */
const staffDetails = (person: Pick<StaffRow, "name" | "title" | "defaultLaborCategory" | "userId">) => ({
  name: person.name.trim(),
  title: person.title?.trim() || null,
  defaultLaborCategory: person.defaultLaborCategory?.trim() || null,
  userId: person.userId ?? null,
});

/**
 * One staff row, with the two changes a firm actually makes: correcting how the
 * person is recorded, and retiring them. Retiring is a status change rather than
 * a delete — their logged time is on invoices already, and a roster that can
 * lose a name loses the person behind a billed hour.
 */
function StaffRowEditor({
  workspaceId,
  canWrite,
  member,
}: {
  workspaceId: string;
  canWrite: boolean;
  member: StaffRow;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const focus=useInlineFormFocus<HTMLButtonElement, HTMLFieldSetElement>(open);
  const [confirmed,setConfirmed]=useState(false);
  const [name, setName] = useState(member.name);
  const [title, setTitle] = useState(member.title ?? "");
  const [category, setCategory] = useState(member.defaultLaborCategory ?? "");
  const [userId, setUserId] = useState<string | null>(member.userId ?? null);
  // The person as they stood when the form opened.
  const [opened, setOpened] = useState(member);
  const [busy, setBusy] = useState<"save" | "active" | null>(null);
  // Only what was changed here, so an older page does not undo a colleague's edit.
  const changes = changedFields(staffDetails(opened), staffDetails({ name, title, defaultLaborCategory: category, userId }));
  useLeaveWarning(open && Object.keys(changes).length > 0);
  const [error, setError] = useState<string | null>(null);
  const refusal = useEntryRefusal();

  function openForm() {
    setConfirmed(false);
    setError(null);
    setName(member.name);
    setUserId(member.userId ?? null);
    setTitle(member.title ?? "");
    setCategory(member.defaultLaborCategory ?? "");
    setOpened(member);
    setOpen(true);
  }

  async function run(kind: "save" | "active", body: Record<string, unknown>) {
    setError(null);
    refusal.clear();
    if (Object.keys(body).length === 0) {
      setOpen(false);
      return;
    }
    setConfirmed(false);
    setBusy(kind);
    try {
      if (!(await patchJson(`/api/invoicing/staff/${member.id}`, { workspaceId, ...body }, "Could not save this staff record.", refusal.refuse))) return;
      setOpen(false);
      setConfirmed(true);
      router.refresh();
    } catch (cause) {
      setError(describeRequestFailure(cause, "save the staff record"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="border border-border/50 bg-background/80 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">{member.name}</p>
          <p className="text-xs text-muted-foreground">
            {member.title ?? "No title"}
            {member.defaultLaborCategory ? ` · ${member.defaultLaborCategory}` : " · No default labor category"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={member.active ? "success" : "neutral"}>
            {member.active ? "Active" : "Inactive"}
          </StatusBadge>
          {confirmed && <span role="status" className="text-sm">Saved.</span>}
          {canWrite && !open ? (
            <>
              <button type="button" ref={focus.triggerRef} className="openplan-inline-label" onClick={openForm}>
                Edit
              </button>
              <button
                type="button"
                className="openplan-inline-label openplan-inline-label-muted"
                onClick={() => void run("active", { active: !member.active })}
                disabled={busy === "active"}
              >
                {member.active ? "Retire" : "Reinstate"}
              </button>
            </>
          ) : null}
        </div>
      </div>

      {canWrite && open ? (
        <fieldset ref={focus.formRef} disabled={busy !== null} {...refusal.pressed} className="mt-2 min-w-0 space-y-2 border-t border-border/50 pt-2">
          <div className="grid gap-2 md:grid-cols-3">
            <Input aria-label={`Name for ${member.name}`} name="name" value={name} onChange={(event) => setName(event.target.value)} />
            <Input
              aria-label={`Title for ${member.name}`}
              name="title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Title"
            />
            <Input
              aria-label={`Default labor category for ${member.name}`}
              name="defaultLaborCategory"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="Default labor category"
            />
          </div>
          <AssigneePicker workspaceId={workspaceId} value={userId} onChange={setUserId} label={`Workspace account for ${member.name}`} disabled={busy !== null}/>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              disabled={busy === "save" || name.trim() === ""}
              onClick={() => void run("save", changes)}
            >
              {busy === "save" ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving…
                </span>
              ) : (
                "Save staff record"
              )}
            </Button>
            <button
              type="button"
              className="openplan-inline-label openplan-inline-label-muted"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </fieldset>
      ) : null}

      {error ? <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-200">{error}</p> : null}
    </li>
  );
}

/**
 * One rate table, repriceable in place.
 *
 * The entry list sent on save REPLACES the table's whole entry set — that is the
 * route's contract, and it is why the editor opens pre-filled with every current
 * category rather than empty: saving a partially-typed list would silently
 * delete the categories left out. Removing a row here is therefore how a
 * category is dropped, and the button says so.
 */
function RateTableRowEditor({
  workspaceId,
  canWrite,
  table,
  engagements,
}: {
  workspaceId: string;
  canWrite: boolean;
  table: RateTableRow;
  engagements: Array<{ id: string; title: string }>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const focus=useInlineFormFocus<HTMLButtonElement, HTMLFieldSetElement>(open);
  const [confirmed,setConfirmed]=useState(false);
  const [name, setName] = useState(table.name);
  const [engagementId, setEngagementId] = useState(table.engagementId ?? "");
  const [effectiveDate, setEffectiveDate] = useState(table.effectiveDate ?? "");
  const [drafts, setDrafts] = useState(() => rateDrafts(table.entries));
  const paths = entryPaths(drafts);
  // The table as it stood when the form opened.
  const [opened, setOpened] = useState(table);
  const [busy, setBusy] = useState(false);
  const asOpened = { name: opened.name, engagementId: opened.engagementId, effectiveDate: opened.effectiveDate, drafts: rateDrafts(opened.entries) };
  useLeaveWarning(open && Object.keys(changedFields(asOpened, { name, engagementId, effectiveDate, drafts })).length > 0);
  const [error, setError] = useState<string | null>(null);
  const refusal = useEntryRefusal();

  function openForm() {
    setConfirmed(false);
    setOpen(true);
    setOpened(table);
    setError(null);
    setName(table.name);
    setEngagementId(table.engagementId ?? "");
    setEffectiveDate(table.effectiveDate ?? "");
    setDrafts(rateDrafts(table.entries));
  }

  async function save() {
    setError(null);
    refusal.clear();
    setBusy(true);
    try {
      // Only what was changed here, so an older page does not undo a colleague's
      // edit. The price list is one field, sent whole when any price changed.
      const changes = changedFields(
        {
          name: opened.name.trim(),
          engagementId: opened.engagementId || null,
          effectiveDate: opened.effectiveDate || null,
          entries: opened.entries.map((entry) => ({
            laborCategory: entry.laborCategory.trim(),
            hourlyRate: Number(entry.hourlyRate),
          })),
        },
        {
          name: name.trim(),
          engagementId: engagementId || null,
          effectiveDate: effectiveDate || null,
          entries: rateEntries(drafts),
        }
      );
      if (Object.keys(changes).length > 0) {
        const saved = await patchJson(
          `/api/invoicing/rate-tables/${table.id}`,
          { workspaceId, ...changes },
          "Could not save this rate table.",
          refusal.refuse
        );
        if (!saved) return;
        setConfirmed(true);
      }
      setOpen(false);
      router.refresh();
    } catch (cause) {
      setError(describeRequestFailure(cause, "save the rate table"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="border border-border/50 bg-background/80 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">{table.name}</p>
          <p className="text-xs text-muted-foreground">
            {table.effectiveDate ? `Effective from ${formatWorkDeadlineDate(table.effectiveDate)}` : "No start date"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={table.engagementId ? "info" : "neutral"}>
            {table.engagementId ? `Contract: ${table.engagementTitle ?? "Unknown"}` : "Workspace default"}
          </StatusBadge>
          {confirmed && <span role="status" className="text-sm">Saved.</span>}
          {canWrite && !open ? (
            <button type="button" ref={focus.triggerRef} className="openplan-inline-label" onClick={openForm}>
              Reprice
            </button>
          ) : null}
        </div>
      </div>

      {table.entries.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">No labor categories priced yet.</p>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          {table.entries
            .map((entry) => `${entry.laborCategory} ${formatMoney(entry.hourlyRate, { precision: "cents" })}/hr`)
            .join(" · ")}
        </p>
      )}

      {canWrite && open ? (
        <fieldset ref={focus.formRef} disabled={busy} {...refusal.pressed} className="mt-2 min-w-0 space-y-2 border-t border-border/50 pt-2">
          <div className="grid gap-2 md:grid-cols-2">
            <Input
              aria-label={`Name for ${table.name}`}
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <select
              aria-label={`Contract for ${table.name}`}
              name="engagementId"
              className="module-select"
              value={engagementId}
              onChange={(event) => setEngagementId(event.target.value)}
            >
              <option value="">Workspace default table</option>
              {engagements.map((engagement) => (
                <option key={engagement.id} value={engagement.id}>
                  {engagement.title}
                </option>
              ))}
            </select>
            <EffectiveFromField
              label={`Effective from for ${table.name}`}
              value={effectiveDate}
              onChange={setEffectiveDate}
            />
          </div>
          {drafts.map((draft, index) => (
            <div key={draft.key} className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
              <Input
                aria-label={`Labor category ${index + 1} in ${table.name}`}
                name={`${paths.get(draft.key) ?? "blank"}.laborCategory`}
                value={draft.laborCategory}
                onChange={(event) =>
                  setDrafts((current) =>
                    current.map((row) => (row.key === draft.key ? { ...row, laborCategory: event.target.value } : row))
                  )
                }
                placeholder="Labor category"
              />
              <Input
                aria-label={`Hourly rate ${index + 1} in ${table.name}`}
                name={`${paths.get(draft.key) ?? "blank"}.hourlyRate`}
                type="text"
                inputMode="decimal"
                value={draft.hourlyRate}
                onChange={(event) =>
                  setDrafts((current) =>
                    current.map((row) => (row.key === draft.key ? { ...row, hourlyRate: event.target.value } : row))
                  )
                }
                placeholder="Hourly rate"
              />
              <button
                type="button"
                className="openplan-inline-label openplan-inline-label-muted"
                onClick={() => setDrafts((current) => current.filter((row) => row.key !== draft.key))}
              >
                Drop category
              </button>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Changing a price replaces this table&rsquo;s whole price list with the categories shown here.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="openplan-inline-label"
              onClick={() =>
                setDrafts((current) => [
                  ...current,
                  { key: (current[current.length - 1]?.key ?? -1) + 1, laborCategory: "", hourlyRate: "" },
                ])
              }
            >
              Add category
            </button>
            <Button type="button" size="sm" disabled={busy || name.trim() === ""} onClick={() => void save()}>
              {busy ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving…
                </span>
              ) : (
                "Save rate table"
              )}
            </Button>
            <button type="button" className="openplan-inline-label openplan-inline-label-muted"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Cancel
            </button>
          </div>
        </fieldset>
      ) : null}

      {error ? <p role="alert" className="mt-1 text-xs text-red-700 dark:text-red-200">{error}</p> : null}
    </li>
  );
}
