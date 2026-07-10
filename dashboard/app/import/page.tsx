'use client'

import { useState, useRef } from 'react'
import { streamImport, ImportResult } from '@/lib/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Play, Square } from 'lucide-react'

export default function ImportPage() {
  const [limit, setLimit] = useState('0')
  const [exhaustive, setExhaustive] = useState(false)
  const [skipExisting, setSkipExisting] = useState(true)
  const [running, setRunning] = useState(false)
  const [log, setLog] = useState<string[]>([])
  const [result, setResult] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')
  const abortRef = useRef<AbortController | null>(null)
  const logEndRef = useRef<HTMLDivElement>(null)

  const appendLog = (line: string) => {
    setLog(prev => [...prev, line])
    setTimeout(() => logEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 50)
  }

  const handleStart = async () => {
    setRunning(true)
    setLog([])
    setResult(null)
    setError('')

    abortRef.current = new AbortController()

    try {
      const gen = streamImport({
        limit: parseInt(limit) || 0,
        exhaustive,
        skipExisting,
      }, abortRef.current.signal)

      for await (const line of gen) {
        if (line.startsWith('RESULT:')) {
          try {
            setResult(JSON.parse(line.slice(7)))
          } catch { /* ignore parse error */ }
        } else if (line.startsWith('ERROR:')) {
          setError(line.slice(6))
        } else {
          appendLog(line)
        }
      }
    } catch (e: unknown) {
      if ((e as Error).name !== 'AbortError') {
        setError(e instanceof Error ? e.message : String(e))
      } else {
        appendLog('Import stopped by user.')
      }
    } finally {
      setRunning(false)
      abortRef.current = null
    }
  }

  const handleStop = () => {
    abortRef.current?.abort()
  }

  return (
    <div className="max-w-3xl">
      <h1 className="text-2xl font-bold mb-6">Import Restaurants</h1>
      <p className="text-zinc-400 text-sm mb-6">
        Triggers a Google Places search to import Bahrain restaurants directly into the database.
        Progress streams live below.
      </p>

      <Card className="mb-6">
        <CardHeader><CardTitle className="text-base">Import Options</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Label>Limit (0 = unlimited)</Label>
            <Input
              type="number"
              value={limit}
              onChange={e => setLimit(e.target.value)}
              className="max-w-xs"
              placeholder="0"
              disabled={running}
            />
            <p className="text-xs text-zinc-500 mt-1">Maximum number of new restaurants to import.</p>
          </div>
          <div className="flex items-center gap-3">
            <input
              id="exhaustive"
              type="checkbox"
              checked={exhaustive}
              onChange={e => setExhaustive(e.target.checked)}
              disabled={running}
              className="accent-white w-4 h-4"
            />
            <div>
              <Label htmlFor="exhaustive" className="cursor-pointer">Exhaustive mode</Label>
              <p className="text-xs text-zinc-500">Run all text search queries + all nearby search centers (slow, more comprehensive).</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <input
              id="skipExisting"
              type="checkbox"
              checked={skipExisting}
              onChange={e => setSkipExisting(e.target.checked)}
              disabled={running}
              className="accent-white w-4 h-4"
            />
            <div>
              <Label htmlFor="skipExisting" className="cursor-pointer">Skip existing</Label>
              <p className="text-xs text-zinc-500">Skip restaurants already in the database by name or Google Place ID.</p>
            </div>
          </div>
          <div className="flex gap-2 pt-2">
            {!running ? (
              <Button onClick={handleStart} disabled={running}>
                <Play size={14} className="mr-1" /> Start Import
              </Button>
            ) : (
              <Button variant="destructive" onClick={handleStop}>
                <Square size={14} className="mr-1" /> Stop
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {error && <p className="text-red-400 mb-4">{error}</p>}

      {result && (
        <Card className="mb-6 border-green-800">
          <CardHeader><CardTitle className="text-base text-green-400">Import Complete</CardTitle></CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-3">
              <Badge className="bg-green-900 text-green-200">Imported: {result.imported}</Badge>
              <Badge className="bg-blue-900 text-blue-200">Images: {result.images}</Badge>
              <Badge className="bg-zinc-700">Skipped: {result.skipped}</Badge>
            </div>
            {Object.entries(result.skipDetails).filter(([, v]) => v > 0).length > 0 && (
              <div className="mt-3 text-xs text-zinc-400 space-y-1">
                <p className="font-medium text-zinc-300">Skip breakdown:</p>
                {Object.entries(result.skipDetails)
                  .filter(([, v]) => v > 0)
                  .map(([k, v]) => (
                    <div key={k} className="flex justify-between max-w-xs">
                      <span>{k.replace(/_/g, ' ')}</span>
                      <span className="font-mono">{v}</span>
                    </div>
                  ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {(log.length > 0 || running) && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-sm font-medium text-zinc-400">Progress Log</h2>
            {running && <span className="text-xs text-zinc-500 animate-pulse">Running…</span>}
          </div>
          <div className="bg-zinc-950 border border-zinc-800 rounded-md p-3 h-96 overflow-auto font-mono text-xs text-zinc-300 space-y-0.5">
            {log.map((line, i) => (
              <div key={i} className={line.startsWith('  Skipped') ? 'text-zinc-500' : line.startsWith('  Saved') ? 'text-green-400' : ''}>
                {line}
              </div>
            ))}
            <div ref={logEndRef} />
          </div>
        </div>
      )}
    </div>
  )
}
