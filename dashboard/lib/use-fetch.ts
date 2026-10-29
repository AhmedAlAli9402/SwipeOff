'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

type Settled = { key: string; error?: string }

/**
 * Loads data for `key`, again whenever it changes or `reload()` is called, and
 * not at all while it is null.
 *
 * The pages used to fetch from an effect without cancelling, so a slow answer
 * for an old page or search could land after a newer one and replace it. Here
 * the previous request is aborted and late answers are dropped. `loading` is
 * derived from which key last settled rather than set inside the effect.
 */
export function useFetch<T>(key: string | null, fetcher: (signal: AbortSignal) => Promise<T>) {
  const [reloads, setReloads] = useState(0)
  const [data, setData] = useState<T | undefined>(undefined)
  const [settled, setSettled] = useState<Settled | null>(null)
  const fetcherRef = useRef(fetcher)
  useEffect(() => {
    fetcherRef.current = fetcher
  })

  const requestKey = key === null ? null : `${key}#${reloads}`

  useEffect(() => {
    if (requestKey === null) return
    const controller = new AbortController()
    fetcherRef.current(controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return
        setData(result)
        setSettled({ key: requestKey })
      },
      (e: unknown) => {
        if (controller.signal.aborted) return
        setSettled({ key: requestKey, error: e instanceof Error ? e.message : String(e) })
      },
    )
    return () => controller.abort()
  }, [requestKey])

  const reload = useCallback(() => setReloads((n) => n + 1), [])
  const current = settled !== null && settled.key === requestKey
  return {
    data,
    error: current ? settled.error ?? '' : '',
    loading: requestKey !== null && !current,
    reload,
  }
}
