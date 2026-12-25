'use client'

import { useState, useEffect } from 'react'
import { Button, Field, Loading } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import SettingsPage from '@/components/settings/SettingsPage'

// INCLUSION-CORE T5 — operator editor for the points scoring
// figures: the five per-minute HR-zone point rates (Z1–Z5) plus the
// participation-points award for attending a class with no HR data.
// Manager+ only. Stored on locations.settings.scoring; read by the
// scoring engine (resolveScoringConfig). Tuning the numbers is a settings
// write, not a code change.

const ZONE_IDS = [1, 2, 3, 4, 5]
const ZONE_LABELS = {
  1: 'Z1 Warm-up',
  2: 'Z2 Easy',
  3: 'Z3 Aerobic',
  4: 'Z4 Threshold',
  5: 'Z5 Max',
}

// W1.S2 — `pointsName` is "{Brand} Points" for the active studio (the server
// page resolves it); the bare noun when no brand is known.
export default function ScoringClient({ pointsName = 'Points' }) {
  const [scoring, setScoring] = useState(null)
  const [defaults, setDefaults] = useState(null)
  const [location, setLocation] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [error, setError] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)

  // SETTINGSWIPE.1 — a failed read is an unknown state with nothing to save.
  async function load(isCancelled = () => false) {
    try {
      const res = await fetch('/api/settings/scoring').then(r => r.json())
      if (isCancelled()) return
      if (res.success && res.scoring) {
        setScoring(res.scoring)
        setDefaults(res.defaults || null)
        setLocation(res.location || null)
        setLoadFailed(false)
      } else {
        setScoring(null); setLoadFailed(true)
      }
    } catch {
      if (!isCancelled()) { setScoring(null); setLoadFailed(true) }
    } finally {
      if (!isCancelled()) setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    load(() => cancelled)
    return () => { cancelled = true }
    // load only sets state; run once on mount.
  }, [])

  // Every edit clears "Saved": what is on screen is no longer what is stored.
  function edit(change) {
    setSavedAt(null)
    setScoring(change)
  }
  function setZone(id, value) {
    edit(s => ({
      ...s,
      zone_points: { ...(s.zone_points || {}), [id]: value },
    }))
  }
  function setParticipation(value) {
    edit(s => ({ ...s, participation_points: value }))
  }
  function setTierWindow(value) {
    // '' (No decay) → null; otherwise the integer month count.
    edit(s => ({ ...s, tier_window_months: value === '' ? null : Number(value) }))
  }

  async function saveSettings() {
    setSaving(true); setError(null)
    try {
      const payload = {
        zone_points: ZONE_IDS.reduce((acc, id) => {
          acc[id] = Number(scoring.zone_points?.[id] ?? 0)
          return acc
        }, {}),
        participation_points: Number(scoring.participation_points ?? 0),
        // null = No decay (cumulative). Only send a positive int otherwise.
        tier_window_months:
          scoring.tier_window_months == null ? null : Number(scoring.tier_window_months),
      }
      const res = await fetch('/api/settings/scoring', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const j = await res.json()
      if (j.success) { setSavedAt(Date.now()); if (j.scoring) setScoring(j.scoring) }
      else setError(j.error || 'Failed to save')
    } catch { setError('Failed to save') } finally { setSaving(false) }
  }

  if (loading) return <SettingsPage title="Scoring"><Loading /></SettingsPage>
  if (loadFailed || !scoring) {
    return (
      <SettingsPage title="Scoring">
        <ReadFailedNote what="the scoring settings" onRetry={() => load()} />
      </SettingsPage>
    )
  }

  const zoneDefaults = defaults?.zone_points || { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }
  const participationDefault = defaults?.participation_points ?? 50

  return (
    <SettingsPage
      title="Scoring"
      context={(
        <>
          How {pointsName} are awarded at {location?.name || 'this studio'}. Members earn points per
          minute in each heart-rate zone, plus a flat participation award for attending a class without
          a heart-rate strap. Tune these to weight effort however you like, or leave them at the defaults
          ({ZONE_IDS.map(id => zoneDefaults[id]).join(',')} per minute / {participationDefault} for
          participation) to keep the standard scoring.
        </>
      )}
    >
      <div className="space-y-4">
        <FormSection
          title="Points per minute, by heart-rate zone"
          hint={`A minute spent in a zone earns that many points. Defaults: ${ZONE_IDS.map(id => `Z${id} ${zoneDefaults[id]}`).join(' · ')}.`}
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {ZONE_IDS.map(id => (
              <Field key={id} id={`zone-${id}`} label={ZONE_LABELS[id]}>
                {(p) => (
                  <input {...p} type="number" min={0} max={100} step={1} className={`${INPUT} w-full tabular-nums`}
                    value={scoring.zone_points?.[id] ?? ''}
                    onChange={e => setZone(id, e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder={String(zoneDefaults[id])} />
                )}
              </Field>
            ))}
          </div>
        </FormSection>

        <FormSection title="Classes without a strap">
          <Field id="participation" label="Participation points (no strap)"
            hint={`Awarded when a member attends a class but has no heart-rate data to score from. Default: ${participationDefault}.`}>
            {(p) => (
              <input {...p} type="number" min={0} max={1000} step={5} className={`${INPUT} w-full tabular-nums sm:w-40`}
                value={scoring.participation_points ?? ''}
                onChange={e => setParticipation(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder={String(participationDefault)} />
            )}
          </Field>
        </FormSection>

        <FormSection
          title="Status tier"
          hint="By default a member's status tier reflects every month they've ever hit target and never drops. Pick a rolling window to make tier reflect only the months hit within the last N calendar months, so a member who stops training gradually decays back down. Changing this affects future tier calculations only."
        >
          <Field id="tier-window" label="Tier decay window">
            {(p) => (
              <select {...p} className={`${INPUT} w-full sm:w-auto`}
                value={scoring.tier_window_months == null ? '' : String(scoring.tier_window_months)}
                onChange={e => setTierWindow(e.target.value)}>
                <option value="">No decay: tier never drops (default)</option>
                <option value="6">Rolling 6 months</option>
                <option value="12">Rolling 12 months</option>
                <option value="18">Rolling 18 months</option>
                <option value="24">Rolling 24 months</option>
              </select>
            )}
          </Field>
        </FormSection>

        {error && <NoteStrip>{error}</NoteStrip>}
        <div className="flex items-center gap-3">
          <Button onClick={saveSettings} loading={saving} className="max-md:h-11">{saving ? 'Saving…' : 'Save'}</Button>
          <span role="status" className="text-sm font-medium text-tone-mint-ink">{savedAt ? 'Saved' : ''}</span>
        </div>
      </div>
    </SettingsPage>
  )
}
