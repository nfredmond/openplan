/** The page an emailed confirm or stop link opens. Plain HTML: it must work with no script. */
export function subscriptionLinkPage(title: string, message: string, options: { status?: number; button?: string } = {}): Response {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // No action: the form posts to the address that is open, token included.
  const form = options.button
    ? `<form method="post"><button type="submit" style="font:inherit;font-weight:600;min-height:2.75rem;padding:0 1.25rem;border:0;border-radius:.5rem;background:#1f2937;color:#fff;cursor:pointer">${escape(options.button)}</button></form>`
    : "";
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;color:#1f2937;background:#fff"><h1 style="font-size:1.25rem">${escape(title)}</h1><p style="color:#4b5563;overflow-wrap:anywhere">${escape(message)}</p>${form}</body></html>`;
  return new Response(body, {
    status: options.status ?? 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      // The token is in the address: keep it out of caches and referrers.
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}
