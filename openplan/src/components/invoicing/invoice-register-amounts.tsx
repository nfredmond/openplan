import { storageMoney, type ComparableAward } from "@/lib/grants/award-handoff";
import { requestAmount, requestCurrency, requestRetention } from "@/lib/grants/award-currency";
import type { BillingInvoiceRecordLike } from "@/lib/invoicing/invoice-records";
import { formatMoney } from "@/lib/money/format";

/** The individual record keeps its original currency and terms after amendment. */
export function InvoiceRegisterAmounts({ invoice, award }: { invoice: BillingInvoiceRecordLike; award?: ComparableAward }) {
  const managed = Boolean(invoice.award_handoff_revision_id || invoice.handoff_applicable_revision_id || invoice.currency_code || award?.latest_handoff_revision_id || award?.current_handoff_revision_id);
  if (!managed && (!invoice.funding_award_id || award)) {
    const retention = requestRetention(invoice);
    return <>
      <p className="text-sm font-semibold text-foreground">{requestAmount(invoice, award)}</p>
      <p className="text-xs text-muted-foreground">Gross {formatMoney(Number(invoice.amount ?? 0), { precision: "cents" })}{Number(retention) > 0 ? ` · Retention ${formatMoney(retention, { precision: "cents" })}` : ""}</p>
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
  return <>
    <p className="text-sm font-semibold text-foreground">Net {amount(invoice.net_amount)}</p>
    <p className="text-xs text-muted-foreground">Gross {amount(invoice.amount)} · Retention {amount(invoice.retention_amount)}</p>
    <p className="text-xs text-muted-foreground">Original terms {invoice.award_handoff_revision_id ?? "not recorded"}. Currency {currency ?? "not stated"}.</p>
    <p className="text-xs text-muted-foreground">{applicable ? `Applicable to current terms ${current}${invoice.handoff_applicable_revision_id === current && invoice.award_handoff_revision_id !== current ? " by explicit retained reconciliation" : ""}.` : "Not confirmed under the current award terms."}</p>
    {!bound ? <p className="text-xs text-muted-foreground">Amounts need award terms and a currency.</p> : null}
  </>;
}
