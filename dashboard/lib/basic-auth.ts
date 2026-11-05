import { createHash, timingSafeEqual } from 'node:crypto'

// The dashboard's one shared login (HTTP Basic auth), checked both in proxy.ts
// for every page and again in the admin API route, which attaches ADMIN_TOKEN
// to whatever it forwards. Proxy alone is not enough there: a bug that lets a
// request skip Proxy, such as the Next.js Proxy bypass fixed in 16.4, would
// otherwise hand out full admin access.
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

// Returns null when the request carries the dashboard login, otherwise the
// response to send instead.
export function basicAuthFailure(authorization: string | null): Response | null {
  const user = process.env.DASHBOARD_USER
  const pass = process.env.DASHBOARD_PASSWORD
  if (!user || !pass) {
    return new Response(
      'Dashboard login is not configured. Set DASHBOARD_USER and DASHBOARD_PASSWORD.',
      { status: 503 },
    )
  }

  const header = authorization ?? ''
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8')
    const sep = decoded.indexOf(':')
    if (sep >= 0) {
      // Evaluate both so a wrong username takes as long as a wrong password.
      const userOk = safeEqual(decoded.slice(0, sep), user)
      const passOk = safeEqual(decoded.slice(sep + 1), pass)
      if (userOk && passOk) return null
    }
  }

  return new Response('Authentication required.', {
    status: 401,
    headers: { 'WWW-Authenticate': REALM },
  })
}
