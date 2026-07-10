'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import { getMovie, updateMovie, Movie } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { ArrowLeft, Save } from 'lucide-react'
import Link from 'next/link'

export default function MovieDetailPage() {
  const { id } = useParams<{ id: string }>()

  const [movie, setMovie] = useState<Movie | null>(null)
  const [form, setForm] = useState({
    title: '', year: '', genres: '', rating: '',
    runtimeMin: '', trailerUrl: '', posterUrl: '',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  useEffect(() => {
    getMovie(id).then(m => {
      setMovie(m)
      setForm({
        title: m.title,
        year: m.year != null ? String(m.year) : '',
        genres: m.genres.join(', '),
        rating: m.rating != null ? String(m.rating) : '',
        runtimeMin: m.runtimeMin != null ? String(m.runtimeMin) : '',
        trailerUrl: m.trailerUrl ?? '',
        posterUrl: m.posterUrl ?? '',
      })
    }).catch(e => setError(e.message))
  }, [id])

  const handleSave = async () => {
    setSaving(true)
    setError('')
    setSuccess(false)
    try {
      await updateMovie(id, {
        title: form.title,
        year: form.year ? parseInt(form.year) : null,
        genres: form.genres ? form.genres.split(',').map(s => s.trim()).filter(Boolean) : [],
        rating: form.rating ? parseFloat(form.rating) : null,
        runtimeMin: form.runtimeMin ? parseInt(form.runtimeMin) : null,
        trailerUrl: form.trailerUrl || null,
        posterUrl: form.posterUrl || null,
        attributes: movie?.attributes ?? {},
      })
      setSuccess(true)
      setTimeout(() => setSuccess(false), 2000)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  if (!movie) {
    return <div className="text-zinc-400">{error || 'Loading…'}</div>
  }

  return (
    <div className="max-w-2xl">
      <div className="flex items-center gap-3 mb-6">
        <Link href="/movies" className="inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-muted transition-colors">
          <ArrowLeft size={14} />
        </Link>
        <h1 className="text-2xl font-bold">{movie.title}</h1>
      </div>

      {error && <p className="text-red-400 mb-4">{error}</p>}
      {success && <p className="text-green-400 mb-4">Saved!</p>}

      <div className="space-y-4">
        <div>
          <Label>Title</Label>
          <Input value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <Label>Year</Label>
            <Input type="number" value={form.year} onChange={e => setForm(f => ({ ...f, year: e.target.value }))} placeholder="2024" />
          </div>
          <div>
            <Label>Rating (0-10)</Label>
            <Input type="number" step="0.1" value={form.rating} onChange={e => setForm(f => ({ ...f, rating: e.target.value }))} placeholder="7.5" />
          </div>
        </div>
        <div>
          <Label>Genres (comma-separated)</Label>
          <Input value={form.genres} onChange={e => setForm(f => ({ ...f, genres: e.target.value }))} placeholder="Action, Drama" />
          {form.genres && (
            <div className="flex flex-wrap gap-1 mt-2">
              {form.genres.split(',').map(s => s.trim()).filter(Boolean).map(g => (
                <Badge key={g} variant="secondary" className="text-xs">{g}</Badge>
              ))}
            </div>
          )}
        </div>
        <div>
          <Label>Runtime (minutes)</Label>
          <Input type="number" value={form.runtimeMin} onChange={e => setForm(f => ({ ...f, runtimeMin: e.target.value }))} placeholder="120" />
        </div>
        <div>
          <Label>Trailer URL</Label>
          <Input value={form.trailerUrl} onChange={e => setForm(f => ({ ...f, trailerUrl: e.target.value }))} placeholder="https://youtube.com/…" />
        </div>
        <div>
          <Label>Poster URL</Label>
          <Input value={form.posterUrl} onChange={e => setForm(f => ({ ...f, posterUrl: e.target.value }))} placeholder="https://…" />
          {form.posterUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={form.posterUrl} alt="poster preview" className="mt-2 h-32 rounded object-contain bg-zinc-900" />
          )}
        </div>
        <Button onClick={handleSave} disabled={saving}>
          <Save size={14} className="mr-1" /> {saving ? 'Saving…' : 'Save Changes'}
        </Button>
      </div>
    </div>
  )
}
