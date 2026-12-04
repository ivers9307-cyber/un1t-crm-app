// MCPAGENT.2 — the reads behind /briefs (spec 2.5).
//
// A stored brief (agent_runs.result, mig 889) carries member names, so a
// person reads one only when they hold the web permission Contacts at the
// studio AND are either on that job's list (agent_job_recipients) or hold an
// admin role there (owner, manager; a master counts). No new permission key.
//
// The studio is always the session's active one. Both tables are service-role
// only, so every query here is scoped in code: by `location_id` on the run and
// by the caller's own profile id on the list. A run at another studio, a run
// that stored no brief, a failed run and a brief the caller may not see all
// read the same way to the caller: nothing (the route answers 404).
//
// Every read throws when it fails: an error must never look like "no briefs".

import { hasPermission } from '@/lib/permissions'
import { hasRoleAtLocation } from '@/lib/role-at-location'
import { ADMIN_ROLES, uuidLike } from '@/lib/schemas'
import { kindReaderPermission } from './jobs/index.js'

/** The web permission a brief's reader must hold at the studio. */
export const BRIEF_READER_PERMISSION = 'contacts'

/** Runs that may hold a brief. A failed, missed, running or switched-off run never shows. */
export const BRIEF_VISIBLE_STATUSES = Object.freeze(['ok', 'plain', 'skipped_cap'])

/** What the list reads. `result` is read on the server and only its headline fields leave. */
export const BRIEF_LIST_COLUMNS = 'id, job_id, location_id, local_date, status, result, started_at'
/** What one brief reads. */
export const BRIEF_RUN_COLUMNS = 'id, job_id, location_id, local_date, status, result'

const DEFAULT_LIMIT = 30
const MAX_LIMIT = 100
// One person's rows on job lists: at most 5 agents x 5 jobs a studio.
const MAX_LIST_ROWS = 1000

const CONTACT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const textOrNull = (value) => (typeof value === 'string' && value.trim() ? value : null)
const textOrEmpty = (value) => (typeof value === 'string' ? value : '')

function activeStudioId(user) {
  return user?.activeLocation?.id || null
}

function holdsContactsAt(user, locationId) {
  // hasPermission judges the active studio, so that is the only studio a
  // brief can be read at.
  return Boolean(locationId) && activeStudioId(user) === locationId && hasPermission(user, BRIEF_READER_PERMISSION)
}

// BIZBRIEF.1 — a kind may ask for one more permission (the Business dashboard
// for the business brief): an admin role or a place on the list does not
// stand in for it.
function holdsKindPermission(user, kind) {
  const extra = kindReaderPermission(kind)
  return !extra || hasPermission(user, extra)
}

function isStudioAdmin(user, locationId) {
  return user?.isMaster === true || hasRoleAtLocation(user, locationId, ADMIN_ROLES)
}

/**
 * May this person read a brief of a job at `locationId`?
 * Contacts there AND the kind's own permission, when it names one, AND
 * (on the job's list OR an admin role there OR master).
 * @param {object|null} user what getCurrentUser() returns
 * @param {{ locationId?: string|null, isRecipient?: boolean, kind?: string|null }} [brief] `kind` is the stored brief's kind
 * @returns {boolean}
 */
export function canSeeBrief(user, { locationId = null, isRecipient = false, kind = null } = {}) {
  if (!user || !holdsContactsAt(user, locationId) || !holdsKindPermission(user, kind)) return false
  return isRecipient === true || isStudioAdmin(user, locationId)
}

const strings = (value) => (Array.isArray(value) ? value : []).filter((entry) => typeof entry === 'string')

const readStats = (value) => (Array.isArray(value) ? value : [])
  .filter((stat) => isObject(stat) && Number.isInteger(stat.value) && typeof stat.label === 'string')
  .map((stat) => ({ value: stat.value, label: stat.label }))

// The stored document, reduced to the BriefDoc fields and to strings. Null
// when the stored value is not a brief. A brief stored before groups existed
// (MCPAGENT.3) reads as an ungrouped one: no groups, no group on an item, no tags.
function readDoc(result) {
  if (!isObject(result) || !Array.isArray(result.items)) return null
  const groups = []
  for (const group of Array.isArray(result.groups) ? result.groups : []) {
    if (!isObject(group) || typeof group.id !== 'string') continue
    const entry = { id: group.id, title: textOrEmpty(group.title) }
    if (textOrNull(group.note)) entry.note = group.note
    // SALESBRIEF.2 — a group's section, stats and lines.
    if (textOrNull(group.section_id)) entry.section_id = group.section_id
    if (readStats(group.stats).length > 0) entry.stats = readStats(group.stats)
    if (strings(group.lines).length > 0) entry.lines = strings(group.lines)
    groups.push(entry)
  }
  const items = []
  for (const item of result.items) {
    if (!isObject(item) || typeof item.id !== 'string') continue
    items.push({
      id: item.id,
      group_id: typeof item.group_id === 'string' ? item.group_id : null,
      title: textOrEmpty(item.title),
      tags: strings(item.tags),
      meta: strings(item.meta),
      advice: textOrNull(item.advice),
      // SALESBRIEF.2 — only where the stored item has them.
      ...(strings(item.alerts).length > 0 ? { alerts: strings(item.alerts) } : {}),
      ...(typeof item.contact_id === 'string' && CONTACT_ID.test(item.contact_id) ? { contact_id: item.contact_id } : {}),
    })
  }
  return {
    kind: textOrEmpty(result.kind),
    title: textOrEmpty(result.title),
    local_date: textOrEmpty(result.local_date),
    studio_name: textOrEmpty(result.studio_name),
    agent_name: textOrEmpty(result.agent_name),
    plain: result.plain === true,
    empty: result.empty === true,
    // BIZBRIEF.1 — a report (numbers under headings, no people).
    ...(result.report === true ? { report: true } : {}),
    summary: textOrNull(result.summary),
    groups,
    items,
    // SALESBRIEF.2 — a laid-out brief's headline, numbers and sections; a brief stored without them has none.
    ...(Array.isArray(result.sections)
      ? {
        headline: textOrNull(result.headline),
        stats: readStats(result.stats),
        sections: result.sections
          .filter((section) => isObject(section) && typeof section.id === 'string')
          .map((section) => ({
            id: section.id, title: textOrEmpty(section.title), ...(textOrNull(section.sub) ? { sub: section.sub } : {}),
          })),
      }
      : {}),
  }
}

function clampLimit(limit) {
  const n = Number.isFinite(limit) ? Math.trunc(limit) : DEFAULT_LIMIT
  return Math.min(Math.max(n, 1), MAX_LIMIT)
}

/**
 * The briefs at the user's active studio that they may read, newest first.
 * Never the bodies: only the headline of each.
 * @param {object} db service-role client
 * @param {object|null} user
 * @param {{ limit?: number }} [options]
 * @returns {Promise<Array<{ id: string, title: string, local_date: string, plain: boolean, empty: boolean, item_count: number, grouped: boolean, agent_name: string }>>}
 */
export async function listBriefs(db, user, { limit = DEFAULT_LIMIT } = {}) {
  const locationId = activeStudioId(user)
  if (!user || !holdsContactsAt(user, locationId)) return []

  // An admin reads every job's briefs at the studio. Anyone else reads only
  // the jobs whose list they are on.
  let jobIds = null
  if (!isStudioAdmin(user, locationId)) {
    const { data, error } = await db
      .from('agent_job_recipients')
      .select('job_id')
      .eq('profile_id', user.id)
      .limit(MAX_LIST_ROWS)
    if (error) throw new Error(`briefs: reading the caller's lists: ${error.message}`)
    jobIds = [...new Set((data || []).map((row) => row.job_id).filter(Boolean))]
    if (jobIds.length === 0) return []
  }

  let query = db
    .from('agent_runs')
    .select(BRIEF_LIST_COLUMNS)
    .eq('location_id', locationId)
    .in('status', BRIEF_VISIBLE_STATUSES)
    .not('result', 'is', null)
  if (jobIds) query = query.in('job_id', jobIds)
  const { data, error } = await query.order('started_at', { ascending: false }).limit(clampLimit(limit))
  if (error) throw new Error(`briefs: reading runs: ${error.message}`)

  const out = []
  for (const run of data || []) {
    const doc = readDoc(run.result)
    if (!doc) continue
    if (!canSeeBrief(user, { locationId: run.location_id, kind: doc.kind, isRecipient: jobIds ? jobIds.includes(run.job_id) : false })) continue
    out.push({
      id: run.id,
      title: doc.title,
      local_date: run.local_date || doc.local_date,
      plain: doc.plain,
      empty: doc.empty,
      item_count: doc.items.length,
      // A brief laid out by class counts people; any other counts items.
      grouped: doc.groups.length > 0,
      agent_name: doc.agent_name,
    })
  }
  return out
}

/**
 * One stored brief, for the user's active studio.
 * @param {object} db service-role client
 * @param {object|null} user
 * @param {string} runId agent_runs.id
 * @returns {Promise<(object & { id: string }) | null>} the BriefDoc with the run's id, or null for
 *          another studio, a run with no brief, or a brief the caller may not see
 */
export async function getBrief(db, user, runId) {
  const locationId = activeStudioId(user)
  if (!user || !holdsContactsAt(user, locationId)) return null
  if (!uuidLike.safeParse(runId).success) return null

  const { data: run, error } = await db
    .from('agent_runs')
    .select(BRIEF_RUN_COLUMNS)
    .eq('id', runId)
    .eq('location_id', locationId)
    .maybeSingle()
  if (error) throw new Error(`briefs: reading the run: ${error.message}`)
  if (!run || run.location_id !== locationId || !BRIEF_VISIBLE_STATUSES.includes(run.status)) return null

  const doc = readDoc(run.result)
  if (!doc) return null

  let isRecipient = false
  if (!isStudioAdmin(user, locationId)) {
    const { data: rows, error: listError } = await db
      .from('agent_job_recipients')
      .select('job_id')
      .eq('job_id', run.job_id)
      .eq('profile_id', user.id)
      .limit(1)
    if (listError) throw new Error(`briefs: reading the job's list: ${listError.message}`)
    isRecipient = (rows || []).length > 0
  }
  if (!canSeeBrief(user, { locationId: run.location_id, kind: doc.kind, isRecipient })) return null

  return { ...doc, id: run.id }
}
