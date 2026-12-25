'use client'
// One press at a time, per action, on a sending screen. A question no longer
// freezes the page the way a browser pop-up did, so a second press of the same
// button while it is open, or while its request is out, must do nothing. Keyed
// by action, so a slow test send can never swallow a press of Stop.
import { useCallback, useRef } from 'react'

export function useOnce() {
  const running = useRef(new Set())
  const once = useCallback(async (action, run) => {
    if (running.current.has(action)) return
    running.current.add(action)
    try { await run() } finally { running.current.delete(action) }
  }, [])
  return [once, running]
}
