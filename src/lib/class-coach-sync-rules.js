// src/lib/class-coach-sync-rules.js
//
// CLASSCOACH.2 — when the CRM may set a un1t.online class's coach. PURE: no IO.
//
// The rule: a coach a PERSON put on a class in un1t.online is never changed.
// The CRM owns a class only while the class still holds exactly what the CRM
// last put there (or was about to, pending_ids), or while it is empty and the
// CRM never set it. Emptying a class the CRM filled is a person's choice too.
//
// `state` is the class's un1t_class_coaches row (mig 923), or null.

const HOUR_MS = 60 * 60_000
const FAILURE_BACKOFF_MS = HOUR_MS
const MANUAL_RECHECK_MS = 24 * HOUR_MS

const key = (ids) => [...new Set(ids.map((id) => String(id).toLowerCase()))].sort().join(',')

/** The same people, in any order or case. A null list is unknown, never equal. */
export function sameCoaches(a, b) {
  return Array.isArray(a) && Array.isArray(b) && key(a) === key(b)
}

/**
 * The un1t.online coaches the roster puts on a class, or null for "leave it
 * alone": the covering shift is not published yet. A rostered coach with no
 * link is left out; nobody covering all of the class is an empty list.
 * @param {{ status: string, coaches: Array<{ profile_id: string }> }} row  a matchCoachesToClasses row
 * @param {Map<string, string>} links  profile id → un1t.online coach id
 * @returns {string[]|null}
 */
export function desiredCoachIds(row, links) {
  if (row.status === 'draft') return null
  if (row.status !== 'filled') return []
  return row.coaches.map((c) => links.get(c.profile_id)).filter(Boolean)
}

/** Is it worth reading this class from un1t.online now? */
export function needsLook(state, desired, nowMs) {
  if (desired === null) return false
  const age = state ? nowMs - Date.parse(state.checked_at) : Infinity
  if (state?.last_code && age < FAILURE_BACKOFF_MS) return false
  if (state?.pending_ids) return true
  if (state?.manual) return age >= MANUAL_RECHECK_MS
  // Never set by the CRM: only a coach to put there is a reason to look.
  if (!state?.coach_ids) return desired.length > 0
  return !sameCoaches(state.coach_ids, desired)
}

/**
 * What to do with a class whose live coaches were just read.
 * @param {{ live: string[], state: object|null, desired: string[] }} args
 * @returns {'set'|'match'|'manual'}
 */
export function decideClassCoach({ live, state, desired }) {
  const ours = sameCoaches(live, state?.pending_ids)
    || sameCoaches(live, state?.coach_ids ?? [])
  if (!ours) return 'manual'
  return sameCoaches(live, desired) ? 'match' : 'set'
}
