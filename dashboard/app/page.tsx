'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { getStats, Stats } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AlertCircle, ArrowRight, Database, Film, ImageIcon, RefreshCw, Upload, UtensilsCrossed } from 'lucide-react'

const statCards = [
  {
    label: 'Restaurants',
    valueKey: 'restaurants' as const,
    href: '/restaurants',
    icon: UtensilsCrossed,
    helper: 'Manage names, cuisines, cities, and image sets.',
  },
  {
    label: 'Movies',
    valueKey: 'movies' as const,
    href: '/movies',
    icon: Film,
    helper: 'Review titles, genres, ratings, and runtime details.',
  },
  {
    label: 'Restaurant Images',
    valueKey: 'images' as const,
    href: '/fix-images',
    icon: ImageIcon,
    helper: 'Audit coverage and repair stale restaurant photos.',
  },
]

const quickActions = [
  {
    href: '/import',
    label: 'Import Restaurants',
    icon: Upload,
  },
  {
    href: '/fix-images',
    label: 'Fix Images',
    icon: RefreshCw,
  },
]

function formatCount(value: number | undefined) {
  return typeof value === 'number' ? new Intl.NumberFormat().format(value) : '—'
}

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const loadStats = () => {
    setLoading(true)
    setError('')
    getStats()
      .then(setStats)
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    let cancelled = false

    getStats()
      .then(data => {
        if (!cancelled) setStats(data)
      })
      .catch(e => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">
            Monitor catalog coverage and jump into the highest-volume admin tasks.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={loadStats} disabled={loading}>
          <RefreshCw className={loading ? 'animate-spin' : ''} />
          Refresh
        </Button>
      </div>

      {error && (
        <Card className="border-red-500/30 bg-red-500/10">
          <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-300" />
              <div>
                <p className="text-sm font-medium text-red-100">Stats could not be loaded</p>
                <p className="mt-1 break-words text-sm text-red-200/80">{error}</p>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={loadStats}>
              Retry
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {statCards.map(({ label, valueKey, href, icon: Icon, helper }) => (
          <Card key={valueKey} className="min-h-40">
            <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
              <CardTitle className="text-sm font-medium text-zinc-400">{label}</CardTitle>
              <div className="flex size-8 items-center justify-center rounded-md bg-zinc-800 text-zinc-300">
                <Icon size={16} />
              </div>
            </CardHeader>
            <CardContent className="flex flex-1 flex-col justify-between gap-5">
              <div>
                <div className="text-3xl font-bold tracking-tight">
                  {loading && !stats ? <span className="text-zinc-600">—</span> : formatCount(stats?.[valueKey])}
                </div>
                <p className="mt-2 text-sm leading-5 text-zinc-400">{helper}</p>
              </div>
              <Link
                href={href}
                className="inline-flex w-fit items-center gap-1 text-sm font-medium text-zinc-200 transition-colors hover:text-white"
              >
                Open
                <ArrowRight size={14} />
              </Link>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Database size={16} className="text-zinc-400" />
              <CardTitle>Catalog Health</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Photos needing a refresh</p>
                <p className={`mt-2 text-xl font-semibold ${stats && stats.staleRestaurants > 0 ? 'text-amber-400' : ''}`}>
                  {stats ? formatCount(stats.staleRestaurants) : '—'}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Not reconciled against Google in 90 days
                </p>
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Hand-picked images</p>
                <p className="mt-2 text-xl font-semibold">
                  {stats ? formatCount(stats.curatedImages) : '—'}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  Protected from the fix-images sweep
                </p>
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Images per restaurant</p>
                <p className="mt-2 text-xl font-semibold">
                  {stats && stats.restaurants > 0 ? (stats.images / stats.restaurants).toFixed(1) : '—'}
                </p>
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
                <p className="text-xs uppercase tracking-wide text-zinc-500">Total content</p>
                <p className="mt-2 text-xl font-semibold">
                  {stats ? formatCount(stats.restaurants + stats.movies) : '—'}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {quickActions.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-sm transition-colors hover:border-zinc-700 hover:bg-zinc-900"
              >
                <span className="flex items-center gap-2">
                  <Icon size={14} className="text-zinc-400" />
                  {label}
                </span>
                <ArrowRight size={14} className="text-zinc-500" />
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
