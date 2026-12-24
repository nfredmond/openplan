import Link from "next/link";

import type { NeedsYouItem } from "@/lib/dashboard/coming-up";

/**
 * Needs you: work with no date that is waiting on someone here. Blocked
 * projects come first, then reviews, then the workspace's next steps. A source
 * that could not be read is named in the list, so a failed read never looks
 * like a clear desk.
 */
export function NeedsYouList({
  items,
  limit,
  failedSentence,
  incompleteSentence,
  moreHref,
  emptySentence = "Nothing is waiting on anyone here.",
}: {
  items: readonly NeedsYouItem[];
  limit: number;
  failedSentence: string | null;
  incompleteSentence: string | null;
  moreHref: string;
  emptySentence?: string;
}) {
  const shown = items.slice(0, limit);
  const remaining = items.length - shown.length;

  return (
    <section className="dashboard-panel" aria-labelledby="dashboard-needs-you">
      <header className="dashboard-panel-header">
        <h2 id="dashboard-needs-you" className="dashboard-panel-title">
          Pending actions
        </h2>
        {items.length > 0 ? <span className="dashboard-panel-aside">{items.length} open</span> : null}
      </header>

      {failedSentence ? (
        <p className="dashboard-read-failed" role="status">
          {failedSentence}
        </p>
      ) : null}

      {shown.length > 0 ? (
        <>
          <Actions items={shown} />
          {remaining > 0 ? (
            <details>
              <summary>Show {remaining} more {remaining === 1 ? "action" : "actions"}</summary>
              <Actions items={items.slice(limit)} />
            </details>
          ) : null}
        </>
      ) : failedSentence || incompleteSentence ? null : (
        <p className="dashboard-empty">{emptySentence}</p>
      )}

      {incompleteSentence ? <p className="dashboard-note">{incompleteSentence}</p> : null}

      <Link href={moreHref} className="dashboard-more-link">
        Open My work
      </Link>
    </section>
  );
}

function Actions({ items }: { items: readonly NeedsYouItem[] }) {
  return (
    <ul className="dashboard-needs">
      {items.map((item) => (
        <li key={item.key} className="dashboard-needs-item">
          <Link href={item.href} className="dashboard-needs-title">
            {item.title}
          </Link>
          <span className="dashboard-needs-meta">
            <span>{item.label}</span>
            {item.projectName ? <span className="truncate">{item.projectName}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}
