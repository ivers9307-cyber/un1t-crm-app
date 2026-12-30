// ONBOARD.3 — the Setup list. Invented names.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/staff-form-locations', () => ({ loadStaffFormLocations: vi.fn(async (db) => ({ locations: db.tables.locations.map((l) => ({ ...l, unifi_configured: false })), error: null })) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { loadAskable, loadStaffSetups, setupRow, setupsWaitingOnYou } from './staff-setup.js'

const TODAY = '2027-03-10'
const NOW = Date.parse('2027-03-10T10:00:00Z')
const signedFact = [{ organization_id: 'o1', signed_at: '2027-03-08T10:00:00Z' }]
const row = (over = {}) => setupRow({
  person: { id: 'p', full_name: 'Robin Vale', email: 'r@example.test', role: 'staff', employment_type: 'fte' },
  link: { role: 'staff', position: 'coach', unifi_door_access: false },
  studio: { id: 'a', name: 'North', organization_id: 'o1', unifi_configured: true },
  setup: { welcome_status: 'delivered', photo_state: 'ok' }, facts: { start: TODAY, end: null, signed: [] }, contracts: [],
  plan: { kind: 'ready', words: 'Ready to check' },
  policies: { total: 0, left: 0 }, photoUrl: null, signedIn: false, hasPhone: undefined, callerIsAdmin: false, today: TODAY, ...over,
})
const step = (r, key) => r.steps.find((s) => s.key === key)

describe('setupRow', () => {
  it('a bounced email comes first, and the address can be corrected', () => {
    expect(row({ setup: { welcome_status: 'bounced' }, callerIsAdmin: true })).toMatchObject({ state: 'failed', next: { key: 'welcome' }, can_send: true, can_fix_email: true })
  })
  it('once they have signed in, an old bounce is over and the address is theirs', () => {
    const r = row({ setup: { welcome_status: 'bounced' }, signedIn: true, contracts: [{ status: 'issued' }] })
    expect(r).toMatchObject({ state: 'them', next: { key: 'contract' }, can_fix_email: false, can_send: true })
  })
  it('an unsent contract waits on an organisation admin, who is told it is theirs', () => {
    expect(step(row(), 'contract').state).toBe('admin')
    expect(row({ callerIsAdmin: true, contracts: [{ status: 'draft' }] })).toMatchObject({ state: 'you', next: { key: 'contract' } })
  })
  it('signed and started: the doors are yours to turn on', () => {
    const r = row({ signedIn: true, contracts: [{ status: 'signed' }], facts: { start: TODAY, end: null, signed: signedFact } })
    expect(r).toMatchObject({ state: 'you', next: { key: 'doors', words: 'Ready to turn on' }, can_send: false })
  })
  it('done, with no doors at the studio and no contract needed', () => {
    const r = row({ signedIn: true, person: { id: 'p', role: 'staff', employment_type: 'contractor' }, plan: { kind: 'none', words: '' }, studio: { id: 'a', name: 'North', organization_id: 'o1' } })
    expect(r).toMatchObject({ state: 'done', next: null, can_send: false })
    expect(r.steps.map((s) => s.key)).toEqual(['welcome', 'signin', 'photo'])
  })
  it('the contract step says whose move it is and leads there', () => {
    expect(step(row({ callerIsAdmin: true }), 'contract')).toMatchObject({ state: 'you', words: 'Ready to check', link: { href: '/contracts/issue?for=p' } })
    // A studio owner can add the pay, so that one is theirs too.
    const gap = { kind: 'missing', words: 'Add their start date first' }
    expect(step(row({ plan: gap }), 'contract')).toMatchObject({ state: 'you', link: { href: '/settings/staff/p' } })
    expect(step(row({ plan: { kind: 'no_agreement', words: 'None yet' } }), 'contract')).toMatchObject({ state: 'done', link: null })
    expect(step(row({ callerIsAdmin: true, contracts: [{ id: 'c', status: 'declined' }] }), 'contract').link.href).toBe('/contracts/c')
  })
  it('a photo waits on them, then on the owner, who is shown it', () => {
    const photo = (photo_state) => row({ signedIn: true, contracts: [{ status: 'signed' }], studio: { id: 'a', name: 'North', organization_id: 'o1' }, photoUrl: 'u', setup: { welcome_status: 'sent', photo_state, photo_at: 't' } })
    expect(photo(null)).toMatchObject({ state: 'them', next: { key: 'photo' }, photo: null })
    expect(photo('waiting')).toMatchObject({ state: 'you', photo: { url: 'u', at: 't' } })
    expect(photo('again')).toMatchObject({ state: 'them', photo: null })
    expect(photo('ok').state).toBe('done')
  })
  it('policies are theirs to finish', () => {
    const over = { signedIn: true, contracts: [{ status: 'signed' }], studio: { id: 'a', name: 'North', organization_id: 'o1' } }
    expect(row({ ...over, policies: { total: 3, left: 1 } })).toMatchObject({ state: 'them', next: { key: 'policies', words: '2 of 3 agreed' } })
    expect(row({ ...over, policies: { total: 3, left: 0 } }).state).toBe('done')
  })
  it('somebody who already works here has the one step they were asked for, and the email while it is undone', () => {
    const asked = (asked_step, over = {}, rest = {}) => row({ signedIn: true, callerIsAdmin: true, setup: { welcome_status: 'sent', here_before: true, asked_step, ...over }, policies: { total: 3, left: 1 }, photoUrl: 'u', ...rest })
    const r = asked('details')
    expect(r).toMatchObject({ state: 'them', next: { key: 'details' }, asked: { key: 'details' }, here_before: true, can_send: true })
    expect(r.steps.map((s) => s.key)).toEqual(['welcome', 'details'])
    expect(asked('policies').next.words).toBe('2 of 3 agreed')
    expect(asked('photo', { photo_state: 'waiting' })).toMatchObject({ state: 'you', photo: { url: 'u' }, can_send: false })
    expect(asked('app', { welcome_status: 'bounced' }, { signedIn: false })).toMatchObject({ state: 'failed', can_fix_email: true })
    for (const done of [asked('details', { details_at: 'x' }), asked('policies', { policies_agreed_at: 'x' }), asked('photo', { photo_state: 'ok' }), asked('app', { app_at: 'x' })]) {
      expect(done).toMatchObject({ state: 'done', next: null, asked: { state: 'done' }, can_send: false })
      expect(done.steps).toHaveLength(1)
    }
    expect(row().asked).toBeNull()
  })
  it('a read that failed is never "not yet", and never lets the address change', () => {
    const r = row({ signedIn: null, hasPhone: null })
    expect(step(r, 'signin')).toMatchObject({ state: 'unknown' })
    expect(step(r, 'app')).toMatchObject({ state: 'unknown' })
    expect(r.can_fix_email).toBe(false)
  })
})

describe('loadStaffSetups', () => {
  let db
  const owner = { id: 'me', isMaster: false, role: 'owner', rolesByLocation: { a: 'owner', b: 'manager' }, orgAdminOrgIds: [] }
  beforeEach(() => {
    const p = (id, over = {}) => ({ id, full_name: `Person ${id}`, email: `${id}@example.test`, role: 'staff', employment_type: 'contractor', active: true, deleted_at: null, is_service_account: false, ...over })
    const people = [p('new'), p('old'), p('done-long-ago'), p('elsewhere'), p('gone', { active: false }), p('peer', { role: 'owner' })]
    const l = (id, profile_id, location_id, role = 'staff') => ({ id, profile_id, location_id, role, position: 'coach', unifi_door_access: false, unifi_user_id: null })
    const s = (profile_id, over = {}) => ({ profile_id, location_id: 'a', started_at: '2027-03-01T10:00:00Z', welcome_status: 'sent', ...over })
    db = createFakeDb({ tables: {
      locations: ['a', 'b'].map((id) => ({ id, name: id, organization_id: 'o1', timezone: 'Europe/Dublin' })),
      profiles: people,
      profile_locations: [l('1', 'new', 'a'), l('2', 'new', 'b'), l('3', 'old', 'a'), l('4', 'done-long-ago', 'a'), l('5', 'elsewhere', 'b'), l('6', 'gone', 'a'), l('7', 'peer', 'a', 'owner')],
      // 'old' was here before the list existed.
      staff_setups: [s('new'), s('done-long-ago', { started_at: '2027-01-01T10:00:00Z', photo_state: 'ok' }), s('elsewhere', { location_id: 'b' }), s('gone'), s('peer')],
      profile_compensation: [], contracts: [], contract_templates: [], policies: [], policy_agreements: [], device_tokens: [{ id: 'd1', user_id: 'new' }, { id: 'd2', user_id: 'done-long-ago' }],
    } })
    db.auth = { admin: { getUserById: vi.fn(async (id) => ({ data: { user: { id, last_sign_in_at: id === 'done-long-ago' ? '2027-01-02T10:00:00Z' : null } }, error: null })) } }
  })

  it('an owner sees the people they may act on, being set up, once each, and no phones', async () => {
    const rows = await loadStaffSetups({ db, user: owner, nowMs: NOW })
    expect(rows.map((r) => r.profile_id)).toEqual(['new'])
    expect(rows[0]).toMatchObject({ location_name: 'a', email: 'new@example.test', state: 'them' })
    expect(rows[0].steps.some((s) => s.key === 'app')).toBe(false)
    expect(setupsWaitingOnYou(rows)).toBe(0)
  })
  it('a master sees every studio, with the phone step', async () => {
    const rows = await loadStaffSetups({ db, user: { id: 'boss', isMaster: true, role: 'master' }, nowMs: NOW })
    expect(rows.map((r) => r.profile_id).sort()).toEqual(['elsewhere', 'new', 'peer'])
    expect(rows.find((r) => r.profile_id === 'new').steps.find((s) => s.key === 'app').state).toBe('done')
  })
  it('who can be asked: once each, the caller too, and nobody still on a list of their own', async () => {
    db.tables.profiles.push({ ...db.tables.profiles[0], id: 'me', full_name: 'Person me', role: 'owner' })
    db.tables.profile_locations.push({ ...db.tables.profile_locations[0], id: '8', profile_id: 'me', role: 'owner' })
    const ids = async (user = owner) => (await loadAskable({ db, user })).map((p) => p.profile_id)
    expect(await ids()).toEqual(['me', 'old'])
    expect(await ids({ ...owner, rolesByLocation: { a: 'manager' } })).toEqual([])
    // A new person whose list is behind them, unless a contract still waits for them.
    const was = db.tables.staff_setups.find((s) => s.profile_id === 'done-long-ago')
    Object.assign(was, { details_at: 'x', policies_agreed_at: 'x' })
    expect(await ids()).toEqual(['done-long-ago', 'me', 'old'])
    db.tables.contracts.push({ id: 'c', profile_id: 'done-long-ago', organization_id: 'o1', status: 'issued', created_at: '2027-01-01' })
    expect(await ids()).toEqual(['me', 'old'])
    // An employee whose contract nobody has sent; then signed, but for another organisation.
    Object.assign(db.tables.profiles.find((x) => x.id === 'done-long-ago'), { employment_type: 'fte' })
    const contract = db.tables.contracts.pop()
    expect(await ids()).toEqual(['me', 'old'])
    db.tables.contracts.push({ ...contract, status: 'signed', organization_id: 'other' })
    expect(await ids()).toEqual(['me', 'old'])
    db.tables.contracts[0].organization_id = 'o1'
    expect(await ids()).toEqual(['done-long-ago', 'me', 'old'])
    // Asked before: again, but not while their photo waits to be checked.
    Object.assign(was, { here_before: true, asked_step: 'photo', photo_state: 'waiting' })
    expect(await ids()).toEqual(['me', 'old'])
    was.photo_state = 'again'
    expect(await ids()).toEqual(['done-long-ago', 'me', 'old'])
  })
  it('a manager who owns nothing gets nothing, and reads nothing', async () => {
    expect(await loadStaffSetups({ db, user: { ...owner, rolesByLocation: { a: 'manager' } }, nowMs: NOW })).toEqual([])
    expect(db.auth.admin.getUserById).not.toHaveBeenCalled()
  })
})
