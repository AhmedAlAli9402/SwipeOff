'use client'

import { useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import {
  getRestaurant, updateRestaurant,
  listRestaurantImages, addRestaurantImage, updateRestaurantImage, deleteRestaurantImage, fetchRestaurantImages,
  Restaurant, RestaurantImage, imageUrl, MAX_CAPTION_LENGTH,
} from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { ArrowLeft, Save, Trash2, Star, Plus, ImageDown, Check, GripVertical, EyeOff } from 'lucide-react'
import Link from 'next/link'

export default function RestaurantDetailPage() {
  const { id } = useParams<{ id: string }>()

  const [restaurant, setRestaurant] = useState<Restaurant | null>(null)
  const [images, setImages] = useState<RestaurantImage[]>([])
  const [form, setForm] = useState({ name: '', price: '', cuisines: '', city: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [newImageUrl, setNewImageUrl] = useState('')
  const [addingImage, setAddingImage] = useState(false)
  const [fetchingImages, setFetchingImages] = useState(false)
  const [draggingImageId, setDraggingImageId] = useState<string | null>(null)
  // Caption edits in progress, keyed by image id. An image with no entry shows
  // its saved caption.
  const [captionDrafts, setCaptionDrafts] = useState<Record<string, string>>({})
  // The card whose caption is being edited is not draggable, so selecting text
  // in the field does not start a drag.
  const [editingCaptionId, setEditingCaptionId] = useState<string | null>(null)
  // Set when Escape abandons an edit, so the blur that follows does not save it.
  const discardCaptionFor = useRef<string | null>(null)

  useEffect(() => {
    getRestaurant(id).then(r => {
      setRestaurant(r)
      setForm({
        name: r.name,
        price: r.price ?? '',
        cuisines: r.cuisines.join(', '),
        city: r.city ?? '',
      })
      if (r.images) {
        setImages(r.images)
      } else {
        listRestaurantImages(id).then(setImages).catch(() => {})
      }
    }).catch(e => setError(e.message))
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
        isSelected: images.filter(i => i.isSelected).length < 7,
        sortOrder: images.length,
      })
      setImages(prev => {
        const next = prev.some(i => i.id === img.id)
          ? prev.map(i => i.id === img.id ? img : i)
          : [...prev, img]
        return img.isPrimary ? next.map(i => ({ ...i, isPrimary: i.id === img.id })) : next
      })
      setNewImageUrl('')
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    } finally {
      setAddingImage(false)
    }
  }

  const handleSetPrimary = async (img: RestaurantImage) => {
    try {
      await updateRestaurantImage(img.id, { url: img.url, isPrimary: true, isSelected: true, sortOrder: img.sortOrder })
      setImages(prev => prev.map(i => ({ ...i, isPrimary: i.id === img.id, isSelected: i.id === img.id ? true : i.isSelected })))
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const handleToggleSelected = async (img: RestaurantImage) => {
    if (img.isPrimary && img.isSelected) {
      alert('The primary image must stay selected.')
      return
    }
    const nextSelected = !img.isSelected
    if (nextSelected && images.filter(i => i.isSelected).length >= 7) {
      alert('Only 7 images can be selected for the app.')
      return
    }
    try {
      await updateRestaurantImage(img.id, {
        url: img.url,
        isPrimary: img.isPrimary,
        isSelected: nextSelected,
        sortOrder: img.sortOrder,
      })
      setImages(prev => prev.map(i => i.id === img.id ? { ...i, isSelected: nextSelected } : i))
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const clearCaptionDraft = (imageId: string) => {
    setCaptionDrafts(prev => {
      const next = { ...prev }
      delete next[imageId]
      return next
    })
  }

  const handleSaveCaption = async (img: RestaurantImage, draft: string) => {
    // Same normalisation as the API, so an unchanged caption is not re-sent.
    const caption = draft.trim().replace(/\s+/g, ' ')
    if (caption === (img.caption ?? '')) {
      clearCaptionDraft(img.id)
      return
    }
    try {
      await updateRestaurantImage(img.id, {
        url: img.url,
        isPrimary: img.isPrimary,
        isSelected: img.isSelected,
        sortOrder: img.sortOrder,
        caption,
      })
      setImages(prev => prev.map(i => i.id === img.id ? { ...i, caption: caption || undefined } : i))
      clearCaptionDraft(img.id)
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const handleDeleteImage = async (img: RestaurantImage) => {
    try {
      await deleteRestaurantImage(img.id)
      setImages(prev => {
        const next = prev.filter(i => i.id !== img.id)
        if (!img.isPrimary || next.length === 0 || next.some(i => i.isPrimary)) {
          return next
        }
        return next.map((i, index) => ({ ...i, isPrimary: index === 0, isSelected: index === 0 ? true : i.isSelected }))
      })
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    }
  }

  const handleFetchImages = async () => {
    setFetchingImages(true)
    try {
      const result = await fetchRestaurantImages(id)
      setImages(result.images)
      if (result.added === 0) {
        alert('No new images were added. This restaurant may already have 15 images or Google returned duplicates.')
      }
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
    } finally {
      setFetchingImages(false)
    }
  }

  const persistImages = async (nextImages: RestaurantImage[]) => {
    setImages(nextImages)
    try {
      await Promise.all(nextImages.map((img, index) => {
        const current = images.find(i => i.id === img.id)
        if (
          current &&
          current.sortOrder === index &&
          current.isSelected === img.isSelected &&
          current.isPrimary === img.isPrimary &&
          current.url === img.url
        ) {
          return Promise.resolve()
        }
        return updateRestaurantImage(img.id, {
          url: img.url,
          isPrimary: img.isPrimary,
          isSelected: img.isSelected,
          sortOrder: index,
        })
      }))
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : String(e))
      const data = await listRestaurantImages(id).catch(() => null)
      if (data) setImages(data)
    }
  }

  const handleDropImage = async (targetId: string | null, targetSelected: boolean) => {
    const draggedId = draggingImageId
    setDraggingImageId(null)
    if (!draggedId) return

    const dragged = images.find(img => img.id === draggedId)
    if (!dragged) return
    if (!targetSelected && dragged.isPrimary) {
      alert('The primary image must stay selected.')
      return
    }
    const selectedCount = images.filter(img => img.isSelected).length
    if (targetSelected && !dragged.isSelected && selectedCount >= 7) {
      alert('Only 7 images can be selected for the app.')
      return
    }

    const updatedDragged = { ...dragged, isSelected: targetSelected || dragged.isPrimary }
    const rest = images.filter(img => img.id !== draggedId)
    const selected = rest.filter(img => img.isSelected)
    const unselected = rest.filter(img => !img.isSelected)
    const group = targetSelected ? selected : unselected
    const shouldAppendToSelected = targetSelected && !dragged.isSelected
    const insertIndex = shouldAppendToSelected
      ? group.length
      : targetId ? Math.max(0, group.findIndex(img => img.id === targetId)) : group.length
    group.splice(insertIndex === -1 ? group.length : insertIndex, 0, updatedDragged)

    const nextImages = [...selected, ...unselected].map((img, index) => ({ ...img, sortOrder: index }))
    await persistImages(nextImages)
  }

  const renderImageCard = (img: RestaurantImage) => (
    <div
      key={img.id}
      draggable={editingCaptionId !== img.id}
      onDragStart={() => setDraggingImageId(img.id)}
      onDragEnd={() => setDraggingImageId(null)}
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        e.preventDefault()
        handleDropImage(img.id, img.isSelected)
      }}
      className={`group overflow-hidden rounded-lg border bg-zinc-900 transition-all hover:-translate-y-0.5 hover:border-sky-400 hover:ring-2 hover:ring-sky-500/40 ${
        img.isPrimary
          ? 'border-amber-400 shadow-[0_0_0_1px_rgba(251,191,36,0.35)]'
          : img.isSelected
            ? 'border-zinc-700'
            : 'border-zinc-800 opacity-75'
      } ${draggingImageId === img.id ? 'scale-[0.98] opacity-50 ring-2 ring-sky-400' : ''}`}
    >
      <div className="relative aspect-[4/3] bg-zinc-800">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imageUrl(img.url)}
          alt={img.caption ?? ''}
          className="h-full w-full object-cover"
          onError={e => { (e.target as HTMLImageElement).style.display = 'none' }}
        />
        <div className="absolute left-2 top-2 flex gap-1">
          {img.isPrimary && (
            <Badge className="border-amber-300 bg-amber-400 text-black">Primary</Badge>
          )}
          {!img.isSelected && (
            <Badge variant="outline" className="border-zinc-600 bg-black/60 text-zinc-200">Hidden</Badge>
          )}
        </div>
        <div className="absolute right-2 top-2 rounded bg-black/60 p-1 text-zinc-200 transition-colors group-hover:bg-sky-500 group-hover:text-white">
          <GripVertical size={14} />
        </div>
        <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded bg-black/70 px-2 py-1 text-center text-xs text-white opacity-0 transition-opacity group-hover:opacity-100">
          Drag to reorder or move
        </div>
      </div>
      <div className="px-2 pt-2">
        <Input
          aria-label="Dish caption"
          placeholder="Dish name (optional)"
          maxLength={MAX_CAPTION_LENGTH}
          value={captionDrafts[img.id] ?? img.caption ?? ''}
          onChange={e => {
            const value = e.target.value
            setCaptionDrafts(prev => ({ ...prev, [img.id]: value }))
          }}
          onFocus={() => setEditingCaptionId(img.id)}
          onBlur={e => {
            setEditingCaptionId(null)
            if (discardCaptionFor.current === img.id) {
              discardCaptionFor.current = null
              return
            }
            handleSaveCaption(img, e.currentTarget.value)
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              discardCaptionFor.current = img.id
              clearCaptionDraft(img.id)
              e.currentTarget.blur()
            }
          }}
          className="h-7 text-xs"
        />
      </div>
      <div className="grid grid-cols-3 gap-1 p-2">
        <Button
          variant={img.isSelected ? 'secondary' : 'outline'}
          size="sm"
          title={img.isSelected ? 'Shown in app' : 'Hidden from app'}
          onClick={() => handleToggleSelected(img)}
          disabled={img.isPrimary || (!img.isSelected && images.filter(i => i.isSelected).length >= 7)}
        >
          {img.isSelected ? <Check size={12} /> : <EyeOff size={12} />}
        </Button>
        <Button
          variant={img.isPrimary ? 'secondary' : 'ghost'}
          size="sm"
          title="Set as primary"
          disabled={img.isPrimary}
          onClick={() => handleSetPrimary(img)}
        >
          <Star size={12} className={img.isPrimary ? 'text-amber-300' : ''} />
        </Button>
        <Button variant="ghost" size="sm" title="Delete image" onClick={() => handleDeleteImage(img)}>
          <Trash2 size={12} className="text-red-400" />
        </Button>
      </div>
    </div>
  )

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
          <div>
            <h2 className="text-lg font-semibold">Images ({images.length}/15)</h2>
            <p className="text-xs text-zinc-500">{images.filter(i => i.isSelected).length}/7 selected for the app</p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={handleFetchImages} disabled={fetchingImages || images.length >= 15}>
              <ImageDown size={14} className="mr-1" /> {fetchingImages ? 'Fetching…' : 'Fetch Images'}
            </Button>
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
        </div>
        <div className="mb-4 space-y-5">
          <div
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault()
              handleDropImage(null, true)
            }}
            className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 transition-colors hover:border-sky-500/60"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-medium">Selected for app</h3>
              <Badge variant="secondary">{images.filter(i => i.isSelected).length}/7</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {images.filter(img => img.isSelected).map(renderImageCard)}
              {images.filter(img => img.isSelected).length === 0 && (
                <div className="col-span-full rounded-md border border-dashed border-zinc-800 py-8 text-center text-sm text-zinc-500">
                  Drop images here to show them in the app
                </div>
              )}
            </div>
          </div>

          <div
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault()
              handleDropImage(null, false)
            }}
            className="rounded-lg border border-zinc-800 bg-zinc-950/20 p-3 transition-colors hover:border-zinc-600"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-medium text-zinc-300">Not selected</h3>
              <Badge variant="outline">{images.filter(i => !i.isSelected).length}</Badge>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {images.filter(img => !img.isSelected).map(renderImageCard)}
              {images.filter(img => !img.isSelected).length === 0 && (
                <div className="col-span-full rounded-md border border-dashed border-zinc-800 py-8 text-center text-sm text-zinc-500">
                  Drop images here to hide them from the app
                </div>
              )}
            </div>
          </div>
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
