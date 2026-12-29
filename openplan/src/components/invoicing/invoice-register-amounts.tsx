import { storageMoney, type ComparableAward, type ManagedInvoice } from "@/lib/grants/award-handoff";
import { requestCurrency } from "@/lib/grants/award-currency";
import { formatMoney } from "@/lib/money/format";
import { revisionLabel } from "./invoice-award-terms";

type RegisterInvoice = ManagedInvoice & {
  original_terms?: { sequence: number } | null;
  applicable_terms?: { sequence: number } | null;
};

/** The individual record keeps its original currency and terms after amendment. */
export function InvoiceRegisterAmounts({ invoice, award }: { invoice: RegisterInvoice; award?: ComparableAward }) {
  const managed = Boolean(invoice.award_handoff_revision_id || invoice.handoff_applicable_revision_id || invoice.currency_code || award?.latest_handoff_revision_id || award?.current_handoff_revision_id);
  if (!managed && (!invoice.funding_award_id || award)) {
    return <>
      <p className="text-sm font-semibold text-foreground">{formatMoney(Number(invoice.net_amount ?? 0), { precision: "cents" })}</p>
      <p className="text-xs text-muted-foreground">Gross {formatMoney(Number(invoice.amount ?? 0), { precision: "cents" })}{Number(invoice.retention_amount ?? 0) > 0 ? ` · Retention ${formatMoney(Number(invoice.retention_amount), { precision: "cents" })}` : ""}</p>
    </>;
  }
  const currency = invoice.currency_code;
  const bound = requestCurrency(invoice, award) !== null;
  const amount = (value: number | string | null | undefined) => {
    if (!bound || value == null) return "not known";
    try { return formatMoney(storageMoney(value, "invoice"), { precision: "cents", currency, currencyDisplay: "code" }); }
    catch { return "not known"; }
  };
  const current = award?.current_handoff_revision_id;
  const applicable = Boolean(current && (invoice.award_handoff_revision_id === current || invoice.handoff_applicable_revision_id === current) && currency === award?.currency_code);
  const amended = invoice.award_handoff_revision_id !== current;
  const original = revisionLabel(invoice.original_terms?.sequence);
  return <>
    <p className="text-sm font-semibold text-foreground">Net {amount(invoice.net_amount)}</p>
    <p className="text-xs text-muted-foreground">Gross {amount(invoice.amount)} · Retention {amount(invoice.retention_amount)}</p>
    <p className="text-xs text-muted-foreground">Original terms {invoice.award_handoff_revision_id ? original : "not recorded"}. Currency {currency ?? "not stated"}.</p>
    <p className="text-xs text-muted-foreground">{applicable ? amended ? `Applies to ${revisionLabel(invoice.applicable_terms?.sequence)} by amendment.` : "The original terms still apply." : "Not confirmed under the current award terms."}</p>
    {!bound ? <p className="text-xs text-muted-foreground">Amounts need award terms and a currency.</p> : null}
  </>;
}
