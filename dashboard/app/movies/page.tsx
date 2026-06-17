'use client'

import { useEffect, useState, useCallback } from 'react'
import Link from 'next/link'
import { listMovies, createMovie, deleteMovie, Movie } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Pencil, Trash2, Plus, ChevronLeft, ChevronRight, Search } from 'lucide-react'

export default function MoviesPage() {
  const [items, setItems] = useState<Movie[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [addForm, setAddForm] = useState({ title: '', year: '', genres: '', rating: '', runtimeMin: '' })
  const [adding, setAdding] = useState(false)

  const limit = 20

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await listMovies(page, limit, search)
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

  const handleDelete = async (id: string, title: string) => {
    if (!confirm(`Delete "${title}"?`)) return
    try {
      await deleteMovie(id)
      load()
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const handleAdd = async () => {
    if (!addForm.title.trim()) return
    setAdding(true)
    try {
      await createMovie({
        title: addForm.title,
        year: addForm.year ? parseInt(addForm.year) : null,
        genres: addForm.genres ? addForm.genres.split(',').map(s => s.trim()).filter(Boolean) : [],
        rating: addForm.rating ? parseFloat(addForm.rating) : null,
        runtimeMin: addForm.runtimeMin ? parseInt(addForm.runtimeMin) : null,
        attributes: {},
      })
      setShowAdd(false)
      setAddForm({ title: '', year: '', genres: '', rating: '', runtimeMin: '' })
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
        <h1 className="text-2xl font-bold">Movies</h1>
        <Button onClick={() => setShowAdd(true)} size="sm">
          <Plus size={14} className="mr-1" /> Add Movie
        </Button>
      </div>

      <div className="flex gap-2 mb-4">
        <Input
          placeholder="Search by title…"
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
              <TableHead>Title</TableHead>
              <TableHead>Year</TableHead>
              <TableHead>Genres</TableHead>
              <TableHead>Rating</TableHead>
              <TableHead>Runtime</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && (
              <TableRow><TableCell colSpan={6} className="text-center text-zinc-500 py-8">Loading…</TableCell></TableRow>
            )}
            {!loading && items.length === 0 && (
              <TableRow><TableCell colSpan={6} className="text-center text-zinc-500 py-8">No movies found</TableCell></TableRow>
            )}
            {items.map(m => (
              <TableRow key={m.id}>
                <TableCell className="font-medium">{m.title}</TableCell>
                <TableCell className="text-zinc-400">{m.year ?? '—'}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {m.genres.slice(0, 3).map(g => <Badge key={g} variant="secondary" className="text-xs">{g}</Badge>)}
                    {m.genres.length > 3 && <Badge variant="outline" className="text-xs">+{m.genres.length - 3}</Badge>}
                  </div>
                </TableCell>
                <TableCell className="text-zinc-400">{m.rating ?? '—'}</TableCell>
                <TableCell className="text-zinc-400">{m.runtimeMin ? `${m.runtimeMin}m` : '—'}</TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Link href={`/movies/${m.id}`} className="inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-muted transition-colors">
                      <Pencil size={14} />
                    </Link>
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(m.id, m.title)}>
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
          <DialogHeader><DialogTitle>Add Movie</DialogTitle></DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label>Title</Label>
              <Input value={addForm.title} onChange={e => setAddForm(f => ({ ...f, title: e.target.value }))} placeholder="Movie title" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Year</Label>
                <Input type="number" value={addForm.year} onChange={e => setAddForm(f => ({ ...f, year: e.target.value }))} placeholder="2024" />
              </div>
              <div>
                <Label>Rating (0-10)</Label>
                <Input type="number" step="0.1" value={addForm.rating} onChange={e => setAddForm(f => ({ ...f, rating: e.target.value }))} placeholder="7.5" />
              </div>
            </div>
            <div>
              <Label>Genres (comma-separated)</Label>
              <Input value={addForm.genres} onChange={e => setAddForm(f => ({ ...f, genres: e.target.value }))} placeholder="Action, Drama" />
            </div>
            <div>
              <Label>Runtime (minutes)</Label>
              <Input type="number" value={addForm.runtimeMin} onChange={e => setAddForm(f => ({ ...f, runtimeMin: e.target.value }))} placeholder="120" />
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
