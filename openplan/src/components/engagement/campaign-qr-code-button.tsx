"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { QrCode } from "lucide-react";
import { Button } from "@/components/ui/button";

// The encoder loads only when someone asks for a code.
const CampaignQrCodeDialog = dynamic(() =>
  import("@/components/engagement/campaign-qr-code-dialog").then((module) => module.CampaignQrCodeDialog)
);

/** Render only while the public page answers, so nobody prints a dead address. */
export function CampaignQrCodeButton({
  portalPath,
  publicSlug,
}: {
  portalPath: string;
  /** The SAVED easy link name. It outlives a regenerated link, so it wins. */
  publicSlug?: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)} className="shrink-0">
        <QrCode className="h-3.5 w-3.5" />
        QR code
      </Button>
      {open ? (
        <CampaignQrCodeDialog
          path={publicSlug ? `/engage/${publicSlug}` : portalPath}
          usesLinkName={Boolean(publicSlug)}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}
