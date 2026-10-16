/** Bridge only the Supabase gateway prefix to standalone PostgREST. */
export function standaloneRequest(request, admittedUrl) {
  const url = new URL(request.url);
  if (url.origin !== new URL(admittedUrl).origin || !url.pathname.startsWith('/rest/v1/')) {
    throw new Error('Transport escaped the admitted loopback PostgREST boundary');
  }
  url.pathname = url.pathname.slice('/rest/v1'.length);
  return new Request(url,request);
}
