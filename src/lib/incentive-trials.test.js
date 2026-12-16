import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { trialsStarted, trialConversion, DAILY_RECORD_START } from './incentive-trials.js'

const LOC = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000a2'
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ZONE = 'Europe/Dublin'
const MEMBERSHIP = 'mem-trial-1'
const ORG = '00000000-0000-4000-8000-0000000000f1'
const ORG2 = '00000000-0000-4000-8000-0000000000f2'

const base = (over = {}) => ({
  glofox_memberships: [], trial_purchases: [], glofox_plan_purchases: [], glofox_trial_claims: [], un1t_transactions: [],
  contacts: [], member_changes: [], locations: [{ id: LOC, organization_id: ORG, settings: {} }], ...over,
})
const dbWith = (tables) => createFakeDb({ tables: base(tables) })
const paid = (n, paid_at, over = {}) => ({
  location_id: LOC, contact_id: cid(n), status: 'granted', payment_status: 'paid', paid_at, granted_at: paid_at, duration_days: 14, ...over,
})
const joined = (n, occurred_on, loc = LOC) => ({ location_id: loc, contact_id: cid(n), kind: 'joined', occurred_on, run_day: occurred_on })
const W = { fromIso: '2027-01-01T00:00:00.000Z', toIso: '2027-02-01T00:00:00.000Z' }

describe('trialsStarted', () => {
  it('lists a paid trial once per contact at the earliest start, and only this studio and window', async () => {
    const db = dbWith({
      trial_purchases: [
        paid(1, '2027-01-10T10:00:00.000Z'),
        paid(1, '2027-01-05T10:00:00.000Z'),
        paid(2, '2027-02-05T10:00:00.000Z'),
        { ...paid(3, '2027-01-10T10:00:00.000Z'), location_id: OTHER },
        paid(4, '2027-01-10T10:00:00.000Z', { status: 'failed', payment_status: 'unpaid' }),
      ],
    })
    expect(await trialsStarted(db, LOC, W)).toEqual([{ contactId: cid(1), startedAt: '2027-01-05T10:00:00.000Z' }])
  })

  it('counts a free Glofox trial from the Trial products list, by product and plan', async () => {
    const db = dbWith({
      locations: [{ id: LOC, organization_id: ORG, settings: { trial_products: [{ platform: 'glofox', product_id: MEMBERSHIP, plan_code: 'p1', days: 7 }] } }],
      glofox_memberships: [{ location_id: LOC, glofox_membership_id: MEMBERSHIP, name: 'Trial', plans: [{ code: 'p1', name: 'A' }, { code: 'p2', name: 'B' }] }],
      glofox_plan_purchases: [
        { location_id: LOC, contact_id: cid(1), glofox_membership_id: MEMBERSHIP, plan_code: 'p1', started_at: '2027-01-12T09:00:00.000Z', first_seen_at: '2027-01-13T09:00:00.000Z' },
        { location_id: LOC, contact_id: cid(2), glofox_membership_id: MEMBERSHIP, plan_code: 'p2', started_at: '2027-01-12T09:00:00.000Z', first_seen_at: '2027-01-12T09:00:00.000Z' },
        { location_id: LOC, contact_id: cid(3), glofox_membership_id: 'other', plan_code: 'p1', started_at: '2027-01-12T09:00:00.000Z', first_seen_at: '2027-01-12T09:00:00.000Z' },
        { location_id: LOC, contact_id: cid(4), glofox_membership_id: MEMBERSHIP, plan_code: 'p1', started_at: null, first_seen_at: '2027-01-20T09:00:00.000Z' },
      ],
    })
    const out = await trialsStarted(db, LOC, W)
    expect(out.map((t) => t.contactId)).toEqual([cid(1), cid(4)])
    expect(out[1].startedAt).toBe('2027-01-20T09:00:00.000Z')
  })

  it('maps a free trial claim (a Glofox member id) to its contact and skips a released one', async () => {
    const db = dbWith({
      glofox_trial_claims: [
        { location_id: LOC, glofox_member_id: 'gm1', claimed_at: '2027-01-08T10:00:00.000Z', released_at: null },
        { location_id: LOC, glofox_member_id: 'gm2', claimed_at: '2027-01-08T10:00:00.000Z', released_at: '2027-01-09T10:00:00.000Z' },
        { location_id: LOC, glofox_member_id: 'gm9', claimed_at: '2027-01-08T10:00:00.000Z', released_at: null },
      ],
      contacts: [{ id: cid(1), glofox_member_id: 'gm1', organization_id: ORG }, { id: cid(2), glofox_member_id: 'gm2', organization_id: ORG }],
    })
    expect(await trialsStarted(db, LOC, W)).toEqual([{ contactId: cid(1), startedAt: '2027-01-08T10:00:00.000Z' }])
  })

  it('ignores a contact with the same Glofox member id in another organisation', async () => {
    const db = dbWith({
      glofox_trial_claims: [{ location_id: LOC, glofox_member_id: 'gm1', claimed_at: '2027-01-08T10:00:00.000Z', released_at: null }],
      contacts: [{ id: cid(1), glofox_member_id: 'gm1', organization_id: ORG2 }, { id: cid(2), glofox_member_id: 'gm1', organization_id: ORG }],
    })
    expect((await trialsStarted(db, LOC, W)).map((t) => t.contactId)).toEqual([cid(2)])
  })

  it('drops a claim that two contacts in scope match, and names it', async () => {
    const db = dbWith({
      glofox_trial_claims: [{ location_id: LOC, glofox_member_id: 'gm1', claimed_at: '2027-01-08T10:00:00.000Z', released_at: null }],
      contacts: [{ id: cid(1), glofox_member_id: 'gm1', organization_id: ORG }, { id: cid(2), glofox_member_id: 'gm1', organization_id: ORG }],
    })
    const unknown = []
    expect(await trialsStarted(db, LOC, W, { onUnknown: (n) => unknown.push(n) })).toEqual([])
    expect(unknown).toEqual([`trial_claim_ambiguous:${LOC}`])
  })

  describe('a Glofox purchase with no plan code', () => {
    const entry = { platform: 'glofox', product_id: MEMBERSHIP, plan_code: 'p1', days: null }
    const purchase = (n) => ({ location_id: LOC, contact_id: cid(n), glofox_membership_id: MEMBERSHIP, plan_code: null, plan_name: null, started_at: '2027-01-12T09:00:00.000Z', first_seen_at: '2027-01-12T09:00:00.000Z' })
    const tables = (plans) => ({
      locations: [{ id: LOC, organization_id: ORG, settings: { trial_products: [entry] } }],
      glofox_memberships: [{ location_id: LOC, glofox_membership_id: MEMBERSHIP, name: 'Trial', name_clean: 'Trial', plans }],
      glofox_plan_purchases: [purchase(1)],
    })
    it('counts as a trial when the membership has one plan and it is the listed one', async () => {
      const db = dbWith(tables([{ code: 'p1', name: 'Only' }]))
      expect((await trialsStarted(db, LOC, W)).map((t) => t.contactId)).toEqual([cid(1)])
    })
    it('is named in unknown when the plan cannot be decided', async () => {
      const db = dbWith(tables([{ code: 'p1', name: 'A' }, { code: 'p2', name: 'B' }]))
      const unknown = []
      expect(await trialsStarted(db, LOC, W, { onUnknown: (n) => unknown.push(n) })).toEqual([])
      expect(unknown).toEqual([`trial_plan_undecided:${LOC}`])
    })
  })

  it('counts a listed un1t.online purchase but not a refund or a renewal', async () => {
    const db = dbWith({
      locations: [{ id: LOC, settings: { trial_products: [{ platform: 'un1t_online', product_id: 'prod-1', plan_code: null, days: null }] } }],
      un1t_transactions: [
        { location_id: LOC, contact_id: cid(1), product_id: 'prod-1', type: 'purchase', refunded: false, remote_created_at: '2027-01-09T10:00:00.000Z' },
        { location_id: LOC, contact_id: cid(2), product_id: 'prod-1', type: 'purchase', refunded: true, remote_created_at: '2027-01-09T10:00:00.000Z' },
        { location_id: LOC, contact_id: cid(3), product_id: 'prod-1', type: 'sub_renewal', refunded: false, remote_created_at: '2027-01-09T10:00:00.000Z' },
      ],
    })
    expect((await trialsStarted(db, LOC, W)).map((t) => t.contactId)).toEqual([cid(1)])
  })

  it('throws when a source cannot be read', async () => {
    const db = createFakeDb({ tables: base(), errors: { trial_purchases: { select: { message: 'boom' } } } })
    await expect(trialsStarted(db, LOC, W)).rejects.toThrow()
  })
})

describe('trialConversion', () => {
  // Quarter Q: 2027-04-01 .. 2027-06-30. A trial started 2027-03-05 ends 2027-04-04 (in Q).
  const Q = { quarterFrom: '2027-04-01', quarterTo: '2027-06-30', zone: ZONE }

  it('counts a trial in the quarter its 30 days end in: 20 days before quarter end is the next quarter', async () => {
    const db = dbWith({
      trial_purchases: [paid(1, '2027-03-05T12:00:00.000Z'), paid(2, '2027-06-10T12:00:00.000Z')],
    })
    expect(await trialConversion(db, LOC, Q)).toEqual({ trials: 1, converted: 0, pct: 0 })
  })

  it('converts on a joined change within 30 days, not on day 31', async () => {
    const db = dbWith({
      trial_purchases: [paid(1, '2027-03-05T12:00:00.000Z'), paid(2, '2027-03-05T12:00:00.000Z'), paid(3, '2027-03-05T12:00:00.000Z')],
      member_changes: [joined(1, '2027-04-04'), joined(2, '2027-04-05'), joined(3, '2027-03-20', OTHER)],
    })
    expect(await trialConversion(db, LOC, Q)).toEqual({ trials: 3, converted: 1, pct: 33.33 })
  })

  it('leaves a trial out of both figures when its 30 days began before the daily record', async () => {
    expect(DAILY_RECORD_START).toBe('2026-12-13')
    const db = dbWith({
      trial_purchases: [paid(1, '2026-12-10T12:00:00.000Z'), paid(2, '2026-12-20T12:00:00.000Z')],
      member_changes: [joined(1, '2026-12-15'), joined(2, '2026-12-25')],
    })
    // The 10 Dec trial (30 days from before the record) is out; the 20 Dec one counts and joined.
    expect(await trialConversion(db, LOC, { quarterFrom: '2027-01-01', quarterTo: '2027-03-31', zone: ZONE }))
      .toEqual({ trials: 1, converted: 1, pct: 100 })
  })

  it('judges the 12 and 13 December cut-off by the studio day', async () => {
    const db = dbWith({
      trial_purchases: [paid(1, '2026-12-12T12:00:00.000Z'), paid(2, '2026-12-13T12:00:00.000Z')],
      member_changes: [joined(1, '2026-12-20'), joined(2, '2026-12-20')],
    })
    expect(await trialConversion(db, LOC, { quarterFrom: '2027-01-01', quarterTo: '2027-03-31', zone: ZONE }))
      .toEqual({ trials: 1, converted: 1, pct: 100 })
  })

  it('gives null pct for no trials and keeps a still-running trial out', async () => {
    const db = dbWith({ trial_purchases: [paid(1, '2027-06-20T12:00:00.000Z')] })
    expect(await trialConversion(db, LOC, Q)).toEqual({ trials: 0, converted: 0, pct: null })
    const early = dbWith({ trial_purchases: [paid(1, '2027-03-05T12:00:00.000Z')] })
    expect(await trialConversion(early, LOC, { ...Q, today: '2027-04-02' })).toEqual({ trials: 0, converted: 0, pct: null })
  })
})
