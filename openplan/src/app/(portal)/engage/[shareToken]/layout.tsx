import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { resolvePortalForRequest } from "./portal-resolution-for-request";

// Missing campaigns return 404 on both pages. Closed campaigns keep their
// notice. Let the page distinguish a failed lookup from a missing address.
export default async function PortalCampaignLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ shareToken: string }>;
}) {
  const { shareToken } = await params;
  const resolution = await resolvePortalForRequest(shareToken);
  if (resolution.status === "absent") notFound();
  return children;
}
