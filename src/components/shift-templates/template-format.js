// The words and choices of the shift template screens. Pure.

export const PRESET_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#06B6D4', '#F97316']
// ROSTER-FIX.6b — the swatches are eight empty buttons whose only content is
// a background colour, so a screen reader read eight identical "button"s and
// the picker was unusable without sight. A hex code is not a name either.
export const COLOR_NAMES = {
  '#3B82F6': 'Blue', '#10B981': 'Green', '#F59E0B': 'Amber', '#EF4444': 'Red',
  '#8B5CF6': 'Violet', '#EC4899': 'Pink', '#06B6D4': 'Cyan', '#F97316': 'Orange',
}
export const DAY_OPTIONS = [
  { code: 'mon', label: 'Mon' },
  { code: 'tue', label: 'Tue' },
  { code: 'wed', label: 'Wed' },
  { code: 'thu', label: 'Thu' },
  { code: 'fri', label: 'Fri' },
  { code: 'sat', label: 'Sat' },
  { code: 'sun', label: 'Sun' },
]

// SHIFTTYPE.1 (mig 628) — what kind of shift a template makes. The hint is
// the rule in the operator's words, so the choice explains itself.
export const KIND_OPTIONS = [
  { value: 'class', label: 'Class', hint: 'Needs coaches. Flagged when below its minimum.' },
  { value: 'admin', label: 'Admin', hint: 'No minimum. Never flagged as a gap, outside the contractor budget; hours still count.' },
]

export function formatDays(days) {
  if (!days || days.length === 0) return null
  const order = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
  return order
    .filter(d => days.includes(d))
    .map(d => d.charAt(0).toUpperCase() + d.slice(1))
    .join(', ')
}

// SHIFTTPL.1 — "min 2, up to 10". The minimum was editable on the form and
// then invisible on the list, so the number that decides whether a shift
// flags understaffed could only be read by opening the editor.
export function coachRangeLabel(t) {
  const max = t.max_coaches || 15
  const min = t.min_coaches == null ? 1 : t.min_coaches
  const maxPart = `up to ${max} ${max === 1 ? 'coach' : 'coaches'}`
  return min === 0 ? `no minimum, ${maxPart}` : `min ${min}, ${maxPart}`
}

// What the deactivate actually did to the calendar. `publishedEmptiesKept`
// is the count deliberately left alone: those slots are on a week staff have
// already been shown, and nothing here would record their disappearance.
export function deactivateNotice(propagation) {
  const deleted = propagation?.deactivatedBlocksDeleted || 0
  const kept = propagation?.publishedEmptiesKept || 0
  const parts = [deleted === 0
    ? 'Deactivated. No empty future slots to clear.'
    : `Deactivated and cleared ${deleted} empty future slot${deleted === 1 ? '' : 's'}.`]
  if (kept > 0) {
    parts.push(`${kept} empty slot${kept === 1 ? '' : 's'} on an already-published week ${kept === 1 ? 'was' : 'were'} kept.`)
  }
  return parts.join(' ')
}

/**
 * USUALCOACH.1 — who can be a usual coach here: active staff linked to this
 * studio, A to Z. The server checks the same rule on save. Pure, exported for
 * tests.
 */
export function usualCoachOptions(staff, locationId) {
  return (Array.isArray(staff) ? staff : [])
    .filter((p) => p?.id && p.active !== false
      && (p.profile_locations || []).some((l) => l?.location_id === locationId))
    .map((p) => ({ id: p.id, full_name: p.full_name || 'Unnamed' }))
    .sort((a, b) => a.full_name.localeCompare(b.full_name))
}
