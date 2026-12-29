"use client";

import { useState } from "react";
import { CalendarPlus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DEADLINE_CALENDAR_FILENAME } from "@/lib/my-work/calendar-file";

const FALLBACK_ERROR = "The calendar file could not be made. Try again.";

/**
 * Downloads the next twelve months of dated work as a calendar file.
 *
 * A button that fetches, not a plain link: when the server cannot make a
 * complete file it answers with a sentence, and that sentence belongs on this
 * page rather than on a blank tab of raw text.
 */
export function MyWorkCalendarDownload({ scope }: { scope: "assigned" | "all_projects" }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/my-work/calendar?scope=${scope}`, { cache: "no-store" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
        setError(typeof body?.error === "string" && body.error ? body.error : FALLBACK_ERROR);
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = DEADLINE_CALENDAR_FILENAME;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(FALLBACK_ERROR);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Button type="button" variant="outline" onClick={download} disabled={pending}>
        <CalendarPlus />
        {pending ? "Preparing…" : "Download calendar file"}
      </Button>
      {error ? (
        <p role="alert" className="w-full break-words text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
