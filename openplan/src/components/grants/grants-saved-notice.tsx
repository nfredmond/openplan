"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

/**
 * What a Grants form just saved. A saved item leaves its form's list, so the
 * form and any message inside it go too. This stands in their place, and takes
 * the focus and the view the closing form gave up.
 */
export function GrantsSavedNotice({
  id,
  savedId,
  title,
  detail,
  href,
  linkLabel,
}: {
  /** The anchor the save navigates to. */
  id: string;
  /** Which record was saved, so the next save takes the focus too. */
  savedId: string;
  title: string;
  detail: string;
  href: string;
  linkLabel: string;
}) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    notice.current?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView; a browser always does.
    notice.current?.scrollIntoView?.({ block: "start" });
  }, [savedId, detail]);

  return (
    <div
      id={id}
      ref={notice}
      role="status"
      tabIndex={-1}
      className="scroll-mt-24 border-l-2 border-emerald-300/80 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-950 outline-none [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring dark:border-emerald-700/60 dark:bg-emerald-950/25 dark:text-emerald-100"
    >
      <p className="font-semibold tracking-tight">{title}</p>
      <p className="mt-1">{detail}</p>
      <Link href={href} className="mt-2 inline-flex items-center gap-2 font-semibold underline">
        {linkLabel}
        <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
}
