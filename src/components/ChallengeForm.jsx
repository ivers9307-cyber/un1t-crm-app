'use client'

// ChallengeForm — create/edit form for an engagement challenge.
// Used by /challenges (inline modal) for both create and edit flows.
//
// Post-start lock: once starts_on is today-or-past, mode/metric/dates
// are read-only — mirrors the API's PUT lock so the UI is honest about
// what the operator can actually change.

import { useState } from 'react'
import { challengePhase } from '@/lib/challenges'
import { useLocationBrand } from './use-location-brand'
import { Button, Tag } from '@/components/ui'
import NoteStrip from './NoteStrip'
import { INPUT } from './field-classes'

const inputCls = `${INPUT} w-full`

const MODES = [
  { value: 'individual', label: 'Individual ranked' },
  { value: 'collective', label: 'Collective goal' },
]

// W1.S2 — the points metric is named after the studio's brand ("{Brand} Points").
const metricOptions = (pointsName) => [
  { value: 'points',         label: pointsName },
  { value: 'classes',        label: 'Classes' },
  { value: 'z4plus_minutes', label: 'Z4+ minutes' },
]

export default function ChallengeForm({ challenge, locationId, onSaved }) {
  const isEditing = !!challenge
  const { productNames } = useLocationBrand(locationId)
  const METRICS = metricOptions(productNames.points)

  // Post-start lock: mode/metric/dates become read-only once the
  // challenge has started (API enforces this; UI mirrors it).
  const started = isEditing && challengePhase(challenge) !== 'upcoming'

  const [name,     setName]     = useState(challenge?.name      || '')
  const [mode,     setMode]     = useState(challenge?.mode      || 'individual')
  const [metric,   setMetric]   = useState(challenge?.metric    || 'points')
  const [startsOn, setStartsOn] = useState(challenge?.starts_on || '')
  const [endsOn,   setEndsOn]   = useState(challenge?.ends_on   || '')
  const [target,   setTarget]   = useState(
    challenge?.target != null ? String(challenge.target) : ''
  )
  const [isFlagship, setIsFlagship] = useState(!!challenge?.is_flagship)

  // Flagship is individual-only — switching to collective clears the flag.
  function handleModeChange(next) {
    setMode(next)
    if (next !== 'individual') setIsFlagship(false)
  }

  const [saving, setSaving] = useState(false)
  const [error,  setError]  = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)

    if (!name.trim()) { setError('Name is required.'); return }
    if (!started) {
      if (!startsOn) { setError('Start date is required.'); return }
      if (!endsOn)   { setError('End date is required.'); return }
      if (endsOn < startsOn) { setError('End date must be on or after start date.'); return }
    }
    if (mode === 'collective') {
      const t = Number(target)
      if (!target.trim() || !Number.isFinite(t) || !Number.isInteger(t) || t < 1) {
        setError('Collective challenges require a positive whole-number target.')
        return
      }
    }

    if (!isEditing && !locationId) {
      setError('No active location. Please reload and try again.')
      return
    }

    setSaving(true)

    const payload = {
      name: name.trim(),
      ...(started ? {} : {
        mode,
        metric,
        starts_on: startsOn,
        ends_on:   endsOn,
        is_flagship: mode === 'individual' ? isFlagship : false,
      }),
      target: mode === 'collective' ? Number(target) : null,
    }

    if (!isEditing) {
      payload.location_id = locationId
    }

    const url    = isEditing ? `/api/challenges/${challenge.id}` : '/api/challenges'
    const method = isEditing ? 'PUT' : 'POST'

    const res  = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json()
    setSaving(false)

    if (!res.ok || json.success === false) {
      setError(json.error || `Save failed (${res.status})`)
      return
    }

    onSaved()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <NoteStrip>{error}</NoteStrip>
      )}

      <div className="space-y-4">
        {/* Name — always editable */}
        <div>
          <label htmlFor="challenge-name" className="mb-1 block text-sm font-medium text-un1t-text">Name *</label>
          <input
            id="challenge-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="June Points Blitz"
            className={inputCls}
          />
        </div>

        {/* Mode — locked once started */}
        <div>
          <label htmlFor="challenge-mode" className="mb-1 block text-sm font-medium text-un1t-text">Mode *</label>
          <select
            id="challenge-mode"
            value={mode}
            onChange={(e) => handleModeChange(e.target.value)}
            disabled={started}
            className={inputCls}
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
          {started && (
            <p className="mt-1 text-sm text-un1t-subtle">
              Locked: the challenge has already started.
            </p>
          )}
        </div>

        {/* Metric — locked once started */}
        <div>
          <label htmlFor="challenge-metric" className="mb-1 block text-sm font-medium text-un1t-text">Metric *</label>
          <select
            id="challenge-metric"
            value={metric}
            onChange={(e) => setMetric(e.target.value)}
            disabled={started}
            className={inputCls}
          >
            {METRICS.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        </div>

        {/* Dates — locked once started */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="challenge-start" className="mb-1 block text-sm font-medium text-un1t-text">Start date *</label>
            <input
              id="challenge-start"
              type="date"
              required={!started}
              value={startsOn}
              onChange={(e) => setStartsOn(e.target.value)}
              disabled={started}
              className={inputCls}
            />
          </div>
          <div>
            <label htmlFor="challenge-end" className="mb-1 block text-sm font-medium text-un1t-text">End date *</label>
            <input
              id="challenge-end"
              type="date"
              required={!started}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
              disabled={started}
              className={inputCls}
            />
          </div>
        </div>

        {/* Target — shown only for collective; always editable */}
        {mode === 'collective' && (
          <div>
            <label htmlFor="challenge-target" className="mb-1 block text-sm font-medium text-un1t-text">
              Collective target *
            </label>
            <input
              id="challenge-target"
              type="number"
              min={1}
              step={1}
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="e.g. 10000"
              className={`${INPUT} w-48`}
            />
            <p className="mt-1 text-sm text-un1t-subtle">
              Total the group needs to hit together.
            </p>
          </div>
        )}

        {/* Flagship — individual-only; locked once started (changes scoring). */}
        {mode === 'individual' && (
          <div>
            <label className="inline-flex items-start gap-2 text-sm text-un1t-text">
              <input
                type="checkbox"
                checked={isFlagship}
                onChange={(e) => setIsFlagship(e.target.checked)}
                disabled={started}
                className="mt-0.5 shrink-0 disabled:opacity-50"
              />
              <span>
                Flagship transformation challenge
                {isFlagship && (
                  <Tag tone="plum" className="ml-2 align-middle">Flagship</Tag>
                )}
              </span>
            </label>
            <p className="ml-6 mt-1 text-sm text-un1t-subtle">
              Switches on the InBody transformation bookend + a Challenge Wrapped
              finisher in the member app.
              {started && ' Locked: the challenge has already started.'}
            </p>
          </div>
        )}
      </div>

      <Button type="submit" className="w-full max-md:h-11" loading={saving}>
        {saving ? 'Saving…' : isEditing ? 'Save changes' : 'Create challenge'}
      </Button>
    </form>
  )
}
