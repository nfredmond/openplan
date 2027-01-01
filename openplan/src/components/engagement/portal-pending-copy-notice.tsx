"use client";

import { PORTAL_DEFAULT_LOCALE } from "@/lib/engagement/portal-i18n/locales";
import type { PortalTranslator } from "@/lib/engagement/portal-i18n/translator";
import { portalMessageView } from "@/lib/engagement/portal-i18n/provenance";

export function PortalScriptNotice({ translator }: { translator: PortalTranslator }) {
  const text = portalMessageView(translator, "portal.requiresScript");
  return (
    <noscript>
      <p className="my-3 text-sm text-muted-foreground" lang={text.lang} dir={text.dir}>
        {text.sentence}
      </p>
    </noscript>
  );
}

// Demographic options and some survey text still come from English-only
// sources. If any catalog keys are missing, the page already says so.
export function PortalPendingCopyNotice({ translator }: { translator: PortalTranslator }) {
  // Nothing to disclose on an English portal: this copy is not missing, it is
  // the source.
  if (translator.locale === PORTAL_DEFAULT_LOCALE) return null;
  if (translator.hasFallbacks) return null;

  return (
    <p
      className="rounded-lg border border-amber-300/70 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-100"
      data-testid="portal-pending-copy-notice"
      lang={translator.bcp47}
      dir={translator.direction}
    >
      {translator.t("language.partialNotice", { language: translator.nativeName })}
    </p>
  );
}
