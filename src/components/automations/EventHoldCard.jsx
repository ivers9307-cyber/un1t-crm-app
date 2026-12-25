'use client'

// SHELLYEVENTS.3 — one number per studio: how long an event held here keeps
// the studio on after its last start time. Read by the Shelly timers and the
// air-conditioning automations (src/lib/event-hold.js). Saved through the same
// PUT /api/automations/[key] every other card uses; there is no on/off switch
// (events always count), so the row is always saved enabled.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { CARD, CARD_TITLE } from './card-parts'
import { ResultLine } from './device-parts'
import {
  EVENT_HOLD_KEY, resolveEventHoldMinutes,
  DEFAULT_EVENT_HOLD_MINUTES, MIN_EVENT_HOLD_MINUTES, MAX_EVENT_HOLD_MINUTES,
} from '@/lib/event-hold'

export default function EventHoldCard({ locationId, locationName = '', initialConfig = null }) {
  const router = useRouter()
  const [minutes, setMinutes] = useState(String(resolveEventHoldMinutes(initialConfig)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  async function save(e) {
    e.preventDefault()
    const n = Number(minutes)
    if (!Number.isInteger(n) || n < MIN_EVENT_HOLD_MINUTES || n > MAX_EVENT_HOLD_MINUTES) {
      setError(`Enter a whole number of minutes between ${MIN_EVENT_HOLD_MINUTES} and ${MAX_EVENT_HOLD_MINUTES}.`)
      return
    }
    setBusy(true); setError(null); setSaved(false)
    try {
      const res = await fetch(`/api/automations/${EVENT_HOLD_KEY}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, enabled: true, config: { hold_minutes: n } }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || j.success === false) throw new Error(j.error || 'Save failed')
      setSaved(true)
      router.refresh()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={save} noValidate className={`${CARD} space-y-3`}>
      <div className="space-y-1">
        <h2 className={CARD_TITLE}>Events keep the studio on</h2>
        <p className="max-w-prose text-sm text-un1t-subtle">
          An event held at {locationName || 'this studio'} keeps its lights, power and air conditioning on like a class does.
          This is how long the studio stays on after the event&apos;s last start time.
        </p>
      </div>
      <div>
        <label htmlFor="event-hold-minutes" className="mb-1 block text-sm font-medium text-un1t-text">Keep the studio on for (minutes)</label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id="event-hold-minutes"
            type="number"
            min={MIN_EVENT_HOLD_MINUTES}
            max={MAX_EVENT_HOLD_MINUTES}
            step={5}
            value={minutes}
            onChange={(e) => { setMinutes(e.target.value); setSaved(false) }}
            className={`${INPUT} w-32`}
          />
          <Button type="submit" variant="secondary" className="max-md:h-11" loading={busy} disabled={busy || !locationId}>Save</Button>
          {saved && <ResultLine role="status">Saved ✓</ResultLine>}
        </div>
      </div>
      <p className="max-w-prose text-sm text-un1t-subtle">
        Applies to every event held here, yours and a host&apos;s. An event with a longer duration stays on for its duration.
        Smart plug groups add their own time before and after. Default {DEFAULT_EVENT_HOLD_MINUTES} minutes.
      </p>
      {error && <ResultLine tone="error" role="alert">{error}</ResultLine>}
    </form>
  )
}
