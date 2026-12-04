// MCPAGENT.4 — the phone's Briefs screens read the stored briefs through the
// session routes GET /api/briefs and GET /api/briefs/[id], via api(), so the
// Bearer, x-impersonate-target and x-active-location headers cannot drift.
//
// Both routes judge Contacts at the studio the call names (`locationId`,
// sent as the x-active-location header) and scope the read to that studio. A
// brief at another studio, one that was never stored and one the person may
// not see all answer 404: getBrief gives null for those and the screen says
// the brief is not available.
//
// The pure helpers are tested in briefs-api.test.js (there is no RN component
// test runner); tests/mobile-briefs-screen.test.js pins the screens' use.
import { api } from './api'
import { formatBriefDate } from 'shared/brief-view'

function failure(res, fallback) {
  const error = new Error((typeof res?.error === 'string' && res.error) || fallback)
  if (res?.status !== undefined) error.status = res.status
  if (res?.transport) error.transport = true
  return error
}

/**
 * The briefs the person may read at a studio, newest first. Headlines only.
 * Throws when the list could not be read.
 *
 * @param {{ locationId?: string }} [options]
 * @returns {Promise<Array<{ id: string, title: string, local_date: string, plain: boolean, empty: boolean, item_count: number, agent_name: string }>>}
 */
export async function listBriefs({ locationId } = {}) {
  const res = await api('/api/briefs', { locationId })
  if (res?.success !== true) throw failure(res, 'Could not load the briefs')
  return Array.isArray(res.data) ? res.data : []
}

/**
 * One brief (a BriefDoc with the run's `id`), read at a studio. Null when the
 * server answers 404; throws on any other failure. An answer that is not the
 * server's own (a dropped connection, a page that is not JSON) is a failure
 * whatever its status, never "not available".
 *
 * @param {string} id agent_runs.id
 * @param {{ locationId?: string }} [options]
 * @returns {Promise<object | null>}
 */
export async function getBrief(id, { locationId } = {}) {
  const res = await api(`/api/briefs/${encodeURIComponent(String(id ?? ''))}`, { locationId })
  if (res?.success === true) return res.data && typeof res.data === 'object' ? res.data : null
  if (res?.status === 404 && !res.transport) return null
  throw failure(res, 'Could not load the brief')
}

// ── Pure helpers ───────────────────────────────────────────────────

/**
 * The line under a brief's title in the list: its date, then what it holds.
 *
 * @param {{ local_date?: string, plain?: boolean, empty?: boolean, item_count?: number } | null | undefined} row
 * @returns {string}
 */
export function briefRowSubtitle(row) {
  const count = Number.isFinite(row?.item_count) ? row.item_count : 0
  const holds = row?.empty ? 'Nobody to flag'
    : row?.plain ? 'Plain list'
    : row?.grouped ? `${count} ${count === 1 ? 'person' : 'people'}`
    : `${count} ${count === 1 ? 'item' : 'items'}`
  return `${formatBriefDate(row?.local_date)} · ${holds}`
}

/**
 * Which studio the brief screen reads a brief at. A push names the brief's
 * studio in the route (`/briefs/<id>?location=<studio id>`), which may not be
 * the phone's active one. That studio is used only when it is one of the
 * person's own; anything else falls back to the active studio, and the server
 * judges the read either way.
 *
 * @param {object} args
 * @param {unknown} args.paramLocationId the route's `location` param
 * @param {Array<{ id?: string }> | null | undefined} args.locations the person's studios (useAuth().locations)
 * @param {{ id?: string } | null | undefined} args.activeLocation
 * @returns {string | undefined}
 */
export function studioForBrief({ paramLocationId, locations, activeLocation } = {}) {
  const named = Array.isArray(paramLocationId) ? paramLocationId[0] : paramLocationId
  if (typeof named === 'string' && named && Array.isArray(locations) && locations.some((location) => location?.id === named)) return named
  return activeLocation?.id || undefined
}
