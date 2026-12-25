'use client'
// Reading and saving one part of a studio's settings.
import { useCallback, useEffect, useRef, useState } from 'react'

/** No answer came back at all, so nobody knows whether it was saved. */
export const NO_ANSWER =
  'No answer came back, so this may not be saved. Everything you typed is still here. Check your connection and save again.'

/**
 * Sends one save. Answers { data } when the server says it worked, otherwise
 * { error } in words to show. It never throws.
 */
export async function sendSave(url, body, { method = 'PUT', failed = 'Could not save' } = {}) {
  let res
  try {
    res = await fetch(url, body === undefined ? { method } : {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    return { error: NO_ANSWER }
  }
  const j = await res.json().catch(() => null)
  if (!j?.success) return { error: j?.error || `${failed} (${res.status})` }
  return { data: j.data }
}

/**
 * Reads what is stored for one part. `state` is 'loading', 'ready' or 'failed':
 * a part that failed to load must show no controls, because a save would write
 * the starting values over the stored ones. The third value is the server's
 * own reason, when it gave one.
 */
export function useStored(url, apply) {
  const [state, setState] = useState('loading')
  const [reason, setReason] = useState(null)
  const applyRef = useRef(apply)
  const current = useRef(null)
  useEffect(() => { applyRef.current = apply })

  const read = useCallback(async () => {
    const mine = {}
    current.current = mine
    let answer = null
    try {
      answer = await (await fetch(url)).json()
    } catch { /* said on the page: state 'failed' */ }
    if (current.current !== mine) return
    if (answer?.success) applyRef.current(answer.data)
    setReason(answer?.success ? null : answer?.error || null)
    setState(answer?.success ? 'ready' : 'failed')
  }, [url])

  useEffect(() => {
    setState('loading')
    read()
    return () => { current.current = null }
  }, [read])

  return [state, read, reason]
}

/** "Saved" for two seconds after a save. */
export function useSavedFlash() {
  const [saved, setSaved] = useState(false)
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])
  const flash = useCallback(() => {
    setSaved(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setSaved(false), 2000)
  }, [])
  return [saved, flash]
}
