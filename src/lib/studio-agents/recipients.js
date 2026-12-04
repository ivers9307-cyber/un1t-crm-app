// MCPAGENT.2 — who a brief may be emailed to (spec 2.5).
// MCPAGENT.4 — and who may be pushed that it is ready (qualifyingRecipientIds).
//
// A brief carries member names, so it goes only to a person who, AT SEND
// TIME, is assigned at the agent's studio, active, not a tombstone, not a
// service account, and holds the web permission Contacts there. The list on
// the job (agent_job_recipients, mig 889) is only who was asked for: anyone on
// it who no longer qualifies is skipped and counted, never emailed.
//
// "Holds Contacts" is decided by the one resolver the rest of the CRM uses
// (resolvePermission in shared/permissions), fed the way getCurrentUser feeds
// it: the role and overrides on the person's profile_locations row, the
// studio's role template (loadRoleTemplatesForLocations, the reader auth.js
// uses) and the studio's feature switches. A master counts only with a row at
// the studio: a recipient must be assigned there.
//
// BIZBRIEF.1 — a job kind may ask for one more permission (its
// `readerPermission`, e.g. the Business dashboard for the business brief). A
// person then needs BOTH at the studio, judged the same way, for that kind's
// list, email and push. The kind is read from the job's own row, never taken
// from a caller.
//
// Every read here throws when it fails. A caller must never email a list it
// could not check.

import { DEFAULT_WEB_PERMISSIONS_BY_ROLE, resolvePermission } from 'shared/permissions'
import { loadRoleTemplatesForLocations } from '@/lib/role-templates'
import { excludeNonPeople, isServiceAccount, isTombstone } from '@/lib/staff-tombstone'
import { kindReaderPermission } from './jobs/index.js'

/** The web permission a brief's reader must hold at the studio. */
export const BRIEF_RECIPIENT_PERMISSION = 'contacts'

const PAGE = 1000
const ID_CHUNK = 200

// A select answers at most 1,000 rows: read on, in a fixed order, until a
// short page. `build` makes a fresh ordered query each time.
async function readAll(build, what) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1)
    if (error) throw new Error(`${what}: ${error.message}`)
    rows.push(...(data || []))
    if (!data || data.length < PAGE) return rows
  }
}

function chunks(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

function requireStudio(studio) {
  if (!studio?.id) throw new Error('recipients: a studio is required')
}

/**
 * The people at the studio who hold Contacts there. With `onlyIds`, only
 * those profiles are considered.
 * @returns {Promise<Array<{ id: string, full_name: string, email: string, role: string }>>}
 */
async function holders(db, studio, onlyIds = null, extraPermission = null) {
  requireStudio(studio)

  const links = []
  for (const ids of onlyIds ? chunks(onlyIds, ID_CHUNK) : [null]) {
    links.push(...await readAll(() => {
      const query = db.from('profile_locations').select('id, profile_id, role, permissions').eq('location_id', studio.id)
      return (ids ? query.in('profile_id', ids) : query).order('id')
    }, 'recipients: reading studio assignments'))
  }
  const linkByProfile = new Map()
  for (const link of links) {
    if (link?.profile_id && !linkByProfile.has(link.profile_id)) linkByProfile.set(link.profile_id, link)
  }
  if (linkByProfile.size === 0) return []

  const profiles = []
  for (const ids of chunks([...linkByProfile.keys()], ID_CHUNK)) {
    const { data, error } = await excludeNonPeople(
      db.from('profiles').select('id, full_name, email, role, active, employment_type, deleted_at, is_service_account'),
    ).eq('active', true).in('id', ids)
    if (error) throw new Error(`recipients: reading profiles: ${error.message}`)
    profiles.push(...(data || []))
  }

  // One template read per (role, employment type) met, not per person.
  const templates = new Map()
  const templateFor = async (role, employmentType) => {
    const key = `${role}|${employmentType || ''}`
    if (!templates.has(key)) {
      const { roleTemplatesByLocation } = await loadRoleTemplatesForLocations(db, {
        isMaster: false,
        rolesByLocation: { [studio.id]: role },
        employmentType: employmentType || null,
        // Fail closed: an unreadable template must not fall back to the role
        // defaults, where everyone holds Contacts.
        strict: true,
      })
      templates.set(key, roleTemplatesByLocation[studio.id] || null)
    }
    return templates.get(key)
  }

  const out = []
  for (const profile of profiles) {
    // The query already narrowed to these; said again so a changed query
    // cannot let a non-person through.
    if (profile.active !== true || isTombstone(profile) || isServiceAccount(profile)) continue
    const link = linkByProfile.get(profile.id)
    // Master is platform-wide and lives on the profile; anyone else holds
    // the role on their row at this studio.
    const role = profile.role === 'master' ? 'master' : link?.role || null
    if (!link || !role) continue
    const roleTemplate = role === 'master' ? null : await templateFor(role, profile.employment_type)
    const holds = [BRIEF_RECIPIENT_PERMISSION, ...(extraPermission ? [extraPermission] : [])].every((key) => resolvePermission({
      role,
      location: studio,
      permissions: link.permissions || {},
      roleTemplate,
      defaults: DEFAULT_WEB_PERMISSIONS_BY_ROLE,
      key,
    }))
    if (holds) out.push({ id: profile.id, full_name: profile.full_name, email: profile.email, role })
  }
  return out.sort((a, b) => String(a.full_name || '').localeCompare(String(b.full_name || '')) || String(a.id).localeCompare(String(b.id)))
}

/**
 * Everyone who could be emailed a brief at this studio.
 * @param {object} db service-role client
 * @param {{ id: string, features?: object }} studio a locations row with `features` (the feature switches)
 * @returns {Promise<Array<{ id: string, full_name: string, email: string, role: string }>>} by name; `role` is the role at the studio
 */
export async function studioContactsHolders(db, studio) {
  return holders(db, studio)
}

/**
 * The people who can be put on a list of a job of this kind, for a picker: no
 * email address leaves the server. With no kind, the people who hold Contacts.
 * @param {object} db
 * @param {{ id: string, features?: object }} studio
 * @param {{ kind?: string | null }} [options]
 * @returns {Promise<Array<{ id: string, full_name: string, role: string }>>}
 */
export async function recipientCandidates(db, studio, { kind = null } = {}) {
  return (await holders(db, studio, null, kindReaderPermission(kind))).map(({ id, full_name, role }) => ({ id, full_name, role }))
}

// A job's list, judged now: who is on it (each id once) and which of them
// still qualify. Both callers below build on this one judgement.
async function judgedList(db, { jobId, studio }) {
  if (!jobId) throw new Error('recipients: a job id is required')
  requireStudio(studio)

  const rows = await readAll(
    () => db.from('agent_job_recipients').select('profile_id').eq('job_id', jobId).order('profile_id'),
    'recipients: reading the job list',
  )
  const listed = [...new Set(rows.map((row) => row.profile_id).filter(Boolean))]
  if (listed.length === 0) return { listed, people: [] }

  // The kind decides what a reader must hold, so a list whose job could not
  // be read is never judged on Contacts alone.
  const { data: job, error } = await db.from('agent_jobs').select('kind').eq('id', jobId).maybeSingle()
  if (error) throw new Error(`recipients: reading the job: ${error.message}`)
  if (!job) throw new Error('recipients: the job was not found')
  return { listed, people: await holders(db, studio, listed, kindReaderPermission(job.kind)) }
}

/**
 * MCPAGENT.4 — the profile ids on a job's list who qualify now: assigned at
 * the studio, active, not a tombstone or service account, holding Contacts
 * there. The same judgement as qualifyingRecipients, WITHOUT the email-address
 * filter: this is the push list, and a push needs no address.
 * @param {object} db service-role client
 * @param {{ jobId: string, studio: { id: string, features?: object } }} args
 * @returns {Promise<string[]>} throws when a read fails
 */
export async function qualifyingRecipientIds(db, { jobId, studio }) {
  const { people } = await judgedList(db, { jobId, studio })
  return people.map((person) => person.id)
}

/**
 * A job's list, judged now. `skipped` counts everyone on the list who is not
 * in `send`: gone from the studio, without Contacts, inactive, a tombstone, a
 * service account, or with no address.
 * @param {object} db service-role client
 * @param {{ jobId: string, studio: { id: string, features?: object } }} args
 * @returns {Promise<{ send: Array<{ id: string, full_name: string, email: string }>, skipped: number }>}
 */
export async function qualifyingRecipients(db, { jobId, studio }) {
  const { listed, people } = await judgedList(db, { jobId, studio })
  const send = people
    .filter((person) => String(person.email || '').trim())
    .map(({ id, full_name, email }) => ({ id, full_name, email: String(email).trim() }))
  return { send, skipped: listed.length - send.length }
}
