import { ExternalLink } from "lucide-react";

/** The public address. On a phone it takes its own line and wraps, so it can be read. */
export function PublicLinkAddress({ url }: { url: string }) {
  return (
    <div className="flex min-w-0 basis-full items-center gap-2 rounded-lg border border-border/60 bg-background/80 px-3 py-2 sm:flex-1">
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 font-mono text-xs [overflow-wrap:anywhere] sm:truncate">{url}</span>
    </div>
  );
}
