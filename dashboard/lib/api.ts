const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8081'

export function getToken(): string {
  if (typeof window === 'undefined') return ''
  return localStorage.getItem('admin_token') ?? ''
}

export function setToken(token: string) {
  localStorage.setItem('admin_token', token)
}

async function apiFetch(path: string, opts: RequestInit = {}): Promise<Response> {
  const token = getToken()
  const res = await fetch(`${API_URL}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
      ...(opts.headers ?? {}),
    },
  })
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

// ---- Import (SSE) ----

export function startImport(opts: { limit: number; exhaustive: boolean; skipExisting: boolean }): EventSource {
  void opts
  // SSE with POST body: use a temporary fetch + ReadableStream instead
  // We return a fake EventSource-like object using fetch
  throw new Error('use streamImport instead')
}

export async function* streamImport(
  opts: { limit: number; exhaustive: boolean; skipExisting: boolean },
  signal?: AbortSignal,
): AsyncGenerator<string> {
  const token = getToken()
  const res = await fetch(`${API_URL}/admin/import/restaurants`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify(opts),
    signal,
  })
  if (!res.ok) {
    throw new Error(await res.text())
  }

  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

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
}

// ---- Fix Images (SSE) ----

export async function* streamFixImages(): AsyncGenerator<string> {
  const token = getToken()
  const res = await fetch(`${API_URL}/admin/fix-images`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
  })
  if (!res.ok) {
    throw new Error(await res.text())
  }

  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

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
}
