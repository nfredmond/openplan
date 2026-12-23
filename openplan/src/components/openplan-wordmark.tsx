import Link from "next/link";

export function OpenPlanWordmark() {
  return (
    <Link href="/" className="inline-flex w-fit items-center gap-2.5 rounded-sm font-display text-2xl font-bold tracking-tight text-foreground">
      <svg aria-hidden="true" width="36" height="36" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#111618" />
        <circle cx="32" cy="32" r="17" fill="none" stroke="#ff7a58" strokeWidth="8" />
        <circle cx="32" cy="32" r="5.5" fill="#6dc6b5" />
      </svg>
      OpenPlan
    </Link>
  );
}
