const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8081'

// The API compares the bearer token by exact string equality, against a value
// it has already trimmed. Pasting from .env commonly carries a trailing newline
// or space, which fails with no visible difference between the two strings, so
// both sides are trimmed here. Trimming on read as well as write means a value
// already stored with stray whitespace heals itself without being re-entered.
export function getToken(): string {
  if (typeof window === 'undefined') return ''
  return (localStorage.getItem('admin_token') ?? '').trim()
}

export function setToken(token: string) {
  localStorage.setItem('admin_token', token.trim())
}

// Every admin page surfaces the thrown message directly, so these need to say
// what to do rather than just what happened. "unauthorized" — the API's own
// wording — reads identically whether no token was ever entered or the wrong
// one was, which are very different problems.
export const NO_TOKEN_MESSAGE =
  'No admin token set. Paste it into the Admin Token box in the sidebar.'
export const BAD_TOKEN_MESSAGE =
  'Admin token rejected. Check it matches ADMIN_TOKEN in back-end/.env, and that the API was restarted since that value last changed.'

function requireToken(): string {
  const token = getToken()
  if (!token) throw new Error(NO_TOKEN_MESSAGE)
  return token
}

async function apiFetch(path: string, opts: RequestInit = {}): Promise<Response> {
  const token = requireToken()
  const res = await fetch(`${API_URL}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(opts.headers ?? {}),
    },
  })
  if (res.status === 401) {
    throw new Error(BAD_TOKEN_MESSAGE)
  }
  return res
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
}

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

export async function listRestaurants(page = 1, limit = 20, search = ''): Promise<PaginatedResponse<Restaurant>> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit), search })
  const res = await apiFetch(`/admin/restaurants?${params}`)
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

export async function listRestaurantImages(restaurantId: string): Promise<RestaurantImage[]> {
  const res = await apiFetch(`/admin/restaurants/${restaurantId}/images`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function addRestaurantImage(restaurantId: string, data: { url: string; isPrimary: boolean; isSelected: boolean; sortOrder: number }): Promise<RestaurantImage> {
  const res = await apiFetch(`/admin/restaurants/${restaurantId}/images`, { method: 'POST', body: JSON.stringify(data) })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function updateRestaurantImage(imageId: string, data: { url: string; isPrimary: boolean; isSelected: boolean; sortOrder: number }): Promise<void> {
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

export async function listMovies(page = 1, limit = 20, search = ''): Promise<PaginatedResponse<Movie>> {
  const params = new URLSearchParams({ page: String(page), limit: String(limit), search })
  const res = await apiFetch(`/admin/movies?${params}`)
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
  const token = requireToken()
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      ...init.headers,
      'Authorization': `Bearer ${token}`,
    },
    signal,
  })
  if (res.status === 401) {
    throw new Error(BAD_TOKEN_MESSAGE)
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
