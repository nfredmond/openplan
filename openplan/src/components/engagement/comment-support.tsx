"use client";

import { useEffect, useRef, useState } from "react";
import { participantDeviceHeaders } from "@/lib/engagement/participant-device";
import { formatPortalNumber } from "@/lib/engagement/portal-i18n/format";
import type { PortalTranslator } from "@/lib/engagement/portal-i18n/translator";

type Comment = { id: string; votesCount?: number };
type Vote = { status: "pending" | "failed" | "supported"; count?: number | null };
type Votes = Record<string, Vote>;
export type CommentSupport = { votes: Votes; submit: (id: string) => void };

function remembered(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    if (Array.isArray(ids)) return ids.filter((id): id is string => typeof id === "string");
  } catch {
    // Private browsing can block storage. The server still prevents duplicates.
  }
  return [];
}

/** Only confirmed votes survive a reload. Each request settles its own comment. */
export function useCommentSupport(shareToken: string, previewMode: boolean): CommentSupport {
  // The old key also contained refused and interrupted attempts. Never replay them.
  const key = `openplan-engagement-confirmed-support-${shareToken}`;
  const [votes, setVotes] = useState<Votes>({});
  const pending = useRef(new Set<string>());
  useEffect(() => {
    pending.current = new Set();
    setVotes(Object.fromEntries(remembered(key).map(id => [id, { status: "supported" }])));
  }, [key]);

  async function submit(id: string) {
    const requests = pending.current;
    if (previewMode || requests.has(id) || votes[id]?.status === "supported") return;
    requests.add(id);
    function update(vote: Vote) {
      if (requests === pending.current) setVotes(previous => ({ ...previous, [id]: vote }));
    }
    update({ status: "pending" });
    try {
      const response = await fetch(`/api/engage/${shareToken}/items/${id}/vote`, {
        method: "POST", headers: participantDeviceHeaders(),
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (result?.success !== true) throw new Error();
      const count = result.votesCount;
      update({
        status: "supported",
        count: !result.votesCountUnavailable && Number.isSafeInteger(count) && count >= 0 ? count : null,
      });
      try {
        window.localStorage.setItem(key, JSON.stringify([...new Set([...remembered(key), id])]));
      } catch {
        // Losing the local reminder cannot undo a confirmed vote.
      }
    } catch {
      update({ status: "failed" });
    } finally {
      requests.delete(id);
    }
  }
  return { votes, submit };
}

/** A successful vote can arrive without a readable tally, including on a replay. */
export function supportCount(item: Comment, votes: Votes) {
  const count = votes[item.id]?.count;
  return count === undefined ? item.votesCount ?? 0 : count;
}

export function CommentSupportButton({ item, support, translator, disabled, popup }: {
  item: Comment;
  support: CommentSupport;
  translator: PortalTranslator;
  disabled?: boolean;
  popup?: boolean;
}) {
  const { t, bcp47 } = translator;
  const status = support.votes[item.id]?.status;
  const supported = status === "supported";
  const count = supportCount(item, support.votes);
  return (
    <div className={popup ? "mt-2" : "max-w-[45%] shrink-0 self-start [overflow-wrap:anywhere]"}>
      <button
        type="button"
        disabled={disabled || supported || status === "pending"}
        aria-busy={status === "pending"}
        aria-pressed={supported}
        onClick={() => support.submit(item.id)}
        className="min-h-11 rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-muted disabled:cursor-default disabled:opacity-70"
      >
        ▲ {supported ? t("portal.supported") : t("portal.support")}
        {count === null ? null : <>{" "}<span className="whitespace-nowrap">· {formatPortalNumber(count, bcp47)}</span></>}
      </button>
      {status === "failed" ? <p role="status" className="mt-1 text-xs">{t("portal.supportFailed")}</p> : null}
    </div>
  );
}
