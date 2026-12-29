// ONBOARD.5 — a new person's own setup, at /setup in a browser and, through
// GET /api/me/setup, in the staff app (ONBOARD.6). Progress is
// read from where each thing already lives; staff_setups keeps only what has no
// other home. mySetup() is pure; the loader reads with the service role and
// only ever about the signed-in person.
import { addDaysISO, dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { loadActiveLinks, loadStartLeaveFacts, needsContract } from '@/lib/staff-start-leave'
import { loadLiveContracts } from '@/lib/contract-queue'
import { loadAgreements, loadCurrentPolicies } from '@/lib/policy-agreements'
import { policyOrgIdFor } from '@/lib/policies'
import { jobTitleOf } from '@/lib/job-positions'
import { formatRecordDay } from '@/lib/record-time'
import { logError } from '@/lib/log'

export const SETUP_PATH = '/setup'

/** ONBOARD.8 — somebody who already worked here is left alone this long before the CRM reminds them. */
export const NOTICE_DAYS = 14
export const finishByDay = (startedAt, zone) => addDaysISO(dayStrIn(startedAt, zone), NOTICE_DAYS)

/** Signing, agreeing and a photo are a person's own act, never a viewer's. */
export const isViewingAs = (user) => !!(user?.impersonatingFrom || user?.supportSession)

// It never holds back the CRM: it is the doors that wait for it (staff-photo.js).
const PHOTO = {
  ok: ['done', 'Accepted'],
  waiting: ['wait', 'Your manager is checking it'],
  again: ['todo', 'We need a clearer one'],
}

function contractStep(contracts, expected) {
  if (contracts.some((c) => c.status === 'signed')) return ['done', 'Signed']
  const latest = contracts.find((c) => c.status !== 'draft')
  if (latest?.status === 'issued' || latest?.status === 'viewed') return ['todo', 'Ready to read and sign']
  if (latest?.status === 'declined') return ['wait', 'You declined it. Your manager will be in touch.']
  return expected ? ['wait', 'Not ready yet. We email you when it is.'] : null
}

/**
 * @param {{ setup: { details_at?: string|null, policies_agreed_at?: string|null, photo_state?: string|null }, person: object, link: object|null,
 *   start: string|null, contracts: object[], policies: object[], agreed: Map<string, string>,
 *   hasPhone: boolean, today: string }} a  `contracts`: newest first, none withdrawn.
 * @returns {{ steps: { key, label, state: 'done'|'todo'|'wait', words, href }[], next: object|null, locked: boolean }}
 *   `locked`: the rest of the CRM waits. Only for policies nobody has agreed to
 *   yet, and a contract still unsigned on the day they start. Never for
 *   somebody who already worked here (`setup.here_before`, ONBOARD.8); a contract
 *   they lack is on the admin's list, not theirs.
 */
export function mySetup({ setup, person, link, start, contracts, policies, agreed, hasPhone, today }) {
  const steps = []
  const add = (key, label, [state, words]) => steps.push({ key, label, state, words, href: `${SETUP_PATH}/${key}` })
  add('details', 'Check your details', setup.details_at ? ['done', 'Done'] : ['todo', 'Your name, job and start date'])
  const contract = contractStep(contracts, !setup.here_before && !!link && needsContract(person, link.role))
  if (contract) add('contract', 'Contract', contract)
  const left = policies.filter((p) => !agreed.has(p.version_id)).length
  if (policies.length) add('policies', 'Policies', left ? ['todo', `${left} to read`] : ['done', policies.length === 1 ? 'Done' : `All ${policies.length} done`])
  add('photo', 'Your photo', PHOTO[setup.photo_state] || ['todo', setup.here_before ? 'A clear headshot, for the rota' : 'A clear headshot. Your doors need it'])
  add('app', 'Get the app', hasPhone ? ['done', 'Installed'] : ['todo', 'For your shifts, messages and arrivals'])
  const unsigned = contract?.[0] === 'todo'
  return {
    steps,
    next: steps.find((s) => s.state === 'todo') || null,
    locked: !setup.here_before && ((left > 0 && !setup.policies_agreed_at) || (unsigned && !!start && start <= today)),
  }
}

/**
 * The signed-in person's setup, or null when they are not being set up. Throws
 * when it cannot be read. `onlyNew`: null for somebody who already worked here too.
 */
export async function loadMySetup({ db, user, nowMs = Date.now(), onlyNew = false }) {
  const { data: setup, error } = await db.from('staff_setups')
    .select('profile_id, location_id, started_at, here_before, details_at, policies_agreed_at, photo_state').eq('profile_id', user.id).maybeSingle()
  if (error) throw new Error(error.message)
  if (!setup || (onlyNew && setup.here_before)) return null
  const links = await loadActiveLinks(db, 'profile_id', [user.id], ', is_default, position, location:locations!location_id(id, name, timezone, organization_id)')
  const link = links.find((l) => l.location_id === setup.location_id) || links.find((l) => l.is_default) || links[0] || null
  const orgId = link?.location?.organization_id || null
  // The ones they can open: the policy pages read the active organisation's.
  const policyOrgId = policyOrgIdFor(user) || orgId
  const [facts, contracts, policies, agreements, phones] = await Promise.all([
    loadStartLeaveFacts(db, [user.id]),
    loadLiveContracts(db, [user.id]),
    loadCurrentPolicies(db, policyOrgId ? [policyOrgId] : []),
    loadAgreements(db, [user.id]),
    db.from('device_tokens').select('id').eq('user_id', user.id).limit(1),
  ])
  if (phones.error) throw new Error(phones.error.message)
  const start = facts.get(user.id).start
  const zone = zoneOfLocation(link?.location)
  const today = dayStrIn(nowMs, zone)
  const finishBy = setup.here_before ? finishByDay(setup.started_at, zone) : null
  const theirs = contracts.filter((c) => c.organization_id === orgId)
  const agreed = agreements.get(user.id)
  const list = (policyOrgId && policies[policyOrgId]) || []
  return {
    ...mySetup({
      setup, person: link?.profiles || {}, link, start, contracts: theirs, policies: list, agreed,
      hasPhone: phones.data.length > 0, today,
    }),
    start,
    today,
    hereBefore: setup.here_before === true,
    finishBy,
    // The reminder on the CRM and the app.
    remind: !finishBy || today >= finishBy,
    photoState: setup.photo_state || null,
    position: link?.position || null,
    studio: link?.location?.name || null,
    employmentType: link?.profiles?.employment_type || null,
    // A name on a sent contract is changed by a manager, with the contract.
    canRename: !theirs.some((c) => c.status !== 'draft'),
    contractId: theirs.find((c) => c.status !== 'draft')?.id || null,
    policies: list.map((p) => ({ ...p, agreed_at: agreed.get(p.version_id) || null })),
  }
}

const KIND = { fte: 'Employee', contractor: 'Contractor', casual: 'Casual' }

/** What the studio entered about them, to check: [label, words][]. */
export function setupFacts(user, setup) {
  return [
    ['Email', user.email],
    ['Job', jobTitleOf(setup.position)],
    ['Studio', setup.studio],
    ['Working as', KIND[setup.employmentType]],
    ['Start date', setup.start && formatRecordDay(setup.start, null, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })],
  ].filter(([, words]) => words)
}

/** Must the rest of the CRM wait for this person's setup? A failed read never locks anyone out. */
export async function isSetupLocked(db, user) {
  if (!user?.id || user.isMaster || isViewingAs(user)) return false
  try {
    return (await loadMySetup({ db, user, onlyNew: true }))?.locked === true
  } catch (err) {
    logError('my-setup', 'setup could not be read, so nothing is held back', { profileId: user.id, err: err?.message })
    return false
  }
}
