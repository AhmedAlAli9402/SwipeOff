'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import {
  getRestaurant, updateRestaurant,
  listRestaurantImages, addRestaurantImage, updateRestaurantImage, deleteRestaurantImage,
  Restaurant, RestaurantImage,
} from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { ArrowLeft, Save, Trash2, Star, Plus } from 'lucide-react'
import Link from 'next/link'

const PRICE_OPTIONS = ['', '$', '$$', '$$$', '$$$$']

export default function RestaurantDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null)
  const [images, setImages] = useState<RestaurantImage[]>([])
  const [form, setForm] = useState({ name: '', price: '', cuisines: '', city: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [newImageUrl, setNewImageUrl] = useState('')
  const [addingImage, setAddingImage] = useState(false)

  useEffect(() => {
    getRestaurant(id).then(r => {
      setRestaurant(r)
      setForm({
        name: r.name,
        price: r.price ?? '',
        cuisines: r.cuisines.join(', '),
        city: r.city ?? '',
      })
    }).catch(e => setError(e.message))

    listRestaurantImages(id).then(setImages).catch(() => {})
  }, [id])

  const handleSave = async () => {
    setSaving(true)
    setError('')
    setSuccess(false)
    try {
      await updateRestaurant(id, {
        name: form.name,
        price: form.price || null,
        cuisines: form.cuisines ? form.cuisines.split(',').map(s => s.trim()).filter(Boolean) : [],
        city: form.city || null,
        attributes: restaurant?.attributes ?? {},
      })
      setSuccess(true)
      setTimeout(() => setSuccess(false), 2000)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  const handleAddImage = async () => {
    if (!newImageUrl.trim()) return
    setAddingImage(true)
    try {
      const img = await addRestaurantImage(id, {
        url: newImageUrl.trim(),
        isPrimary: images.length === 0,
        sortOrder: images.length,
      })
      setImages(prev => [...prev, img])
      setNewImageUrl('')
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    } finally {
      setAddingImage(false)
    }
  }

  const handleSetPrimary = async (img: RestaurantImage) => {
    try {
      await updateRestaurantImage(img.id, { url: img.url, isPrimary: true, sortOrder: img.sortOrder })
      setImages(prev => prev.map(i => ({ ...i, isPrimary: i.id === img.id })))
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const handleDeleteImage = async (img: RestaurantImage) => {
    if (!confirm('Delete this image?')) return
    try {
      await deleteRestaurantImage(img.id)
      setImages(prev => prev.filter(i => i.id !== img.id))
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  if (!restaurant) {
    return <div className="text-zinc-400">{error || 'Loading…'}</div>
  }

  return (
    <div className="max-w-2xl">
      <div className="flex items-center gap-3 mb-6">
        <Link href="/restaurants" className="inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-muted transition-colors">
          <ArrowLeft size={14} />
        </Link>
        <h1 className="text-2xl font-bold">{restaurant.name}</h1>
      </div>

      {error && <p className="text-red-400 mb-4">{error}</p>}
      {success && <p className="text-green-400 mb-4">Saved!</p>}

      <div className="space-y-4">
        <div>
          <Label>Name</Label>
          <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
        </div>
        <div>
          <Label>Price</Label>
          <Select value={form.price} onValueChange={(v: string | null) => setForm(f => ({ ...f, price: v ?? '' }))}>
            <SelectTrigger><SelectValue placeholder="Select price" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="">None</SelectItem>
              {['$', '$$', '$$$', '$$$$'].map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Cuisines (comma-separated)</Label>
          <Input value={form.cuisines} onChange={e => setForm(f => ({ ...f, cuisines: e.target.value }))} placeholder="Italian, Pizza, Casual" />
          {form.cuisines && (
            <div className="flex flex-wrap gap-1 mt-2">
              {form.cuisines.split(',').map(s => s.trim()).filter(Boolean).map(c => (
                <Badge key={c} variant="secondary" className="text-xs">{c}</Badge>
              ))}
            </div>
          )}
        </div>
        <div>
          <Label>City</Label>
          <Input value={form.city} onChange={e => setForm(f => ({ ...f, city: e.target.value }))} placeholder="Manama" />
        </div>
        <Button onClick={handleSave} disabled={saving}>
          <Save size={14} className="mr-1" /> {saving ? 'Saving…' : 'Save Changes'}
        </Button>
      </div>

      <Separator className="my-8" />

      <div>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold">Images ({images.length})</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const seen = new Map<string, string>()
              const toDelete: string[] = []
              for (const img of images) {
                if (seen.has(img.url)) {
                  toDelete.push(img.id)
                } else {
                  seen.set(img.url, img.id)
                }
              }
              if (toDelete.length === 0) { alert('No duplicate URLs found.'); return }
              if (!confirm(`Remove ${toDelete.length} duplicate image(s)?`)) return
              for (const id of toDelete) await deleteRestaurantImage(id)
              setImages(prev => prev.filter(i => !toDelete.includes(i.id)))
            }}
          >
            Remove Duplicates
          </Button>
        </div>
        <div className="space-y-3 mb-4">
          {images.map(img => (
            <div key={img.id} className="flex items-center gap-3 p-3 rounded-md border border-zinc-800 bg-zinc-900">
              <div className="w-32 h-24 rounded overflow-hidden bg-zinc-800 shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.url.startsWith('/') ? `${process.env.NEXT_PUBLIC_API_URL}${img.url}` : img.url}
                  alt=""
                  className="w-full h-full object-cover"
                  onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
                />
              </div>
              <span className="flex-1 text-xs text-zinc-400 truncate">{img.url}</span>
              {img.isPrimary && <Badge className="text-xs shrink-0">Primary</Badge>}
              <div className="flex gap-1 shrink-0">
                {!img.isPrimary && (
                  <Button variant="ghost" size="sm" title="Set as primary" onClick={() => handleSetPrimary(img)}>
                    <Star size={12} />
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => handleDeleteImage(img)}>
                  <Trash2 size={12} className="text-red-400" />
                </Button>
              </div>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            placeholder="Image URL or /google-places/photo?name=…"
            value={newImageUrl}
            onChange={e => setNewImageUrl(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleAddImage()}
          />
          <Button onClick={handleAddImage} disabled={addingImage} size="sm">
            <Plus size={14} className="mr-1" /> {addingImage ? 'Adding…' : 'Add'}
          </Button>
        </div>
      </div>
    </div>
  )
}
