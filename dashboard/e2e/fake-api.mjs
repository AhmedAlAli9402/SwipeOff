// A stand-in for the Go API's /admin routes, for the Playwright tests. It
// answers with fixed data and records every request, which the tests read back
// from /__requests to check what the dashboard's server sent upstream.
import { createServer } from 'node:http'

const port = Number(process.env.FAKE_API_PORT ?? 18191)

let restaurants = [
  { id: 'r1', name: 'Pizza Place', price: '$$', cuisines: ['Pizza'], city: 'Manama', primaryImageUrl: null, attributes: {}, createdAt: '2026-01-01T00:00:00Z', imageCount: 3 },
  { id: 'r2', name: 'Sushi Bar', price: '$$$', cuisines: ['Sushi', 'Japanese'], city: 'Seef', primaryImageUrl: null, attributes: {}, createdAt: '2026-01-01T00:00:00Z', imageCount: 5 },
]
const requests = []

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(body))
}

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`)
  if (url.pathname === '/__requests') return json(res, 200, requests)
  if (url.pathname === '/__health') return json(res, 200, { ok: true })

  requests.push({ method: req.method, path: url.pathname, search: url.search, authorization: req.headers.authorization ?? null })

  if (url.pathname === '/admin/stats') {
    return json(res, 200, { restaurants: 1556, movies: 42, images: 9001, staleRestaurants: 7, curatedImages: 12 })
  }
  if (url.pathname === '/admin/restaurants' && req.method === 'GET') {
    const q = (url.searchParams.get('search') ?? '').toLowerCase()
    const items = restaurants.filter(r => r.name.toLowerCase().includes(q))
    return json(res, 200, { items, total: items.length, page: 1, limit: 20 })
  }
  const one = url.pathname.match(/^\/admin\/restaurants\/([^/]+)$/)
  if (one && req.method === 'DELETE') {
    restaurants = restaurants.filter(r => r.id !== one[1])
    res.writeHead(204)
    return res.end()
  }
  if (/^\/admin\/restaurants\/[^/]+\/images$/.test(url.pathname)) return json(res, 200, [])
  json(res, 404, { error: 'not faked' })
}).listen(port, '127.0.0.1')
