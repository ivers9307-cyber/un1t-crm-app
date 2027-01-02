'use client'
// HANDOVER.2 — one studio's handover notes, for Today and the Handover page.
// `initial` is what the page was sent with, so nothing jumps into place late.
// They are still read again here, so a page kept by the Back button never goes
// on showing a sorted note.
import { useCallback, useEffect, useRef, useState } from 'react'

const ROUTE = '/api/schedule/handovers'

export function useHandovers(locationId, initial, { earlier = false } = {}) {
  const [data, setData] = useState(initial)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)

  const load = useCallback(async () => {
    if (!locationId) return
    const mine = ++latest.current
    try {
      const res = await fetch(`${ROUTE}?location_id=${encodeURIComponent(locationId)}${earlier ? '&earlier=1' : ''}`)
      const json = await res.json().catch(() => ({}))
      if (mine !== latest.current) return
      setFailed(!(res.ok && json.success))
      if (res.ok && json.success) setData(json.data)
    } catch {
      if (mine === latest.current) setFailed(true)
    }
  }, [locationId, earlier])
  useEffect(() => { load(); return () => { latest.current += 1 } }, [load, initial])

  return { data, failed, load }
}

/** One write, or an Error in words for the screen. */
export async function writeHandover(path, method, body) {
  const res = await fetch(`${ROUTE}${path}`, {
    method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => null)
  const json = await res?.json().catch(() => null)
  if (!res?.ok || !json?.success) throw new Error(json?.error || 'That did not go through. Try again.')
}
