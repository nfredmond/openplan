import type { PortalMessageKey } from "@/lib/engagement/portal-i18n/messages";
import type { PortalMessageValues, PortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { portalMessageView } from "@/lib/engagement/portal-i18n/provenance";

/** Each visible run carries its actual language, including a single stale key
 * inside a translated RTL page. String attributes use portalMessageAttributes.
 */
export function portalMessage<K extends PortalMessageKey>(translator: PortalTranslator, key: K, ...values: PortalMessageValues<K>) {
  const view = portalMessageView(translator, key, ...values);
  return <span lang={view.lang} dir={view.dir}>{view.sentence}</span>;
}
