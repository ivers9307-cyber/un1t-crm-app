'use client'

// BOOKINGOUTCOME.1 — one-tap outcome on a row of /bookings?filter=needs_outcome.
// Showed → completed, No-show → no_show, through the same route as the status
// pill (POST /api/bookings/[id]/status: the web `bookings` key at the
// booking's studio, a compare-and-swap on the status). On success the page
// refreshes and the row leaves the list; a refusal shows the route's words.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'

const FAILED = 'Could not save the outcome. Try again.'

export async function postBookingStatus(bookingId, status, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`/api/bookings/${bookingId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data?.success) return { ok: false, error: data?.error || FAILED }
    return { ok: true }
  } catch {
    return { ok: false, error: FAILED }
  }
}

export default function BookingOutcomeButtons({ bookingId }) {
  const [busy, setBusy] = useState(null) // the status being saved
  const [done, setDone] = useState(null)
  const [error, setError] = useState(null)
  const router = useRouter()

  async function record(status) {
    setBusy(status)
    setError(null)
    const result = await postBookingStatus(bookingId, status)
    setBusy(null)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setDone(status)
    router.refresh()
  }

  if (done) {
    return (
      <span className="text-sm text-un1t-subtle">
        {done === 'completed' ? 'Marked as showed' : 'Marked as no-show'}
      </span>
    )
  }

  return (
    <div className="flex flex-col gap-1 md:items-end">
      <div className="flex items-center gap-2">
        <Button variant="secondary" className="max-md:min-h-[44px]" onClick={() => record('completed')} disabled={busy !== null}>
          {busy === 'completed' ? 'Saving…' : 'Showed'}
        </Button>
        <Button variant="secondary" className="max-md:min-h-[44px]" onClick={() => record('no_show')} disabled={busy !== null}>
          {busy === 'no_show' ? 'Saving…' : 'No-show'}
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-un1t-danger">{error}</p>}
    </div>
  )
}
