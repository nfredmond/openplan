import { useEffect, useRef } from "react";
import type { PortalMessageKey } from "@/lib/engagement/portal-i18n/messages";
import type { PortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { portalMessageView } from "@/lib/engagement/portal-i18n/provenance";
import { formatPortalDateTime } from "@/lib/engagement/portal-i18n/format";
export type RecoveryMessage = Extract<PortalMessageKey, `recovery.${string}` | "portal.notSent" | "survey.notSent" | "survey.copyAnswers" | "survey.answersCopied" | "survey.answerWithoutWords" | "survey.draftDiscard" | "survey.draftDiscardFailed">;
/** Mark fallback recovery instructions in their actual language. */
export function PortalRecoveryCopy({ translator, message }: { translator: PortalTranslator; message: RecoveryMessage }) {
  const view = portalMessageView(translator, message);
  return <span lang={view.lang} dir={view.dir}>{view.sentence}</span>;
}

export type PriorReceipt = { submissionId: string; receivedAt: string | null };

/** A receipt file: the campaign, the number shown on the page and when it was sent, then what was sent. */
export function receiptText(
  { campaign, id, receivedAt, timeZone }: { campaign: string; id: string; receivedAt: string | null; timeZone: string },
  translator: PortalTranslator,
  sent: (string | undefined)[] = []
): string {
  const number = `${translator.t("recovery.receipt")} ${id}`;
  const when = formatPortalDateTime(receivedAt, translator.bcp47, timeZone);
  return [[campaign, number, when].filter(Boolean).join("\n"), ...sent.filter(Boolean)].join("\n\n");
}

/** The one download every receipt on the public forms offers. */
export function SaveReceipt({ translator, id, text }: { translator: PortalTranslator; id: string; text: string }) {
  return (
    <a
      className="font-medium text-foreground underline"
      download={`${translator.t("recovery.receipt")} ${id.slice(0, 8)}.txt`}
      href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`}
    >
      <PortalRecoveryCopy translator={translator} message="recovery.saveReceipt" />
    </a>
  );
}

/**
 * A prior receipt never borrows text from the edited, unsent draft.
 * `focus` moves the reader here when their own send brought it up. It takes the
 * form's place, so the page would otherwise stay where the button was.
 */
export function PortalPriorReceipt({ translator, receipt, campaign, timeZone, focus, onContinue }: { translator: PortalTranslator; receipt: PriorReceipt; campaign: string; timeZone: string; focus: boolean; onContinue: () => void }) {
 const box = useRef<HTMLDivElement>(null);
 const focusOnMount = useRef(focus);
 useEffect(() => { if (focusOnMount.current) box.current?.focus(); }, []);
 return <div ref={box} tabIndex={-1} role="alert" className="space-y-3 p-4 break-words focus:outline-none"><p><PortalRecoveryCopy translator={translator} message="recovery.conflict"/></p><p className="break-all">{receipt.submissionId}</p><SaveReceipt translator={translator} id={receipt.submissionId} text={receiptText({ campaign, id: receipt.submissionId, receivedAt: receipt.receivedAt, timeZone }, translator)} /><button type="button" className="block rounded border p-3 text-left" onClick={onContinue}><PortalRecoveryCopy translator={translator} message="recovery.continueEdited"/></button></div>;
}
