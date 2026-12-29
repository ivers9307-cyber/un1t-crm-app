// ONBOARD.3 — the Setup list: how far each new person has got, and whose move it
// is. The steps are read from where they already live (login, contract, phone,
// doors); only the welcome email is stored for this (staff_setups, mig 937).
//
// A read that failed is "unknown", never "not done". Phones are shown to
// organisation admins only, as on the team list.
import { selectAllByKeys } from '@/lib/select-all'
import { canArchiveStaffAt } from '@/lib/staff-archive'
import { isOrgAdmin } from '@/lib/org-admin'
import { loadStaffFormLocations } from '@/lib/staff-form-locations'
import { dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { doorReasons, loadActiveLinks, loadStartLeaveFacts, needsContract } from '@/lib/staff-start-leave'
import { logError } from '@/lib/log'

/** A finished person stays on the list this long after they were added. */
export const DONE_SHOWN_DAYS = 30
const DAY_MS = 86_400_000

// Whose move it is, most pressing first. A row takes its first step's state.
const STATES = ['failed', 'you', 'them', 'admin', 'unknown', 'later', 'done']

const WELCOME = {
  sending: ['failed', 'We could not tell whether it was sent'],
  not_sent: ['failed', 'Could not be sent'],
  bounced: ['failed', 'Did not arrive. Check the address'],
  sent: ['done', 'Sent'],
  delivered: ['done', 'Arrived'],
}

function contractStep(contracts, callerIsAdmin) {
  const latest = contracts[0]
  const admin = callerIsAdmin ? 'you' : 'admin'
  if (contracts.some((c) => c.status === 'signed')) return ['done', 'Signed']
  if (latest?.status === 'issued' || latest?.status === 'viewed') return ['them', 'Sent, not signed yet']
  if (latest?.status === 'declined') return [admin, 'They declined it']
  if (latest?.status === 'draft') return [admin, 'Draft, not sent yet']
  return [admin, 'Not sent yet']
}

/**
 * Pure: one person's row.
 * @param {{ person: object, link: object, studio: object, setup: object, facts: object, contracts: object[],
 *   signedIn: boolean|null, hasPhone: boolean|null|undefined, callerIsAdmin: boolean, today: string }} a
 *   `signedIn` / `hasPhone` null = could not be read; `hasPhone` undefined = not this caller's to see.
 *   `contracts`: this organisation's, newest first, none that were withdrawn.
 */
export function setupRow({ person, link, studio, setup, facts, contracts, signedIn, hasPhone, callerIsAdmin, today }) {
  const steps = []
  const add = (key, label, [state, words]) => steps.push({ key, label, state, words })
  // Somebody who has signed in has no more use for the welcome email.
  add('welcome', 'Welcome email', signedIn ? ['done', 'Done with'] : WELCOME[setup.welcome_status] || WELCOME.sending)
  add('signin', 'Signed in', signedIn === null ? ['unknown', 'Could not check'] : signedIn ? ['done', 'Yes'] : ['them', 'Not yet'])
  if (needsContract(person, link.role)) add('contract', 'Contract', contractStep(contracts, callerIsAdmin))
  if (hasPhone !== undefined) add('app', 'Phone app', hasPhone === null ? ['unknown', 'Could not check'] : hasPhone ? ['done', 'Installed'] : ['them', 'Not yet'])
  if (link.unifi_door_access) add('doors', 'Doors', ['done', 'On'])
  else if (studio.unifi_configured) {
    const reasons = doorReasons({ person, role: link.role, organizationId: studio.organization_id, facts, today })
    add('doors', 'Doors', reasons.length ? ['later', reasons.join(' ')] : ['you', 'Ready to turn on'])
  }
  const state = STATES.find((s) => steps.some((x) => x.state === s))
  return {
    profile_id: person.id, full_name: person.full_name, email: person.email,
    location_id: studio.id, location_name: studio.name, position: link.position || null, start: facts.start,
    state, steps, next: state === 'done' ? null : steps.find((s) => s.state === state),
    can_send: state !== 'done' && steps.some((s) => ['welcome', 'signin', 'contract', 'app'].includes(s.key) && ['failed', 'them'].includes(s.state)),
    can_fix_email: signedIn === false,
  }
}

/** Has this person ever signed in? null when it could not be read. */
async function readSignedIn(db, id) {
  try {
    const { data, error } = await db.auth.admin.getUserById(id)
    if (error || !data?.user) throw error || new Error('no user came back')
    return !!data.user.last_sign_in_at
  } catch (err) {
    logError('staff-setup', 'sign-in could not be read', { profileId: id, err: err?.message })
    return null
  }
}

async function readPhones(db, ids) {
  try {
    const rows = await selectAllByKeys(ids, (keys, from, to) => db.from('device_tokens')
      .select('id, user_id').in('user_id', keys).order('id').range(from, to))
    return new Set(rows.map((d) => d.user_id))
  } catch (err) {
    logError('staff-setup', 'phones could not be read', { err: err?.message })
    return null
  }
}

/**
 * The rows for this caller, most pressing first. Only people they may act on
 * (the staff form's rule), one row each, at the studio the welcome email named.
 * Throws when the list itself could not be read.
 */
export async function loadStaffSetups({ db, user, nowMs = Date.now() }) {
  const { locations, error } = await loadStaffFormLocations(db)
  if (error) throw new Error('studios could not be read')
  const studios = new Map(locations.filter((l) => user.isMaster || user.rolesByLocation?.[l.id] === 'owner').map((l) => [l.id, l]))
  if (studios.size === 0) return []
  const links = (await loadActiveLinks(db, 'location_id', [...studios.keys()], ', position'))
    .filter((l) => canArchiveStaffAt(user, l.profiles, l.location_id, l.role))
  const everyone = [...new Set(links.map((l) => l.profile_id))]
  if (everyone.length === 0) return []
  const setups = await selectAllByKeys(everyone, (keys, from, to) => db.from('staff_setups')
    .select('profile_id, location_id, started_at, welcome_status').in('profile_id', keys).order('profile_id').range(from, to))
  if (setups.length === 0) return []

  const ids = setups.map((s) => s.profile_id)
  const orgAdminAnywhere = [...studios.values()].some((s) => isOrgAdmin(user, s.organization_id))
  const [facts, contracts, signedIn, phones, emails] = await Promise.all([
    loadStartLeaveFacts(db, ids),
    selectAllByKeys(ids, (keys, from, to) => db.from('contracts')
      .select('id, profile_id, organization_id, status, created_at').in('profile_id', keys).neq('status', 'revoked').order('id').range(from, to)),
    Promise.all(ids.map(async (id) => [id, await readSignedIn(db, id)])).then((x) => new Map(x)),
    orgAdminAnywhere ? readPhones(db, ids) : null,
    selectAllByKeys(ids, (keys, from, to) => db.from('profiles').select('id, email').in('id', keys).order('id').range(from, to))
      .then((rows) => new Map(rows.map((r) => [r.id, r.email]))),
  ])

  return setups.map((setup) => {
    const theirs = links.filter((l) => l.profile_id === setup.profile_id)
    const link = theirs.find((l) => l.location_id === setup.location_id) || theirs[0]
    const studio = studios.get(link.location_id)
    const callerIsAdmin = isOrgAdmin(user, studio.organization_id)
    const row = setupRow({
      person: { ...link.profiles, email: emails.get(setup.profile_id) || null },
      link, studio, setup, facts: facts.get(setup.profile_id),
      contracts: contracts.filter((c) => c.profile_id === setup.profile_id && c.organization_id === studio.organization_id)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))),
      signedIn: signedIn.get(setup.profile_id),
      hasPhone: callerIsAdmin ? (phones ? phones.has(setup.profile_id) : null) : undefined,
      callerIsAdmin, today: dayStrIn(nowMs, zoneOfLocation(studio)),
    })
    return { ...row, started_at: setup.started_at }
  })
    .filter((r) => r.state !== 'done' || Date.parse(r.started_at) > nowMs - DONE_SHOWN_DAYS * DAY_MS)
    .sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || String(a.full_name).localeCompare(String(b.full_name)))
}

/** How many rows wait on the person looking. */
export const setupsWaitingOnYou = (rows) => rows.filter((r) => r.state === 'failed' || r.state === 'you').length
