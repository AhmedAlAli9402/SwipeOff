// Admin calls go to this app's own /api/admin route, which adds the admin token
// on the server (see app/api/admin/[...path]/route.ts). The browser never holds
// it; the dashboard login in proxy.ts is what authorises these requests, and
// the browser resends those credentials on same-origin fetches by itself.
const ADMIN_BASE = '/api'

export const UNAUTHORIZED_MESSAGE =
  'The API rejected the admin token. Check ADMIN_TOKEN matches between dashboard/.env.local and back-end/.env, and that the API was restarted since it last changed.'

async function apiFetch(path: string, opts: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${ADMIN_BASE}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers ?? {}),
    },
  })
  if (res.status === 401) {
    throw new Error(UNAUTHORIZED_MESSAGE)
  }
  return res
}

// Stored image URLs are paths on the API's photo proxy. Images load straight
// from the API, not through /api, so they need its public address. Two pages
// read the variable inline and asked for "undefined/google-places/..." when it
// was unset.
const PUBLIC_API_URL = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8081').replace(/\/$/, '')

export function imageUrl(url: string): string {
  return url.startsWith('/') ? `${PUBLIC_API_URL}${url}` : url
}

// ---- Types ----

export interface Restaurant {
  id: string
  name: string
  price: string | null
  cuisines: string[]
  city: string | null
  primaryImageUrl: string | null
  attributes: Record<string, unknown>
  createdAt: string
  imageCount: number
  images?: RestaurantImage[]
}

export interface RestaurantImage {
  id: string
  restaurantId: string
  url: string
  isPrimary: boolean
  isSelected: boolean
  sortOrder: number
  /** The dish shown. Absent when the image has none; never an empty string. */
  caption?: string
}

/**
 * Fields sent when adding or updating an image. `caption` is optional: leave it
 * out to keep the stored caption, send '' to clear it.
 */
export interface RestaurantImageInput {
  url: string
  isPrimary: boolean
  isSelected: boolean
  sortOrder: number
  caption?: string
}

/** Longest caption the API accepts, in characters. */
export const MAX_CAPTION_LENGTH = 120

export interface Movie {
  id: string
  title: string
  year: number | null
  genres: string[]
  rating: number | null
  runtimeMin: number | null
  trailerUrl: string | null
  posterUrl: string | null
  attributes: Record<string, unknown>
  createdAt: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  limit: number
}

export interface Stats {
  restaurants: number
  movies: number
  images: number
  /** Restaurants whose photo set has not been reconciled recently. */
  staleRestaurants: number
  /** Images chosen by hand, which the fix-images sweep will not touch. */
  curatedImages: number
}

export interface ImportResult {
  imported: number
  images: number
  skipped: number
  skipDetails: Record<string, number>
  importedIds: string[]
}

// ---- Stats ----

export async function getStats(): Promise<Stats> {
  const res = await apiFetch('/admin/stats')
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ---- Restaurants ----

export async function listRestaurants(page = 1, limit = 20, search = '', signal?: AbortSignal): Promise<PaginatedResponse<Restaurant>> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit), search })
  const res = await apiFetch(`/admin/restaurants?${params}`, { signal })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function getRestaurant(id: string): Promise<Restaurant> {
  const res = await apiFetch(`/admin/restaurants/${id}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function createRestaurant(data: Partial<Restaurant>): Promise<Restaurant> {
  const res = await apiFetch('/admin/restaurants', { method: 'POST', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function updateRestaurant(id: string, data: Partial<Restaurant>): Promise<Restaurant> {
  const res = await apiFetch(`/admin/restaurants/${id}`, { method: 'PUT', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function deleteRestaurant(id: string): Promise<void> {
  const res = await apiFetch(`/admin/restaurants/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await res.text())
}

// ---- Restaurant Images ----

export async function listRestaurantImages(restaurantId: string, signal?: AbortSignal): Promise<RestaurantImage[]> {
  const res = await apiFetch(`/admin/restaurants/${restaurantId}/images`, { signal })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function addRestaurantImage(restaurantId: string, data: RestaurantImageInput): Promise<RestaurantImage> {
  const res = await apiFetch(`/admin/restaurants/${restaurantId}/images`, { method: 'POST', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function updateRestaurantImage(imageId: string, data: RestaurantImageInput): Promise<void> {
  const res = await apiFetch(`/admin/restaurants/images/${imageId}`, { method: 'PUT', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
}

export async function deleteRestaurantImage(imageId: string): Promise<void> {
  const res = await apiFetch(`/admin/restaurants/images/${imageId}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await res.text())
}

export async function fetchRestaurantImages(restaurantId: string): Promise<{ added: number; images: RestaurantImage[] }> {
  const res = await apiFetch(`/admin/restaurants/${restaurantId}/fetch-images`, { method: 'POST' })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ---- Movies ----

export async function listMovies(page = 1, limit = 20, search = '', signal?: AbortSignal): Promise<PaginatedResponse<Movie>> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit), search })
  const res = await apiFetch(`/admin/movies?${params}`, { signal })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function getMovie(id: string): Promise<Movie> {
  const res = await apiFetch(`/admin/movies/${id}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function createMovie(data: Partial<Movie>): Promise<Movie> {
  const res = await apiFetch('/admin/movies', { method: 'POST', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function updateMovie(id: string, data: Partial<Movie>): Promise<Movie> {
  const res = await apiFetch(`/admin/movies/${id}`, { method: 'PUT', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function deleteMovie(id: string): Promise<void> {
  const res = await apiFetch(`/admin/movies/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error(await res.text())
}

export interface FixImagesResult {
  checked: number
  removedImages: number
  refreshedRestaurants: number
  addedImages: number
}

// ---- Server-sent event streams ----

// Reads an SSE response body and yields the payload of each `data: ` line.
// Callers must pass their AbortSignal through so that stopping the UI actually
// cancels the request rather than just hiding it.
async function* streamSSE(path: string, init: RequestInit, signal?: AbortSignal): AsyncGenerator<string> {
  const res = await fetch(`${ADMIN_BASE}${path}`, { ...init, signal })
  if (res.status === 401) {
    throw new Error(UNAUTHORIZED_MESSAGE)
  }
  if (!res.ok) {
    throw new Error(await res.text())
  }
  if (!res.body) {
    throw new Error('server returned an empty stream')
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('data: ')) {
          yield line.slice(6)
        }
      }
    }
  } finally {
    // Runs on abort and on early generator return, releasing the connection.
    reader.cancel().catch(() => {})
  }
}

export function streamImport(
  opts: { limit: number; exhaustive: boolean; skipExisting: boolean },
  signal?: AbortSignal,
): AsyncGenerator<string> {
  return streamSSE(
    '/admin/import/restaurants',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts) },
    signal,
  )
}

export function streamFixImages(signal?: AbortSignal): AsyncGenerator<string> {
  return streamSSE('/admin/fix-images', { method: 'POST' }, signal)
}
