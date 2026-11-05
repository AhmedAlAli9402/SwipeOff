import type { NextRequest } from 'next/server'

import { basicAuthFailure } from '@/lib/basic-auth'

// Forwards dashboard calls to the API's /admin routes, adding ADMIN_TOKEN on the
// server. The token used to be pasted into the sidebar and kept in localStorage,
// where it never expired and any script on the page could read it. Now it never
// reaches the browser at all; the dashboard itself is gated by proxy.ts.

const API_URL = process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8081'

// Typed by hand rather than with the generated RouteContext helper, so the plain
// `tsc --noEmit` in CI does not depend on `next typegen` having run first.
async function forward(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  // Checked here as well as in proxy.ts: this route attaches the admin token.
  const denied = basicAuthFailure(request.headers.get('authorization'))
  if (denied) return denied

  const token = process.env.ADMIN_TOKEN?.trim()
  if (!token) {
    return Response.json({ error: 'ADMIN_TOKEN is not set on the dashboard server.' }, { status: 500 })
  }

  const { path } = await ctx.params
  // The segments arrive decoded. A literal ".." would let a caller walk the
  // forwarded URL out of /admin with our token attached.
  if (path.some(seg => seg === '..' || seg === '.')) {
    return Response.json({ error: 'invalid path' }, { status: 400 })
  }
  const target = `${API_URL}/admin/${path.map(encodeURIComponent).join('/')}${request.nextUrl.search}`

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  const contentType = request.headers.get('content-type')
  if (contentType) headers['Content-Type'] = contentType

  let upstream: Response
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer(),
      // Stopping an import in the UI aborts this request, and that must reach
      // the API so the run is actually cancelled rather than left going.
      signal: request.signal,
      cache: 'no-store',
    })
  } catch (err) {
    if (request.signal.aborted) return new Response(null, { status: 499 })
    return Response.json({ error: `API unreachable at ${API_URL}: ${String(err)}` }, { status: 502 })
  }

  // The body is passed through as a stream so the import and fix-images
  // server-sent events arrive as they happen, not when the run finishes.
  const out = new Headers({ 'Cache-Control': 'no-store' })
  const upstreamType = upstream.headers.get('content-type')
  if (upstreamType) out.set('Content-Type', upstreamType)
  if (upstreamType?.startsWith('text/event-stream')) out.set('X-Accel-Buffering', 'no')
  return new Response(upstream.body, { status: upstream.status, headers: out })
}

export const GET = forward
export const POST = forward
export const PUT = forward
export const DELETE = forward
