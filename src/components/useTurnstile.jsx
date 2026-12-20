'use client'
// TURNSTILE.1 — the browser half of the public-form bot check (server half:
// src/lib/turnstile.js). Usage in a form component:
//
//   const turnstile = useTurnstile()
//   ...
//   const res = await fetch(url, { method: 'POST',
//     headers: { 'Content-Type': 'application/json', ...(await turnstile.headers()) }, ... })
//
// headers() hands over the current token and starts a fresh one, because a
// token works once: a retry after an error gets a new token automatically.
//
// The widget lives in its own small box fixed to the corner of the page, not
// inside the form, so multi-step funnels (where the form mounts late or the
// submit happens on a later step) need no placement. appearance
// 'interaction-only' keeps it invisible unless Cloudflare wants the person to
// tick a box, which is rare; when it does, the box shows in that corner.
//
// EVENTFORM.1 — a page with its own fixed bar at the bottom of a phone screen
// (the event signup's sticky submit bar) cannot use that corner: the box sat
// on top of the bar, or behind it. Such a form passes `{ inline: true }` and
// puts the returned `attachSlot` on an empty element where the check should sit (in
// the form, above its submit button). The widget is then rendered into that
// element, in the document flow, once the element is on the page. Everything
// else is the same: the same appearance, the same token, the same headers().
// If Cloudflare asks for a tick while a submit is waiting for its token, the
// slot is scrolled into view, since a submit from a fixed bar can leave it
// off screen.
//
// With no NEXT_PUBLIC_TURNSTILE_SITE_KEY nothing loads and headers() resolves
// to {} at once: the forms behave exactly as before.

import { useCallback, useEffect, useRef, useState } from 'react'

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || ''
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const TOKEN_WAIT_MS = 5000

let scriptPromise = null
function loadScript() {
  if (window.turnstile) return Promise.resolve()
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = SCRIPT_SRC
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => { scriptPromise = null; reject(new Error('turnstile script failed')) }
      document.head.appendChild(s)
    })
  }
  return scriptPromise
}

export function useTurnstile({ siteKey = SITE_KEY, inline = false } = {}) {
  const widgetId = useRef(null)
  const token = useRef(null)
  const waiters = useRef([])
  // inline: the element the form put attachSlot on (state, so the widget is
  // rendered when it appears and removed when it goes).
  const [slot, setSlot] = useState(null)
  const attachSlot = useCallback((el) => setSlot(el || null), [])
  const box = useRef(null)
  const interactive = useRef(false)

  useEffect(() => {
    if (!siteKey) return undefined
    if (inline && !slot) return undefined
    let cancelled = false
    const el = document.createElement('div')
    el.setAttribute('data-turnstile-box', inline ? 'inline' : '')
    // The corner box floats over the page; the inline one takes its place in
    // the form and is empty (no height) unless Cloudflare shows a challenge.
    if (!inline) el.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483000;'
    ;(inline ? slot : document.body).appendChild(el)
    box.current = el
    interactive.current = false

    const settle = (value) => {
      token.current = value
      if (!value) return
      const w = waiters.current
      waiters.current = []
      w.forEach((resolve) => resolve(value))
    }

    loadScript().then(() => {
      if (cancelled || !window.turnstile) return
      widgetId.current = window.turnstile.render(el, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        'before-interactive-callback': () => { interactive.current = true; if (inline) el.style.marginTop = '1rem' },
        'after-interactive-callback': () => { interactive.current = false; if (inline) el.style.marginTop = '' },
        callback: (t) => settle(t),
        'expired-callback': () => settle(null),
        'error-callback': () => settle(null),
      })
    }).catch(() => {
      // Script blocked or offline: the form submits without a token. The
      // server logs it, and refuses only in enforce mode.
    })

    return () => {
      cancelled = true
      if (widgetId.current != null) window.turnstile?.remove(widgetId.current)
      widgetId.current = null
      box.current = null
      el.remove()
    }
  }, [siteKey, inline, slot])

  const headers = useCallback(async () => {
    if (!siteKey) return {}
    let t = token.current
    if (!t) {
      // The person is being asked to tick the box and it may be off screen.
      if (inline && interactive.current) box.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
      t = await new Promise((resolve) => {
        waiters.current.push(resolve)
        setTimeout(() => resolve(null), TOKEN_WAIT_MS)
      })
    }
    // Single use: clear it and ask the widget for the next one now, so a
    // second submit (after a server error, say) has a fresh token.
    token.current = null
    if (widgetId.current != null) window.turnstile?.reset(widgetId.current)
    return t ? { 'cf-turnstile-response': t } : {}
  }, [siteKey, inline])

  return { headers, attachSlot }
}
