import { type NextRequest, NextResponse } from 'next/server'
import { protectedRoutePrefixes } from '@/components/nav/nav-registry'
import { refuseUnregisteredAgentWrite } from '@/lib/assistant/agent-write-routes'
import { strayAuthLinkQuery } from '@/lib/auth/callback-destination'
import { updateSession } from '@/lib/supabase/middleware'

// Every surface in the shared nav registry sits behind sign-in — a module
// cannot be added to the nav without also being protected here.
const PROTECTED_ROUTE_PREFIXES = protectedRoutePrefixes()

const REQUEST_ID_HEADER = 'x-request-id'

function isProtectedRoute(pathname: string) {
  return PROTECTED_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

function resolveRequestId(request: NextRequest): string {
  const incoming = request.headers.get(REQUEST_ID_HEADER)
  if (incoming && incoming.trim().length > 0) return incoming.trim()
  return crypto.randomUUID()
}

export async function proxy(request: NextRequest) {
  const requestId = resolveRequestId(request)
  request.headers.set(REQUEST_ID_HEADER, requestId)

  const pathname = request.nextUrl.pathname

  const agentRefusal = refuseUnregisteredAgentWrite(request)
  if (agentRefusal) {
    agentRefusal.headers.set(REQUEST_ID_HEADER, requestId)
    return agentRefusal
  }

  // An emailed link the provider sent to the home page: redeem it or explain it.
  const strayLink = strayAuthLinkQuery(pathname, request.nextUrl.searchParams)
  if (strayLink !== null) {
    const callbackUrl = request.nextUrl.clone()
    callbackUrl.pathname = '/auth/callback'
    callbackUrl.search = strayLink
    const redirect = NextResponse.redirect(callbackUrl)
    redirect.headers.set(REQUEST_ID_HEADER, requestId)
    return redirect
  }

  const { response, user } = await updateSession(request)

  if (!user && isProtectedRoute(pathname)) {
    const signInUrl = request.nextUrl.clone()
    signInUrl.pathname = '/sign-in'
    signInUrl.searchParams.set('redirect', `${pathname}${request.nextUrl.search}`)
    const redirect = NextResponse.redirect(signInUrl)
    redirect.headers.set(REQUEST_ID_HEADER, requestId)
    return redirect
  }

  response.headers.set(REQUEST_ID_HEADER, requestId)
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
