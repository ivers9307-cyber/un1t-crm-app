// ONBOARD.5 — a new person's own setup, at /setup in a browser and, through
// GET /api/me/setup, in the staff app (ONBOARD.6). Progress is
// read from where each thing already lives; staff_setups keeps only what has no
// other home. mySetup() is pure; the loader reads with the service role and
// only ever about the signed-in person.
import { dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { loadActiveLinks, loadStartLeaveFacts, needsContract } from '@/lib/staff-start-leave'
import { loadLiveContracts } from '@/lib/contract-queue'
import { loadAgreements, loadCurrentPolicies } from '@/lib/policy-agreements'
import { policyOrgIdFor } from '@/lib/policies'
import { jobTitleOf } from '@/lib/job-positions'
import { formatRecordDay } from '@/lib/record-time'
import { logError } from '@/lib/log'

export const SETUP_PATH = '/setup'

/**
 * ONEASK.1 — what an owner can ask somebody who already works here for, one at a
 * time (staff_setups.asked_step, mig 943). `mark`: the column that says it is
 * done. Asking clears it.
 */
export const ASK_STEPS = Object.freeze({
  details: { label: 'Check their details', mark: 'details_at' },
  policies: { label: 'Agree to the policies', mark: 'policies_agreed_at' },
  photo: { label: 'Add a photo', mark: 'photo_state' },
  app: { label: 'Get the app', mark: 'app_at' },
})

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

/** The one step they were asked for. No steps once it is done, so a policy changed later asks nobody by itself. */
function askedStep({ setup, left, hasPhone }) {
  const ASKED = {
    details: !setup.details_at && ['Check your details', 'Your name, job and start date'],
    policies: !setup.policies_agreed_at && left > 0 && ['Agree to our policies', `${left} to read`],
    photo: (!setup.photo_state || setup.photo_state === 'again') && ['Add your photo', setup.photo_state ? 'We need a clearer one' : 'A clear headshot, for the rota'],
    app: !setup.app_at && !hasPhone && ['Get the app', 'For your shifts, messages and arrivals'],
  }
  const key = setup.asked_step
  const todo = ASKED[key]
  const steps = todo ? [{ key, label: todo[0], state: 'todo', words: todo[1], href: `${SETUP_PATH}/${key}` }] : []
  return { steps, next: steps[0] || null, locked: false }
}

/**
 * @param {{ setup: { details_at?: string|null, policies_agreed_at?: string|null, photo_state?: string|null }, person: object, link: object|null,
 *   start: string|null, contracts: object[], policies: object[], agreed: Map<string, string>,
 *   hasPhone: boolean, today: string }} a  `contracts`: newest first, none withdrawn.
 * @returns {{ steps: { key, label, state: 'done'|'todo'|'wait', words, href }[], next: object|null, locked: boolean }}
 *   `locked`: the rest of the CRM waits. Only for policies nobody has agreed to
 *   yet, and a contract still unsigned on the day they start.
 *   Somebody who already works here (`setup.here_before`) has the one step they
 *   were asked for, and nothing once it is done (ONEASK.1). Never locked.
 */
export function mySetup({ setup, person, link, start, contracts, policies, agreed, hasPhone, today }) {
  const left = policies.filter((p) => !agreed.has(p.version_id)).length
  if (setup.here_before) return askedStep({ setup, left, hasPhone })
  const steps = []
  const add = (key, label, [state, words]) => steps.push({ key, label, state, words, href: `${SETUP_PATH}/${key}` })
  add('details', 'Check your details', setup.details_at ? ['done', 'Done'] : ['todo', 'Your name, job and start date'])
  const contract = contractStep(contracts, !!link && needsContract(person, link.role))
  if (contract) add('contract', 'Contract', contract)
  if (policies.length) add('policies', 'Policies', left ? ['todo', `${left} to read`] : ['done', policies.length === 1 ? 'Done' : `All ${policies.length} done`])
  add('photo', 'Your photo', PHOTO[setup.photo_state] || ['todo', 'A clear headshot. Your doors need it'])
  add('app', 'Get the app', hasPhone ? ['done', 'Installed'] : ['todo', 'For your shifts, messages and arrivals'])
  const unsigned = contract?.[0] === 'todo'
  return {
    steps,
    next: steps.find((s) => s.state === 'todo') || null,
    locked: (left > 0 && !setup.policies_agreed_at) || (unsigned && !!start && start <= today),
  }
}

/**
 * The signed-in person's setup, or null when they are not being set up, or have
 * done the one thing they were asked for. Throws when it cannot be read.
 * `onlyNew`: null for everybody who already works here.
 */
export async function loadMySetup({ db, user, nowMs = Date.now(), onlyNew = false }) {
  const { data: setup, error } = await db.from('staff_setups')
    .select('profile_id, location_id, started_at, here_before, asked_step, app_at, details_at, policies_agreed_at, photo_state').eq('profile_id', user.id).maybeSingle()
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
  const theirs = contracts.filter((c) => c.organization_id === orgId)
  const agreed = agreements.get(user.id)
  const list = (policyOrgId && policies[policyOrgId]) || []
  const mine = mySetup({
    setup, person: link?.profiles || {}, link, start, contracts: theirs, policies: list, agreed,
    hasPhone: phones.data.length > 0, today,
  })
  if (mine.steps.length === 0) return null
  return {
    ...mine,
    start,
    today,
    // One step they were asked for, not a list (ONEASK.1).
    hereBefore: setup.here_before === true,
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
