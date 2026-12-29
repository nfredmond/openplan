import Link from "next/link";
import { MetaItem, MetaList } from "@/components/ui/meta-item";
import { StateBlock } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { titleizeEngagementValue } from "@/lib/engagement/catalog";

/** The regional plan this campaign feeds. It is edited under Campaign metadata. */
export function CampaignRtpAttachment({
  attached,
  chapterTargeted,
  cycle,
  chapter,
  cycleUnreadable,
  chapterUnreadable,
}: {
  attached: boolean;
  chapterTargeted: boolean;
  cycle: { id: string; title: string; status: string } | null;
  chapter: { title: string } | null;
  cycleUnreadable: boolean;
  chapterUnreadable: boolean;
}) {
  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Regional plan</p>
          <h2 className="module-section-title">RTP attachment</h2>
          <p className="module-section-description">
            The Regional Transportation Plan these comments feed, so they reach its comment
            responses without being sorted again by hand.
          </p>
        </div>
      </div>
      <div className="mt-5">
        {!attached ? (
          <p className="text-sm text-muted-foreground">
            This campaign is not attached to an RTP cycle. If its comments belong to a plan,
            attach one under Campaign metadata below.
          </p>
        ) : cycleUnreadable ? (
          <StateBlock
            tone="danger"
            title="Linked RTP cycle unavailable"
            description="This campaign is attached to an RTP cycle, but that record could not be loaded. The attachment is still in place. This is a failed read, not a missing attachment."
            compact
          />
        ) : !cycle ? (
          <StateBlock
            tone="warning"
            title="Linked RTP cycle not found"
            description="This campaign records an attachment to an RTP cycle, but no such cycle came back. It may have been deleted; the attachment can be cleared or repointed under Campaign metadata below."
            compact
          />
        ) : (
          <div className="module-record-row">
            <div className="module-record-head">
              <div className="module-record-main">
                <div className="module-record-kicker">
                  <StatusBadge tone="info">{titleizeEngagementValue(cycle.status)}</StatusBadge>
                  <span className="text-sm font-semibold text-foreground">{cycle.title}</span>
                </div>
                <p className="module-record-summary">
                  {!chapterTargeted
                    ? "Comments land on the whole plan. No specific chapter is targeted."
                    : chapterUnreadable
                      ? "A specific chapter is targeted, but its record could not be read."
                      : chapter
                        ? `Targeted chapter: ${chapter.title}`
                        : "A specific chapter is targeted, but it could not be found. It may have been deleted."}
                </p>
              </div>
            </div>
            <MetaList>
              <MetaItem>
                <Link
                  href={`/rtp/${cycle.id}`}
                  className="underline underline-offset-2 transition hover:text-foreground"
                >
                  Open the RTP cycle
                </Link>
              </MetaItem>
            </MetaList>
          </div>
        )}
      </div>
    </article>
  );
}
