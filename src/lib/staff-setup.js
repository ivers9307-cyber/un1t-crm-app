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
import { getCompensationForProfiles } from '@/lib/profile-compensation'
import { contractPlan, planLink } from '@/lib/contract-rules'
import { loadContractRules, loadLiveContracts } from '@/lib/contract-queue'
import { loadAgreements, loadCurrentPolicies } from '@/lib/policy-agreements'
import { ASK_STEPS } from '@/lib/my-setup'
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

const PHOTO = {
  waiting: ['you', 'Check it is a clear headshot'],
  ok: ['done', 'Accepted'],
  again: ['them', 'Asked for a clearer one'],
}

/** The one step a current member of staff was asked for (ONEASK.1): [state, words]. */
function askedStep(setup, policies) {
  if (setup.asked_step === 'photo') return PHOTO[setup.photo_state] || ['them', 'Not added yet']
  if (setup.asked_step === 'policies') {
    return setup.policies_agreed_at || !policies.left ? ['done', 'All agreed'] : ['them', `${policies.total - policies.left} of ${policies.total} agreed`]
  }
  // Said by the app itself, never read from their devices, so any owner may see it.
  if (setup.asked_step === 'app') return setup.app_at ? ['done', 'They have it'] : ['them', 'Not opened yet']
  return setup.details_at ? ['done', 'Checked'] : ['them', 'Not checked yet']
}

// [state, words, { href, label }?]. The link is where the next move is made.
function contractStep(contracts, callerIsAdmin, plan, id) {
  const latest = contracts[0]
  const admin = callerIsAdmin ? 'you' : 'admin'
  const open = latest && { href: `/contracts/${latest.id}`, label: 'Open contract' }
  if (contracts.some((c) => c.status === 'signed')) return ['done', 'Signed']
  if (latest?.status === 'issued' || latest?.status === 'viewed') return ['them', 'Sent, not signed yet']
  if (latest?.status === 'declined') return [admin, 'They declined it', open]
  if (latest?.status === 'draft') return [admin, 'Draft, not sent yet', open]
  if (plan.kind === 'no_agreement') return ['done', plan.words]
  // Pay and dates are on the staff form, which everyone on this list can open.
  return [plan.kind === 'missing' ? 'you' : admin, plan.words, planLink(plan, id)]
}

/**
 * Pure: one person's row.
 * @param {{ person: object, link: object, studio: object, setup: object, facts: object, contracts: object[],
 *   plan: object (contract-rules.js), signedIn: boolean|null, hasPhone: boolean|null|undefined, callerIsAdmin: boolean, today: string }} a
 *   `policies` { total, left }: the organisation's, and how many they have not agreed to.
 *   `signedIn` / `hasPhone` null = could not be read; `hasPhone` undefined = not this caller's to see.
 *   `contracts`: this organisation's, newest first, none that were withdrawn.
 */
export function setupRow({ person, link, studio, setup, facts, contracts, plan, policies, photoUrl, signedIn, hasPhone, callerIsAdmin, today }) {
  const steps = []
  const add = (key, label, [state, words, link = null]) => steps.push({ key, label, state, words, link })
  const before = setup.here_before === true
  if (before) {
    const asked = askedStep(setup, policies)
    // The email that asked them matters only while they have not done it.
    if (asked[0] === 'them') {
      add('welcome', 'Email', WELCOME[setup.welcome_status] || WELCOME.sending)
      if (signedIn === false) add('signin', 'Signed in', ['them', 'Not yet'])
    }
    add(setup.asked_step, ASK_STEPS[setup.asked_step]?.label || 'Asked', asked)
  } else {
    // Somebody who has signed in has no more use for the welcome email.
    add('welcome', 'Welcome email', signedIn ? ['done', 'Done with'] : WELCOME[setup.welcome_status] || WELCOME.sending)
    add('signin', 'Signed in', signedIn === null ? ['unknown', 'Could not check'] : signedIn ? ['done', 'Yes'] : ['them', 'Not yet'])
    if (plan.kind !== 'none') add('contract', 'Contract', contractStep(contracts, callerIsAdmin, plan, person.id))
    if (policies.total) add('policies', 'Policies', policies.left ? ['them', `${policies.total - policies.left} of ${policies.total} agreed`] : ['done', 'All agreed'])
    add('photo', 'Photo', PHOTO[setup.photo_state] || ['them', 'Not added yet'])
    if (hasPhone !== undefined) add('app', 'Phone app', hasPhone === null ? ['unknown', 'Could not check'] : hasPhone ? ['done', 'Installed'] : ['them', 'Not yet'])
    if (link.unifi_door_access) add('doors', 'Doors', ['done', 'On'])
    else if (studio.unifi_configured) {
      const reasons = doorReasons({ person, role: link.role, organizationId: studio.organization_id, facts, today })
      add('doors', 'Doors', reasons.length ? ['later', reasons.join(' ')] : ['you', 'Ready to turn on'])
    }
  }
  const state = STATES.find((s) => steps.some((x) => x.state === s))
  return {
    profile_id: person.id, full_name: person.full_name, email: person.email,
    // The one waiting to be looked at. `at` names it, so another cannot be accepted in its place.
    photo: setup.photo_state === 'waiting' && photoUrl ? { url: photoUrl, at: setup.photo_at } : null,
    location_id: studio.id, location_name: studio.name, position: link.position || null, start: facts.start,
    state, steps, next: state === 'done' ? null : steps.find((s) => s.state === state),
    here_before: before,
    // What they were asked for, shown when it is done too (ONEASK.1).
    asked: before ? steps.at(-1) : null,
    can_send: state !== 'done' && steps.some((s) => ['welcome', 'signin', 'contract', 'details', 'policies', 'photo', 'app'].includes(s.key) && ['failed', 'them'].includes(s.state)),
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

export async function readPhones(db, ids) {
  try {
    const rows = await selectAllByKeys(ids, (keys, from, to) => db.from('device_tokens')
      .select('id, user_id').in('user_id', keys).order('id').range(from, to))
    return new Set(rows.map((d) => d.user_id))
  } catch (err) {
    logError('staff-setup', 'phones could not be read', { err: err?.message })
    return null
  }
}

/** The studios this caller owns, and the people at them they may act on (the staff form's rule). */
export async function loadTheirPeople(db, user, { self = false } = {}) {
  const { locations, error } = await loadStaffFormLocations(db)
  if (error) throw new Error('studios could not be read')
  const studios = new Map(locations.filter((l) => user.isMaster || user.rolesByLocation?.[l.id] === 'owner').map((l) => [l.id, l]))
  if (studios.size === 0) return { studios, links: [] }
  const links = (await loadActiveLinks(db, 'location_id', [...studios.keys()], ', position, is_default'))
    .filter((l) => (self && l.profile_id === user.id) || canArchiveStaffAt(user, l.profiles, l.location_id, l.role))
  return { studios, links }
}

// A new person whose own list is behind them works here like anybody else.
const finishedSetup = (s) => !!s.details_at && !!s.policies_agreed_at && s.photo_state === 'ok'

/**
 * ONEASK.1 — who can be asked for one step, one row each, at their main studio:
 * everybody already working here. The caller too. Not a new person still on
 * their own list or with a contract still to be signed or sent, and not somebody whose photo waits
 * to be checked. `setup`: their row as it was read, or null. Throws when it
 * cannot be read.
 * @returns {Promise<{ profile_id: string, full_name: string, location_id: string, location_name: string, organization_id: string|null, setup: object|null }[]>}
 */
export async function loadAskable({ db, user }) {
  const { studios, links } = await loadTheirPeople(db, user, { self: true })
  const ids = [...new Set(links.map((l) => l.profile_id))]
  if (ids.length === 0) return []
  const setups = await selectAllByKeys(ids, (keys, from, to) => db.from('staff_setups')
    .select('profile_id, started_at, here_before, details_at, policies_agreed_at, photo_state').in('profile_id', keys).order('profile_id').range(from, to))
  const on = new Map(setups.map((s) => [s.profile_id, s]))
  const finished = setups.filter((s) => !s.here_before && finishedSetup(s)).map((s) => s.profile_id)
  const contracts = finished.length ? await loadLiveContracts(db, finished) : []
  // One waiting to be signed, or one they need and nobody has sent.
  const signing = new Set([
    ...contracts.filter((c) => c.status !== 'signed').map((c) => c.profile_id),
    ...links.filter((l) => needsContract(l.profiles, l.role) && !contracts.some((c) => c.status === 'signed'
      && c.profile_id === l.profile_id && c.organization_id === studios.get(l.location_id).organization_id)).map((l) => l.profile_id),
  ])
  const canAsk = (s) => !s || (s.here_before ? s.photo_state !== 'waiting' : finishedSetup(s) && !signing.has(s.profile_id))
  return ids.filter((id) => canAsk(on.get(id))).map((id) => {
    const theirs = links.filter((l) => l.profile_id === id)
    const link = theirs.find((l) => l.is_default) || theirs[0]
    return { profile_id: id, full_name: link.profiles.full_name, location_id: link.location_id, location_name: studios.get(link.location_id).name, organization_id: studios.get(link.location_id).organization_id || null, setup: on.get(id) || null }
  }).sort((a, b) => String(a.full_name).localeCompare(String(b.full_name)))
}

/**
 * The rows for this caller, most pressing first. Only people they may act on
 * (the staff form's rule), one row each, at the studio the welcome email named.
 * Throws when the list itself could not be read.
 */
export async function loadStaffSetups({ db, user, nowMs = Date.now() }) {
  const { studios, links } = await loadTheirPeople(db, user)
  const everyone = [...new Set(links.map((l) => l.profile_id))]
  if (everyone.length === 0) return []
  const setups = await selectAllByKeys(everyone, (keys, from, to) => db.from('staff_setups')
    .select('profile_id, location_id, started_at, here_before, asked_step, app_at, details_at, policies_agreed_at, welcome_status, photo_state, photo_at').in('profile_id', keys).order('profile_id').range(from, to))
  if (setups.length === 0) return []

  const ids = setups.map((s) => s.profile_id)
  const orgAdminAnywhere = [...studios.values()].some((s) => isOrgAdmin(user, s.organization_id))
  const orgIds = [...new Set([...studios.values()].map((s) => s.organization_id).filter(Boolean))]
  const [facts, contracts, pay, rules, policies, agreements, signedIn, phones, people] = await Promise.all([
    loadStartLeaveFacts(db, ids),
    loadLiveContracts(db, ids),
    getCompensationForProfiles(db, ids),
    loadContractRules(db, orgIds),
    loadCurrentPolicies(db, orgIds),
    loadAgreements(db, ids),
    Promise.all(ids.map(async (id) => [id, await readSignedIn(db, id)])).then((x) => new Map(x)),
    orgAdminAnywhere ? readPhones(db, ids) : null,
    selectAllByKeys(ids, (keys, from, to) => db.from('profiles').select('id, email, avatar_url').in('id', keys).order('id').range(from, to))
      .then((rows) => new Map(rows.map((r) => [r.id, r]))),
  ])

  return setups.map((setup) => {
    const theirs = links.filter((l) => l.profile_id === setup.profile_id)
    const link = theirs.find((l) => l.location_id === setup.location_id) || theirs[0]
    const studio = studios.get(link.location_id)
    const callerIsAdmin = isOrgAdmin(user, studio.organization_id)
    const theirPolicies = policies[studio.organization_id] || []
    const agreed = agreements.get(setup.profile_id)
    const row = setupRow({
      person: { ...link.profiles, email: people.get(setup.profile_id)?.email || null },
      link, studio, setup, facts: facts.get(setup.profile_id),
      contracts: contracts.filter((c) => c.profile_id === setup.profile_id && c.organization_id === studio.organization_id),
      plan: contractPlan({ person: link.profiles, role: link.role, pay: pay.get(setup.profile_id), templates: rules[studio.organization_id] }),
      policies: { total: theirPolicies.length, left: theirPolicies.filter((p) => !agreed.has(p.version_id)).length },
      photoUrl: people.get(setup.profile_id)?.avatar_url || null,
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
