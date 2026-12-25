'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button, Loading } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { CARD, CardHead } from './card-parts'
import { GROUP, ResultLine } from './device-parts'

export default function AutomationsView({ locationId, _locationName, cards }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-un1t-text">Quick automations</h2>
        <p className="text-sm text-un1t-subtle">Each one is off until you turn it on.</p>
      </div>

      {cards.map((card) => (
        <AutomationCard key={card.key} card={card} locationId={locationId} />
      ))}

      <p className="text-sm text-un1t-subtle">
        See also: <Link href="/settings/customer-agent" className={TEXT_LINK}>Mia agent</Link>
      </p>
    </div>
  )
}

function AutomationCard({ card, locationId }) {
  const router = useRouter()
  const [enabled, setEnabled] = useState(card.enabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const [bf, setBf] = useState({ phase: 'idle', eligible: null, done: 0, created: 0, linked: 0, needs_review: 0, failed: 0, error: null })

  async function openBackfill() {
    setBf((s) => ({ ...s, phase: 'counting', error: null }))
    try {
      const res = await fetch(`/api/automations/${card.key}/backfill?location_id=${encodeURIComponent(locationId)}`)
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Count failed')
      setBf((s) => ({ ...s, phase: 'confirm', eligible: j.data.eligible }))
    } catch (e) { setBf((s) => ({ ...s, phase: 'idle', error: e.message })) }
  }

  async function runBackfill() {
    setBf((s) => ({ ...s, phase: 'running', error: null, done: 0, created: 0, linked: 0, needs_review: 0, failed: 0 }))
    try {
      // Hard cap (500 batches × 20 = 10k) as belt-and-braces; real
      // termination is the server's remaining===0 / processed===0 below.
      for (let i = 0; i < 500; i++) {
        const res = await fetch(`/api/automations/${card.key}/backfill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ location_id: locationId }),
        })
        const j = await res.json()
        if (!res.ok || j.success === false) throw new Error(j.error || 'Backfill failed')
        const d = j.data
        setBf((s) => ({
          ...s,
          done: s.done + d.processed,
          created: s.created + d.created,
          linked: s.linked + d.linked,
          needs_review: s.needs_review + d.needs_review,
          failed: s.failed + d.failed,
          eligible: d.remaining + (s.done + d.processed),
        }))
        if (d.processed === 0 || d.remaining === 0) break
      }
      setBf((s) => ({ ...s, phase: 'done' }))
      router.refresh()
    } catch (e) { setBf((s) => ({ ...s, phase: 'done', error: e.message })) }
  }

  const disabled = busy || !card.status.available || !locationId

  async function toggle() {
    const next = !enabled
    setBusy(true); setError(null)
    setEnabled(next)
    try {
      const res = await fetch(`/api/automations/${card.key}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, enabled: next }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.message || j.error || 'Save failed')
      router.refresh()
    } catch (e) {
      setEnabled(!next)
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const reason = card.status.unknown ? "Couldn't check Glofox. Reload to try again." : 'Connect a membership source at this location to turn this on'
  return (
    <div className={`${CARD} space-y-3`}>
      <CardHead title={card.label} description={card.description} on={enabled} onToggle={toggle} disabled={disabled} reason={disabled ? reason : null} />

      {/* PROFILESPREAD.1 — the page could not read Glofox presence: say so,
          never "isn't connected" (which sends an operator to reconnect a
          live integration). The toggle stays off, as for !available.
          W1.M3a — there is no "not connected" line: the page renders the
          cards only behind <MembershipSourceGate>, which owns that copy. */}
      {card.status.unknown && <ResultLine tone="warn">Couldn&apos;t check Glofox. Reload to try again.</ResultLine>}
      {card.status.available && !card.status.trialConfigured && (
        <ResultLine tone="warn">
          No trial membership set, so accounts will be created without a trial.{' '}
          <Link href="/settings" className={TEXT_LINK}>Set it</Link>
        </ResultLine>
      )}
      {card.status.available && card.status.trialConfigured && <ResultLine tone="quiet">Glofox connected · trial configured</ResultLine>}

      {busy && <Loading inline size="sm" label="Saving…" />}
      {error && <ResultLine tone="error" role="alert">{error}</ResultLine>}

      <div className={`${GROUP} flex flex-wrap items-center gap-x-5 gap-y-2 text-sm`}>
        <Link href={card.reviewBase} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center md:min-h-0`}>Recent failures</Link>
        {card.supportsBackfill && card.status.available && bf.phase === 'idle' && (
          <Button variant="secondary" size="sm" className="max-md:h-11" onClick={openBackfill} disabled={!locationId}>Push existing un-linked leads…</Button>
        )}
      </div>

      {card.supportsBackfill && card.status.available && (
        <>
          {bf.phase === 'counting' && <Loading inline size="sm" label="Counting eligible leads…" />}
          {bf.phase === 'confirm' && (
            <div className="space-y-3 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
              <p>This will create <b>{bf.eligible}</b> Glofox account{bf.eligible === 1 ? '' : 's'} + trial{bf.eligible === 1 ? '' : 's'} for existing un-linked leads.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="max-md:h-11" onClick={runBackfill} disabled={!bf.eligible}>{bf.eligible ? 'Run now' : 'Nothing to do'}</Button>
                <Button variant="secondary" size="sm" className="max-md:h-11" onClick={() => setBf((s) => ({ ...s, phase: 'idle' }))}>Cancel</Button>
              </div>
            </div>
          )}
          {bf.phase === 'running' && (
            <Loading inline size="sm" label={`Pushing… ${bf.done} done${bf.eligible != null ? ` / ${bf.eligible}` : ''} (created ${bf.created}, linked ${bf.linked}, review ${bf.needs_review})`} />
          )}
          {bf.phase === 'done' && (
            <ResultLine tone={bf.error ? 'warn' : 'ok'} role="status">
              {bf.error ? 'Stopped early' : 'Done'}: {bf.created} created, {bf.linked} linked{bf.needs_review ? `, ${bf.needs_review} need review` : ''}{bf.failed ? `, ${bf.failed} failed` : ''}.
              {(bf.needs_review || bf.failed) ? <> See <Link href={card.reviewBase} className={TEXT_LINK}>Review</Link>.</> : null}
            </ResultLine>
          )}
          {bf.error && <ResultLine tone="error" role="alert">{bf.error}</ResultLine>}
        </>
      )}
    </div>
  )
}
