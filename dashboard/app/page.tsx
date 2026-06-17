'use client'

import { useEffect, useState } from 'react'
import { getStats, Stats } from '@/lib/api'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { UtensilsCrossed, Film, ImageIcon } from 'lucide-react'

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    getStats()
      .then(setStats)
      .catch(e => setError(e.message))
  }, [])

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">Dashboard</h1>
      {error && <p className="text-red-400 mb-4">{error}</p>}
      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Restaurants</CardTitle>
            <UtensilsCrossed size={16} className="text-zinc-400" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{stats?.restaurants ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Movies</CardTitle>
            <Film size={16} className="text-zinc-400" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{stats?.movies ?? '—'}</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-zinc-400">Restaurant Images</CardTitle>
            <ImageIcon size={16} className="text-zinc-400" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{stats?.images ?? '—'}</div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
