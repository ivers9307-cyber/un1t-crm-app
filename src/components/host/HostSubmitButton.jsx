'use client'

// HOST-PORTAL.3 — the host's "Publish" action. POSTs the host-scoped submit
// route (HOSTAUTOPUB.1: draft → published, no staff review) then refreshes the
// server-rendered row so the new status chip shows immediately.
//
// PUBLISHCHECK.1 — what stops the event going on sale is shown as a short
// checklist at the button: `blockers` is the server's own answer for the saved
// event (publishBlockers, worked out by the page), and a publish the route
// refuses replaces it with the route's `issues`. The button stays pressable:
// the route is the judge, and a host who has just fixed something elsewhere
// (their Stripe account) can try again without reloading.

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

// Where each kind of blocker is fixed. `setupHref` is left out when the button
// already sits on the event's own form.
function fixLink(blocker, setupHref) {
  if (blocker.fix === 'payments') return { href: '/host', label: 'Open your home page' }
  if (blocker.fix === 'event' && setupHref) return { href: setupHref, label: 'Edit the event' }
  return null
}

export default function HostSubmitButton({ eventId, blockers = null, setupHref = null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // The route's own reasons, kept only until the page hands down a fresh
  // `blockers` (a save refreshes it): a list the host has since fixed must go.
  const [refused, setRefused] = useState(null)
  const list = refused && refused.since === blockers ? refused.issues : (Array.isArray(blockers) ? blockers : [])

  async function submit() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/host/events/${eventId}/submit`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        if (json.code === 'publish_blocked' && Array.isArray(json.issues) && json.issues.length > 0) {
          setRefused({ since: blockers, issues: json.issues })
        } else {
          setError(json.error || 'Could not publish')
        }
        setBusy(false)
        return
      }
      setRefused(null)
      router.refresh()
    } catch {
      setError('Could not publish')
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex flex-col items-start gap-1 max-w-xs text-left">
      {list.length > 0 && (
        <span className="block">
          <span className="block font-medium text-host-bad">Before this event can go on sale:</span>
          <ul className="mt-1 list-disc pl-4 space-y-1 text-host-hint">
            {list.map((b) => {
              const link = fixLink(b, setupHref)
              return (
                <li key={b.code}>
                  {b.message}
                  {link && <> <Link href={link.href} className="underline hover:opacity-80">{link.label}</Link></>}
                </li>
              )
            })}
          </ul>
        </span>
      )}
      <span className="inline-flex items-center gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={busy}
          className="text-host-ok hover:opacity-80 disabled:opacity-60"
        >
          {busy ? 'Publishing…' : 'Publish'}
        </button>
        {error && <span className="text-host-bad">{error}</span>}
      </span>
    </span>
  )
}
