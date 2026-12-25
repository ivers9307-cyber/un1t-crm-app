'use client'

// ORGCONTACTS.0 (spec §3.3, decision 6; WAORGNUMBER R7) — "Sign-off until".
// While this date is in the future, broadcasts at the studio go out only once
// an organisation admin has signed them off (src/lib/whatsapp-blast-signoff.js).
// Until now the date was set by hand at go-live; this card is its UI.
//
//   GET /api/locations/[id]/whatsapp/blast-signoff   { until, can_edit }
//   PUT /api/locations/[id]/whatsapp/blast-signoff   { until | null }
//
// The route decides who may edit (master or an org admin of the studio's
// organisation); everyone else sees the date read-only. Nothing is shown over
// a read that failed (CHANNELREAD.1).

import { useEffect, useState } from 'react'
import { formatInZone } from 'shared/zoned-time'
import { Button, Loading } from '@/components/ui'
import { ErrorNote, FULL, Group, HINT, noAnswer, SavedNote, TOUCH } from '../integrations/parts'

export const SIGNOFF_HINT = "Blasts at this studio need an organisation admin's sign-off until this date. Clear it to end the window."

// The window's plain date as a calendar day (noon UTC keeps it on its own day).
const dayLabel = (until) => formatInZone(new Date(`${until}T12:00:00Z`), 'UTC', { day: 'numeric', month: 'short', year: 'numeric' }, 'en-GB')

export default function BlastSignoffCard({ locationId }) {
  const [state, setState] = useState('loading') // loading | ready | failed
  const [until, setUntil] = useState(null)
  const [draft, setDraft] = useState('')
  const [canEdit, setCanEdit] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setState('loading')
      try {
        const res = await fetch(`/api/locations/${locationId}/whatsapp/blast-signoff`)
        const j = await res.json()
        if (cancelled) return
        if (!res.ok || !j.success || !j.data) { setState('failed'); return }
        setUntil(j.data.until || null)
        setDraft(j.data.until || '')
        setCanEdit(j.data.can_edit === true)
        setState('ready')
      } catch {
        if (!cancelled) setState('failed')
      }
    }
    load()
    return () => { cancelled = true }
  }, [locationId])

  async function put(next) {
    setBusy(true); setError(null); setSaved(false)
    try {
      const res = await fetch(`/api/locations/${locationId}/whatsapp/blast-signoff`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ until: next }),
      }).catch(noAnswer())
      const j = await res.json()
      if (!res.ok || !j.success || !j.data) throw new Error(j.error || 'Could not save the sign-off date')
      setUntil(j.data.until || null)
      setDraft(j.data.until || '')
      setSaved(true)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const id = 'wa-blast-signoff-until'

  return (
    <Group title="Blast sign-off" hint={SIGNOFF_HINT}>

      {state === 'loading' && (
        <Loading inline />
      )}
      {state === 'failed' && (
        <ErrorNote>Could not load the sign-off window just now. Reload the page to try again.</ErrorNote>
      )}

      {state === 'ready' && !canEdit && (
        <p className={HINT}>
          {until ? <>Sign-off needed until <span className="font-medium">{dayLabel(until)}</span>.</> : 'No sign-off window is set.'}
        </p>
      )}

      {state === 'ready' && canEdit && (
        <div className="space-y-2">
          <label htmlFor={id} className="block text-sm font-medium text-un1t-text">Sign-off until</label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={id}
              type="date"
              disabled={busy}
              value={draft}
              onChange={(e) => { setSaved(false); setDraft(e.target.value) }}
              className={`${FULL} !w-44`}
            />
            <Button
              onClick={() => put(draft.trim() || null)}
              loading={busy}
              disabled={draft.trim() === (until || '')}
              className={TOUCH}
            >
              {busy ? 'Saving…' : 'Save'}
            </Button>
            <Button variant="secondary" onClick={() => put(null)} disabled={busy || !until} className={TOUCH}>Clear</Button>
            {saved && <SavedNote />}
          </div>
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </Group>
  )
}
