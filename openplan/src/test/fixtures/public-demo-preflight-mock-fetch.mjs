const DEFAULT_HEALTH_CACHE_CONTROL = "no-store, max-age=0";
const DEFAULT_HEALTH_PAYLOAD = {
  status: "ok",
  service: "openplan",
  checkedAt: "2026-04-27T12:00:00.000Z",
  checks: {
    app: "ok",
    database: "not_checked",
  },
};
const DEFAULT_CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: https://*.mapbox.com https://*.tiles.mapbox.com https://*.supabase.co",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.mapbox.com https://events.mapbox.com https://*.tiles.mapbox.com",
  "worker-src 'self' blob:",
].join("; ");

function readJsonEnv(name, fallback) {
  const value = process.env[name];
  if (!value) return fallback;
  return JSON.parse(value);
}

function readNumberEnv(name, fallback) {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function responseForHealth(method) {
  const getStatus = readNumberEnv("OPENPLAN_PUBLIC_DEMO_MOCK_HEALTH_STATUS", 200);
  const status =
    method === "HEAD"
      ? readNumberEnv("OPENPLAN_PUBLIC_DEMO_MOCK_HEALTH_HEAD_STATUS", getStatus)
      : getStatus;
  const payload = readJsonEnv("OPENPLAN_PUBLIC_DEMO_MOCK_HEALTH_PAYLOAD", DEFAULT_HEALTH_PAYLOAD);

  return new Response(method === "HEAD" ? null : JSON.stringify(payload), {
    status,
    statusText: status === 200 ? "OK" : "Service Unavailable",
    headers: {
      "Cache-Control": process.env.OPENPLAN_PUBLIC_DEMO_MOCK_HEALTH_CACHE_CONTROL ?? DEFAULT_HEALTH_CACHE_CONTROL,
      "Content-Type": "application/json",
    },
  });
}

function responseForRoot(method, html) {
  const headStatus = readNumberEnv("OPENPLAN_PUBLIC_DEMO_MOCK_ROOT_HEAD_STATUS", 200);
  const status = method === "HEAD" ? headStatus : readNumberEnv("OPENPLAN_PUBLIC_DEMO_MOCK_ROOT_STATUS", 200);
  const csp = process.env.OPENPLAN_PUBLIC_DEMO_MOCK_CSP ?? DEFAULT_CSP;
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
  };
  if (csp) headers["Content-Security-Policy"] = csp;

  return new Response(method === "HEAD" ? null : html, {
    status,
    statusText: status === 200 ? "OK" : "Method Not Allowed",
    headers,
  });
}

// Both HTML responses are React renders supplied by the test. Never synthesize page copy here.
export function mockPublicDemoFetch({ home, legal, status = 308, location = "/#modules", calls }) {
  return async (url, init = {}) => {
    const method = init.method ?? "GET";
    const { pathname } = new URL(url);
    calls.push(`${method} ${pathname}`);

    if (pathname === "/api/health") return responseForHealth(method);
    if (pathname === "/") return responseForRoot(method, home);
    if (pathname === "/legal") {
      return new Response(legal, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (pathname === "/examples") {
      if (init.redirect !== "manual") throw new Error("Preflight must inspect redirects without following them");
      return new Response(null, { status, headers: location ? { Location: location } : {} });
    }
    throw new Error(`Unexpected request for ${pathname}`);
  };
}
