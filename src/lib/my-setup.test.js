// ONBOARD.5 — a new person's own setup. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { isSetupLocked, loadMySetup, mySetup } from './my-setup.js'
import { agreementWords } from './policy-agreements.js'

const TODAY = '2027-03-10'
const NOW = Date.parse('2027-03-10T10:00:00Z')
const policy = { version_id: 'v1' }
const make = (over = {}) => mySetup({
  setup: {}, person: { role: 'staff', employment_type: 'fte' }, link: { role: 'staff' }, start: TODAY,
  contracts: [], policies: [policy], agreed: new Map(), hasPhone: false, today: TODAY, ...over,
})
const agreed = new Map([['v1', 'then']])
const step = (s, key) => s.steps.find((x) => x.key === key)

describe('mySetup', () => {
  it('starts with their details and holds back the CRM until the policies are agreed', () => {
    const s = make()
    expect(s.steps.map((x) => x.key)).toEqual(['details', 'contract', 'policies', 'photo', 'app'])
    expect(s).toMatchObject({ locked: true, next: { key: 'details' } })
  })
  it('a contract that has not been sent never holds them up', () => {
    const s = make({ agreed, setup: { details_at: 'x' }, contracts: [{ status: 'draft' }] })
    expect(step(s, 'contract').state).toBe('wait')
    expect(s).toMatchObject({ locked: false, next: { key: 'photo' } })
  })
  it('an unsigned contract holds back the CRM from the day they start, not before', () => {
    const contracts = [{ status: 'issued' }]
    expect(make({ agreed, contracts }).locked).toBe(true)
    expect(make({ agreed, contracts, start: '2027-03-11' }).locked).toBe(false)
    expect(make({ agreed, contracts, start: null }).locked).toBe(false)
    expect(make({ agreed, contracts: [{ status: 'signed' }] }).locked).toBe(false)
  })
  it('a policy changed after they finished asks again but holds nothing back', () => {
    const s = make({ setup: { policies_agreed_at: 'then' } })
    expect(step(s, 'policies').state).toBe('todo')
    expect(s.locked).toBe(false)
  })
  it('a photo is asked for, waits to be checked, and holds only the doors', () => {
    const at = (photo_state) => step(make({ agreed, setup: { photo_state } }), 'photo').state
    expect([undefined, 'waiting', 'again', 'ok'].map(at)).toEqual(['todo', 'wait', 'todo', 'done'])
    expect(make({ agreed }).locked).toBe(false)
  })
  const asked = (asked_step, over = {}, rest = {}) => make({ setup: { here_before: true, asked_step, ...over }, contracts: [{ status: 'issued' }], ...rest })
  it.each(['details', 'policies', 'photo', 'app'])('somebody who already works here has only the step asked for, and is never held back: %s', (key) => {
    const s = asked(key)
    expect(s.steps.map((x) => [x.key, x.state, x.href])).toEqual([[key, 'todo', `/setup/${key}`]])
    expect(s).toMatchObject({ locked: false, next: { key } })
    expect(s.next.words).not.toMatch(/door/i)
  })
  it('and nothing once it is done, whatever else is undone or changes later', () => {
    const none = { steps: [], next: null, locked: false }
    expect(asked('details', { details_at: 'x' })).toEqual(none)
    expect(asked('policies', { policies_agreed_at: 'x' })).toEqual(none) // a version published since asks nobody
    expect(asked('policies', {}, { agreed })).toEqual(none)
    expect(asked('photo', { photo_state: 'waiting' })).toEqual(none)
    expect(asked('photo', { photo_state: 'ok' })).toEqual(none)
    expect(asked('app', { app_at: 'x' })).toEqual(none)
    // Only the app itself says they have it.
    expect(asked('app', {}, { hasPhone: true }).next.key).toBe('app')
    expect(asked('photo', { photo_state: 'again' }).next.words).toBe('We need a clearer one')
  })
  it('nobody without a contract to come is shown a contract step', () => {
    expect(step(make({ person: { role: 'staff', employment_type: 'contractor' } }), 'contract')).toBeUndefined()
  })
})

describe('agreementWords', () => {
  it('a privacy notice is read, never agreed to', () => {
    expect(agreementWords({ slug: 'staff-privacy-notice', title: 'Staff Privacy Notice' }).statement).toBe('I have read this notice.')
    expect(agreementWords({ slug: 'employee-handbook', title: 'Handbook' }).button).toBe('I agree')
  })
})

describe('loading', () => {
  const user = { id: 'me', full_name: 'Robin Vale', activeOrganization: { id: 'o1' }, organizations: [{ id: 'o1' }] }
  let db
  beforeEach(() => {
    const version = (id, policy_id, is_current) => ({ id, policy_id, version_number: 1, is_current })
    db = createFakeDb({ tables: {
      staff_setups: [{ profile_id: 'me', location_id: 'a', details_at: null, policies_agreed_at: null, photo_state: null }],
      profiles: [{ id: 'me', full_name: 'Robin Vale', role: 'staff', employment_type: 'fte', active: true, deleted_at: null, is_service_account: false }],
      profile_locations: [{ id: '1', profile_id: 'me', location_id: 'a', role: 'staff', position: 'coach', is_default: true }],
      locations: [{ id: 'a', name: 'North', timezone: 'Europe/Dublin', organization_id: 'o1' }],
      profile_compensation: [{ profile_id: 'me', employment_start_date: TODAY, employment_end_date: null }],
      contracts: [], device_tokens: [],
      policies: [{ id: 'p1', slug: 'handbook', title: 'Handbook', display_order: 1, organization_id: 'o1', active: true },
        { id: 'p2', slug: 'theirs', title: 'Theirs', display_order: 1, organization_id: 'o2', active: true }],
      policy_versions: [version('old', 'p1', false), version('v1', 'p1', true), version('x', 'p2', true)],
      policy_agreements: [{ id: 'g', profile_id: 'me', policy_version_id: 'old', agreed_at: 'then' }],
    } })
  })
  it('reads their own organisation, and an old version agreed is not the new one', async () => {
    const s = await loadMySetup({ db, user, nowMs: NOW })
    expect(s).toMatchObject({ studio: 'North', position: 'coach', canRename: true, contractId: null, locked: true })
    expect(s.policies.map((p) => [p.slug, p.agreed_at])).toEqual([['handbook', null]])
  })
  it('somebody who already works here is shown their step at once, and has no setup after it', async () => {
    const row = Object.assign(db.tables.staff_setups[0], { here_before: true, asked_step: 'details', started_at: '2027-03-10T09:00:00Z' })
    expect(await loadMySetup({ db, user, nowMs: NOW })).toMatchObject({ hereBefore: true, locked: false, next: { key: 'details' } })
    expect(await loadMySetup({ db, user, nowMs: NOW, onlyNew: true })).toBeNull()
    expect(await isSetupLocked(db, user)).toBe(false)
    row.details_at = '2027-03-10T09:30:00Z'
    expect(await loadMySetup({ db, user, nowMs: NOW })).toBeNull()
  })
  it('somebody who was here before setup existed is never locked', async () => {
    db.tables.staff_setups = []
    expect(await loadMySetup({ db, user, nowMs: NOW })).toBeNull()
    expect(await isSetupLocked(db, user)).toBe(false)
  })
  it('a master, a person being viewed as, and a failed read are not locked', async () => {
    expect(await isSetupLocked(db, user)).toBe(true)
    expect(await isSetupLocked(db, { ...user, isMaster: true })).toBe(false)
    expect(await isSetupLocked(db, { ...user, impersonatingFrom: 'boss' })).toBe(false)
    expect(await isSetupLocked({ from: () => { throw new Error('down') } }, user)).toBe(false)
  })
})
