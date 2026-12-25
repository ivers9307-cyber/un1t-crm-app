'use client'
// Bottom-bar planner (MOBILE-LAYOUT.6). Edits permissions.mobile.layout for
// one assignment: which bar-eligible features fill the 3 slots (ordered) and
// which are "allowed" for the staff member to swap in later (Phase 2). No
// drag-drop dependency — 3 slot selects + allowed checkboxes.
import {
  MOBILE_NAV_FEATURES, DEFAULT_MOBILE_LAYOUT,
} from '@shared/mobile-nav'
import { Button, Field } from '@/components/ui'
import { FULL, HINT, TOUCH } from './staff-form/parts'

const BAR_ELIGIBLE_FEATURES = MOBILE_NAV_FEATURES.filter(f => f.barEligible)

function templateFor(role, employmentType) {
  const r = DEFAULT_MOBILE_LAYOUT[role] || DEFAULT_MOBILE_LAYOUT.staff
  return r[employmentType] || r.fte
}

/**
 * @param {object} props
 * @param {string} props.role            selected assignment's role
 * @param {string} props.employmentType  'fte' | 'contractor'
 * @param {{bar?:string[], allowed?:string[]}|null} props.value  current override (or null)
 * @param {(layout: {bar:string[], allowed:string[]} | null) => void} props.onChange
 */
export default function MobileBarPlanner({ role, employmentType, value, onChange }) {
  // Candidate features for THIS person: bar-eligible, employment-appropriate.
  const candidates = BAR_ELIGIBLE_FEATURES.filter(
    f => !f.employmentType || f.employmentType === employmentType
  )

  const effective = value && Array.isArray(value.bar) ? value : templateFor(role, employmentType)
  const bar = [effective.bar[0] || '', effective.bar[1] || '', effective.bar[2] || '']
  const allowed = new Set(
    (effective.allowed || []).filter(k => candidates.some(c => c.key === k))
  )
  const isOverride = Boolean(value && Array.isArray(value.bar))

  function emit(nextBarArr, nextAllowedSet) {
    const cleanBar = nextBarArr.filter(Boolean).filter((k, i, a) => a.indexOf(k) === i)
    // Bar items are always allowed.
    const cleanAllowed = [...new Set([...nextAllowedSet, ...cleanBar])]
    onChange({ bar: cleanBar, allowed: cleanAllowed })
  }

  function setSlot(i, key) {
    const next = [...bar]
    next[i] = key
    // a key can only occupy one slot
    for (let j = 0; j < next.length; j++) if (j !== i && next[j] === key) next[j] = ''
    emit(next, allowed)
  }

  function toggleAllowed(key) {
    const next = new Set(allowed)
    if (next.has(key)) next.delete(key); else next.add(key)
    emit(bar, next)
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-un1t-text green:text-[15px]">Buttons along the bottom of the app</h3>
          {isOverride && (
            <Button size="sm" variant="ghost" className={`-mr-3 ${TOUCH}`} onClick={() => onChange(null)}>Reset to role default</Button>
          )}
        </div>
        <p className={HINT}>
          Home and More are fixed. Pick up to 3 features for the bar (in order); only enabled features appear on the phone.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {[0, 1, 2].map(i => (
          <Field key={i} id={`bar-slot-${i}`} label={`Slot ${i + 1}`}>
            {(p) => (
              <select {...p} value={bar[i]} onChange={e => setSlot(i, e.target.value)} className={FULL}>
                <option value="">— empty —</option>
                {candidates.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}
              </select>
            )}
          </Field>
        ))}
      </div>

      <fieldset>
        <legend className={`mb-1 ${HINT}`}>Allowed for the bar (staff will be able to swap these in later):</legend>
        <div className="flex flex-wrap gap-x-5">
          {candidates.map(f => (
            <label key={f.key} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-un1t-text md:min-h-[36px]">
              <input type="checkbox" checked={allowed.has(f.key)} onChange={() => toggleAllowed(f.key)} className="h-5 w-5 shrink-0 accent-un1t-accent" />
              {f.label}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  )
}
