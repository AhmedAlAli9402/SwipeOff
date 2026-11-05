import { NextResponse, type NextRequest } from 'next/server'

import { basicAuthFailure } from '@/lib/basic-auth'

// HTTP Basic auth in front of every dashboard page and API route.
//
// The dashboard had no protection of its own: anyone who could reach it could
// load it, and once the admin token moved server-side (app/api/admin) anyone who
// could reach it could also use it. Basic auth is deliberately simple; it is one
// shared credential for a small internal tool, over HTTPS in any real deployment.
// The admin API route checks it again; see lib/basic-auth.ts.

export function proxy(request: NextRequest) {
  return basicAuthFailure(request.headers.get('authorization')) ?? NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
