import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

// HTTP Basic auth in front of every dashboard page and API route.
//
// The dashboard had no protection of its own: anyone who could reach it could
// load it, and once the admin token moved server-side (app/api/admin) anyone who
// could reach it could also use it. Basic auth is deliberately simple; it is one
// shared credential for a small internal tool, over HTTPS in any real deployment.
//
// Unset credentials refuse every request rather than leave the door open.

const REALM = 'Basic realm="LeftorRight Admin", charset="UTF-8"'

// Hashing first gives both sides the same length, which timingSafeEqual needs,
// without leaking the expected length through an early return.
function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export function proxy(request: NextRequest) {
  const user = process.env.DASHBOARD_USER
  const pass = process.env.DASHBOARD_PASSWORD
  if (!user || !pass) {
    return new NextResponse(
      'Dashboard login is not configured. Set DASHBOARD_USER and DASHBOARD_PASSWORD.',
      { status: 503 },
    )
  }

  const header = request.headers.get('authorization') ?? ''
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
    const sep = decoded.indexOf(':')
    if (sep >= 0) {
      // Evaluate both so a wrong username takes as long as a wrong password.
      const userOk = safeEqual(decoded.slice(0, sep), user)
      const passOk = safeEqual(decoded.slice(sep + 1), pass)
      if (userOk && passOk) return NextResponse.next()
    }
  }

  return new NextResponse('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': REALM },
  })
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
}
