import { countPlanningFields, type PlanningFields } from "@/lib/scenarios/comparison-source-context";

/** Saved assumptions by their planning names, with a count of any that have none. */
export function RecordedFields({ title, fields }: { title: string; fields: PlanningFields }) {
  const { listed, blank, other } = fields;
  const count = countPlanningFields(fields);
  if (!count && !blank.size) return null;
  const rows = [
    ...Array.from(listed, ([key, { label, value }]) => ({ key, label, value })),
    ...Array.from(blank, ([key, label]) => ({ key, label, value: "Not recorded" })),
  ];
  return (
    <details open={rows.length <= 6}>
      <summary className="cursor-pointer font-medium">{title} ({count})</summary>
      <dl>
        {rows.map(({ key, label, value }) => (
          <div key={key}>
            <dt className="inline text-muted-foreground">{label} </dt>
            <dd className="inline">{value}</dd>
          </div>
        ))}
      </dl>
      {other.size ? <p>{other.size} not listed</p> : null}
    </details>
  );
}
