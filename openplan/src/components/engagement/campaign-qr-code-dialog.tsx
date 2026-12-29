"use client";

import { useId, useMemo, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { PORTAL_LOCALES, portalLocaleHref, type PortalLocale } from "@/lib/engagement/portal-i18n/locales";
import { qrCodeModules, qrCodePath, qrCodePng, qrCodeSvg } from "@/lib/engagement/qr-code";
import {
  TRANSLATION_LANGUAGE_LABELS,
  TRANSLATION_LANGUAGE_NATIVE_LABELS,
} from "@/lib/engagement/translation-languages";
import { downloadText } from "@/lib/export/download";

export function CampaignQrCodeDialog({
  path,
  usesLinkName,
  onClose,
}: {
  path: string;
  usesLinkName: boolean;
  onClose: () => void;
}) {
  const titleId = useId();
  const [language, setLanguage] = useState<PortalLocale | "">("");
  const [error, setError] = useState<string | null>(null);
  const address = `${window.location.origin}${language ? portalLocaleHref(path, null, language) : path}`;
  const modules = useMemo(() => qrCodeModules(address), [address]);
  const fileName = `qr-code-${path.split("/").at(-1)}${language ? `-${language}` : ""}`;

  async function downloadPng() {
    setError(null);
    try {
      downloadText(await qrCodePng(modules), `${fileName}.png`, "image/png");
    } catch {
      setError("The PNG could not be made in this browser. Download the SVG instead.");
    }
  }

  return (
    <ModalDialog titleId={titleId} onRequestClose={onClose} closeOnBackdropPress className="w-[calc(100%-2rem)] max-w-md">
      <h2 id={titleId} className="border-b border-border px-5 py-4 text-base font-semibold tracking-tight">
        QR code
      </h2>
      <div className="space-y-4 px-5 py-4 text-sm">
        <svg
          role="img"
          aria-label={`QR code for ${address}`}
          viewBox={`0 0 ${modules.length} ${modules.length}`}
          shapeRendering="crispEdges"
          className="mx-auto w-full max-w-64 rounded-md border border-border"
        >
          {/* Fixed black on white: a code in dark-mode colors may not scan. */}
          <rect width="100%" height="100%" fill="#fff" />
          <path d={qrCodePath(modules)} fill="#000" />
        </svg>
        <a
          href={address}
          target="_blank"
          rel="noreferrer"
          className="block text-center font-mono text-xs underline underline-offset-2 [overflow-wrap:anywhere]"
        >
          {address}
        </a>
        <label className="block space-y-1.5">
          <span className="font-medium">Page language</span>
          <select
            data-nothing-to-save
            value={language}
            onChange={(event) => setLanguage(event.target.value as PortalLocale | "")}
            className="flex h-11 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs"
          >
            <option value="">Match each visitor&apos;s phone</option>
            {PORTAL_LOCALES.map((locale) => (
              <option key={locale} value={locale}>
                {locale === "en"
                  ? TRANSLATION_LANGUAGE_LABELS[locale]
                  : `${TRANSLATION_LANGUAGE_LABELS[locale]} (${TRANSLATION_LANGUAGE_NATIVE_LABELS[locale]})`}
              </option>
            ))}
          </select>
        </label>
        {language ? (
          <p className="text-xs text-muted-foreground">
            Your own text stays as you wrote it unless you added a translation. Open the address to check.
          </p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {usesLinkName
            ? "Works while the campaign is active. Changing the easy link name breaks printed codes."
            : "Works while the campaign is active. Regenerating the link breaks printed codes. Codes made from an easy link name keep working."}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-muted/20 px-5 py-3">
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => downloadText(qrCodeSvg(modules), `${fileName}.svg`, "image/svg+xml")}
        >
          <Download className="h-4 w-4" />
          Download SVG
        </Button>
        <Button type="button" onClick={() => void downloadPng()}>
          <Download className="h-4 w-4" />
          Download PNG
        </Button>
      </div>
    </ModalDialog>
  );
}
