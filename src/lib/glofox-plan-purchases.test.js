// TRIALPRODUCTS.1 — the Glofox plan purchase record: the two pure parsers, the
// writer against the real SQL function (migration 892 replayed in PGlite) and
// the reader. Fictional ids and values only: the repo is public.

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { PGlite } from '@electric-sql/pglite'

vi.mock('./log.js', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

import {
  planPurchaseFromMember, planPurchaseFromWebhook, contractEndFromWebhook, planCodeFromCatalogue, fillPlanCodes,
  recordPlanPurchases, recordPlanPurchasesSafely, readPlanPurchases,
  PLAN_PURCHASE_WRITE_BATCH, PLAN_PURCHASE_COLUMNS,
} from './glofox-plan-purchases.js'
import { logError, logWarn } from './log.js'

const LOC = '00000000-0000-4000-8000-0000000000a1'
const CONTACT = '00000000-0000-4000-8000-0000000000c1'
const NOW = new Date('2026-12-02T08:00:00.000Z')

// The single-member read (GET /2.0/members/{id}), in the shape the sync's own
// tests use: membership._id is the catalogue membership, user_membership_id the
// member's own instance of it, expiry_date unix seconds.
const MEMBER = {
  _id: '0000000000000000000000a1',
  first_name: 'Test', last_name: 'Person', lead_status: 'TRIAL', active: true,
  membership: {
    _id: '0000000000000000000000b1',
    user_membership_id: '0000000000000000000000c1',
    membership_plan_name: 'Two Week Plan',
    membership_name: '1) The Two Week Membership',
    status: 'ACTIVE', type: 'time',
    expiry_date: 1797379200, // 2026-12-16T00:00:00Z
  },
}

// A MEMBERSHIP_* delivery, in the shape the webhook's own tests use (capital
// Payload; created and modified are ISO strings).
const HOOK = {
  Type: 'MEMBERSHIP_CREATED',
  Payload: {
    id: '0000000000000000000000c1',
    user_id: '0000000000000000000000a1',
    status: 'ACTIVE', price: 39,
    membership_definition: { id: '0000000000000000000000b1', name: '1) The Two Week Membership', type: 'TIME' },
    cycle: { start_date: '', end_date: '', next_payment_date: '' },
    created: '2026-12-02T07:59:00Z', modified: '2026-12-02T07:59:01Z',
  },
  Metadata: { location_id: 'branch-1', trace_id: 'trace-1' },
}

describe('planPurchaseFromMember', () => {
  it('reads the instance, the catalogue membership, the plan name and the expiry', () => {
    expect(planPurchaseFromMember(MEMBER, { locationId: LOC, contactId: CONTACT, now: NOW })).toEqual({
      location_id: LOC, contact_id: CONTACT,
      glofox_member_id: '0000000000000000000000a1',
      user_membership_id: '0000000000000000000000c1',
      glofox_membership_id: '0000000000000000000000b1',
      plan_code: null, plan_name: 'Two Week Plan',
      started_at: null, expires_at: '2026-12-16T00:00:00.000Z', cancelled_at: null, is_cancelled: false,
      contract_end_at: null, contract_end_known: false,
      source: 'sync',
    })
  })

  it('never invents a start date: the member record carries none', () => {
    const withGuesses = { ...MEMBER, joined_at: 1790000000, created: 1790000000, membership: { ...MEMBER.membership, start_date: 1790000000 } }
    expect(planPurchaseFromMember(withGuesses, { locationId: LOC }).started_at).toBeNull()
  })

  it('takes the plan name only from membership_plan_name, never the catalogue label', () => {
    const noPlanName = { ...MEMBER, membership: { ...MEMBER.membership, membership_plan_name: '  ' } }
    expect(planPurchaseFromMember(noPlanName, { locationId: LOC }).plan_name).toBeNull()
  })

  it.each([
    ['no membership object (the list payload)', { ...MEMBER, membership: undefined }],
    ['no instance id', { ...MEMBER, membership: { ...MEMBER.membership, user_membership_id: '' } }],
    ['an instance id that is not a string', { ...MEMBER, membership: { ...MEMBER.membership, user_membership_id: 42 } }],
    ['no catalogue membership id (a pay-as-you-go record)', { ...MEMBER, membership: { type: 'payg', user_membership_id: '0000000000000000000000c9', status: 'ACTIVE', membership_name: '' } }],
    ['no member id', { ...MEMBER, _id: undefined }],
    ['not an object', null],
  ])('answers null, never a half row: %s', (_label, member) => {
    expect(planPurchaseFromMember(member, { locationId: LOC, contactId: CONTACT })).toBeNull()
  })

  it('answers null without a studio', () => {
    expect(planPurchaseFromMember(MEMBER, {})).toBeNull()
    expect(planPurchaseFromMember(MEMBER)).toBeNull()
  })

  it('a contact not matched yet is stored as null', () => {
    expect(planPurchaseFromMember(MEMBER, { locationId: LOC }).contact_id).toBeNull()
  })

  it('an unreadable expiry is null', () => {
    for (const expiry_date of [undefined, 0, 'soon', -5]) {
      expect(planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, expiry_date } }, { locationId: LOC }).expires_at).toBeNull()
    }
  })

  // Fix 4: the parser never throws out of the sync. A date outside 1 Jan 2000
  // to 1 Jan 2100 is not a date (new Date(huge).toISOString() throws).
  it.each([
    ['unix microseconds', 1797379200000000],
    ['unix milliseconds', 1797379200000],
    ['a "never" sentinel', 'never'],
    ['a far-future sentinel', 99999999999],
    ['Infinity', Infinity],
    ['a number too large for a Date', 9e18],
    ['before 2000', 946684799],
    ['an object', { $date: 1797379200 }],
    ['a boolean', true],
  ])('an expiry_date that is %s gives a row with no expiry, never a throw', (_label, expiry_date) => {
    const row = planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, expiry_date } }, { locationId: LOC, now: NOW })
    expect(row).toMatchObject({ user_membership_id: '0000000000000000000000c1', expires_at: null })
  })

  it('reads an expiry given as a numeric string, and the two ends of the range', () => {
    const expiryOf = (expiry_date) => planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, expiry_date } }, { locationId: LOC }).expires_at
    expect(expiryOf('1797379200')).toBe('2026-12-16T00:00:00.000Z')
    expect(expiryOf(946684800)).toBe('2000-01-01T00:00:00.000Z')
    expect(expiryOf(4102444800)).toBe('2100-01-01T00:00:00.000Z')
    expect(expiryOf(4102444801)).toBeNull()
  })

  it('never throws: a record whose fields throw when read, or a clock that is not one, gives no row or a sound one', () => {
    const hostile = { _id: 'm-1', get membership() { throw new Error('boom') } }
    expect(planPurchaseFromMember(hostile, { locationId: LOC })).toBeNull()
    expect(logWarn).toHaveBeenCalledWith('glofox-plan-purchases', expect.stringContaining('parser threw'), { error: 'boom' })
    const cancelled = { ...MEMBER, membership: { ...MEMBER.membership, status: 'CANCELLED' } }
    for (const now of [NaN, 9e18, 'soon', new Date('nope')]) {
      expect(() => planPurchaseFromMember(cancelled, { locationId: LOC, now })).not.toThrow()
      expect(planPurchaseFromMember(cancelled, { locationId: LOC, now }).cancelled_at).toMatch(/^\d{4}-/)
    }
    expect(planPurchaseFromMember(MEMBER, null)).toBeNull()
    // No clock given (or null): stamped with the real one, never 1970.
    expect(planPurchaseFromMember(cancelled, { locationId: LOC, now: null }).cancelled_at >= '2026-').toBe(true)
    expect(planPurchaseFromMember(cancelled, { locationId: LOC }).cancelled_at >= '2026-').toBe(true)
  })

  it.each(['CANCELLED', 'cancelled', 'CANCELED'])('a %s membership is stamped cancelled at the read', (status) => {
    const row = planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, status } }, { locationId: LOC, now: NOW })
    expect(row.cancelled_at).toBe('2026-12-02T08:00:00.000Z')
    expect(row.is_cancelled).toBe(true)
  })

  // Fix 5: the record carries whether the source says the instance is cancelled.
  it.each(['ACTIVE', 'PAUSED', 'EXPIRED'])('a %s membership says it is NOT cancelled', (status) => {
    expect(planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, status } }, { locationId: LOC, now: NOW }).is_cancelled).toBe(false)
  })

  it.each(['', '  ', undefined, null, 7])('a membership with no readable status (%s) says nothing about cancellation', (status) => {
    expect(planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, status } }, { locationId: LOC, now: NOW })).toMatchObject({ cancelled_at: null, is_cancelled: null })
  })

  it.each(['ACTIVE', 'PAUSED', 'EXPIRED', '', undefined])('a %s membership is not cancelled', (status) => {
    expect(planPurchaseFromMember({ ...MEMBER, membership: { ...MEMBER.membership, status } }, { locationId: LOC, now: NOW }).cancelled_at).toBeNull()
  })

  it('reads the member id from id or member_id when _id is absent', () => {
    expect(planPurchaseFromMember({ ...MEMBER, _id: undefined, id: 'm-2' }, { locationId: LOC }).glofox_member_id).toBe('m-2')
    expect(planPurchaseFromMember({ ...MEMBER, _id: undefined, member_id: 'm-3' }, { locationId: LOC }).glofox_member_id).toBe('m-3')
  })
})

describe('planPurchaseFromWebhook', () => {
  it('reads the instance (the entity id), the catalogue membership, the member and when it was created', () => {
    expect(planPurchaseFromWebhook(HOOK, { locationId: LOC, contactId: CONTACT, now: NOW })).toEqual({
      location_id: LOC, contact_id: CONTACT,
      glofox_member_id: '0000000000000000000000a1',
      user_membership_id: '0000000000000000000000c1',
      glofox_membership_id: '0000000000000000000000b1',
      plan_code: null, plan_name: null,
      started_at: '2026-12-02T07:59:00.000Z', expires_at: null, cancelled_at: null, is_cancelled: false,
      contract_end_at: null, contract_end_known: false,
      source: 'webhook',
    })
  })

  const hook = (contract) => ({ ...HOOK, Payload: { ...HOOK.Payload, ...(contract === undefined ? {} : { contract }) } })

  it('reads the contract end date from a membership event', () => {
    const row = planPurchaseFromWebhook(hook({ end_date: '2027-01-14T00:00:00Z', start_date: '2026-10-14T00:00:00Z' }), { locationId: LOC })
    expect(row.contract_end_at).toBe('2027-01-14T00:00:00.000Z')
    expect(row.contract_end_known).toBe(true)
  })
  it('says "no end date" when the event carries a contract with none', () => {
    for (const end_date of [null, '']) {
      expect(planPurchaseFromWebhook(hook({ end_date }), { locationId: LOC })).toMatchObject({ contract_end_at: null, contract_end_known: true })
    }
  })
  it('says nothing when the event has no contract object or a date outside 2000 to 2100', () => {
    expect(planPurchaseFromWebhook(hook(), { locationId: LOC }).contract_end_known).toBe(false)
    expect(planPurchaseFromWebhook(hook({}), { locationId: LOC }).contract_end_known).toBe(false)
    expect(planPurchaseFromWebhook(hook({ end_date: '9999-12-31T00:00:00Z' }), { locationId: LOC }).contract_end_known).toBe(false)
    expect(planPurchaseFromWebhook(hook({ end_date: 'soon' }), { locationId: LOC }).contract_end_known).toBe(false)
  })
  it('a member read says nothing about the contract', () => {
    expect(planPurchaseFromMember(MEMBER, { locationId: LOC }).contract_end_known).toBe(false)
  })

  it('gives the same key as the member read of the same purchase', () => {
    const a = planPurchaseFromWebhook(HOOK, { locationId: LOC })
    const b = planPurchaseFromMember(MEMBER, { locationId: LOC })
    expect([a.location_id, a.user_membership_id, a.glofox_membership_id, a.glofox_member_id]).toEqual([b.location_id, b.user_membership_id, b.glofox_membership_id, b.glofox_member_id])
  })

  it('never takes the cycle dates as the start or the end (a paused cycle starts on the resume date)', () => {
    const paused = { ...HOOK, Type: 'MEMBERSHIP_UPDATED', Payload: { ...HOOK.Payload, status: 'PAUSED', cycle: { start_date: '2027-01-10T00:00:00Z', end_date: '2027-02-10T00:00:00Z', next_payment_date: '2027-02-10T00:00:00Z' } } }
    const row = planPurchaseFromWebhook(paused, { locationId: LOC, now: NOW })
    expect(row.started_at).toBe('2026-12-02T07:59:00.000Z')
    expect(row.expires_at).toBeNull()
    expect(row.cancelled_at).toBeNull()
    expect(row.is_cancelled).toBe(false)
  })

  it('a record with no readable created time has no start', () => {
    for (const created of [undefined, '', 'not a date', 12]) {
      expect(planPurchaseFromWebhook({ ...HOOK, Payload: { ...HOOK.Payload, created } }, { locationId: LOC }).started_at).toBeNull()
    }
  })

  it('MEMBERSHIP_DELETED is a cancellation, stamped with the event\'s modified time', () => {
    const row = planPurchaseFromWebhook({ ...HOOK, Type: 'MEMBERSHIP_DELETED' }, { locationId: LOC, now: NOW })
    expect(row.cancelled_at).toBe('2026-12-02T07:59:01.000Z')
    // A delete is a cancellation whatever status the payload still shows (ACTIVE here).
    expect(row.is_cancelled).toBe(true)
  })

  it('a non-deleted delivery with no readable status says nothing about cancellation', () => {
    for (const status of [undefined, '', null]) {
      expect(planPurchaseFromWebhook({ ...HOOK, Type: 'MEMBERSHIP_UPDATED', Payload: { ...HOOK.Payload, status } }, { locationId: LOC, now: NOW })).toMatchObject({ cancelled_at: null, is_cancelled: null })
    }
  })

  it('never throws: an absurd created or modified time is no time, and a payload that throws when read gives no row', () => {
    const odd = { ...HOOK, Type: 'MEMBERSHIP_DELETED', Payload: { ...HOOK.Payload, created: '+275760-09-13T00:00:00.001Z', modified: '0001-01-01T00:00:00Z' } }
    expect(planPurchaseFromWebhook(odd, { locationId: LOC, now: NOW })).toMatchObject({ started_at: null, cancelled_at: '2026-12-02T08:00:00.000Z', is_cancelled: true })
    const hostile = { Type: 'MEMBERSHIP_CREATED', get Payload() { throw new Error('boom') } }
    expect(planPurchaseFromWebhook(hostile, { locationId: LOC })).toBeNull()
    expect(planPurchaseFromWebhook(HOOK, null)).toBeNull()
  })

  it('a cancelled status is a cancellation, stamped now when the event carries no modified time', () => {
    const row = planPurchaseFromWebhook({ ...HOOK, Type: 'MEMBERSHIP_UPDATED', Payload: { ...HOOK.Payload, status: 'cancelled', modified: undefined } }, { locationId: LOC, now: NOW })
    expect(row.cancelled_at).toBe('2026-12-02T08:00:00.000Z')
    expect(row.is_cancelled).toBe(true)
  })

  it('reads a lowercase envelope and a member id under user.id', () => {
    const { user_id: _drop, ...rest } = HOOK.Payload
    const row = planPurchaseFromWebhook({ type: 'membership.created', payload: { ...rest, user: { id: 'm-9' } } }, { locationId: LOC })
    expect(row).toMatchObject({ glofox_member_id: 'm-9', user_membership_id: '0000000000000000000000c1' })
  })

  it.each([
    ['no entity id', { ...HOOK, Payload: { ...HOOK.Payload, id: undefined } }],
    ['no membership definition', { ...HOOK, Payload: { ...HOOK.Payload, membership_definition: undefined } }],
    ['a definition with no id (type only)', { ...HOOK, Payload: { ...HOOK.Payload, membership_definition: { type: 'TIME' } } }],
    ['no member id', { ...HOOK, Payload: { ...HOOK.Payload, user_id: undefined } }],
    ['a booking event', { Type: 'BOOKING_CREATED', Payload: { id: 'b1', user_id: 'm1', status: 'BOOKED', membership_definition: { id: 'x' } } }],
    ['an event with no type', { Payload: HOOK.Payload }],
    ['not an object', 'x'],
  ])('answers null, never a half row: %s', (_label, payload) => {
    expect(planPurchaseFromWebhook(payload, { locationId: LOC, contactId: CONTACT })).toBeNull()
  })

  it('answers null without a studio', () => {
    expect(planPurchaseFromWebhook(HOOK, {})).toBeNull()
  })
})

describe('contractEndFromWebhook', () => {
  const hook = (contract, over = {}) => ({ ...HOOK, ...over, Payload: { ...HOOK.Payload, ...(contract === undefined ? {} : { contract }) } })
  it('an event with an end date gives the instance and the date', () => {
    expect(contractEndFromWebhook(hook({ end_date: '2027-01-14T00:00:00Z' }))).toEqual({ user_membership_id: '0000000000000000000000c1', contract_end_at: '2027-01-14T00:00:00.000Z' })
  })
  it('an event whose contract has no end date gives a null date', () => {
    expect(contractEndFromWebhook(hook({ end_date: null }))).toEqual({ user_membership_id: '0000000000000000000000c1', contract_end_at: null })
  })
  it('says nothing for an event with no contract object or a date outside the accepted range', () => {
    expect(contractEndFromWebhook(hook())).toBeNull()
    expect(contractEndFromWebhook(hook({ end_date: '9999-12-31T00:00:00Z' }))).toBeNull()
  })
  it('answers null for a payload with no id, another event type, or not an object', () => {
    expect(contractEndFromWebhook({ ...hook({ end_date: '2027-01-14T00:00:00Z' }), Payload: { contract: { end_date: '2027-01-14T00:00:00Z' } } })).toBeNull()
    expect(contractEndFromWebhook(hook({ end_date: '2027-01-14T00:00:00Z' }, { Type: 'BOOKING_CREATED' }))).toBeNull()
    expect(contractEndFromWebhook(null)).toBeNull()
  })
})

describe('planCodeFromCatalogue', () => {
  const PLANS = [{ code: 'P14', name: 'Two Week Plan' }, { code: 'P30', name: 'Monthly' }]
  it('a membership with one plan: that plan', () => {
    expect(planCodeFromCatalogue([{ code: 'ONLY', name: 'Anything' }], null)).toBe('ONLY')
  })
  it('several plans: the one plan whose name is the member\'s plan name', () => {
    expect(planCodeFromCatalogue(PLANS, ' two week plan ')).toBe('P14')
  })
  it('never guesses: no name, no match, or two plans of the same name', () => {
    expect(planCodeFromCatalogue(PLANS, null)).toBeNull()
    expect(planCodeFromCatalogue(PLANS, 'Annual')).toBeNull()
    expect(planCodeFromCatalogue([...PLANS, { code: 'P14B', name: 'Two Week Plan' }], 'Two Week Plan')).toBeNull()
    expect(planCodeFromCatalogue([], 'Two Week Plan')).toBeNull()
    expect(planCodeFromCatalogue(null, 'Two Week Plan')).toBeNull()
  })
  it('ignores a plan with no code', () => {
    expect(planCodeFromCatalogue([{ name: 'Two Week Plan' }, { code: 'P30', name: 'Monthly' }], 'Two Week Plan')).toBe('P30')
  })
})

// A reader fake for the two tables this module selects from. It records the
// filters so the tests can check the scope, the chunks and the paging.
function readDb({ purchases = [], catalogue = [], error = null } = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      const st = { table, eq: {}, in: {}, order: [], range: null, select: null }
      const b = {
        select(cols) { st.select = cols; return b },
        eq(c, v) { st.eq[c] = v; return b },
        in(c, v) { st.in[c] = v; return b },
        order(c) { st.order.push(c); return b },
        range(a, z) { st.range = [a, z]; return b },
        then(resolve, reject) {
          calls.push(st)
          if (error) return Promise.resolve({ data: null, error }).then(resolve, reject)
          let rows = table === 'glofox_plan_purchases' ? purchases : catalogue
          for (const [c, v] of Object.entries(st.eq)) rows = rows.filter((r) => r[c] === v)
          for (const [c, v] of Object.entries(st.in)) rows = rows.filter((r) => v.includes(r[c]))
          if (st.range) rows = rows.slice(st.range[0], st.range[1] + 1)
          return Promise.resolve({ data: rows.slice(0, 1000), error: null }).then(resolve, reject)
        },
      }
      return b
    },
  }
}

describe('fillPlanCodes', () => {
  const base = planPurchaseFromMember(MEMBER, { locationId: LOC, contactId: CONTACT, now: NOW })
  const CATALOGUE = [{ glofox_membership_id: base.glofox_membership_id, location_id: LOC, plans: [{ code: 'P14', name: 'Two Week Plan' }, { code: 'P30', name: 'Monthly' }] }]

  it('fills a missing plan code from the studio\'s catalogue row, scoped to the studio', async () => {
    const db = readDb({ catalogue: CATALOGUE })
    expect((await fillPlanCodes(db, [base]))[0].plan_code).toBe('P14')
    expect(db.calls[0]).toMatchObject({ table: 'glofox_memberships', eq: { location_id: LOC }, in: { glofox_membership_id: [base.glofox_membership_id] } })
  })

  it('leaves a row alone when the catalogue cannot say, and never reads for a row that has a code', async () => {
    const db = readDb({ catalogue: CATALOGUE })
    expect((await fillPlanCodes(db, [{ ...base, plan_name: null }]))[0].plan_code).toBeNull()
    const none = readDb({ catalogue: CATALOGUE })
    expect((await fillPlanCodes(none, [{ ...base, plan_code: 'GIVEN' }]))[0].plan_code).toBe('GIVEN')
    expect(none.calls).toHaveLength(0)
  })

  it('a failed catalogue read leaves the codes empty and is logged, never thrown', async () => {
    const out = await fillPlanCodes(readDb({ error: { message: 'boom' } }), [base])
    expect(out[0].plan_code).toBeNull()
    expect(logWarn).toHaveBeenCalledWith('glofox-plan-purchases', expect.any(String), expect.objectContaining({ error: 'boom' }))
  })
})

describe('recordPlanPurchases (against migrations 892 and 911)', () => {
  let pg
  let db
  beforeAll(async () => {
    pg = new PGlite()
    await pg['exec'](`
      CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE TABLE public.locations (id uuid PRIMARY KEY);
      CREATE TABLE public.contacts (id uuid PRIMARY KEY);
      INSERT INTO public.locations VALUES ('${LOC}');
      INSERT INTO public.contacts VALUES ('${CONTACT}');
    `)
    await pg['exec'](readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations/892_glofox_plan_purchases.sql'), 'utf8'))
    await pg['exec'](readFileSync(path.resolve(import.meta.dirname, '../../supabase/migrations/911_plan_purchase_contract_end.sql'), 'utf8'))
    // The service-role client's rpc, as supabase-js answers it: it resolves
    // with { data, error } and never throws.
    db = {
      rpcCalls: [],
      async rpc(name, args) {
        db.rpcCalls.push({ name, args })
        try {
          const r = await pg.query(`SELECT public.${name}($1::jsonb) AS n`, [JSON.stringify(args.p_rows)])
          return { data: r.rows[0].n, error: null }
        } catch (e) {
          return { data: null, error: { message: e.message } }
        }
      },
    }
  })
  beforeEach(async () => { db.rpcCalls.length = 0; vi.clearAllMocks(); await pg['exec']('DELETE FROM public.glofox_plan_purchases') })
  afterAll(async () => { await pg.close() })
  const stored = async () => (await pg.query('SELECT * FROM public.glofox_plan_purchases ORDER BY user_membership_id')).rows
  const iso = (v) => (v ? new Date(v).toISOString() : null)

  it('Review Focus 4: the webhook and then the member sync record one row', async () => {
    const key = { location_id: LOC, user_membership_id: MEMBER.membership.user_membership_id }
    expect(await recordPlanPurchases(db, [planPurchaseFromWebhook(HOOK, { locationId: LOC, now: NOW })])).toEqual({ written: 1, inserted: [key] })
    expect(await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, contactId: CONTACT, now: NOW })])).toEqual({ written: 1, inserted: [] })
    const rows = await stored()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'webhook', contact_id: CONTACT, plan_name: 'Two Week Plan', cancelled_at: null })
    expect(iso(rows[0].started_at)).toBe('2026-12-02T07:59:00.000Z')
    expect(iso(rows[0].expires_at)).toBe('2026-12-16T00:00:00.000Z')
  })

  it('Review Focus 4: the member sync and then the webhook record one row too', async () => {
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, contactId: CONTACT, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromWebhook(HOOK, { locationId: LOC, now: NOW })])
    const rows = await stored()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ source: 'sync', contact_id: CONTACT, plan_name: 'Two Week Plan' })
    expect(iso(rows[0].started_at)).toBe('2026-12-02T07:59:00.000Z')
  })

  it('Review Focus 4: a webhook delivered twice is one row', async () => {
    const hook = planPurchaseFromWebhook(HOOK, { locationId: LOC, contactId: CONTACT, now: NOW })
    await recordPlanPurchases(db, [hook])
    await recordPlanPurchases(db, [hook])
    expect(await stored()).toHaveLength(1)
  })

  it('a later sync never overwrites a known start with null', async () => {
    await recordPlanPurchases(db, [planPurchaseFromWebhook(HOOK, { locationId: LOC, now: NOW })])
    for (let i = 0; i < 3; i++) await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, contactId: CONTACT, now: NOW })])
    expect(iso((await stored())[0].started_at)).toBe('2026-12-02T07:59:00.000Z')
  })

  // Fix 5: a reinstated membership is not cancelled for ever.
  const memberWith = (status) => ({ ...MEMBER, membership: { ...MEMBER.membership, status } })
  const hookOf = (Type, over = {}) => ({ ...HOOK, Type, Payload: { ...HOOK.Payload, ...over } })

  it('a cancellation is recorded only from a record that says so, and a record that says nothing does not clear it', async () => {
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })])
    expect((await stored())[0].cancelled_at).toBeNull()
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_DELETED'), { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromMember(memberWith(undefined), { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_UPDATED', { status: '' }), { locationId: LOC, now: NOW })])
    expect(iso((await stored())[0].cancelled_at)).toBe('2026-12-02T07:59:01.000Z')
  })

  it('cancelled, then seen active by a single-member read: cancelled_at is cleared', async () => {
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_DELETED'), { locationId: LOC, now: NOW })])
    expect(iso((await stored())[0].cancelled_at)).toBe('2026-12-02T07:59:01.000Z')
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })])
    expect((await stored())[0].cancelled_at).toBeNull()
  })

  it('cancelled, then a non-deleted webhook that says ACTIVE: cancelled_at is cleared', async () => {
    await recordPlanPurchases(db, [planPurchaseFromMember(memberWith('CANCELLED'), { locationId: LOC, now: NOW })])
    expect(iso((await stored())[0].cancelled_at)).toBe('2026-12-02T08:00:00.000Z')
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_UPDATED'), { locationId: LOC, now: NOW })])
    expect((await stored())[0].cancelled_at).toBeNull()
  })

  it('seen active, then a late-delivered MEMBERSHIP_DELETED sets cancelled_at', async () => {
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_DELETED'), { locationId: LOC, now: NOW })])
    expect(iso((await stored())[0].cancelled_at)).toBe('2026-12-02T07:59:01.000Z')
  })

  it('a re-delivered MEMBERSHIP_DELETED keeps the first time', async () => {
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_DELETED'), { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromWebhook(hookOf('MEMBERSHIP_DELETED', { modified: '2026-12-09T10:00:00Z' }), { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromMember(memberWith('CANCELLED'), { locationId: LOC, now: new Date('2026-12-10T08:00:00Z') })])
    expect(iso((await stored())[0].cancelled_at)).toBe('2026-12-02T07:59:01.000Z')
  })

  it('in one batch the later record decides: a delete then an active read is not cancelled, and the other way round is', async () => {
    const del = planPurchaseFromWebhook(hookOf('MEMBERSHIP_DELETED'), { locationId: LOC, now: NOW })
    const active = planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })
    await recordPlanPurchases(db, [del, active])
    expect(db.rpcCalls[0].args.p_rows[0]).toMatchObject({ cancelled_at: null, is_cancelled: false })
    expect((await stored())[0].cancelled_at).toBeNull()
    await recordPlanPurchases(db, [active, del])
    expect(db.rpcCalls[1].args.p_rows[0]).toMatchObject({ cancelled_at: '2026-12-02T07:59:01.000Z', is_cancelled: true })
    expect(iso((await stored())[0].cancelled_at)).toBe('2026-12-02T07:59:01.000Z')
  })

  // Fix 1a: the row records the end the purchase had when first seen.
  it('a renewed expiry never replaces the first one, across calls and inside one batch', async () => {
    const renewed = { ...MEMBER, membership: { ...MEMBER.membership, expiry_date: 1800057600 } } // 2027-01-16
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [planPurchaseFromMember(renewed, { locationId: LOC, now: NOW })])
    expect(iso((await stored())[0].expires_at)).toBe('2026-12-16T00:00:00.000Z')
    await pg['exec']('DELETE FROM public.glofox_plan_purchases')
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW }), planPurchaseFromMember(renewed, { locationId: LOC, now: NOW })])
    expect(iso((await stored())[0].expires_at)).toBe('2026-12-16T00:00:00.000Z')
  })

  // RETAIN.1: the contract end date, said-nothing versus said-none.
  const contractHook = (contract) => planPurchaseFromWebhook({ ...HOOK, Payload: { ...HOOK.Payload, ...(contract === undefined ? {} : { contract }) } }, { locationId: LOC, now: NOW })
  const contractCols = async () => { const [r] = await stored(); return [iso(r.contract_end_at), iso(r.contract_end_seen_at)] }

  it('a new instance with no word about the contract has both columns null (unknown)', async () => {
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })])
    expect(await contractCols()).toEqual([null, null])
  })

  it('an event with an end date stores it and when it was seen; a later silent record leaves both; a later "no end date" clears the date but keeps it seen', async () => {
    await recordPlanPurchases(db, [contractHook({ end_date: '2027-01-14T00:00:00Z' })])
    const [at, seen] = await contractCols()
    expect(at).toBe('2027-01-14T00:00:00.000Z')
    expect(seen).toMatch(/^\d{4}-/)
    await recordPlanPurchases(db, [planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })])
    await recordPlanPurchases(db, [contractHook()])
    expect(await contractCols()).toEqual([at, seen])
    await recordPlanPurchases(db, [contractHook({ end_date: null })])
    const [clearedAt, clearedSeen] = await contractCols()
    expect(clearedAt).toBeNull()
    expect(clearedSeen).not.toBeNull()
    expect(new Date(clearedSeen) >= new Date(seen)).toBe(true)
  })

  it('a record that does not carry contract_end_known (the code deployed before 911) leaves both columns as stored', async () => {
    await recordPlanPurchases(db, [contractHook({ end_date: '2027-01-14T00:00:00Z' })])
    const before = await contractCols()
    const { rows } = await pg.query(`SELECT public.record_glofox_plan_purchases($1::jsonb) AS n`, [JSON.stringify([{
      location_id: LOC, glofox_member_id: 'm', user_membership_id: MEMBER.membership.user_membership_id,
      glofox_membership_id: MEMBER.membership._id, source: 'sync',
    }])])
    expect(rows[0].n.written).toBe(1)
    expect(await contractCols()).toEqual(before)
  })

  it('in one batch the later record that said something wins both fields, and a later silent one does not undo it', async () => {
    const early = contractHook({ end_date: '2027-01-14T00:00:00Z' })
    const late = contractHook({ end_date: '2027-03-14T00:00:00Z' })
    const silent = planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })
    await recordPlanPurchases(db, [early, late, silent])
    expect(db.rpcCalls[0].args.p_rows).toHaveLength(1)
    expect(db.rpcCalls[0].args.p_rows[0]).toMatchObject({ contract_end_at: '2027-03-14T00:00:00.000Z', contract_end_known: true })
    expect((await contractCols())[0]).toBe('2027-03-14T00:00:00.000Z')
  })

  it('drops nulls and half rows, and makes no call for nothing', async () => {
    expect(await recordPlanPurchases(db, [null, undefined, { location_id: LOC }])).toEqual({ written: 0, inserted: [] })
    expect(await recordPlanPurchases(db, [])).toEqual({ written: 0, inserted: [] })
    expect(await recordPlanPurchases(db, null)).toEqual({ written: 0, inserted: [] })
    expect(db.rpcCalls).toHaveLength(0)
  })

  it('a batch that names one instance twice sends it once, keeping what either record knew', async () => {
    const hook = planPurchaseFromWebhook(HOOK, { locationId: LOC, now: NOW })
    const sync = planPurchaseFromMember(MEMBER, { locationId: LOC, contactId: CONTACT, now: NOW })
    expect(await recordPlanPurchases(db, [hook, sync])).toMatchObject({ written: 1 })
    expect(db.rpcCalls[0].args.p_rows).toHaveLength(1)
    const [r] = await stored()
    expect(r).toMatchObject({ contact_id: CONTACT, plan_name: 'Two Week Plan' })
    expect(iso(r.started_at)).toBe('2026-12-02T07:59:00.000Z')
  })

  it('writes in batches', async () => {
    const base = planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })
    const many = Array.from({ length: PLAN_PURCHASE_WRITE_BATCH + 5 }, (_, i) => ({ ...base, user_membership_id: `instance-${String(i).padStart(4, '0')}` }))
    const out = await recordPlanPurchases(db, many)
    expect(out.written).toBe(PLAN_PURCHASE_WRITE_BATCH + 5)
    expect(out.inserted).toHaveLength(PLAN_PURCHASE_WRITE_BATCH + 5)
    expect(db.rpcCalls.map((c) => c.args.p_rows.length)).toEqual([PLAN_PURCHASE_WRITE_BATCH, 5])
  })

  it('throws on a write error, for the sync to log', async () => {
    const bad = { ...planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW }), source: 'manual' }
    await expect(recordPlanPurchases(db, [bad])).rejects.toThrow(/glofox_plan_purchases write failed/)
  })

  it('recordPlanPurchasesSafely never throws: a failure is logged and reported', async () => {
    const bad = { ...planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW }), plan_code: 'X', source: 'manual' }
    const out = await recordPlanPurchasesSafely(db, [bad], { scope: 'test', locationId: LOC })
    expect(out).toMatchObject({ ok: false, written: 0 })
    expect(out.error).toMatch(/write failed/)
    expect(logError).toHaveBeenCalledWith('test', expect.any(String), expect.objectContaining({ locationId: LOC, rows: 1 }))
    const broken = await recordPlanPurchasesSafely({}, [{ ...bad, source: 'sync' }], { scope: 'test', locationId: LOC })
    expect(broken.ok).toBe(false)
  })

  // Fix 2: one round trip in the steady state. `trips` is every call the door
  // made, in order: the rpc and the catalogue read.
  describe('recordPlanPurchasesSafely round trips', () => {
    const CATALOGUE = [{ glofox_membership_id: MEMBER.membership._id, location_id: LOC, plans: [{ code: 'P14', name: 'Two Week Plan' }] }]
    function counted({ catalogue = CATALOGUE, error = null } = {}) {
      const trips = []
      const reader = readDb({ catalogue, error })
      return {
        trips,
        from(table) { trips.push(`read:${table}`); return reader.from(table) },
        async rpc(name, args) { trips.push(`rpc:${name}`); return db.rpc(name, args) },
      }
    }
    const fresh = () => planPurchaseFromMember(MEMBER, { locationId: LOC, now: NOW })

    it('a new instance without a plan code: the upsert, one catalogue read, a second write that fills the code', async () => {
      const c = counted()
      expect(await recordPlanPurchasesSafely(c, [fresh()], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 1 })
      expect(c.trips).toEqual(['rpc:record_glofox_plan_purchases', 'read:glofox_memberships', 'rpc:record_glofox_plan_purchases'])
      expect(db.rpcCalls[0].args.p_rows[0].plan_code).toBeNull()
      expect(db.rpcCalls[1].args.p_rows).toHaveLength(1)
      expect(db.rpcCalls[1].args.p_rows[0]).toMatchObject({ user_membership_id: MEMBER.membership.user_membership_id, plan_code: 'P14' })
      const rows = await stored()
      expect(rows).toHaveLength(1)
      expect(rows[0].plan_code).toBe('P14')
    })

    it('a new instance that came with a plan code: one call, no catalogue read', async () => {
      const c = counted()
      expect(await recordPlanPurchasesSafely(c, [{ ...fresh(), plan_code: 'GIVEN' }], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 1 })
      expect(c.trips).toEqual(['rpc:record_glofox_plan_purchases'])
      expect((await stored())[0].plan_code).toBe('GIVEN')
    })

    it('an unchanged instance: exactly one call and no catalogue read, with or without a stored plan code', async () => {
      await recordPlanPurchasesSafely(counted(), [fresh()], { scope: 'test', locationId: LOC })
      const again = counted()
      expect(await recordPlanPurchasesSafely(again, [fresh()], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 1 })
      expect(again.trips).toEqual(['rpc:record_glofox_plan_purchases'])
      expect((await stored())[0].plan_code).toBe('P14')

      await pg['exec']('DELETE FROM public.glofox_plan_purchases')
      await recordPlanPurchasesSafely(counted({ catalogue: [] }), [fresh()], { scope: 'test', locationId: LOC })
      expect((await stored())[0].plan_code).toBeNull()
      const codeless = counted()
      await recordPlanPurchasesSafely(codeless, [fresh()], { scope: 'test', locationId: LOC })
      expect(codeless.trips).toEqual(['rpc:record_glofox_plan_purchases'])
    })

    it('a new instance the catalogue cannot name: the upsert and the read, no second write', async () => {
      const c = counted({ catalogue: [] })
      expect(await recordPlanPurchasesSafely(c, [fresh()], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 1 })
      expect(c.trips).toEqual(['rpc:record_glofox_plan_purchases', 'read:glofox_memberships'])
    })

    it('a batch: the catalogue is read only for the instances that are new', async () => {
      await recordPlanPurchasesSafely(counted(), [fresh()], { scope: 'test', locationId: LOC })
      db.rpcCalls.length = 0
      const c = counted()
      const second = { ...fresh(), user_membership_id: 'um-new' }
      expect(await recordPlanPurchasesSafely(c, [fresh(), second], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 2 })
      expect(c.trips).toEqual(['rpc:record_glofox_plan_purchases', 'read:glofox_memberships', 'rpc:record_glofox_plan_purchases'])
      expect(db.rpcCalls[1].args.p_rows.map((r) => r.user_membership_id)).toEqual(['um-new'])
    })

    it('a failed catalogue read or a failed second write leaves the purchase recorded and the answer ok', async () => {
      const unread = counted({ error: { message: 'boom' } })
      expect(await recordPlanPurchasesSafely(unread, [fresh()], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 1 })
      expect(unread.trips).toEqual(['rpc:record_glofox_plan_purchases', 'read:glofox_memberships'])
      expect((await stored())[0].plan_code).toBeNull()

      await pg['exec']('DELETE FROM public.glofox_plan_purchases')
      let n = 0
      const reader = readDb({ catalogue: CATALOGUE })
      const secondFails = { from: reader.from, rpc: async (name, args) => (++n === 2 ? { data: null, error: { message: 'second boom' } } : db.rpc(name, args)) }
      expect(await recordPlanPurchasesSafely(secondFails, [fresh()], { scope: 'test', locationId: LOC })).toEqual({ ok: true, written: 1 })
      expect(n).toBe(2)
      expect(logWarn).toHaveBeenCalledWith('test', 'Glofox plan codes not filled for new purchases', expect.objectContaining({ locationId: LOC }))
      expect(logError).not.toHaveBeenCalled()
      expect(await stored()).toHaveLength(1)
    })
  })

  it('recordPlanPurchasesSafely with nothing to write makes no call', async () => {
    expect(await recordPlanPurchasesSafely(db, [null], { scope: 'test' })).toEqual({ ok: true, written: 0 })
    expect(db.rpcCalls).toHaveLength(0)
  })
})

describe('readPlanPurchases', () => {
  const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const purchase = (n, over = {}) => ({ id: id(n), location_id: LOC, contact_id: id(1000 + n), user_membership_id: `i-${n}`, ...over })

  it('reads one studio\'s rows for the given contacts, with named columns, in a stable order', async () => {
    const db = readDb({ purchases: [purchase(1), purchase(2), purchase(3, { location_id: 'other' })] })
    const rows = await readPlanPurchases(db, { locationId: LOC, contactIds: [id(1001), id(1003)] })
    expect(rows.map((r) => r.id)).toEqual([id(1)])
    expect(db.calls[0]).toMatchObject({ table: 'glofox_plan_purchases', select: PLAN_PURCHASE_COLUMNS, eq: { location_id: LOC }, order: ['first_seen_at', 'id'] })
    expect(PLAN_PURCHASE_COLUMNS).not.toContain('*')
  })

  it('chunks a long contact list and pages past 1,000 rows', async () => {
    const contactIds = Array.from({ length: 250 }, (_, i) => id(5000 + i))
    const purchases = Array.from({ length: 1200 }, (_, i) => purchase(i, { contact_id: contactIds[0] }))
    const db = readDb({ purchases })
    const rows = await readPlanPurchases(db, { locationId: LOC, contactIds })
    expect(rows).toHaveLength(1200)
    expect(Math.max(...db.calls.map((c) => c.in.contact_id.length))).toBeLessThanOrEqual(100)
    expect(db.calls.filter((c) => c.in.contact_id.includes(contactIds[0])).map((c) => c.range)).toEqual([[0, 999], [1000, 1999]])
  })

  it('no contacts, no read; a repeated or empty id is asked once', async () => {
    const db = readDb({ purchases: [purchase(1)] })
    expect(await readPlanPurchases(db, { locationId: LOC, contactIds: [] })).toEqual([])
    expect(db.calls).toHaveLength(0)
    await readPlanPurchases(db, { locationId: LOC, contactIds: [id(1001), id(1001), null, ''] })
    expect(db.calls[0].in.contact_id).toEqual([id(1001)])
  })

  it('throws on a read error and without a studio or a contact list', async () => {
    await expect(readPlanPurchases(readDb({ error: { message: 'boom' } }), { locationId: LOC, contactIds: [id(1)] })).rejects.toThrow(/glofox_plan_purchases read failed: boom/)
    await expect(readPlanPurchases(readDb(), { contactIds: [id(1)] })).rejects.toThrow(/locationId/)
    await expect(readPlanPurchases(readDb(), { locationId: LOC })).rejects.toThrow(/contactIds/)
  })
})
