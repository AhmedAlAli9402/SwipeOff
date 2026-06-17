'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import Link from 'next/link'
import { listRestaurants, createRestaurant, deleteRestaurant, listRestaurantImages, Restaurant, RestaurantImage } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Pencil, Trash2, Plus, ChevronLeft, ChevronRight, Search, Images } from 'lucide-react'

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8081'

function imageUrl(url: string) {
  return url.startsWith('/') ? `${API_URL}${url}` : url
}

function ImagesDropdown({ restaurantId }: { restaurantId: string }) {
  const [open, setOpen] = useState(false)
  const [images, setImages] = useState<RestaurantImage[]>([])
  const [loading, setLoading] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setLoading(true)
    listRestaurantImages(restaurantId)
      .then(setImages)
      .finally(() => setLoading(false))
  }, [open, restaurantId])

  useEffect(() => {
    if (!open) return
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  return (
    <div ref={ref} className="relative">
      <Button variant="outline" size="sm" onClick={() => setOpen(o => !o)}>
        <Images size={13} className="mr-1" /> All Images
      </Button>
      {open && (
        <div className="absolute right-0 top-full mt-1 z-50 w-[480px] rounded-md border border-zinc-700 bg-zinc-900 shadow-xl p-3">
          {loading && <p className="text-xs text-zinc-400 py-2 text-center">Loading…</p>}
          {!loading && images.length === 0 && (
            <p className="text-xs text-zinc-500 py-2 text-center">No images</p>
          )}
          {!loading && images.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {images.map(img => (
                <div key={img.id} className="relative group">
                  <div className="w-full aspect-video rounded overflow-hidden bg-zinc-800">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={imageUrl(img.url)}
                      alt=""
                      className="w-full h-full object-cover"
                      onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                    />
                  </div>
                  {img.isPrimary && (
                    <span className="absolute top-1 left-1 bg-black/70 text-white text-[9px] px-1 rounded">
                      Primary
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const PRICE_OPTIONS = ['$', '$$', '$$$', '$$$$']

export default function RestaurantsPage() {
  const [items, setItems] = useState<Restaurant[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState({ name: '', price: '', cuisines: '', city: '' })
  const [adding, setAdding] = useState(false)

  const limit = 20

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await listRestaurants(page, limit, search)
      setItems(data.items)
      setTotal(data.total)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [page, search])

  useEffect(() => { load() }, [load])

  const handleSearch = () => {
    setPage(1)
    setSearch(searchInput)
  }

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"?`)) return
    try {
      await deleteRestaurant(id)
      load()
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const handleAdd = async () => {
    if (!addForm.name.trim()) return
    setAdding(true)
    try {
      await createRestaurant({
        name: addForm.name,
        price: addForm.price || null,
        cuisines: addForm.cuisines ? addForm.cuisines.split(',').map(s => s.trim()).filter(Boolean) : [],
        city: addForm.city || null,
        attributes: {},
      })
      setShowAdd(false)
      setAddForm({ name: '', price: '', cuisines: '', city: '' })
      load()
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    } finally {
      setAdding(false)
    }
  }

  const totalPages = Math.ceil(total / limit)

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Restaurants</h1>
        <Button onClick={() => setShowAdd(true)} size="sm">
          <Plus size={14} className="mr-1" /> Add Restaurant
        </Button>
      </div>

      <div className="flex gap-2 mb-4">
        <Input
          placeholder="Search by name…"
          value={searchInput}
          onChange={e => setSearchInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSearch()}
          className="max-w-xs"
        />
        <Button variant="outline" size="sm" onClick={handleSearch}>
          <Search size={14} />
        </Button>
      </div>

      {error && <p className="text-red-400 mb-4">{error}</p>}

      <div className="rounded-md border border-zinc-800">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">Image</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Price</TableHead>
              <TableHead>Cuisines</TableHead>
              <TableHead>City</TableHead>
              <TableHead className="text-right">Images</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow><TableCell colSpan={7} className="text-center text-zinc-500 py-8">Loading…</TableCell></TableRow>
            )}
            {!loading && items.length === 0 && (
              <TableRow><TableCell colSpan={7} className="text-center text-zinc-500 py-8">No restaurants found</TableCell></TableRow>
            )}
            {items.map(r => (
              <TableRow key={r.id}>
                <TableCell>
                  <div className="w-16 h-12 rounded overflow-hidden bg-zinc-800 shrink-0">
                    {r.primaryImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={r.primaryImageUrl.startsWith('/') ? `${process.env.NEXT_PUBLIC_API_URL}${r.primaryImageUrl}` : r.primaryImageUrl}
                        alt={r.name}
                        className="w-full h-full object-cover"
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600 text-xs">—</div>
                    )}
                  </div>
                </TableCell>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell>{r.price ?? <span className="text-zinc-500">—</span>}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {r.cuisines.slice(0, 3).map(c => <Badge key={c} variant="secondary" className="text-xs">{c}</Badge>)}
                    {r.cuisines.length > 3 && <Badge variant="outline" className="text-xs">+{r.cuisines.length - 3}</Badge>}
                  </div>
                </TableCell>
                <TableCell className="text-zinc-400">{r.city ?? '—'}</TableCell>
                <TableCell className="text-right text-zinc-400">{r.imageCount}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end items-center gap-1">
                    <ImagesDropdown restaurantId={r.id} />
                    <Link href={`/restaurants/${r.id}`} className="inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-muted transition-colors">
                      <Pencil size={14} />
                    </Link>
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(r.id, r.name)}>
                      <Trash2 size={14} className="text-red-400" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <span className="text-sm text-zinc-400">{total} total</span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
              <ChevronLeft size={14} />
            </Button>
            <span className="text-sm">{page} / {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
              <ChevronRight size={14} />
            </Button>
          </div>
        </div>
      )}

      <Dialog open={showAdd} onOpenChange={setShowAdd}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add Restaurant</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Name</Label>
              <Input value={addForm.name} onChange={e => setAddForm(f => ({ ...f, name: e.target.value }))} placeholder="Restaurant name" />
            </div>
            <div>
              <Label>Price</Label>
              <Select value={addForm.price} onValueChange={(v: string | null) => setAddForm(f => ({ ...f, price: v ?? '' }))}>
                <SelectTrigger><SelectValue placeholder="Select price" /></SelectTrigger>
                <SelectContent>
                  {PRICE_OPTIONS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Cuisines (comma-separated)</Label>
              <Input value={addForm.cuisines} onChange={e => setAddForm(f => ({ ...f, cuisines: e.target.value }))} placeholder="Italian, Pizza, Casual" />
            </div>
            <div>
              <Label>City</Label>
              <Input value={addForm.city} onChange={e => setAddForm(f => ({ ...f, city: e.target.value }))} placeholder="Manama" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAdd(false)}>Cancel</Button>
            <Button onClick={handleAdd} disabled={adding}>{adding ? 'Adding…' : 'Add'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
