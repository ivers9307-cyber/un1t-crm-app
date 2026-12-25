'use client'

// NOTIF.7 + NOTIF.10 — per-user lead-time override editor for the
// StaffForm mobile-permissions section.
//
// Stored shape under permissions.mobile.lead_time_overrides:
//
//   { tasks:    { lead_times_minutes: [30, 60] },
//     bookings: { lead_times_minutes: [15] } }
//
// Both categories are user-overridable. Empty / null on either =
// "use the location's default for that category". The cron's
// getEffectiveLeadTimesForUser does the resolution chain
// (user → location → built-in default).

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { chipClasses, INPUT } from '../field-classes'
import { ON_CARD } from '../staff-form/parts'
import { formatLeadTime, LEAD_TIME_MIN_MINUTES, LEAD_TIME_MAX_MINUTES } from '@/lib/notification-config'

const LEAD_PRESETS_MIN = [15, 30, 60, 120, 240, 1440, 2880]

const CATEGORY_LABELS = {
  tasks:    { title: 'Task reminder lead times', subtitle: 'When this user gets pinged before their assigned tasks are due.' },
  bookings: { title: 'Booking reminder lead times', subtitle: 'When this user gets pinged before bookings at this location. Per-user override beats the location default — useful when one operator wants earlier nudges than the team norm.' },
}

export default function LeadTimeOverrideRow({ overrides, onChange, category = 'tasks' }) {
  const labels = CATEGORY_LABELS[category] || CATEGORY_LABELS.tasks
  const currentValues = overrides?.[category]?.lead_times_minutes
  const isOverridden = Array.isArray(currentValues) && currentValues.length > 0
  const [expanded, setExpanded] = useState(isOverridden)
  const [customMin, setCustomMin] = useState('')

  function setValues(next) {
    // null / empty = remove the override for this category
    if (!next || next.length === 0) {
      const { [category]: _drop, ...rest } = overrides || {}
      onChange(rest)
      return
    }
    onChange({ ...(overrides || {}), [category]: { lead_times_minutes: next } })
  }

  function add(min) {
    const current = currentValues || []
    const next = [...current, min].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b)
    setValues(next)
  }
  function remove(idx) {
    const current = currentValues || []
    setValues(current.filter((_, i) => i !== idx))
  }
  function addCustom() {
    const n = Number(customMin)
    if (!Number.isInteger(n) || n < LEAD_TIME_MIN_MINUTES || n > LEAD_TIME_MAX_MINUTES) return
    add(n)
    setCustomMin('')
  }
  function clearOverride() {
    setValues(null)
  }

  const heading = 'text-sm font-semibold text-un1t-text green:text-[15px]'

  if (!expanded) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
        <div className="min-w-0">
          <h4 className={heading}>{labels.title}</h4>
          <p className="text-sm text-un1t-subtle">Using location default (1h + 24h before due).</p>
        </div>
        <Button size="sm" variant="secondary" className={ON_CARD} aria-label={`Customise for this user: ${labels.title}`} onClick={() => setExpanded(true)}>
          Customise for this user
        </Button>
      </div>
    )
  }

  const presets = LEAD_PRESETS_MIN.filter(p => !(currentValues || []).includes(p))

  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_260px]">
          <h4 className={heading}>{labels.title}, set for this person</h4>
          <p className="text-sm text-un1t-subtle">{labels.subtitle}</p>
        </div>
        {isOverridden && (
          <Button size="sm" variant="secondary" className={ON_CARD} onClick={() => { clearOverride(); setExpanded(false) }}>
            Reset to default
          </Button>
        )}
      </div>

      {!isOverridden && (
        <p className="text-sm text-un1t-subtle">None set for this person, so the location default is used (1h + 24h).</p>
      )}
      {isOverridden && (
        <ul className="flex flex-wrap gap-2">
          {currentValues.map((v, i) => (
            <li key={`${v}-${i}`} className="inline-flex items-center rounded-full bg-tone-neutral pl-3 text-sm font-semibold text-tone-neutral-ink">
              {formatLeadTime(v)}
              <button
                type="button"
                onClick={() => remove(i)}
                className="grid h-11 w-11 place-items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent md:h-8 md:w-8"
                aria-label={`Remove ${formatLeadTime(v)}`}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {presets.map(p => (
          <button key={p} type="button" onClick={() => add(p)} className={chipClasses(false)}>
            <Plus size={14} aria-hidden="true" /> {formatLeadTime(p)}
          </button>
        ))}
        <label className="flex items-center gap-2 text-sm text-un1t-subtle">
          or custom minutes
          <input
            type="number"
            min={LEAD_TIME_MIN_MINUTES}
            max={LEAD_TIME_MAX_MINUTES}
            value={customMin}
            onChange={(e) => setCustomMin(e.target.value)}
            placeholder="45"
            className={`${INPUT} w-24`}
          />
        </label>
        <Button size="sm" variant="secondary" className={ON_CARD} disabled={!customMin} onClick={addCustom}>Add</Button>
      </div>
    </div>
  )
}
