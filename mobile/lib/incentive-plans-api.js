// INCPLAN.3 — the phone's plan screens read a staff incentive plan through the session routes
// GET /api/incentive-plans and GET /api/incentive-plans/[id], via api(), so the Bearer and
// x-impersonate-target headers cannot drift. Read-only: nothing here enters, locks or reopens.
//
// The routes decide who sees which plan and redact it for the person reading (a holder never gets the
// profit minimum or result, or an event's sales). A plan the person may not see answers 404: getPlan
// gives null for it and the screen says the plan is not available. No studio header is needed: a plan
// spans studios and the routes judge it by the person, not by the active studio.
//
// The pure helpers are tested in incentive-plans-api.test.js; tests/mobile-plan-screen.test.js pins
// the screens' use of them.
import { api } from './api'

function failure(res, fallback) {
  const error = new Error((typeof res?.error === 'string' && res.error) || fallback)
  if (res?.status !== undefined) error.status = res.status
  if (res?.transport) error.transport = true
  return error
}

/**
 * The plans the person may see (their own, and those they manage), one row each. Throws when the
 * list could not be read.
 * @returns {Promise<Array<{ id: string, profile_id: string, person_name: string|null, role_label: string,
 *   state: string, ends_on: string|null, paid_tier: number|null, provisional_pay: { base: number|null, supplement: number|null, total: number|null,
 *   lines: Array<{ kind: string, label: string, amount: number|null }>|null }|null,
 *   bonus_so_far: number|null, bonus_quarters: number|null, bonus_of: number|null, bonus_unreadable: boolean }>>}
 */
export async function listPlans() {
  const res = await api('/api/incentive-plans')
  if (res?.success !== true) throw failure(res, 'Could not load the plans')
  return Array.isArray(res.data) ? res.data : []
}

/**
 * One plan with its live scoring (loadPlanDetail's answer). Null when the server answers 404; throws
 * on any other failure. An answer that is not the server's own (a dropped connection, a page that is
 * not JSON) is a failure whatever its status, never "not available".
 * @param {string} id incentive_plans.id
 * @returns {Promise<object|null>}
 */
export async function getPlan(id) {
  const res = await api(`/api/incentive-plans/${encodeURIComponent(String(id ?? ''))}`)
  if (res?.success === true) return res.data && typeof res.data === 'object' ? res.data : null
  if (res?.status === 404 && !res.transport) return null
  throw failure(res, 'Could not load the plan')
}

// ── The More tile ──────────────────────────────────────────────────

// The person (profile id) whose plans list came back empty in this app run. Most staff have no plan,
// so the More tab does not read the list again on every focus for them; a fresh app start re-checks,
// and so does another person signing in.
let noPlansFor = null

/** Whether this person's plans list is already known to be empty in this app run. */
export function knownToHaveNoPlans(profileId) {
  return Boolean(profileId) && noPlansFor === profileId
}

/** Note a plans list read for this person: remember an empty one, forget it once there is a plan. */
export function notePlanList(profileId, rows) {
  if (!profileId) return
  if (Array.isArray(rows) && rows.length === 0) noPlansFor = profileId
  else if (noPlansFor === profileId) noPlansFor = null
}

/**
 * The More tile as read for one person: its label and whose it is. Null for no tile.
 * @returns {{ profileId: string, label: string }|null}
 */
export function planTileFor(rows, profileId) {
  const label = planTileLabel(rows, profileId)
  return label && profileId ? { profileId, label } : null
}

/**
 * The tile's label to show now: only when it was read for the person signed in now, and that person
 * is not known to have no plan. A tile read for someone else (the profile changed in place) is never shown.
 * @param {{ profileId: string, label: string }|null|undefined} tile
 * @param {string|undefined} profileId
 * @returns {string|null}
 */
export function shownPlanLabel(tile, profileId) {
  if (!tile || !profileId || tile.profileId !== profileId || knownToHaveNoPlans(profileId)) return null
  return tile.label
}

// ── Pure helpers ───────────────────────────────────────────────────

/**
 * The More tile's label, or null for no tile: "My plan" when every plan listed is the person's own,
 * "Plans" when the list holds anyone else's.
 * @param {Array<{ profile_id?: string }>|null|undefined} rows listPlans()' answer
 * @param {string|undefined} profileId the signed-in person's profile id
 * @returns {string|null}
 */
export function planTileLabel(rows, profileId) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  return profileId && rows.every((row) => row?.profile_id === profileId) ? 'My plan' : 'Plans'
}

/**
 * The plan's studios in its own order, named from the person's studios (useAuth().locations). A
 * studio the person does not have is still listed, as "Studio n", so no figure loses its column.
 * @param {string[]|null|undefined} locationIds the plan's location_ids
 * @param {Array<{ id?: string, name?: string }>|null|undefined} locations
 * @returns {Array<{ id: string, name: string }>}
 */
export function planStudios(locationIds, locations) {
  const named = new Map((Array.isArray(locations) ? locations : []).map((l) => [l?.id, l?.name]))
  return (Array.isArray(locationIds) ? locationIds : []).map((id, index) => ({ id, name: named.get(id) || `Studio ${index + 1}` }))
}
