"use client";

import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";

/** A stored draft as formatted text. Its own file because the formatter is large and most visits show no draft. */
export function NarrativeDraftText({ markdown }: { markdown: string }) {
  return (
    <div
      className="chapter-markdown rounded-xl border border-border/70 bg-background px-4 py-4 text-sm leading-7 text-foreground/90"
      dangerouslySetInnerHTML={{ __html: renderChapterMarkdownToHtml(markdown, 4) }}
    />
  );
}
