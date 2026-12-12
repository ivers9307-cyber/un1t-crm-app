// UN1TREAD.2 — the un1t.online reads: scoping, pagination, failure contract
// and return envelopes (each identical to the Glofox function it mirrors).
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
// HATCH39 — the studio's paid-trial products come from their own module (settings + the /trial page).
vi.mock('@/lib/paid-trial-products', () => ({ paidTrialProductIdsFor: vi.fn(async () => new Set(['paid39'])) }))
import { paidTrialProductIdsFor } from '@/lib/paid-trial-products'

import { logWarn } from '@/lib/log'
import { un1tOnlineReads, freshCutoff, listLedgerTrials } from './un1t-online'

const HATCH = 'loc-hatch'
const STILLORGAN = 'loc-stillorgan'
const NOW = new Date('2026-10-17T12:00:00.000Z')
const SYNCED = '2026-10-17T11:50:00.000Z' // the last sync run stamps every row it pulled with one time

// ---------------------------------------------------------------------------
// A recording, in-memory supabase fake: select/eq/in/gt/gte/lt/order/range.
// `head:true` + `count:'exact'` selects answer { count }.
// ---------------------------------------------------------------------------
function makeDb(seed = {}, { fail = [] } = {}) {
  const log = []
  function builder(table) {
    const s = { filters: [], order: null, orders: [], desc: false, range: null, cols: null, opts: null }
    const run = () => {
      log.push({ table, cols: s.cols, filters: s.filters, order: s.order, orders: s.orders, range: s.range, opts: s.opts })
      if (fail.includes(table)) return { data: null, count: null, error: { message: `${table} boom` } }
      let rows = (seed[table] || []).filter((r) => s.filters.every(([k, c, v]) => {
        if (k === 'eq') return r[c] === v
        if (k === 'in') return v.includes(r[c])
        if (k === 'gt') return r[c] != null && r[c] > v
        if (k === 'gte') return r[c] != null && String(r[c]) >= String(v)
        if (k === 'lt') return r[c] != null && String(r[c]) < String(v)
        return true
      }))
      if (s.opts?.head) return { data: null, count: rows.length, error: null }
      if (s.order) {
        rows = [...rows].sort((a, b) => {
          for (const c of s.orders) {
            const d = String(a[c]).localeCompare(String(b[c]))
            if (d !== 0) return (s.desc ? -1 : 1) * d
          }
          return 0
        })
      }
      if (s.range) rows = rows.slice(s.range[0], s.range[1] + 1)
      return { data: rows.map((r) => ({ ...r })), count: null, error: null }
    }
    const api = {
      select(cols, opts) { s.cols = cols; s.opts = opts || null; return api },
      eq(c, v) { s.filters.push(['eq', c, v]); return api },
      in(c, v) { s.filters.push(['in', c, v]); return api },
      gt(c, v) { s.filters.push(['gt', c, v]); return api },
      gte(c, v) { s.filters.push(['gte', c, v]); return api },
      lt(c, v) { s.filters.push(['lt', c, v]); return api },
      order(c, o) { if (s.order == null) { s.order = c; s.desc = o?.ascending === false } s.orders.push(c); return api },
      range(a, b) { s.range = [a, b]; return api },
      then(res, rej) { return Promise.resolve().then(run).then(res, rej) },
    }
    return api
  }
  return { db: { from: (t) => builder(t) }, log }
}

const sub = (over = {}) => ({
  location_id: HATCH, un1t_user_id: 'u1', status: 'active', price_cents: 18900,
  billing_interval: 'month', billing_interval_count: 1, paused_at: null, past_due_at: null,
  remote_created_at: '2026-10-10T10:00:00Z', synced_at: SYNCED, ...over,
})

function seed(extra = {}) {
  return {
    un1t_subscriptions: [
      sub({ un1t_user_id: 'a' }),
      sub({ un1t_user_id: 'b', paused_at: '2026-10-12T00:00:00Z' }),
      sub({ un1t_user_id: 'c', status: 'canceled' }),
      sub({ location_id: STILLORGAN, un1t_user_id: 'other' }),
    ],
    un1t_clients: [
      { location_id: HATCH, un1t_user_id: 'a', credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 8 },
      { location_id: HATCH, un1t_user_id: 'b', credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 0 },
      { location_id: HATCH, un1t_user_id: 'p', credit_balance: 4, credit_unlimited: false, bookings_30d_attended: 1 },
      { location_id: STILLORGAN, un1t_user_id: 'o', credit_balance: 9, credit_unlimited: false, bookings_30d_attended: 5 },
    ],
    un1t_products: [
      { location_id: HATCH, un1t_id: 'pk', type: 'one_time', price_cents: 5400 },
      { location_id: HATCH, un1t_id: 'trial', type: 'one_time', price_cents: 0 },
    ],
    un1t_transactions: [
      { id: 't1', location_id: HATCH, un1t_id: 't1', un1t_user_id: 'p', product_id: 'pk', product_type: 'pack', type: 'one_time', amount_cents: 5400, refunded: false, remote_created_at: '2026-10-02T09:00:00Z' },
      { id: 't2', location_id: HATCH, un1t_id: 't2', un1t_user_id: 'a', product_id: 'm', product_type: 'subscription', type: 'sub_initial', amount_cents: 18900, refunded: false, remote_created_at: '2026-10-05T09:00:00Z' },
      { id: 't3', location_id: HATCH, un1t_id: 't3', un1t_user_id: 'a', product_id: 'm', product_type: 'subscription', type: 'sub_renewal', amount_cents: 18900, refunded: false, remote_created_at: '2026-10-12T09:00:00Z' },
      { id: 't4', location_id: HATCH, un1t_id: 't4', un1t_user_id: 'b', product_id: 'm', product_type: 'subscription', type: 'sub_initial', amount_cents: 18900, refunded: true, remote_created_at: '2026-10-06T09:00:00Z' },
      { id: 't5', location_id: HATCH, un1t_id: 't5', un1t_user_id: 'x', product_id: 'm', product_type: 'subscription', type: 'sub_initial', amount_cents: 18900, refunded: false, remote_created_at: '2026-09-14T09:00:00Z' },
      { id: 't6', location_id: STILLORGAN, un1t_id: 't6', un1t_user_id: 'o', product_id: 'm', product_type: 'subscription', type: 'sub_initial', amount_cents: 99999, refunded: false, remote_created_at: '2026-10-04T09:00:00Z' },
    ],
    // ORGCONTACTS.7 (mig 770): the membership facts live on contact_studios; a row at
    // another studio, or with no membership recorded, never counts as a cancellation here.
    contact_studios: [
      { location_id: HATCH, contact_id: 'c-end-1', membership_plan: 'Unlimited', membership_status: 'ended', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: '2026-10-16T08:00:00Z' },
      { location_id: HATCH, contact_id: 'c-end-2', membership_plan: 'Unlimited', membership_status: 'ended', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: '2026-09-30T08:00:00Z' },
      { location_id: HATCH, contact_id: 'c-live', membership_plan: 'Unlimited', membership_status: 'active', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: null },
      { location_id: HATCH, contact_id: 'c-none', membership_plan: null, membership_status: null, membership_since: null, membership_ended_at: null },
      { location_id: STILLORGAN, contact_id: 'c-other', membership_plan: 'Unlimited', membership_status: 'ended', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: '2026-10-16T08:00:00Z' },
    ],
    ...extra,
  }
}

const READS = ['membershipCounts', 'mrr', 'membershipFlows', 'growth', 'engagement', 'revenueMtd']
const call = (db, key) => ({
  membershipCounts: () => un1tOnlineReads.membershipCounts(db, HATCH),
  mrr: () => un1tOnlineReads.mrr(db, HATCH),
  membershipFlows: () => un1tOnlineReads.membershipFlows(db, HATCH, 3, NOW.getTime(), { zone: 'Europe/Dublin' }),
  growth: () => un1tOnlineReads.growth(db, HATCH, NOW),
  engagement: () => un1tOnlineReads.engagement(db, HATCH),
  revenueMtd: () => un1tOnlineReads.revenueMtd(db, HATCH, NOW, 'Europe/Dublin'),
})[key]()

beforeEach(() => vi.clearAllMocks())

describe('un1tOnlineReads surface', () => {
  it('implements six reads plus pastDue, paymentsFor, pipelineInputs, trialEligibility, the three radar reads and arrears (UN1TRADAR.2), and pins arrears', () => {
    expect(Object.keys(un1tOnlineReads).sort()).toEqual([...READS, 'pastDue', 'paymentsFor', 'pipelineInputs', 'trialEligibility', 'radarMembers', 'winbackContacts', 'radarPastDue', 'arrears', 'pinArrears', 'activeMemberContactIds', 'memberStanding', 'memberWeekFlows', 'memberDayRows'].sort())
    expect(Object.isFrozen(un1tOnlineReads)).toBe(true)
    expect(typeof un1tOnlineReads.arrears).toBe('function')
    expect(un1tOnlineReads.pinArrears).toBe(true)
  })
})

describe('scoping', () => {
  it("every read filters .eq('location_id', loc) on every table it touches, and never reads contacts", async () => {
    for (const key of READS) {
      const { db, log } = makeDb(seed())
      await call(db, key)
      expect(log.length, key).toBeGreaterThan(0)
      for (const q of log) {
        expect(q.table, key).not.toBe('contacts')
        expect(q.filters, `${key} ${q.table}`).toContainEqual(['eq', 'location_id', HATCH])
      }
    }
  })

  it('a contact living at Stillorgan with an active Hatch subscription is counted at Hatch', async () => {
    // The membership row carries contact_id of a contact whose contacts.location_id is Stillorgan.
    const { db, log } = makeDb(seed({
      un1t_subscriptions: [sub({ un1t_user_id: 'dual', contact_id: 'contact-at-stillorgan' })],
      un1t_clients: [{ location_id: HATCH, un1t_user_id: 'dual', contact_id: 'contact-at-stillorgan', credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 3 }],
    }))
    const counts = await un1tOnlineReads.membershipCounts(db, HATCH)
    expect(counts.monthly_recurring).toBe(1)
    expect(counts.total_members).toBe(1)
    expect((await un1tOnlineReads.mrr(db, HATCH)).data.mrrCents).toBe(18900)
    expect((await un1tOnlineReads.engagement(db, HATCH)).data.members).toBe(1)
    expect(log.some((q) => q.table === 'contacts')).toBe(false)
  })

  it("another studio's rows never leak in", async () => {
    const { db } = makeDb(seed())
    expect((await un1tOnlineReads.membershipCounts(db, HATCH)).monthly_recurring).toBe(2)
    expect((await un1tOnlineReads.revenueMtd(db, HATCH, NOW, 'Europe/Dublin')).data.totalCents).toBe(5400 + 18900 + 18900)
  })
})

// UN1TREAD.7 — which subscriptions count.
describe('status and staleness (UN1TREAD.7)', () => {
  const subsDb = (subs, extra = {}) => makeDb({ ...seed(extra), un1t_subscriptions: subs }).db

  it("past_due counts in monthly_recurring/total_members/engagement but not MRR/active_recurring; trialing counts nowhere", async () => {
    const subs = [
      sub({ un1t_user_id: 'a' }),
      sub({ un1t_user_id: 'pd', status: 'past_due' }),
      sub({ un1t_user_id: 'tr', status: 'trialing' }),
    ]
    const clients = [
      { location_id: HATCH, un1t_user_id: 'a', credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 4 },
      { location_id: HATCH, un1t_user_id: 'pd', credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 2 },
      { location_id: HATCH, un1t_user_id: 'tr', credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 9 },
    ]
    const db = subsDb(subs, { un1t_clients: clients })
    const counts = await un1tOnlineReads.membershipCounts(db, HATCH)
    expect(counts).toMatchObject({ monthly_recurring: 2, total_members: 2, active_recurring: 1 })
    expect((await un1tOnlineReads.mrr(db, HATCH)).data).toEqual({ mrrCents: 18900, recurringMembers: 1, yieldCents: 18900 })
    expect((await un1tOnlineReads.engagement(db, HATCH)).data.members).toBe(2)
  })

  it("the subscription query asks for status IN ('active','past_due') only", async () => {
    const { db, log } = makeDb(seed())
    await un1tOnlineReads.membershipCounts(db, HATCH)
    const q = log.filter((x) => x.table === 'un1t_subscriptions' && x.filters.some((f) => f[0] === 'in'))
    expect(q.length).toBeGreaterThan(0)
    for (const x of q) expect(x.filters).toContainEqual(['in', 'status', ['active', 'past_due']])
  })

  it('a row 30 min older than the newest is a stale active (absent from the latest pull) and is excluded everywhere', async () => {
    const subs = [
      sub({ un1t_user_id: 'fresh' }),
      sub({ un1t_user_id: 'edge', synced_at: '2026-10-17T11:40:00.000Z' }), // exactly 10 min older: counted
      sub({ un1t_user_id: 'stale', synced_at: '2026-10-17T11:20:00.000Z' }), // 30 min older
    ]
    const clients = subs.map((x) => ({ location_id: HATCH, un1t_user_id: x.un1t_user_id, credit_balance: 0, credit_unlimited: true, bookings_30d_attended: 1 }))
    const db = subsDb(subs, { un1t_clients: clients })
    expect((await un1tOnlineReads.membershipCounts(db, HATCH)).monthly_recurring).toBe(2)
    expect((await un1tOnlineReads.mrr(db, HATCH)).data.mrrCents).toBe(2 * 18900)
    expect((await un1tOnlineReads.engagement(db, HATCH)).data.members).toBe(2)
  })

  it('the newest row decides, across every status: a canceled row that synced last keeps the rest fresh', async () => {
    const subs = [
      sub({ un1t_user_id: 'a', synced_at: '2026-10-17T11:30:00.000Z' }),
      sub({ un1t_user_id: 'x', status: 'canceled', synced_at: '2026-10-17T11:50:00.000Z' }),
    ]
    // 'a' is 20 min older than the newest row (the canceled one): stale
    expect((await un1tOnlineReads.membershipCounts(subsDb(subs), HATCH)).monthly_recurring).toBe(0)
  })

  it('all rows equally old (the sync stopped): all are counted, none excluded', async () => {
    const old = '2026-10-10T08:00:00.000Z'
    const subs = [sub({ un1t_user_id: 'a', synced_at: old }), sub({ un1t_user_id: 'b', synced_at: old })]
    const db = subsDb(subs)
    expect((await un1tOnlineReads.membershipCounts(db, HATCH)).monthly_recurring).toBe(2)
    expect((await un1tOnlineReads.mrr(db, HATCH)).data.mrrCents).toBe(2 * 18900)
  })

  it("the newest sync time is per location: Stillorgan's fresher rows do not age out Hatch", async () => {
    const subs = [
      sub({ un1t_user_id: 'a', synced_at: '2026-10-10T08:00:00.000Z' }),
      sub({ location_id: STILLORGAN, un1t_user_id: 'o', synced_at: '2026-10-17T11:50:00.000Z' }),
    ]
    expect((await un1tOnlineReads.membershipCounts(subsDb(subs), HATCH)).monthly_recurring).toBe(1)
  })

  it('no subscriptions at all is an honest zero (the failed-read contract below covers the freshness read too)', async () => {
    const empty = subsDb([])
    expect((await un1tOnlineReads.membershipCounts(empty, HATCH)).monthly_recurring).toBe(0)
    expect((await un1tOnlineReads.mrr(empty, HATCH)).data.mrrCents).toBe(0)
  })
})

describe('pagination', () => {
  it('lists paginate with range + order', async () => {
    const { db, log } = makeDb(seed())
    await un1tOnlineReads.membershipCounts(db, HATCH)
    await un1tOnlineReads.membershipFlows(db, HATCH, 3, NOW.getTime(), { zone: 'Europe/Dublin' })
    await un1tOnlineReads.engagement(db, HATCH)
    await un1tOnlineReads.revenueMtd(db, HATCH, NOW, 'Europe/Dublin')
    const lists = log.filter((q) => !q.opts?.head)
    expect(lists.length).toBeGreaterThan(0)
    for (const q of lists) {
      expect(q.range, q.table).not.toBeNull()
      expect(q.order, q.table).toBeTruthy()
    }
  })

  it('reads past the 1,000-row cap (a second page is fetched)', async () => {
    const many = Array.from({ length: 1500 }, (_, i) => sub({ un1t_user_id: `u${String(i).padStart(4, '0')}` }))
    const { db, log } = makeDb(seed({ un1t_subscriptions: many, un1t_clients: [] }))
    const counts = await un1tOnlineReads.membershipCounts(db, HATCH)
    expect(counts.monthly_recurring).toBe(1500)
    // one freshness read, then two pages of subscriptions
    expect(log.filter((q) => q.table === 'un1t_subscriptions' && q.filters.some((f) => f[0] === 'in')).length).toBe(2)
  })
})

describe('return shapes (identical to the Glofox functions)', () => {
  it('membershipCounts → bare object', async () => {
    const { db } = makeDb(seed())
    expect(await un1tOnlineReads.membershipCounts(db, HATCH)).toEqual({
      total_members: 3, monthly_recurring: 2, class_packs: 1, payg: 0, active_recurring: 1, dead_packs: 0,
      detail: { recurring_by_interval: { '1 month': 2, '3 months': 0, '6 months': 0, '12 months': 0 } },
    })
  })

  it('mrr → { success, data: { mrrCents, recurringMembers, yieldCents } }', async () => {
    const { db } = makeDb(seed())
    expect(await un1tOnlineReads.mrr(db, HATCH)).toEqual({ success: true, data: { mrrCents: 18900, recurringMembers: 1, yieldCents: 18900 } })
  })

  it('membershipFlows → { months, cancelTrackingStart }', async () => {
    const { db } = makeDb(seed())
    expect(await un1tOnlineReads.membershipFlows(db, HATCH, 3, NOW.getTime(), { zone: 'Europe/Dublin' })).toEqual({
      months: [
        { month: '2026-08', sales: 0, cancellations: null },
        { month: '2026-09', sales: 1, cancellations: null },
        { month: '2026-10', sales: 2, cancellations: 1 }, // 'a' + 'b' (refund does not erase a sale); one api cancel
      ],
      cancelTrackingStart: '2026-10-16',
    })
  })

  it('growth → { success, data } over the 28-day windows; delta null while the previous window predates tracking', async () => {
    const { db } = makeDb(seed())
    const r = await un1tOnlineReads.growth(db, HATCH, NOW)
    expect(r).toEqual({
      success: true,
      data: { windowDays: 28, recurringStarts: 2, recurringCancels: 2, netRecurring: 0, netRecurringDelta: null },
    })
  })

  it('growth delta is real once the previous window is fully tracked', async () => {
    const { db } = makeDb(seed())
    const later = new Date('2026-12-20T12:00:00.000Z')
    const r = await un1tOnlineReads.growth(db, HATCH, later)
    expect(r.data.netRecurringDelta).toBe(0)
  })

  it('engagement → { success, data: { members, activeMembers, activeRatePct, visitsPerMemberWeek } }', async () => {
    const { db } = makeDb(seed())
    expect(await un1tOnlineReads.engagement(db, HATCH)).toEqual({
      success: true, data: { members: 2, activeMembers: 1, activeRatePct: 50, visitsPerMemberWeek: 0.9 },
    })
  })

  it('revenueMtd → { success, data: { totalCents, paidCount, deltaPct } }, refunds excluded', async () => {
    const { db } = makeDb(seed())
    const r = await un1tOnlineReads.revenueMtd(db, HATCH, NOW, 'Europe/Dublin')
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ totalCents: 43200, paidCount: 3 })
    expect(Object.keys(r.data).sort()).toEqual(['deltaPct', 'paidCount', 'totalCents'])
  })

  it('revenueMtd zone boundary: 2026-09-30T23:30:00Z is October in Europe/Dublin and September in UTC', async () => {
    const edge = [{ location_id: HATCH, un1t_id: 'edge', type: 'one_time', amount_cents: 7700, refunded: false, remote_created_at: '2026-09-30T23:30:00Z' }]
    const now = new Date('2026-10-17T12:00:00.000Z')
    const dublin = await un1tOnlineReads.revenueMtd(makeDb({ un1t_transactions: edge }).db, HATCH, now, 'Europe/Dublin')
    expect(dublin.data).toMatchObject({ totalCents: 7700, paidCount: 1 })
    const utc = await un1tOnlineReads.revenueMtd(makeDb({ un1t_transactions: edge }).db, HATCH, now, 'UTC')
    expect(utc.data).toMatchObject({ totalCents: 0, paidCount: 0 })
    // 30 Sep is outside the comparator (1-17 Sep) either way
    expect(utc.data.deltaPct).toBeNull()
  })

  it('revenueMtd deltaPct is null when the same window last month had nothing', async () => {
    const s0 = seed()
    s0.un1t_transactions = s0.un1t_transactions.filter((t) => t.un1t_id !== 't5')
    const r = await un1tOnlineReads.revenueMtd(makeDb(s0).db, HATCH, NOW, 'Europe/Dublin')
    expect(r.data.deltaPct).toBeNull()
  })

  it('revenueMtd deltaPct compares the same window last month', async () => {
    const { db } = makeDb(seed())
    // 1-17 Oct = 43200; 1-17 Sep holds t5 (14 Sep, 18900)
    const r = await un1tOnlineReads.revenueMtd(db, HATCH, NOW, 'Europe/Dublin')
    expect(r.data.deltaPct).toBeCloseTo(((43200 - 18900) / 18900) * 100)
  })
})

describe('failure contract (same as the Glofox function each mirrors)', () => {
  it('membershipCounts and membershipFlows THROW', async () => {
    for (const table of ['un1t_subscriptions', 'un1t_clients', 'un1t_transactions', 'un1t_products']) {
      await expect(un1tOnlineReads.membershipCounts(makeDb(seed(), { fail: [table] }).db, HATCH)).rejects.toThrow(/boom/)
    }
    await expect(un1tOnlineReads.membershipFlows(makeDb(seed(), { fail: ['un1t_transactions'] }).db, HATCH, 3, NOW.getTime(), { zone: 'Europe/Dublin' })).rejects.toThrow(/boom/)
    await expect(un1tOnlineReads.membershipFlows(makeDb(seed(), { fail: ['contact_studios'] }).db, HATCH, 3, NOW.getTime(), { zone: 'Europe/Dublin' })).rejects.toThrow(/boom/)
  })

  it('mrr, growth, engagement and revenueMtd RETURN { success:false, error }', async () => {
    const cases = [
      ['mrr', 'un1t_subscriptions'],
      ['growth', 'un1t_transactions'],
      ['growth', 'contact_studios'],
      ['engagement', 'un1t_clients'],
      ['engagement', 'un1t_subscriptions'],
      ['revenueMtd', 'un1t_transactions'],
    ]
    for (const [key, table] of cases) {
      const r = await call(makeDb(seed(), { fail: [table] }).db, key)
      expect(r, `${key}/${table}`).toEqual({ success: false, error: `${table} boom` })
    }
  })

  it('the fetch-style reads refuse a missing location without querying', async () => {
    const { db, log } = makeDb(seed())
    expect(await un1tOnlineReads.mrr(db, null)).toEqual({ success: false, error: 'No location' })
    expect(await un1tOnlineReads.growth(db, '', NOW)).toEqual({ success: false, error: 'No location' })
    expect(await un1tOnlineReads.engagement(db, undefined)).toEqual({ success: false, error: 'No location' })
    expect(log).toEqual([])
  })
})

// HATCHPIPE.2 — the freshness cutoff, shared by every un1t read that must ignore rows the sync stopped returning.
describe('freshCutoff', () => {
  const at = (loc, iso) => ({ location_id: loc, synced_at: iso })

  it('returns the newest synced_at minus 10 minutes, per location', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [
        at(HATCH, '2026-10-17T11:50:00.000Z'), at(HATCH, '2026-10-17T11:35:00.000Z'),
        at(STILLORGAN, '2026-10-16T08:00:00.000Z'),
      ],
    })
    expect(await freshCutoff(db, 'un1t_subscriptions', HATCH)).toBe('2026-10-17T11:40:00.000Z')
    expect(await freshCutoff(db, 'un1t_subscriptions', STILLORGAN)).toBe('2026-10-16T07:50:00.000Z')
  })

  it('works for the invoice and client tables', async () => {
    const { db } = makeDb({
      un1t_invoices: [at(HATCH, '2026-10-17T11:50:00.000Z')],
      un1t_clients: [at(HATCH, '2026-10-17T10:00:00.000Z')],
    })
    expect(await freshCutoff(db, 'un1t_invoices', HATCH)).toBe('2026-10-17T11:40:00.000Z')
    expect(await freshCutoff(db, 'un1t_clients', HATCH)).toBe('2026-10-17T09:50:00.000Z')
  })

  it('is null when the table has no rows at that location', async () => {
    const { db } = makeDb({ un1t_invoices: [at(STILLORGAN, '2026-10-17T11:50:00.000Z')] })
    expect(await freshCutoff(db, 'un1t_invoices', HATCH)).toBeNull()
  })

  it('throws on a read error', async () => {
    const { db } = makeDb({ un1t_invoices: [at(HATCH, SYNCED)] }, { fail: ['un1t_invoices'] })
    await expect(freshCutoff(db, 'un1t_invoices', HATCH)).rejects.toThrow(/boom/)
  })

  it('refuses any other table', async () => {
    const { db, log } = makeDb({})
    await expect(freshCutoff(db, 'contacts', HATCH)).rejects.toThrow(/un1t_/)
    expect(log).toHaveLength(0)
  })

  it('reads one row, newest first, scoped to the location', async () => {
    const { db, log } = makeDb({ un1t_subscriptions: [at(HATCH, SYNCED)] })
    await freshCutoff(db, 'un1t_subscriptions', HATCH)
    expect(log[0]).toMatchObject({ table: 'un1t_subscriptions', cols: 'synced_at', order: 'synced_at', range: [0, 0] })
    expect(log[0].filters).toContainEqual(['eq', 'location_id', HATCH])
  })
})

// FRESHCLOCK.1 — un1t_clients is the one freshness table the CRM also writes:
// the row of an account it creates carries the CRM's own time, later than every
// row the last pull returned. So the clients line is drawn from the start of
// the last COMPLETED pull (un1t_sync_runs, status 'ok') whenever the table's
// newest stamp is later than that.
describe('FRESHCLOCK.1 — freshCutoff: the clients line follows the last completed pull', () => {
  const EARLIER = '2026-10-17T11:20:00.000Z'
  const PULL = '2026-10-17T11:35:00.000Z' // the latest completed pull began here and stamped every row it returned
  const MADE = '2026-10-17T11:47:00.000Z' // the CRM created an account twelve minutes later
  const NEXT = '2026-10-17T11:50:00.000Z' // the pull after it
  const tenBefore = (iso) => new Date(Date.parse(iso) - 10 * 60_000).toISOString()
  const row = (iso, over = {}) => ({ location_id: HATCH, synced_at: iso, ...over })
  const madeByCrm = () => row(MADE, { crm_written_at: MADE })
  const run = (at, over = {}) => ({ location_id: HATCH, status: 'ok', started_at: at, ...over })
  const clientsLine = (seedTables, opts) => freshCutoff(makeDb(seedTables, opts).db, 'un1t_clients', HATCH)

  it('a row the CRM stamped after the last completed pull does not move the line', async () => {
    expect(await clientsLine({
      un1t_clients: [row(PULL), row(PULL), madeByCrm()],
      un1t_sync_runs: [run(EARLIER), run(PULL)],
    })).toBe(tenBefore(PULL))
  })

  it('a pull still writing, or one that failed part-way, does not move the line', async () => {
    for (const status of ['running', 'error']) {
      expect(await clientsLine({
        un1t_clients: [row(PULL), row(NEXT)], // the unfinished pull has stamped one row and not the other
        un1t_sync_runs: [run(PULL), run(NEXT, { status })],
      }), status).toBe(tenBefore(PULL))
    }
  })

  it('once a pull completes, the line is its own', async () => {
    expect(await clientsLine({
      un1t_clients: [row(PULL), row(NEXT)],
      un1t_sync_runs: [run(PULL), run(NEXT)],
    })).toBe(tenBefore(NEXT))
  })

  it('a completed pull that returned no client rows does not put every account behind the line', async () => {
    expect(await clientsLine({
      un1t_clients: [row(PULL), row(PULL)],
      un1t_sync_runs: [run(PULL), run(NEXT)],
    })).toBe(tenBefore(PULL))
  })

  it('with no completed pull on record the newest stamp decides, as it did before', async () => {
    for (const runs of [[], [run(PULL, { status: 'running' })], [run(PULL, { status: 'error' })]]) {
      expect(await clientsLine({ un1t_clients: [row(PULL), madeByCrm()], un1t_sync_runs: runs }), String(runs[0]?.status)).toBe(tenBefore(MADE))
    }
  })

  it('another studio\'s completed pull is never this studio\'s clock', async () => {
    expect(await clientsLine({
      un1t_clients: [row(PULL), madeByCrm()],
      un1t_sync_runs: [run(PULL), run(NEXT, { location_id: STILLORGAN })],
    })).toBe(tenBefore(PULL))
  })

  it('reads the run log once: completed runs only, newest first, one row, at this studio', async () => {
    const { db, log } = makeDb({ un1t_clients: [row(PULL)], un1t_sync_runs: [run(PULL)] })
    await freshCutoff(db, 'un1t_clients', HATCH)
    const runReads = log.filter((q) => q.table === 'un1t_sync_runs')
    expect(runReads).toHaveLength(1)
    expect(runReads[0]).toMatchObject({ cols: 'started_at', order: 'started_at', range: [0, 0] })
    expect(runReads[0].filters).toContainEqual(['eq', 'location_id', HATCH])
    expect(runReads[0].filters).toContainEqual(['eq', 'status', 'ok'])
  })

  it('an unreadable run log throws: unknown is never "the newest stamp will do"', async () => {
    await expect(clientsLine({ un1t_clients: [row(PULL), madeByCrm()], un1t_sync_runs: [run(PULL)] }, { fail: ['un1t_sync_runs'] }))
      .rejects.toThrow('un1t_sync_runs boom')
  })

  it('with no client row there is no line, and the run log is not read', async () => {
    const { db, log } = makeDb({ un1t_sync_runs: [run(PULL)] })
    expect(await freshCutoff(db, 'un1t_clients', HATCH)).toBeNull()
    expect(log.some((q) => q.table === 'un1t_sync_runs')).toBe(false)
  })

  it('the other three tables never read the run log: the sync is their only writer', async () => {
    for (const table of ['un1t_subscriptions', 'un1t_invoices', 'un1t_events']) {
      const { db, log } = makeDb({ [table]: [row(PULL), row(MADE)], un1t_sync_runs: [run(PULL)] })
      expect(await freshCutoff(db, table, HATCH), table).toBe(tenBefore(MADE))
      expect(log.some((q) => q.table === 'un1t_sync_runs'), table).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// HATCHPIPE.2 — pastDue and paymentsFor
// ---------------------------------------------------------------------------
describe('pastDue and paymentsFor', () => {
  const psub = (over = {}) => ({
    location_id: HATCH, un1t_id: 's1', un1t_user_id: 'u1', contact_id: 'c1', product_title: 'Unlimited',
    status: 'active', price_cents: 18900, currency: 'eur', billing_interval: 'month', billing_interval_count: 1,
    current_period_end: '2026-11-01T00:00:00Z', cancel_at_period_end: false, paused_at: null, paused_until: null,
    past_due_at: null, synced_at: SYNCED, ...over,
  })
  const pinv = (over = {}) => ({
    id: over.un1t_id ?? 'i1', location_id: HATCH, un1t_id: 'i1', un1t_user_id: 'u1', contact_id: 'c1', subscription_id: 's1',
    status: 'open', amount_cents: 18900, currency: 'eur', remote_created_at: '2026-10-01T10:00:00Z', synced_at: SYNCED, ...over,
  })
  const ptx = (over = {}) => ({
    id: over.un1t_id ?? 't1', location_id: HATCH, un1t_id: 't1', un1t_user_id: 'u1', contact_id: 'c1', product_title: 'Unlimited',
    type: 'sub_renewal', amount_cents: 18900, currency: 'eur', refunded: false, remote_created_at: '2026-10-01T09:00:00Z', ...over,
  })
  const ids = (rows) => rows.map((r) => r.subscriptionId)

  const base = () => ({
    un1t_subscriptions: [
      psub({ id: 'a', status: 'past_due', past_due_at: '2026-10-05T09:00:00Z' }),
      psub({ id: 'b', un1t_id: 's2', un1t_user_id: 'u2', contact_id: 'c2', status: 'past_due', past_due_at: '2026-10-06T09:00:00Z' }),
      psub({ id: 'c', location_id: STILLORGAN, un1t_id: 's9', un1t_user_id: 'o', contact_id: 'c9', status: 'past_due', past_due_at: '2026-10-07T09:00:00Z' }),
    ],
    un1t_invoices: [pinv({ id: 'x' })],
    un1t_transactions: [ptx()],
  })

  it('pastDue and paymentsFor filter .eq("location_id", loc) on every table and never read contacts', async () => {
    for (const run of [
      (db) => un1tOnlineReads.pastDue(db, HATCH),
      (db) => un1tOnlineReads.pastDue(db, HATCH, { contactIds: ['c1'] }),
      (db) => un1tOnlineReads.paymentsFor(db, HATCH, ['c1']),
    ]) {
      const { db, log } = makeDb(base())
      const out = await run(db)
      expect(out.success).toBe(true)
      expect(log.length).toBeGreaterThan(0)
      for (const q of log) {
        expect(q.table).not.toBe('contacts')
        expect(q.filters, q.table).toContainEqual(['eq', 'location_id', HATCH])
      }
    }
  })

  it('pastDue returns rows for the studio, and honours contactIds (only those contacts)', async () => {
    const { db, log } = makeDb(base())
    const all = await un1tOnlineReads.pastDue(db, HATCH)
    expect(all.success).toBe(true)
    expect(ids(all.data)).toEqual(['s1', 's2'])
    const some = await un1tOnlineReads.pastDue(db, HATCH, { contactIds: ['c2'] })
    expect(ids(some.data)).toEqual(['s2'])
    const scoped = log.filter((q) => q.filters.some(([k, c]) => k === 'in' && c === 'contact_id'))
    expect(scoped.length).toBeGreaterThan(0)
    expect(scoped.map((q) => q.table).sort()).toEqual(['un1t_invoices', 'un1t_subscriptions'])
  })

  it('pastDue with an empty contactIds list succeeds with no rows and no query; a non-array refuses', async () => {
    const { db, log } = makeDb(base())
    expect(await un1tOnlineReads.pastDue(db, HATCH, { contactIds: [] })).toEqual({ success: true, data: [] })
    expect(log).toHaveLength(0)
    const bad = await un1tOnlineReads.pastDue(db, HATCH, { contactIds: 'c1' })
    expect(bad.success).toBe(false)
    expect(log).toHaveLength(0)
  })

  it('pastDue refuses a missing location without querying', async () => {
    const { db, log } = makeDb(base())
    expect(await un1tOnlineReads.pastDue(db, null)).toMatchObject({ success: false })
    expect(await un1tOnlineReads.paymentsFor(db, undefined, ['c1'])).toMatchObject({ success: false })
    expect(log).toHaveLength(0)
  })

  it('pastDue paginates past 1,000 rows with range + order', async () => {
    const invoices = Array.from({ length: 1100 }, (_, n) => pinv({
      id: `inv-${String(n).padStart(4, '0')}`, un1t_id: `inv-${n}`, un1t_user_id: `u${n}`, contact_id: `c${n}`,
      subscription_id: `s${n}`,
    }))
    const { db, log } = makeDb({ un1t_subscriptions: [psub()], un1t_invoices: invoices })
    const out = await un1tOnlineReads.pastDue(db, HATCH)
    expect(out.success).toBe(true)
    expect(out.data).toHaveLength(1100)
    const pages = log.filter((q) => q.table === 'un1t_invoices' && q.cols !== 'synced_at')
    expect(pages.map((q) => q.range)).toEqual([[0, 999], [1000, 1999]])
    for (const q of pages) expect(q.order).toBe('id')
  })

  it('pastDue chunks a long contactIds list and keeps every chunk scoped', async () => {
    const contactIds = Array.from({ length: 650 }, (_, n) => `c${n}`)
    const { db, log } = makeDb({ un1t_subscriptions: [psub({ contact_id: 'c649', status: 'past_due', past_due_at: '2026-10-05T09:00:00Z' })], un1t_invoices: [] })
    const out = await un1tOnlineReads.pastDue(db, HATCH, { contactIds })
    expect(ids(out.data)).toEqual(['s1'])
    const subPages = log.filter((q) => q.table === 'un1t_subscriptions' && q.cols !== 'synced_at')
    expect(subPages).toHaveLength(3)
    for (const q of subPages) expect(q.filters).toContainEqual(['eq', 'location_id', HATCH])
  })

  it('pastDue ignores a stale past_due subscription row (older than the freshness window)', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [
        psub({ un1t_id: 'live', un1t_user_id: 'ua', contact_id: 'ca' }), // the newest row sets the cutoff
        psub({ un1t_id: 'gone', un1t_user_id: 'ub', contact_id: 'cb', status: 'past_due', past_due_at: '2026-10-01T00:00:00Z', synced_at: '2026-10-17T11:00:00.000Z' }),
      ],
      un1t_invoices: [pinv({ un1t_id: 'live-inv', synced_at: SYNCED })],
    })
    const out = await un1tOnlineReads.pastDue(db, HATCH)
    expect(ids(out.data)).toEqual(['s1']) // the invoice's own subscription id, not the stale 'gone'
    expect(out.data.every((r) => r.un1tUserId !== 'ub')).toBe(true)
  })

  it('pastDue ignores a stale open invoice too', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [psub()],
      un1t_invoices: [pinv({ un1t_id: 'new', status: 'paid' }), pinv({ un1t_id: 'old', synced_at: '2026-10-17T10:00:00.000Z' })],
    })
    expect((await un1tOnlineReads.pastDue(db, HATCH)).data).toEqual([])
  })

  it('pastDue is an empty list when the studio has no subscription or invoice rows', async () => {
    const { db } = makeDb({})
    expect(await un1tOnlineReads.pastDue(db, HATCH)).toEqual({ success: true, data: [] })
  })

  it('paymentsFor returns the documented shape; transactions newest first, capped at limit; refunded flag kept', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [psub({ paused_until: '2026-11-15T00:00:00Z', cancel_at_period_end: true, status: 'past_due', past_due_at: '2026-10-05T09:00:00Z' })],
      un1t_invoices: [
        pinv({ un1t_id: 'i1', status: 'paid', remote_created_at: '2026-09-01T10:00:00Z' }),
        pinv({ un1t_id: 'i2', remote_created_at: '2026-10-01T10:00:00Z' }),
        pinv({ un1t_id: 'i3', status: 'paid', remote_created_at: '2026-08-01T10:00:00Z' }),
      ],
      un1t_transactions: [
        ptx({ un1t_id: 't1', remote_created_at: '2026-08-01T09:00:00Z' }),
        ptx({ un1t_id: 't2', remote_created_at: '2026-10-01T09:00:00Z', refunded: true, type: 'sub_initial' }),
        ptx({ un1t_id: 't3', remote_created_at: '2026-09-01T09:00:00Z' }),
        ptx({ un1t_id: 't4', contact_id: 'c-other', remote_created_at: '2026-10-09T09:00:00Z' }),
      ],
    })
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'], { limit: 2 })
    expect(out.success).toBe(true)
    expect(out.data.subscriptions).toEqual([{
      productTitle: 'Unlimited', status: 'past_due', priceCents: 18900, currency: 'EUR', interval: '1 month',
      periodEnd: '2026-11-01T00:00:00Z', cancelAtPeriodEnd: true, pausedUntil: '2026-11-15T00:00:00Z', pastDueAt: '2026-10-05T09:00:00Z',
    }])
    expect(out.data.transactions).toEqual([
      { at: '2026-10-01T09:00:00Z', productTitle: 'Unlimited', type: 'sub_initial', amountCents: 18900, currency: 'EUR', refunded: true },
      { at: '2026-09-01T09:00:00Z', productTitle: 'Unlimited', type: 'sub_renewal', amountCents: 18900, currency: 'EUR', refunded: false },
    ])
    expect(out.data.invoices.map((i) => i.at)).toEqual(['2026-10-01T10:00:00Z', '2026-09-01T10:00:00Z'])
    expect(out.data.pastDues).toHaveLength(1)
    expect(out.data.pastDues[0]).toMatchObject({ subscriptionId: 's1', since: '2026-10-01T10:00:00Z', amountCents: 18900 })
    // The single-row field is gone: nothing reads it any more.
    expect(out.data).not.toHaveProperty('pastDue')
  })

  it('paymentsFor returns EVERY past-due row, earliest since first: a member with two overdue subscriptions at one studio keeps both', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [
        psub({ id: 'a', un1t_id: 's1', status: 'past_due', past_due_at: '2026-10-05T09:00:00Z' }),
        psub({ id: 'b', un1t_id: 's2', product_title: 'Pack', price_cents: 4000, status: 'past_due', past_due_at: '2026-09-20T09:00:00Z' }),
      ],
      un1t_invoices: [
        pinv({ un1t_id: 'i1', subscription_id: 's1', amount_cents: 18900, remote_created_at: '2026-10-01T10:00:00Z' }),
        pinv({ un1t_id: 'i2', subscription_id: 's2', amount_cents: 4000, remote_created_at: '2026-09-20T10:00:00Z' }),
      ],
    })
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])
    expect(out.success).toBe(true)
    expect(out.data.pastDues.map((p) => [p.subscriptionId, p.amountCents, p.currency])).toEqual([
      ['s2', 4000, 'EUR'],
      ['s1', 18900, 'EUR'],
    ])
  })

  it('paymentsFor upper-cases currency on subscriptions, transactions and invoices; a null currency stays null', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [psub({ currency: 'eur' }), psub({ un1t_id: 's2', currency: null })],
      un1t_invoices: [pinv({ un1t_id: 'i1', status: 'paid', currency: 'eur', remote_created_at: '2026-10-01T10:00:00Z' }), pinv({ un1t_id: 'i2', status: 'paid', currency: null, remote_created_at: '2026-09-01T10:00:00Z' })],
      un1t_transactions: [ptx({ un1t_id: 't1', currency: 'eur', remote_created_at: '2026-10-01T09:00:00Z' }), ptx({ un1t_id: 't2', currency: null, remote_created_at: '2026-09-01T09:00:00Z' })],
    })
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])
    expect(out.success).toBe(true)
    expect(out.data.subscriptions.map((s) => s.currency).sort()).toEqual(['EUR', null])
    expect(out.data.transactions.map((t) => t.currency)).toEqual(['EUR', null])
    expect(out.data.invoices.map((i) => i.currency)).toEqual(['EUR', null])
  })

  it('paymentsFor defaults to 25, and pastDues is empty when nothing is owed', async () => {
    const txs = Array.from({ length: 30 }, (_, n) => ptx({ un1t_id: `t${n}`, remote_created_at: `2026-09-${String(n + 1).padStart(2, '0')}T09:00:00Z` }))
    const { db } = makeDb({ un1t_subscriptions: [psub()], un1t_invoices: [pinv({ status: 'paid' })], un1t_transactions: txs })
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])
    expect(out.data.transactions).toHaveLength(25)
    expect(out.data.transactions[0].at).toBe('2026-09-30T09:00:00Z')
    expect(out.data.pastDues).toEqual([])
  })

  it('paymentsFor drops stale subscription and invoice rows', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [psub(), psub({ un1t_id: 'old', product_title: 'Gone', synced_at: '2026-10-17T10:00:00.000Z' })],
      un1t_invoices: [pinv({ status: 'paid' }), pinv({ un1t_id: 'old-inv', status: 'open', synced_at: '2026-10-17T10:00:00.000Z' })],
    })
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])
    expect(out.data.subscriptions.map((s) => s.productTitle)).toEqual(['Unlimited'])
    expect(out.data.invoices).toHaveLength(1)
    expect(out.data.pastDues).toEqual([])
  })

  it('paymentsFor with no contacts succeeds with empty lists and no query', async () => {
    const { db, log } = makeDb(base())
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, [])
    expect(out).toEqual({ success: true, data: { subscriptions: [], transactions: [], invoices: [], pastDues: [] } })
    expect(log).toHaveLength(0)
  })

  it('paymentsFor invoices carry normalised status and rawStatus; an unknown status logs once with { locationId, status }', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [psub()],
      un1t_invoices: [
        pinv({ un1t_id: 'i1', status: 'Past_Due', remote_created_at: '2026-10-03T10:00:00Z' }),
        pinv({ un1t_id: 'i2', status: 'weird', remote_created_at: '2026-10-02T10:00:00Z' }),
        pinv({ un1t_id: 'i3', status: 'weird', remote_created_at: '2026-10-01T10:00:00Z' }),
        pinv({ un1t_id: 'i4', status: 'paid', amount_cents: 5, remote_created_at: '2026-09-01T10:00:00Z' }),
      ],
    })
    const out = await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])
    expect(out.data.invoices.map((i) => [i.status, i.rawStatus])).toEqual([
      ['open', 'Past_Due'], ['unknown', 'weird'], ['unknown', 'weird'], ['paid', 'paid'],
    ])
    expect(out.data.invoices[0]).toEqual({ at: '2026-10-03T10:00:00Z', status: 'open', rawStatus: 'Past_Due', amountCents: 18900, currency: 'EUR' })
    const warns = logWarn.mock.calls.filter((c) => c[1] === 'unknown invoice status')
    expect(warns).toEqual([['un1t-billing', 'unknown invoice status', { locationId: HATCH, status: 'weird' }]])
  })

  it('pastDue logs an unknown invoice status once per call', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [psub()],
      un1t_invoices: [pinv({ un1t_id: 'i1', status: 'weird' }), pinv({ un1t_id: 'i2', status: 'weird' })],
    })
    await un1tOnlineReads.pastDue(db, HATCH)
    expect(logWarn).toHaveBeenCalledTimes(1)
    await un1tOnlineReads.pastDue(db, HATCH)
    expect(logWarn).toHaveBeenCalledTimes(2)
  })

  it('a failed page returns { success:false, error }, never throws', async () => {
    for (const table of ['un1t_subscriptions', 'un1t_invoices']) {
      const { db } = makeDb(base(), { fail: [table] })
      expect(await un1tOnlineReads.pastDue(db, HATCH)).toEqual({ success: false, error: `${table} boom` })
      expect(await un1tOnlineReads.pastDue(db, HATCH, { contactIds: ['c1'] })).toMatchObject({ success: false })
      expect(await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])).toMatchObject({ success: false })
    }
    const { db } = makeDb(base(), { fail: ['un1t_transactions'] })
    expect(await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'])).toEqual({ success: false, error: 'un1t_transactions boom' })
  })
})

describe('paymentsFor argument hygiene (Task 5 review)', () => {
  it('refuses a non-array contactIds without querying, as pastDue does', async () => {
    for (const bad of ['c1', { 0: 'c1' }, 42, null, undefined]) {
      const { db, log } = makeDb({})
      expect(await un1tOnlineReads.paymentsFor(db, HATCH, bad)).toEqual({ success: false, error: 'contactIds must be an array' })
      expect(log).toHaveLength(0)
    }
  })

  it('clamps limit to 1000 (a larger limit asks the transactions page for at most 1000 rows)', async () => {
    const { db, log } = makeDb({ un1t_subscriptions: [{ location_id: HATCH, un1t_id: 's1', un1t_user_id: 'u1', contact_id: 'c1', status: 'active', synced_at: SYNCED }] })
    await un1tOnlineReads.paymentsFor(db, HATCH, ['c1'], { limit: 5_000_000 })
    const txQuery = log.find((q) => q.table === 'un1t_transactions')
    expect(txQuery.range).toEqual([0, 999])
  })
})

// ---------------------------------------------------------------------------
// HATCHPIPE.2 Task 7 — pipelineInputs and trialEligibility
// ---------------------------------------------------------------------------
describe('pipelineInputs and trialEligibility', () => {
  const OLD = '2026-10-17T10:00:00.000Z' // 110 min before the newest pull: stale
  const client = (over = {}) => ({
    id: over.un1t_user_id ?? 'u1', location_id: HATCH, un1t_user_id: 'u1', contact_id: 'c1', credit_balance: 0,
    credit_unlimited: false, last_attended_at: null, remote_created_at: '2026-01-05T10:00:00Z', synced_at: SYNCED, ...over,
  })
  const csub = (over = {}) => ({ id: over.un1t_id ?? 's1', location_id: HATCH, un1t_id: 's1', un1t_user_id: 'u1', contact_id: 'c1', status: 'active', paused_at: null, synced_at: SYNCED, ...over })
  const ctx = (over = {}) => ({
    id: over.un1t_id ?? 'x1', location_id: HATCH, un1t_id: 'x1', un1t_user_id: 'u1', contact_id: 'c1', product_id: 'trial', product_type: 'pack',
    type: 'one_time', amount_cents: 0, refunded: false, remote_created_at: '2026-10-01T09:00:00Z', ...over,
  })
  const contact = (over = {}) => ({ id: 'c1', name: 'Test One', email: 'one@example.test', location_id: HATCH, pipeline_dismissed_at: null, last_lead_source_at: null, created_at: '2026-01-04T10:00:00Z', ...over })
  const prod = (over = {}) => ({ id: over.un1t_id, location_id: HATCH, un1t_id: 'trial', type: 'one_time', price_cents: 0, credits_per_period: 3, title: 'Trial', ...over })

  const world = (over = {}) => ({
    un1t_clients: [client(), client({ un1t_user_id: 'u2', contact_id: 'c2' }), client({ un1t_user_id: 'u3', contact_id: null }),
      client({ location_id: STILLORGAN, un1t_user_id: 'o1', contact_id: 'c9' })],
    un1t_subscriptions: [csub({ un1t_user_id: 'u2', contact_id: 'c2', un1t_id: 's2' })],
    un1t_transactions: [ctx()],
    un1t_products: [prod(), prod({ un1t_id: 'pack5', type: 'one_time', price_cents: 6000, credits_per_period: 5 }), prod({ location_id: STILLORGAN, un1t_id: 'other' }),
      // HATCH39 — the €39 14-day trial, sold as a pack
      prod({ un1t_id: 'paid39', type: 'one_time', price_cents: 3900, credits_per_period: -1, title: 'The UN1T Trial', expire_credits_in_days: '14' })],
    un1t_events: [{ id: 'e1', location_id: HATCH, un1t_id: 'e1', starts_at: '2026-10-10T18:00:00Z' }],
    un1t_bookings: [{ id: 'b1', location_id: HATCH, un1t_id: 'b1', un1t_user_id: 'u1', contact_id: 'c1', event_id: 'e1', status: 'attended', source: 'direct', credit_charged: true, external_member_ref: null, remote_created_at: '2026-10-09T10:00:00Z' }],
    contact_studios: [{ id: 'cs1', location_id: HATCH, contact_id: 'c1', membership_plan: 'Monthly', membership_status: 'ended', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: '2026-09-01T00:00:00Z' }],
    contacts: [contact(), contact({ id: 'c2', name: 'Test Two', email: 'two@example.test' }), contact({ id: 'c9', location_id: STILLORGAN })],
    ...over,
  })

  describe('pipelineInputs', () => {
    it('population is fresh un1t_clients with a contact; unlinked counts null contact_id', async () => {
      const { db } = makeDb(world({
        un1t_clients: [...world().un1t_clients, client({ un1t_user_id: 'stale', contact_id: 'c2', synced_at: OLD })],
      }))
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.success).toBe(true)
      expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c1', 'c2'])
      expect([...out.data.snapshots.keys()].sort()).toEqual(['c1', 'c2'])
      expect(out.data.unlinked).toBe(1)
      expect(out.data.contacts.find((c) => c.id === 'c1')).toEqual({ id: 'c1', name: 'Test One', email: 'one@example.test', location_id: HATCH })
    })

    it('shapes each client from its own rows (bookings get starts_at from the event, history from transactions)', async () => {
      const { db } = makeDb(world())
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      const one = out.data.snapshots.get('c1')
      expect(one.glofox_membership_status).toBe('lead')
      expect(one.recent_bookings).toEqual([{ attended: true, status: 'ATTENDED', time_start: Math.floor(Date.parse('2026-10-10T18:00:00Z') / 1000) }])
      expect(one.last_attended_at).toBe('2026-10-10T18:00:00Z')
      expect(out.data.snapshots.get('c2').glofox_membership_status).toBe('member')
      expect(out.data.snapshots.get('c2').recent_bookings).toEqual([])
    })

    it('PROMOCREDITS.1 — a granted promo credit beside an old paid pack is not a paid credit; another studio\'s, a failed or an expired claim is not read as one', async () => {
      const claim = (over = {}) => ({
        id: 'pc1', location_id: HATCH, platform: 'un1t_online', status: 'granted', un1t_user_id: 'u1', contact_id: 'c1',
        credits: 4, created_at: '2026-10-16T08:00:00Z', expires_at: '2026-10-25T08:00:00Z', ...over,
      })
      const w = (claims) => world({
        un1t_clients: [client({ credit_balance: 1 })],
        un1t_subscriptions: [], contact_studios: [],
        un1t_transactions: [ctx({ un1t_id: 'p1', product_id: 'pack5', amount_cents: 6000, remote_created_at: '2026-09-01T09:00:00Z' })],
        un1t_bookings: [],
        corp_promo_claims: claims,
      })
      const status = async (claims) => (await un1tOnlineReads.pipelineInputs(makeDb(w(claims)).db, HATCH, { now: NOW.getTime() }))
        .data.snapshots.get('c1').glofox_membership_status
      expect(await status([])).toBe('credit_member')
      expect(await status([claim()])).not.toBe('credit_member')
      // filed by the contact when the claim carries no un1t user
      expect(await status([claim({ un1t_user_id: null })])).not.toBe('credit_member')
      expect(await status([claim({ location_id: STILLORGAN })])).toBe('credit_member')
      expect(await status([claim({ status: 'failed' })])).toBe('credit_member')
      expect(await status([claim({ platform: 'glofox' })])).toBe('credit_member')
      expect(await status([claim({ expires_at: '2026-10-16T09:00:00Z' })])).toBe('credit_member')
    })

    it('PROMOCREDITS.1 — a failed promo claims read fails the pass (the board is never placed on a missing input)', async () => {
      const { db } = makeDb(world(), { fail: ['corp_promo_claims'] })
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.success).toBe(false)
    })

    it('a booking with no un1t_user_id is filed under the client its contact_id names', async () => {
      const w = world()
      w.un1t_bookings = [{ ...w.un1t_bookings[0], un1t_user_id: null, contact_id: 'c1' }]
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('c1').recent_bookings).toHaveLength(1)
      expect(out.data.snapshots.get('c2').recent_bookings).toHaveLength(0)
    })

    it('every un1t table filtered by location_id; contacts read by id (linked) or by location_id (HATCH39 form-only), seven named columns, no Glofox column', async () => {
      const { db, log } = makeDb(world())
      await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      const tables = new Set(log.map((q) => q.table))
      // FRESHCLOCK.1 — and the sync's own run log, for the clients clock.
      expect([...tables].sort()).toEqual(['contact_pipeline_dismissals', 'contact_studios', 'contacts', 'corp_promo_claims', 'un1t_bookings', 'un1t_clients', 'un1t_events', 'un1t_products', 'un1t_subscriptions', 'un1t_sync_runs', 'un1t_transactions', 'un1t_write_events'])
      for (const q of log.filter((x) => x.table !== 'contacts')) {
        expect(q.filters, q.table).toContainEqual(['eq', 'location_id', HATCH])
      }
      const contactQueries = log.filter((q) => q.table === 'contacts')
      expect(contactQueries.length).toBeGreaterThan(1)
      for (const q of contactQueries) {
        expect(q.cols).toBe('id, name, email, location_id, pipeline_dismissed_at, last_lead_source_at, created_at')
        expect(q.cols).not.toMatch(/glofox/)
        const shape = q.filters.map((f) => [f[0], f[1]])
        expect(shape.length === 1 && (shape[0][0] === 'in' && shape[0][1] === 'id' || shape[0][0] === 'eq' && shape[0][1] === 'location_id')).toBe(true)
      }
      expect(contactQueries.some((q) => q.filters.some((f) => f[0] === 'eq' && f[1] === 'location_id' && f[2] === HATCH))).toBe(true)
      // the facts read: the relationship rows at the studio, the fact columns (no source filter: the columns carry only what the un1t sync wrote)
      expect(log.some((q) => q.table === 'contact_studios' && /membership_status/.test(q.cols || ''))).toBe(true)
      expect(log.some((q) => q.table === 'contact_memberships')).toBe(false)
    })

    it('a dual-studio contact (contacts.location_id = Stillorgan) is in the population; their Stillorgan dismissal is not lent', async () => {
      const w = world({
        un1t_clients: [client({ contact_id: 'cd' })],
        un1t_subscriptions: [], un1t_transactions: [], un1t_bookings: [], contact_studios: [],
        contacts: [contact({ id: 'cd', location_id: STILLORGAN, pipeline_dismissed_at: '2026-10-01T00:00:00Z', last_lead_source_at: '2026-10-02T00:00:00Z' })],
      })
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.contacts).toEqual([{ id: 'cd', name: 'Test One', email: 'one@example.test', location_id: STILLORGAN }])
      const s = out.data.snapshots.get('cd')
      expect(s.pipeline_dismissed_at).toBeNull()
      expect(s.last_lead_source_at).toBeNull()
    })

    // HATCHCOLD.2 — Cold pressed on THIS board for a contact whose home is elsewhere.
    it('a dual-studio contact Cold at this studio (mig 777 row) is dismissed here; another studio\'s row is not', async () => {
      const w = world({
        un1t_clients: [client({ contact_id: 'cd' })],
        un1t_subscriptions: [], un1t_transactions: [], un1t_bookings: [], contact_studios: [],
        contacts: [contact({ id: 'cd', location_id: STILLORGAN, pipeline_dismissed_at: null })],
        contact_pipeline_dismissals: [
          { contact_id: 'cd', location_id: HATCH, dismissed_at: '2026-10-26T13:05:00Z' },
          { contact_id: 'cd', location_id: 'loc-other', dismissed_at: '2026-10-20T00:00:00Z' },
        ],
      })
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('cd').pipeline_dismissed_at).toBe('2026-10-26T13:05:00Z')
    })

    it('a home contact keeps its contacts-column Cold and ignores a stray studio row', async () => {
      const w = world({
        un1t_clients: [client({ contact_id: 'ch' })],
        un1t_subscriptions: [], un1t_transactions: [], un1t_bookings: [], contact_studios: [],
        contacts: [contact({ id: 'ch', location_id: HATCH, pipeline_dismissed_at: '2026-10-01T00:00:00Z' })],
        contact_pipeline_dismissals: [{ contact_id: 'ch', location_id: HATCH, dismissed_at: '2026-10-26T00:00:00Z' }],
      })
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('ch').pipeline_dismissed_at).toBe('2026-10-01T00:00:00Z')
    })

    it('a stale subscription row does not make a member', async () => {
      const w = world()
      w.un1t_subscriptions = [csub({ un1t_user_id: 'u2', contact_id: 'c2', un1t_id: 's2' }), csub({ un1t_id: 'old', synced_at: OLD })]
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('c1').glofox_membership_status).not.toBe('member')
      expect(out.data.snapshots.get('c2').glofox_membership_status).toBe('member')
    })

    it('two fresh clients linked to one contact are ONE person: rows unioned, credits summed, earliest sign-up', async () => {
      const w = world({
        un1t_clients: [
          client({ un1t_user_id: 'a1', contact_id: 'c1', credit_balance: 2, remote_created_at: '2026-03-01T00:00:00Z', last_attended_at: '2026-09-01T00:00:00Z' }),
          client({ un1t_user_id: 'a2', contact_id: 'c1', credit_balance: 3, remote_created_at: '2026-05-01T00:00:00Z', last_attended_at: '2026-10-01T00:00:00Z' }),
        ],
        un1t_subscriptions: [csub({ un1t_user_id: 'a2', contact_id: null, un1t_id: 's2' })],
        un1t_transactions: [ctx({ un1t_user_id: 'a1', un1t_id: 'x1', product_id: 'pack5', amount_cents: 6000, product_type: 'pack' })],
        un1t_bookings: [
          { id: 'b1', location_id: HATCH, un1t_id: 'b1', un1t_user_id: 'a1', contact_id: null, event_id: 'e1', status: 'attended', source: 'direct', credit_charged: false, external_member_ref: null, remote_created_at: '2026-10-09T10:00:00Z' },
          { id: 'b2', location_id: HATCH, un1t_id: 'b2', un1t_user_id: 'a2', contact_id: null, event_id: 'e1', status: 'booked', source: 'direct', credit_charged: false, external_member_ref: null, remote_created_at: '2026-10-09T11:00:00Z' },
        ],
        contact_studios: [], contacts: [contact()],
      })
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.contacts).toHaveLength(1)
      expect(out.data.snapshots.size).toBe(1)
      const s = out.data.snapshots.get('c1')
      expect(s.glofox_membership_status).toBe('member') // a2's subscription
      expect(s.pack_customer_at).toBe('2026-10-01T09:00:00Z') // a1's pack
      expect(s.recent_bookings).toHaveLength(2) // both accounts' bookings
      expect(s.last_attended_at).toBe('2026-10-10T18:00:00Z') // the attended booking's class (after both client stamps)
      expect(s.trial_credits_remaining).toBe(5) // 2 + 3, paid pack present
      expect(s.joined_at).toBe('2026-03-01T00:00:00Z')
    })

    it('a linked client whose contacts row cannot be read is counted and logged once, ids never named', async () => {
      const w = world({
        un1t_clients: [client(), client({ un1t_user_id: 'g1', contact_id: 'gone' }), client({ un1t_user_id: 'g2', contact_id: 'gone2' })],
      })
      const { db } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      // HATCH39 — c2 has no client row AND no public-form touch: not a form-only lead either.
      expect(out.data.contacts.map((c) => c.id)).toEqual(['c1'])
      expect(out.data.form_only).toBe(0)
      expect(out.data.skipped_no_contact).toBe(2)
      expect(logWarn.mock.calls.filter((c) => c[1] === 'client contact missing')).toEqual([['un1t-pipeline', 'client contact missing', { locationId: HATCH, count: 2 }]])
      // nothing missing → no log, count 0
      vi.clearAllMocks()
      const ok = await un1tOnlineReads.pipelineInputs(makeDb(world()).db, HATCH, { now: NOW.getTime() })
      expect(ok.data.skipped_no_contact).toBe(0)
      expect(logWarn).not.toHaveBeenCalled()
    })

    it('a studio with no client rows is an empty answer', async () => {
      const { db } = makeDb({})
      // HATCH39 — an empty studio (no contacts either) is an empty answer with form_only 0.
      // OPENCARD.1 — and card_only 0 (nobody answered only because they hold a card), nobody in account_gone or card_waiting.
      expect(await un1tOnlineReads.pipelineInputs(db, HATCH)).toEqual({ success: true, data: { contacts: [], snapshots: new Map(), evidence: new Map(), unlinked: 0, skipped_no_contact: 0, form_only: 0, card_only: 0, account_gone: new Set(), card_waiting: new Set() } })
    })

    it('refuses a missing location without querying', async () => {
      const { db, log } = makeDb(world())
      expect(await un1tOnlineReads.pipelineInputs(db, null)).toEqual({ success: false, error: 'No location' })
      expect(log).toHaveLength(0)
    })

    it('any failed read → { success:false }', async () => {
      for (const table of ['un1t_clients', 'un1t_subscriptions', 'un1t_transactions', 'un1t_products', 'un1t_bookings', 'un1t_events', 'contact_studios', 'contacts']) {
        const { db } = makeDb(world(), { fail: [table] })
        expect(await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() }), table).toEqual({ success: false, error: `${table} boom` })
      }
    })

    it('paginates past 1,000 bookings with range + order', async () => {
      const w = world()
      w.un1t_bookings = Array.from({ length: 1200 }, (_, i) => ({
        id: `b${String(i).padStart(5, '0')}`, location_id: HATCH, un1t_id: `b${i}`, un1t_user_id: 'u1', contact_id: 'c1',
        event_id: 'e1', status: 'booked', source: 'direct', credit_charged: false, external_member_ref: null, remote_created_at: '2026-10-09T10:00:00Z',
      }))
      const { db, log } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.success).toBe(true)
      const pages = log.filter((q) => q.table === 'un1t_bookings')
      expect(pages.map((q) => q.range)).toEqual([[0, 999], [1000, 1999]])
      for (const q of pages) expect(q.order).toBe('id')
      // the shaper saw all of them: only the ten newest are kept, so assert via the cap
      expect(out.data.snapshots.get('c1').recent_bookings).toHaveLength(10)
    })

    // HATCHPIPE.5 — the board's real dates.
    it('returns date evidence per contact: client creation, every attended start, the member subscription start', async () => {
      const w = world()
      w.un1t_subscriptions = [csub({ un1t_user_id: 'u2', contact_id: 'c2', un1t_id: 's2', remote_created_at: '2026-09-02T08:00:00Z' })]
      w.un1t_events = [...w.un1t_events, { id: 'e0', location_id: HATCH, un1t_id: 'e0', starts_at: '2026-10-03T18:00:00Z' }]
      w.un1t_bookings = [...w.un1t_bookings, { ...w.un1t_bookings[0], id: 'b0', un1t_id: 'b0', event_id: 'e0' }]
      const { db, log } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.evidence).toBeInstanceOf(Map)
      expect([...out.data.evidence.keys()].sort()).toEqual(['c1', 'c2'])
      const one = out.data.evidence.get('c1')
      expect(one.client_created_at).toBe('2026-01-05T10:00:00Z')
      expect(one.attended_starts).toEqual(['2026-10-03T18:00:00Z', '2026-10-10T18:00:00Z'])
      expect(out.data.evidence.get('c2').member_since).toBe('2026-09-02T08:00:00Z')
      const subCols = log.filter((q) => q.table === 'un1t_subscriptions').map((q) => q.cols)
      expect(subCols.some((c) => c.split(', ').includes('remote_created_at'))).toBe(true)
    })

    // TRIALDONE.2 — the trial's expiry and each class's end time.
    it('reads the trial product\'s expire_credits_in_days and each event\'s ends_at: trial_expires_at and attended_ends', async () => {
      const w = world({
        un1t_products: [prod({ expire_credits_in_days: '7' })],
        un1t_transactions: [ctx({ remote_created_at: '2026-10-01T09:00:00Z' })],
        un1t_events: [
          { id: 'e1', location_id: HATCH, un1t_id: 'e1', starts_at: '2026-10-10T18:00:00Z', ends_at: '2026-10-10T18:45:00Z' },
          { id: 'e0', location_id: HATCH, un1t_id: 'e0', starts_at: '2026-10-03T18:00:00Z', ends_at: null },
        ],
      })
      w.un1t_bookings = [...w.un1t_bookings, { ...w.un1t_bookings[0], id: 'b0', un1t_id: 'b0', event_id: 'e0' }]
      const { db, log } = makeDb(w)
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('c1').trial_expires_at).toBe('2026-10-08T09:00:00.000Z')
      expect(out.data.evidence.get('c1').trial_expires_at).toBe('2026-10-08T09:00:00.000Z')
      expect(out.data.evidence.get('c1').attended_ends).toEqual(['2026-10-03T18:00:00Z', '2026-10-10T18:45:00Z'])
      expect(out.data.snapshots.get('c2').trial_expires_at).toBeNull()
      const cols = (t) => log.find((q) => q.table === t).cols.split(', ')
      expect(cols('un1t_products')).toContain('expire_credits_in_days:raw->>expire_credits_in_days')
      expect(cols('un1t_events')).toContain('ends_at')
    })

    it('counts only done ledger rows as a trial (a sent, unknown or refused row is not on the board)', async () => {
      // 3 credits on the account: with the trial known, they are trial credits (status 'trial')
      const base = {
        un1t_transactions: [], contact_studios: [], un1t_bookings: [],
        un1t_clients: [client({ credit_balance: 3 }), client({ un1t_user_id: 'u2', contact_id: 'c2' })],
      }
      const trialOf = (stage) => ledger({ un1t_user_id: 'u1', stage, method: 'free_checkout' })
      for (const stage of ['sent', 'unknown', 'refused']) {
        const { db } = makeDb(world({ ...base, un1t_write_events: [trialOf(stage)] }))
        const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
        expect(out.data.snapshots.get('c1').glofox_membership_status, stage).toBe('lead')
      }
      const { db, log } = makeDb(world({ ...base, un1t_write_events: [trialOf('done')] }))
      const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
      const one = out.data.snapshots.get('c1')
      expect(one.glofox_membership_status).toBe('trial')
      expect(one.joined_at).toBe('2026-10-16T09:00:00Z')
      // only the person who took it, and the read asks for done rows only
      expect(out.data.snapshots.get('c2').glofox_membership_status).toBe('member')
      const q = log.find((x) => x.table === 'un1t_write_events')
      expect(q.filters).toContainEqual(['in', 'stage', ['done']])
      expect(q.filters).toContainEqual(['eq', 'location_id', HATCH])
    })

    it('a done ledger trial reaches the person through ANY of their linked accounts', async () => {
      const w = world({
        un1t_clients: [client({ un1t_user_id: 'a1', contact_id: 'c1', credit_balance: 1 }), client({ un1t_user_id: 'a2', contact_id: 'c1', credit_balance: 2 })],
        un1t_subscriptions: [], un1t_transactions: [], un1t_bookings: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'a2', stage: 'done', method: 'charge' })],
      })
      const out = await un1tOnlineReads.pipelineInputs(makeDb(w).db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('c1').glofox_membership_status).toBe('trial')
    })

    it("a done ledger trial keyed by contact_id (the account not yet mirrored into un1t_clients) is the contact's trial; a sent one is not", async () => {
      const w = (stage) => world({
        un1t_clients: [client({ credit_balance: 3 })],
        un1t_subscriptions: [], un1t_transactions: [], un1t_bookings: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'brand-new-account', contact_id: 'c1', stage })],
      })
      const done = await un1tOnlineReads.pipelineInputs(makeDb(w('done')).db, HATCH, { now: NOW.getTime() })
      expect(done.data.snapshots.get('c1').glofox_membership_status).toBe('trial')
      const sent = await un1tOnlineReads.pipelineInputs(makeDb(w('sent')).db, HATCH, { now: NOW.getTime() })
      expect(sent.data.snapshots.get('c1').glofox_membership_status).toBe('lead')
    })

    it('a done ledger row reaching a person by both user id and contact id is counted once', async () => {
      const w = world({
        un1t_clients: [client({ credit_balance: 3 })],
        un1t_subscriptions: [], un1t_transactions: [], un1t_bookings: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'u1', contact_id: 'c1', stage: 'done' })],
      })
      const out = await un1tOnlineReads.pipelineInputs(makeDb(w).db, HATCH, { now: NOW.getTime() })
      expect(out.data.snapshots.get('c1').glofox_membership_status).toBe('trial')
    })

    it('a failed ledger read fails the run: { success:false }, never a board built without the ledger', async () => {
      const { db } = makeDb(world(), { fail: ['un1t_write_events'] })
      expect(await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() }))
        .toEqual({ success: false, error: 'un1t_write_events boom' })
    })

    it('a studio with no linked client reads no ledger rows', async () => {
      const { db, log } = makeDb({})
      await un1tOnlineReads.pipelineInputs(db, HATCH)
      expect(log.some((q) => q.table === 'un1t_write_events')).toBe(false)
    })
  })

  describe('trialEligibility', () => {
    it('UN1TWRITE.10: a user-id-only call reads the transactions and memberships of the account\'s contact too', async () => {
      const w = world({ un1t_transactions: [], un1t_subscriptions: [], contact_studios: [], un1t_write_events: [] })
      const { db, log } = makeDb(w)
      await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })
      const byContact = log.filter((q) => q.filters.some(([k, c]) => k === 'in' && c === 'contact_id'))
      expect(byContact.map((q) => q.table).sort()).toEqual(expect.arrayContaining(['contact_studios', 'un1t_subscriptions', 'un1t_transactions']))
      for (const q of byContact) expect(q.filters).toContainEqual(['in', 'contact_id', ['c1']])
    })

    it('a new person is eligible', async () => {
      const { db } = makeDb(world())
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'nobody', contactId: 'nobody' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
    })

    it('reads the person\'s transactions, subscriptions and the studio\'s FULL products map; a trial product keyed by id → trial_used', async () => {
      const { db, log } = makeDb(world())
      const out = await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })
      // UN1TWRITE.10: the account's contact (c1) is this person too, so its
      // membership rows count (they used to be read only for a contactId call).
      expect(out).toEqual({ success: true, data: { eligible: false, reasons: ['trial_used', 'membership_history'], regrant: false } })
      for (const q of log) expect(q.filters, q.table).toContainEqual(['eq', 'location_id', HATCH])
      const tx = log.find((q) => q.table === 'un1t_transactions')
      const subs = log.find((q) => q.table === 'un1t_subscriptions')
      expect(tx.filters).toContainEqual(['in', 'un1t_user_id', ['u1']])
      expect(subs.filters).toContainEqual(['in', 'un1t_user_id', ['u1']])
      // the products read is the whole studio's, not narrowed to this person's transactions
      expect(log.find((q) => q.table === 'un1t_products').filters).toEqual([['eq', 'location_id', HATCH]])
      expect(log.find((q) => q.table === 'contact_studios').filters).toContainEqual(['in', 'contact_id', ['c1']])
    })

    it('a €0 transaction whose product is not in the studio\'s products counts as a trial taken', async () => {
      const w = world({ un1t_transactions: [ctx({ product_id: 'deleted-upstream' })], contact_studios: [] })
      const { db } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })).toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
    })

    it('history older than the freshness window still counts (stale subscription row → membership_history)', async () => {
      const w = world({ un1t_transactions: [], un1t_subscriptions: [csub({ un1t_id: 'old', status: 'canceled', synced_at: OLD }), csub({ un1t_user_id: 'u2', contact_id: 'c2', un1t_id: 's2' })] })
      const { db } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })).toEqual({ success: true, data: { eligible: false, reasons: ['membership_history'], regrant: false } })
    })

    it('with a contactId: the membership facts on the relationship rows at THIS studio, any status (ORGCONTACTS.7)', async () => {
      const w = world({
        un1t_transactions: [], un1t_subscriptions: [],
        contact_studios: [
          { id: 'cs1', location_id: HATCH, contact_id: 'c1', membership_plan: 'Founding', membership_status: 'active', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: null },
          { id: 'cs2', location_id: STILLORGAN, contact_id: 'c2', membership_plan: 'Monthly', membership_status: 'ended', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: '2026-09-01T00:00:00Z' },
          { id: 'cs3', location_id: HATCH, contact_id: 'c2', membership_plan: null, membership_status: null, membership_since: null, membership_ended_at: null },
        ],
      })
      const { db, log } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c1' })).toEqual({ success: true, data: { eligible: false, reasons: ['membership_history'], regrant: false } })
      // Stillorgan's row and a relationship with no membership recorded are not this studio's un1t.online history
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c2' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
      const q = log.find((x) => x.table === 'contact_studios')
      expect(q.filters).toContainEqual(['in', 'membership_status', ['active', 'ended']])
      expect(q.filters).toContainEqual(['eq', 'location_id', HATCH])
    })

    it('a contact-only call finds the trial through the contact\'s un1t accounts (contact-only → trial_used)', async () => {
      const { db, log } = makeDb(world({ contact_studios: [], un1t_subscriptions: [] }))
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c1' })).toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
      const clientsQ = log.find((q) => q.table === 'un1t_clients')
      expect(clientsQ.filters).toEqual([['eq', 'location_id', HATCH], ['in', 'contact_id', ['c1']]])
    })

    it('a trial row with a null un1t_user_id but a matching contact_id denies', async () => {
      const w = world({
        un1t_clients: [], un1t_subscriptions: [], contact_studios: [],
        un1t_transactions: [ctx({ un1t_user_id: null, contact_id: 'c1' })],
      })
      const { db } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c1' })).toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
      // and another contact's userless row does not
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c2' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
    })

    it('a contact with two accounts, the trial on the second → not eligible; a subscription on the second → membership_history', async () => {
      const w = world({
        un1t_clients: [client({ un1t_user_id: 'a1', contact_id: 'c1' }), client({ un1t_user_id: 'a2', contact_id: 'c1' }), client({ un1t_user_id: 'z', contact_id: 'c2' })],
        un1t_transactions: [ctx({ un1t_user_id: 'a2', contact_id: null })],
        un1t_subscriptions: [csub({ un1t_user_id: 'a2', contact_id: null, status: 'canceled' })],
        contact_studios: [],
      })
      const { db } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c1' })).toEqual({ success: true, data: { eligible: false, reasons: ['trial_used', 'membership_history'], regrant: false } })
      // passing the first account too unions the sets
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'a1', contactId: 'c1' })).toMatchObject({ data: { eligible: false } })
      // another person is untouched
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c2' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
    })

    it('a row found by both user id and contact id is counted once', async () => {
      const w = world({ un1t_subscriptions: [], contact_studios: [], un1t_transactions: [ctx(), ctx({ un1t_id: 'x2', product_id: 'pack5', amount_cents: 6000, product_type: 'pack' })] })
      const { db } = makeDb(w)
      expect((await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1', contactId: 'c1' })).data.reasons).toEqual(['trial_used', 'paid_pack'])
    })

    it('a failed read → { success:false }, never eligible', async () => {
      for (const [table, ids] of [
        ['un1t_transactions', { un1tUserId: 'u1' }], ['un1t_subscriptions', { un1tUserId: 'u1' }],
        ['un1t_products', { un1tUserId: 'u1' }], ['contact_studios', { contactId: 'c1' }],
        ['un1t_clients', { contactId: 'c1' }], ['un1t_transactions', { contactId: 'c1' }], ['un1t_subscriptions', { contactId: 'c1' }],
        // TRIALREGRANT.1: the re-grant's bookings read fails the whole read too.
        ['un1t_bookings', { un1tUserId: 'u1' }], ['un1t_bookings', { contactId: 'c1' }],
      ]) {
        const { db } = makeDb(world(), { fail: [table] })
        const out = await un1tOnlineReads.trialEligibility(db, HATCH, ids)
        expect(out, table).toEqual({ success: false, error: `${table} boom` })
        expect(out.data).toBeUndefined()
      }
    })

    it('neither id → { success:false } with no query', async () => {
      const { db, log } = makeDb(world())
      expect(await un1tOnlineReads.trialEligibility(db, HATCH)).toMatchObject({ success: false })
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, {})).toMatchObject({ success: false })
      expect(await un1tOnlineReads.trialEligibility(db, null, { un1tUserId: 'u1' })).toMatchObject({ success: false })
      expect(log).toHaveLength(0)
    })

    it('counts a sent or unknown ledger row as trial_used (a trial in flight or in doubt is used)', async () => {
      for (const stage of ['sent', 'unknown', 'done']) {
        for (const method of ['charge', 'free_checkout']) {
          const w = world({ un1t_transactions: [], un1t_subscriptions: [], contact_studios: [], un1t_write_events: [ledger({ un1t_user_id: 'u1', stage, method })] })
          const out = await un1tOnlineReads.trialEligibility(makeDb(w).db, HATCH, { un1tUserId: 'u1' })
          expect(out, `${stage} ${method}`).toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
        }
      }
    })

    it('a refused ledger row, another op, another person and another studio do not deny', async () => {
      const w = world({
        un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
        un1t_write_events: [
          ledger({ un1t_user_id: 'u1', stage: 'refused' }),
          ledger({ un1t_user_id: 'u1', op: 'book', method: null, target: 'event-1', stage: 'done' }),
          ledger({ un1t_user_id: 'someone-else', stage: 'done' }),
          ledger({ un1t_user_id: 'u1', stage: 'done', location_id: STILLORGAN }),
        ],
      })
      expect(await un1tOnlineReads.trialEligibility(makeDb(w).db, HATCH, { un1tUserId: 'u1' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
    })

    it('finds the ledger trial through the contact\'s other un1t account', async () => {
      const w = world({
        un1t_clients: [client({ un1t_user_id: 'a1', contact_id: 'c1' }), client({ un1t_user_id: 'a2', contact_id: 'c1' })],
        un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'a2', stage: 'unknown' })],
      })
      const { db, log } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'a1', contactId: 'c1' }))
        .toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
      expect(log.find((q) => q.table === 'un1t_write_events').filters).toContainEqual(['in', 'un1t_user_id', ['a1', 'a2']])
    })

    it('a CRM-created account not yet mirrored into un1t_clients: a ledger trial keyed by contact_id denies a contactId-only call', async () => {
      for (const stage of ['done', 'sent', 'unknown']) {
        const w = world({
          un1t_clients: [], un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
          un1t_write_events: [ledger({ un1t_user_id: 'brand-new-account', contact_id: 'c1', stage })],
        })
        const { db, log } = makeDb(w)
        expect(await un1tOnlineReads.trialEligibility(db, HATCH, { contactId: 'c1' }), stage)
          .toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
        const q = log.filter((x) => x.table === 'un1t_write_events').map((x) => x.filters.find((f) => f[1] === 'contact_id'))
        expect(q).toContainEqual(['in', 'contact_id', ['c1']])
      }
      // another contact's unmirrored account does not deny
      const other = world({
        un1t_clients: [], un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'brand-new-account', contact_id: 'c2', stage: 'done' })],
      })
      expect(await un1tOnlineReads.trialEligibility(makeDb(other).db, HATCH, { contactId: 'c1' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
    })

    it("a un1tUserId-only call also finds a ledger trial keyed by that account's contact (a second, unmirrored account)", async () => {
      const w = world({
        un1t_clients: [client({ un1t_user_id: 'a1', contact_id: 'c1' })],
        un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'brand-new-account', contact_id: 'c1', stage: 'done' })],
      })
      expect(await un1tOnlineReads.trialEligibility(makeDb(w).db, HATCH, { un1tUserId: 'a1' }))
        .toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
    })

    it("a un1tUserId-only call widens to the person's sibling accounts: a trial row on a2 with a NULL contact_id still denies a1", async () => {
      const siblings = [client({ un1t_user_id: 'a1', contact_id: 'c1' }), client({ un1t_user_id: 'a2', contact_id: 'c1' })]
      for (const stage of ['done', 'sent', 'unknown']) {
        const w = world({
          un1t_clients: siblings, un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
          un1t_write_events: [ledger({ un1t_user_id: 'a2', contact_id: null, stage })],
        })
        expect(await un1tOnlineReads.trialEligibility(makeDb(w).db, HATCH, { un1tUserId: 'a1' }), stage)
          .toEqual({ success: true, data: { eligible: false, reasons: ['trial_used'], regrant: false } })
      }
    })

    it("a un1tUserId-only call reads the sibling account's transactions and subscriptions too", async () => {
      const siblings = [client({ un1t_user_id: 'a1', contact_id: 'c1' }), client({ un1t_user_id: 'a2', contact_id: 'c1' })]
      const w = world({
        un1t_clients: siblings, contact_studios: [], un1t_write_events: [],
        un1t_transactions: [ctx({ un1t_user_id: 'a2', contact_id: null })],
        un1t_subscriptions: [csub({ un1t_user_id: 'a2', contact_id: null, status: 'canceled' })],
      })
      const { db, log } = makeDb(w)
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'a1' }))
        .toEqual({ success: true, data: { eligible: false, reasons: ['trial_used', 'membership_history'], regrant: false } })
      expect(log.find((q) => q.table === 'un1t_write_events').filters).toContainEqual(['in', 'un1t_user_id', ['a1', 'a2']])
    })

    it("a un1tUserId-only call does not widen to another person's accounts", async () => {
      const w = world({
        un1t_clients: [client({ un1t_user_id: 'a1', contact_id: 'c1' }), client({ un1t_user_id: 'z', contact_id: 'c2' })],
        un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'z', stage: 'done' })],
      })
      expect(await un1tOnlineReads.trialEligibility(makeDb(w).db, HATCH, { un1tUserId: 'a1' })).toEqual({ success: true, data: { eligible: true, reasons: [], regrant: false } })
    })

    it("a failed read of the account's own un1t_clients row (for its contact) → { success:false }, never eligible", async () => {
      const { db } = makeDb(world(), { fail: ['un1t_clients'] })
      expect(await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })).toEqual({ success: false, error: 'un1t_clients boom' })
    })

    it('a row found by both user id and contact id is one trial (de-duplicated by ledger row)', async () => {
      const w = world({
        un1t_clients: [client({ un1t_user_id: 'a1', contact_id: 'c1' })],
        un1t_transactions: [], un1t_subscriptions: [], contact_studios: [],
        un1t_write_events: [ledger({ un1t_user_id: 'a1', contact_id: 'c1', stage: 'done' })],
      })
      const { db } = makeDb(w)
      const out = await listLedgerTrials(db, HATCH, { un1tUserIds: ['a1'], contactIds: ['c1'] })
      expect(out.byUser.get('a1')).toHaveLength(1)
      expect(out.byContact.get('c1')).toHaveLength(1)
      expect(out.byContact.get('c1')[0]).toBe(out.byUser.get('a1')[0])
    })

    it('a failed ledger read → { success:false }, never eligible (it does not read as "no trial")', async () => {
      for (const ids of [{ un1tUserId: 'u1' }, { contactId: 'c1' }, { un1tUserId: 'u1', contactId: 'c1' }]) {
        const { db } = makeDb(world(), { fail: ['un1t_write_events'] })
        const out = await un1tOnlineReads.trialEligibility(db, HATCH, ids)
        expect(out).toEqual({ success: false, error: 'un1t_write_events boom' })
        expect(out.data).toBeUndefined()
      }
    })

    it('reads the ledger with the same studio and person scope as the other tables', async () => {
      const { db, log } = makeDb(world())
      await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })
      const q = log.find((x) => x.table === 'un1t_write_events')
      expect(q.filters).toContainEqual(['eq', 'location_id', HATCH])
      expect(q.filters).toContainEqual(['eq', 'op', 'trial'])
      expect(q.filters).toContainEqual(['in', 'stage', ['done', 'sent', 'unknown']])
    })
  })
})

// ---------------------------------------------------------------------------
// TRIALREGRANT.1 — trialEligibility's `regrant`: claimed the trial, never used
// it, holds no credits, and no re-grant yet (Richard, 20 Oct 2026).
// ---------------------------------------------------------------------------
describe('trialEligibility regrant (TRIALREGRANT.1)', () => {
  const R_LOC = HATCH
  const cl = (over = {}) => ({ id: over.un1t_user_id ?? 'r1', location_id: R_LOC, un1t_user_id: 'r1', contact_id: 'rc', credit_balance: 0, credit_unlimited: false, synced_at: SYNCED, ...over })
  const trialTx = (over = {}) => ({ id: 'rx1', location_id: R_LOC, un1t_id: 'rx1', un1t_user_id: 'r1', contact_id: 'rc', product_id: 'trial', product_type: 'pack', type: 'one_time', amount_cents: 0, refunded: false, remote_created_at: '2026-10-09T09:00:00Z', ...over })
  const bk = (over = {}) => ({ id: over.un1t_id ?? 'rb1', location_id: R_LOC, un1t_id: 'rb1', un1t_user_id: 'r1', contact_id: 'rc', event_id: 'e1', status: 'cancelled', ...over })
  const regrantRow = (over = {}) => ledger({ op: 'trial_regrant', method: null, target: null, un1t_user_id: 'r1', contact_id: 'rc', stage: 'done', ...over })
  // The 20 Oct case's shape: the trial bought 9 Oct, no bookings, credits 0.
  const claimed = (over = {}) => ({
    un1t_clients: [cl()],
    un1t_subscriptions: [],
    un1t_transactions: [trialTx()],
    un1t_products: [{ id: 'p1', location_id: R_LOC, un1t_id: 'trial', type: 'one_time', price_cents: 0, credits_per_period: 3, title: 'The UN1T Trial' }, { id: 'p2', location_id: R_LOC, un1t_id: 'pack5', type: 'one_time', price_cents: 6000, credits_per_period: 5, title: 'Pack' }],
    un1t_bookings: [],
    contact_studios: [],
    un1t_write_events: [],
    ...over,
  })
  const elig = async (w, ids = { un1tUserId: 'r1', contactId: 'rc' }) => (await un1tOnlineReads.trialEligibility(makeDb(w).db, R_LOC, ids)).data

  it('claimed, never used, no credits, no re-grant yet → regrant true (eligible and reasons unchanged)', async () => {
    expect(await elig(claimed())).toEqual({ eligible: false, reasons: ['trial_used'], regrant: true })
    expect(await elig(claimed(), { un1tUserId: 'r1' })).toEqual({ eligible: false, reasons: ['trial_used'], regrant: true })
    expect(await elig(claimed(), { contactId: 'rc' })).toEqual({ eligible: false, reasons: ['trial_used'], regrant: true })
  })

  it('a cancelled booking is not a use; a booked one (an upcoming class holds a credit) is', async () => {
    expect((await elig(claimed({ un1t_bookings: [bk({ status: 'cancelled' }), bk({ un1t_id: 'rb2', status: 'cancelled' })] }))).regrant).toBe(true)
    expect((await elig(claimed({ un1t_bookings: [bk({ status: 'cancelled' }), bk({ un1t_id: 'rb2', status: 'booked' })] }))).regrant).toBe(false)
  })

  it('an attended, no-show or booked booking on any of their accounts or contacts → no regrant', async () => {
    for (const status of ['attended', 'ATTENDED', 'no_show', 'NO_SHOW', 'booked']) {
      expect((await elig(claimed({ un1t_bookings: [bk({ status })] }))).regrant, status).toBe(false)
    }
    // On a sibling account of the same contact, and on a row keyed only by the contact.
    const sibling = claimed({ un1t_clients: [cl(), cl({ un1t_user_id: 'r2' })], un1t_bookings: [bk({ un1t_user_id: 'r2', status: 'attended' })] })
    expect((await elig(sibling, { un1tUserId: 'r1' })).regrant).toBe(false)
    const byContact = claimed({ un1t_bookings: [bk({ un1t_user_id: null, status: 'no_show' })] })
    expect((await elig(byContact)).regrant).toBe(false)
    // Another studio's attended booking does not count.
    const elsewhere = claimed({ un1t_bookings: [bk({ location_id: STILLORGAN, status: 'attended' })] })
    expect((await elig(elsewhere)).regrant).toBe(true)
  })

  it('a re-grant already on the ledger (done, sent or unknown; by user or by contact) → no regrant; a refused one does not count', async () => {
    for (const stage of ['done', 'sent', 'unknown']) {
      expect((await elig(claimed({ un1t_write_events: [regrantRow({ stage })] }))).regrant, stage).toBe(false)
      expect((await elig(claimed({ un1t_write_events: [regrantRow({ stage, un1t_user_id: 'r-other-account' })] }))).regrant, `${stage} by contact`).toBe(false)
    }
    expect((await elig(claimed({ un1t_write_events: [regrantRow({ stage: 'refused' })] }))).regrant).toBe(true)
    expect((await elig(claimed({ un1t_write_events: [regrantRow({ location_id: STILLORGAN })] }))).regrant).toBe(true)
  })

  it('credits in the mirror (a balance or unlimited) → no regrant; an unknown balance does not block', async () => {
    expect((await elig(claimed({ un1t_clients: [cl({ credit_balance: 2 })] }))).regrant).toBe(false)
    expect((await elig(claimed({ un1t_clients: [cl({ credit_unlimited: true })] }))).regrant).toBe(false)
    expect((await elig(claimed({ un1t_clients: [cl({ credit_balance: null, credit_unlimited: null })] }))).regrant).toBe(true)
  })

  it('membership_history or paid_pack beside trial_used → no regrant; an eligible person → regrant false', async () => {
    expect(await elig(claimed({ contact_studios: [{ id: 'cs1', location_id: R_LOC, contact_id: 'rc', membership_plan: 'Monthly', membership_status: 'ended', membership_since: '2026-01-01T00:00:00Z', membership_ended_at: '2026-09-01T00:00:00Z' }] })))
      .toEqual({ eligible: false, reasons: ['trial_used', 'membership_history'], regrant: false })
    expect(await elig(claimed({ un1t_transactions: [trialTx(), trialTx({ un1t_id: 'rx2', product_id: 'pack5', amount_cents: 6000 })] })))
      .toEqual({ eligible: false, reasons: ['trial_used', 'paid_pack'], regrant: false })
    expect(await elig(claimed({ un1t_transactions: [] }))).toEqual({ eligible: true, reasons: [], regrant: false })
  })

  it('reads the re-grant rows and bookings scoped to the studio and the person', async () => {
    const { db, log } = makeDb(claimed())
    await un1tOnlineReads.trialEligibility(db, R_LOC, { un1tUserId: 'r1' })
    const regrants = log.filter((q) => q.table === 'un1t_write_events' && q.filters.some(([k, c, v]) => k === 'eq' && c === 'op' && v === 'trial_regrant'))
    expect(regrants.length).toBeGreaterThan(0)
    for (const q of regrants) {
      expect(q.filters).toContainEqual(['eq', 'location_id', R_LOC])
      expect(q.filters).toContainEqual(['in', 'stage', ['done', 'sent', 'unknown']])
    }
    for (const q of log.filter((x) => x.table === 'un1t_bookings')) expect(q.filters).toContainEqual(['eq', 'location_id', R_LOC])
  })

  it('a failed re-grant ledger read → { success:false }', async () => {
    const { db } = makeDb(claimed(), { fail: ['un1t_write_events'] })
    expect(await un1tOnlineReads.trialEligibility(db, R_LOC, { un1tUserId: 'r1' })).toEqual({ success: false, error: 'un1t_write_events boom' })
  })
})

// ---------------------------------------------------------------------------
// UN1TWRITE.9 — listLedgerTrials: the ledger's trial rows into A's ledgerTrials seam.
// ---------------------------------------------------------------------------
function ledger(over = {}) {
  return {
    id: `w-${Math.random().toString(36).slice(2)}`, location_id: HATCH, op: 'trial', un1t_user_id: 'u1', contact_id: null, target: 'trial',
    stage: 'done', method: 'charge', created_at: '2026-10-16T09:00:00Z', ...over,
  }
}

describe('listLedgerTrials', () => {
  it('reads only op trial rows in done, sent or unknown, paged past 1,000', async () => {
    const rows = [
      ...Array.from({ length: 1100 }, (_, i) => ledger({
        id: `w-${String(i).padStart(5, '0')}`, un1t_user_id: `user-${i}`, stage: ['done', 'sent', 'unknown'][i % 3],
        method: i % 2 ? 'charge' : 'free_checkout', created_at: `2026-10-01T00:${String(i % 60).padStart(2, '0')}:00Z`,
      })),
      ledger({ id: 'w-refused', un1t_user_id: 'refused-user', stage: 'refused' }),
      ledger({ id: 'w-book', un1t_user_id: 'book-user', op: 'book', method: null, target: 'event-1' }),
      ledger({ id: 'w-other', un1t_user_id: 'other-studio-user', location_id: STILLORGAN }),
    ]
    const { db, log } = makeDb({ un1t_write_events: rows })
    const out = await listLedgerTrials(db, HATCH)
    expect(out.ok).toBe(true)
    expect(out.byUser.size).toBe(1100)
    expect(out.byUser.has('refused-user')).toBe(false)
    expect(out.byUser.has('book-user')).toBe(false)
    expect(out.byUser.has('other-studio-user')).toBe(false)

    const pages = log.filter((q) => q.table === 'un1t_write_events')
    expect(pages.map((q) => q.range)).toEqual([[0, 999], [1000, 1999]])
    for (const q of pages) {
      expect(q.cols).toBe('id, un1t_user_id, contact_id, target, stage, created_at')
      expect(q.orders[0]).toBe('created_at')
      expect(q.filters).toContainEqual(['eq', 'location_id', HATCH])
      expect(q.filters).toContainEqual(['eq', 'op', 'trial'])
      expect(q.filters).toContainEqual(['in', 'stage', ['done', 'sent', 'unknown']])
    }
  })

  it('pages with a unique tie-break after created_at, so equal timestamps never double-count or skip', async () => {
    const { db, log } = makeDb({ un1t_write_events: [ledger()] })
    await listLedgerTrials(db, HATCH)
    expect(log[0].orders).toEqual(['created_at', 'id'])
  })

  it('shapes each row as { at, product_id, stage } keyed by un1t user; both methods; a person with two rows keeps both', async () => {
    const { db } = makeDb({
      un1t_write_events: [
        ledger({ un1t_user_id: 'u1', target: 'trial', stage: 'unknown', method: 'charge', created_at: '2026-10-10T08:00:00Z' }),
        ledger({ un1t_user_id: 'u1', target: 'trial', stage: 'done', method: 'free_checkout', created_at: '2026-10-11T08:00:00Z' }),
        ledger({ un1t_user_id: 'u2', target: 'trial-b', stage: 'sent', method: 'charge', created_at: '2026-10-12T08:00:00Z' }),
      ],
    })
    const out = await listLedgerTrials(db, HATCH)
    expect(out.byUser.get('u1')).toEqual([
      { at: '2026-10-10T08:00:00Z', product_id: 'trial', stage: 'unknown' },
      { at: '2026-10-11T08:00:00Z', product_id: 'trial', stage: 'done' },
    ])
    expect(out.byUser.get('u2')).toEqual([{ at: '2026-10-12T08:00:00Z', product_id: 'trial-b', stage: 'sent' }])
  })

  it('stages narrows the read (the board asks for done only)', async () => {
    const { db, log } = makeDb({
      un1t_write_events: [ledger({ un1t_user_id: 'u1', stage: 'done' }), ledger({ un1t_user_id: 'u2', stage: 'sent' })],
    })
    const out = await listLedgerTrials(db, HATCH, { stages: ['done'] })
    expect([...out.byUser.keys()]).toEqual(['u1'])
    expect(log[0].filters).toContainEqual(['in', 'stage', ['done']])
  })

  it('un1tUserIds narrows to those people, de-duplicated, in .in() chunks of at most 150', async () => {
    const ids = Array.from({ length: 320 }, (_, i) => `user-${i}`)
    const { db, log } = makeDb({ un1t_write_events: [ledger({ un1t_user_id: 'user-300' }), ledger({ un1t_user_id: 'not-asked' })] })
    const out = await listLedgerTrials(db, HATCH, { un1tUserIds: [...ids, ...ids.slice(0, 10), null, ''] })
    expect(out.ok).toBe(true)
    expect([...out.byUser.keys()]).toEqual(['user-300'])
    const chunks = log.filter((q) => q.table === 'un1t_write_events').map((q) => q.filters.find((f) => f[0] === 'in' && f[1] === 'un1t_user_id')[2])
    expect(chunks.map((c) => c.length)).toEqual([150, 150, 20])
    expect(chunks.flat()).toEqual(ids)
  })

  it('contactIds are read too: chunked at 150, de-duplicated, byContact keyed by contact; a row with both keys is one object in both maps', async () => {
    const ids = Array.from({ length: 160 }, (_, i) => `contact-${i}`)
    const { db, log } = makeDb({ un1t_write_events: [
      ledger({ un1t_user_id: 'new-1', contact_id: 'contact-155' }),
      ledger({ un1t_user_id: 'u1', contact_id: 'contact-1' }),
      ledger({ un1t_user_id: 'u9', contact_id: 'not-asked' }),
    ] })
    const out = await listLedgerTrials(db, HATCH, { un1tUserIds: ['u1'], contactIds: [...ids, ids[0], null] })
    expect(out.ok).toBe(true)
    expect([...out.byContact.keys()].sort()).toEqual(['contact-1', 'contact-155'])
    expect([...out.byUser.keys()].sort()).toEqual(['new-1', 'u1'])
    expect(out.byUser.get('u1')[0]).toBe(out.byContact.get('contact-1')[0])
    const chunks = log.map((q) => q.filters.find((f) => f[0] === 'in' && f[1] === 'contact_id')?.[2]).filter(Boolean)
    expect(chunks.map((c) => c.length)).toEqual([150, 10])
  })

  it('contactIds alone narrows to those contacts; an empty contactIds with no user ids is an empty answer; a non-array is refused', async () => {
    const { db, log } = makeDb({ un1t_write_events: [ledger({ contact_id: 'c1' })] })
    expect((await listLedgerTrials(db, HATCH, { contactIds: [] })).byUser.size).toBe(0)
    expect(log).toHaveLength(0)
    expect(await listLedgerTrials(db, HATCH, { contactIds: 'c1' })).toMatchObject({ ok: false })
    expect([...(await listLedgerTrials(db, HATCH, { contactIds: ['c1'] })).byContact.keys()]).toEqual(['c1'])
  })

  it('an empty un1tUserIds list is an empty answer with no query; a non-array is refused, never widened to the studio', async () => {
    const { db, log } = makeDb({ un1t_write_events: [ledger()] })
    const empty = await listLedgerTrials(db, HATCH, { un1tUserIds: [] })
    expect(empty.ok).toBe(true)
    expect(empty.byUser.size).toBe(0)
    expect(await listLedgerTrials(db, HATCH, { un1tUserIds: 'u1' })).toMatchObject({ ok: false })
    expect(log).toHaveLength(0)
  })

  it('refuses a missing location without querying', async () => {
    const { db, log } = makeDb({ un1t_write_events: [ledger()] })
    expect(await listLedgerTrials(db, null)).toMatchObject({ ok: false })
    expect(log).toHaveLength(0)
  })

  it('a failed page is { ok:false, error }, never an empty map and never a throw', async () => {
    const { db } = makeDb({ un1t_write_events: [ledger()] }, { fail: ['un1t_write_events'] })
    const out = await listLedgerTrials(db, HATCH)
    expect(out).toEqual({ ok: false, error: 'un1t_write_events boom' })
    expect(out.byUser).toBeUndefined()
  })
})

// PIPEEXCL.1 — the studio's active members, for other studios' boards.
describe('activeMemberContactIds', () => {
  const STALE = '2026-10-17T11:00:00.000Z' // a row the latest pull no longer returned
  const subRow = (over) => ({ id: `s-${over.un1t_user_id}`, location_id: HATCH, status: 'active', contact_id: null, synced_at: SYNCED, ...over })
  const clientRow = (over) => ({ id: `cl-${over.un1t_user_id}`, location_id: HATCH, synced_at: SYNCED, ...over })

  it('a fresh active or past-due subscription here is an active member, named by its user\'s contact (else its own contact_id)', async () => {
    const { db } = makeDb({
      un1t_subscriptions: [
        subRow({ un1t_user_id: 'u-active' }),
        subRow({ un1t_user_id: 'u-pastdue', status: 'past_due' }),
        subRow({ un1t_user_id: 'u-own', contact_id: 'c-own' }),
        subRow({ un1t_user_id: 'u-trialing', status: 'trialing' }),
        subRow({ un1t_user_id: 'u-cancelled', status: 'canceled' }),
        subRow({ un1t_user_id: 'u-paused', status: 'paused' }),
        subRow({ un1t_user_id: 'u-stale', synced_at: STALE }),
        subRow({ un1t_user_id: 'u-unlinked' }),
        subRow({ un1t_user_id: 'u-other', location_id: STILLORGAN }),
      ],
      un1t_clients: [
        clientRow({ un1t_user_id: 'u-active', contact_id: 'c-active' }),
        clientRow({ un1t_user_id: 'u-pastdue', contact_id: 'c-pastdue' }),
        clientRow({ un1t_user_id: 'u-trialing', contact_id: 'c-trialing' }),
        clientRow({ un1t_user_id: 'u-cancelled', contact_id: 'c-cancelled' }),
        clientRow({ un1t_user_id: 'u-paused', contact_id: 'c-paused' }),
        clientRow({ un1t_user_id: 'u-stale', contact_id: 'c-stale' }),
        clientRow({ un1t_user_id: 'u-unlinked', contact_id: null }),
        clientRow({ un1t_user_id: 'u-other', contact_id: 'c-other', location_id: STILLORGAN }),
      ],
    })
    const out = await un1tOnlineReads.activeMemberContactIds(db, HATCH)
    expect(out.success).toBe(true)
    expect(out.data.contactIds.sort()).toEqual(['c-active', 'c-own', 'c-pastdue'])
  })

  it('a studio with no subscription rows has no active members', async () => {
    const { db } = makeDb({ un1t_subscriptions: [], un1t_clients: [] })
    expect(await un1tOnlineReads.activeMemberContactIds(db, HATCH)).toEqual({ success: true, data: { contactIds: [] } })
  })

  it('a failed read is success:false, never an empty list', async () => {
    for (const table of ['un1t_subscriptions', 'un1t_clients']) {
      const { db } = makeDb({ un1t_subscriptions: [subRow({ un1t_user_id: 'u' })], un1t_clients: [clientRow({ un1t_user_id: 'u', contact_id: 'c' })] }, { fail: [table] })
      const out = await un1tOnlineReads.activeMemberContactIds(db, HATCH)
      expect(out.success).toBe(false)
      expect(out.error).toMatch(/boom/)
    }
  })
})


// ---------------------------------------------------------------------------
// HATCH39 — the €39 paid trial on the un1t path, and form-only enquiries.
// ---------------------------------------------------------------------------
describe('HATCH39 — pipelineInputs: paid-trial products and form-only contacts', () => {
  const client = (over = {}) => ({
    id: over.un1t_user_id ?? 'u1', location_id: HATCH, un1t_user_id: 'u1', contact_id: 'c1', credit_balance: 0,
    credit_unlimited: false, last_attended_at: null, remote_created_at: '2026-01-05T10:00:00Z', synced_at: SYNCED, ...over,
  })
  const ctx = (over = {}) => ({
    id: over.un1t_id ?? 'x1', location_id: HATCH, un1t_id: 'x1', un1t_user_id: 'u1', contact_id: 'c1', product_id: 'paid39', product_type: 'pack',
    type: 'one_time', amount_cents: 3900, refunded: false, remote_created_at: '2026-10-16T09:00:00Z', ...over,
  })
  const contact = (over = {}) => ({ id: 'c1', name: 'Buyer', email: 'buyer@example.test', location_id: HATCH, pipeline_dismissed_at: null, last_lead_source_at: null, created_at: '2026-01-04T10:00:00Z', ...over })
  const prod = (over = {}) => ({ id: over.un1t_id, location_id: HATCH, un1t_id: 'trial', type: 'one_time', price_cents: 0, credits_per_period: 3, title: 'Trial', ...over })
  const world = (over = {}) => ({
    un1t_clients: [client({ credit_unlimited: true })],
    un1t_subscriptions: [], un1t_transactions: [ctx()],
    un1t_products: [prod(), prod({ un1t_id: 'paid39', price_cents: 3900, credits_per_period: -1, title: 'The UN1T Trial', expire_credits_in_days: '14' })],
    un1t_events: [], un1t_bookings: [], contact_studios: [],
    contacts: [
      contact(),
      // form-only Hatch enquiry (no client row), fresh
      contact({ id: 'c-form', name: 'Form', email: 'form@example.test', created_at: '2026-10-17T09:00:00Z', last_lead_source_at: '2026-10-17T09:00:00Z' }),
      // form-only but another studio's contact: not Hatch's enquiry
      contact({ id: 'c-still', location_id: STILLORGAN, created_at: '2026-10-17T09:00:00Z' }),
    ],
    ...over,
  })
  beforeEach(() => { vi.mocked(paidTrialProductIdsFor).mockReset(); vi.mocked(paidTrialProductIdsFor).mockResolvedValue(new Set(['paid39'])) })

  it('resolves the studio\'s paid-trial products once and the €39 buyer is a claim, not a pack', async () => {
    const { db } = makeDb(world())
    const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
    expect(out.success).toBe(true)
    expect(paidTrialProductIdsFor).toHaveBeenCalledTimes(1)
    expect(paidTrialProductIdsFor).toHaveBeenCalledWith(db, HATCH)
    const s = out.data.snapshots.get('c1')
    expect(s.pack_customer_at).toBeNull()
    expect(s.glofox_membership_status).toBe('lead')
    expect(s.paid_trial_at).toBe('2026-10-16T09:00:00Z')
    expect(Date.parse(s.paid_trial_expires_at)).toBe(Date.parse('2026-10-16T09:00:00Z') + 14 * 86_400_000)
  })
  it('a Hatch-home contact with no account is in the population as a form-only lead, dated at the enquiry; another studio\'s is not', async () => {
    const { db } = makeDb(world())
    const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-form', 'c1'])
    expect(out.data.form_only).toBe(1)
    const s = out.data.snapshots.get('c-form')
    expect(s).toMatchObject({ glofox_membership_status: 'lead', joined_at: '2026-10-17T09:00:00Z', recent_bookings: [], paid_trial_at: null })
    expect(out.data.evidence.get('c-form')).toMatchObject({ client_created_at: '2026-10-17T09:00:00Z', attended_starts: [] })
    expect(out.data.snapshots.has('c-still')).toBe(false)
  })
  it('a form-only contact whose client row appears is no longer form-only (the full snapshot wins)', async () => {
    const w = world()
    w.un1t_clients.push(client({ un1t_user_id: 'u-form', contact_id: 'c-form' }))
    const { db } = makeDb(w)
    const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
    expect(out.data.form_only).toBe(0)
    expect(out.data.snapshots.get('c-form').joined_at).toBe('2026-01-05T10:00:00Z')
  })
  it('a failed paid-trial product read fails the pass', async () => {
    vi.mocked(paidTrialProductIdsFor).mockRejectedValue(new Error('settings boom'))
    const out = await un1tOnlineReads.pipelineInputs(makeDb(world()).db, HATCH, { now: NOW.getTime() })
    expect(out.success).toBe(false)
    expect(out.error).toMatch(/settings boom/)
  })
  it('trialEligibility: the €39 buyer is ineligible with reason paid_trial, never paid_pack', async () => {
    const { db } = makeDb(world({ un1t_write_events: [] }))
    const out = await un1tOnlineReads.trialEligibility(db, HATCH, { un1tUserId: 'u1' })
    expect(out).toEqual({ success: true, data: { eligible: false, reasons: ['paid_trial'], regrant: false } })
  })
  it('membershipCounts: a client holding only the €39 trial is not a class pack', async () => {
    const w = world()
    w.un1t_clients = [client({ credit_balance: 3, credit_unlimited: false })]
    const { db } = makeDb(w)
    const counts = await un1tOnlineReads.membershipCounts(db, HATCH)
    expect(counts.class_packs).toBe(0)
  })
})


// HATCH39 security review — a form-only lead needs positive evidence of an
// enquiry (a public-form touch, last_lead_source_at); "no account" alone is not
// one. 45 of Hatch's 68 account-less Waitlist cards were race signups.
describe('HATCH39 — form-only requires a public-form touch', () => {
  const contact = (over = {}) => ({ id: 'c1', name: 'Buyer', email: 'b@example.test', location_id: HATCH, pipeline_dismissed_at: null, last_lead_source_at: null, created_at: '2026-10-17T09:00:00Z', ...over })
  it('a Hatch contact with no account and no touch (a race signup) is NOT in the population; one with a touch is', async () => {
    const { db } = makeDb({
      un1t_clients: [], un1t_subscriptions: [], un1t_transactions: [], un1t_products: [], un1t_events: [], un1t_bookings: [], contact_studios: [],
      contacts: [contact({ id: 'c-race', source: 'race_signup' }), contact({ id: 'c-form', last_lead_source_at: '2026-10-17T09:00:00Z' })],
    })
    const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
    expect(out.data.contacts.map((c) => c.id)).toEqual(['c-form'])
    expect(out.data.form_only).toBe(1)
  })
})

// ---------------------------------------------------------------------------
// OPENCARD.1 — the holders of open cards. The board pass hands pipelineInputs
// every contact holding an open card on a running board (`cardHolders`:
// contact id → when their newest card was opened). A holder who is on neither
// of the two lists above joins the people it answers, so the pass places the
// card instead of skipping it for ever.
// ---------------------------------------------------------------------------
describe('OPENCARD.1 — pipelineInputs: card holders on neither list', () => {
  const GONE = '2026-09-01T10:00:00.000Z' // a row no pull has returned since: gone from un1t.online
  const OPENED = '2026-10-14T09:00:00.000Z' // the card was opened three days ago
  const SIGNED_UP = '2026-03-01T10:00:00.000Z'
  const client = (over = {}) => ({
    id: over.un1t_user_id ?? 'u1', location_id: HATCH, un1t_user_id: 'u1', contact_id: 'c1', credit_balance: 0,
    credit_unlimited: false, last_attended_at: null, remote_created_at: '2026-01-05T10:00:00Z', synced_at: SYNCED, ...over,
  })
  const goneClient = (over = {}) => client({ un1t_user_id: 'u-gone', contact_id: 'c-gone', remote_created_at: SIGNED_UP, synced_at: GONE, ...over })
  const contact = (over = {}) => ({ id: 'c1', name: 'Robin', email: 'robin@example.test', location_id: HATCH, pipeline_dismissed_at: null, last_lead_source_at: null, created_at: '2025-06-01T10:00:00Z', ...over })
  const world = (over = {}) => ({
    un1t_clients: [client()],
    un1t_subscriptions: [], un1t_transactions: [], un1t_products: [], un1t_events: [], un1t_bookings: [], contact_studios: [],
    un1t_sync_runs: RUNS,
    contacts: [
      contact(),
      // filed at the sister studio (which has its own Cold press and touch on the row), no account here
      contact({ id: 'c-away', name: 'Casey', email: 'casey@example.test', location_id: STILLORGAN, pipeline_dismissed_at: '2026-10-01T00:00:00Z', last_lead_source_at: '2026-10-16T00:00:00Z' }),
      // this studio's own contact with no account and no public-form touch (a race signup)
      contact({ id: 'c-race', name: 'Morgan', email: 'morgan@example.test' }),
      // an account here that un1t.online no longer returns
      contact({ id: 'c-gone', name: 'Jamie', email: 'jamie@example.test' }),
    ],
    ...over,
  })
  const HERE_COLD = { contact_id: 'c-away', location_id: HATCH, dismissed_at: '2026-10-15T08:00:00Z' }
  // The sync's own run log. A completed pull stamps every row it returned with its start, so
  // "missing from the pulls for a day" is read off the completed runs, never off a clock.
  const DAY_AGO_PULL = '2026-10-16T11:35:00.000Z' // the newest completed pull that is a day older than the latest (SYNCED)
  const okRun = (at, over = {}) => ({ id: `run-${at}`, location_id: HATCH, status: 'ok', started_at: at, ...over })
  const RUNS = [okRun('2026-10-15T11:35:00.000Z'), okRun('2026-10-16T11:20:00.000Z'), okRun(DAY_AGO_PULL), okRun(SYNCED)]
  const inputs = (db, cardHolders) => un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime(), cardHolders })
  beforeEach(() => { vi.mocked(paidTrialProductIdsFor).mockReset(); vi.mocked(paidTrialProductIdsFor).mockResolvedValue(new Set(['paid39'])) })

  it('without cardHolders nobody on neither list is added: every other caller gets the answer it had', async () => {
    const { db } = makeDb(world({ un1t_clients: [client(), goneClient()] }))
    const out = await un1tOnlineReads.pipelineInputs(db, HATCH, { now: NOW.getTime() })
    expect(out.data.contacts.map((c) => c.id)).toEqual(['c1'])
    expect(out.data.card_only).toBe(0)
  })

  it('a card holder with no account here joins as an enquiry dated from the card, whichever studio files the contact', async () => {
    const { db } = makeDb(world({ contact_pipeline_dismissals: [HERE_COLD] }))
    const out = await inputs(db, new Map([['c-away', OPENED], ['c-race', OPENED]]))
    expect(out.success).toBe(true)
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-away', 'c-race', 'c1'])
    expect(out.data.contacts.find((c) => c.id === 'c-away')).toEqual({ id: 'c-away', name: 'Casey', email: 'casey@example.test', location_id: STILLORGAN })
    expect(out.data.card_only).toBe(2)
    expect(out.data.form_only).toBe(0)
    const away = out.data.snapshots.get('c-away')
    expect(away).toMatchObject({ glofox_membership_status: 'lead', joined_at: OPENED, recent_bookings: [], last_attended_at: null })
    // Cold is THIS studio's own press, never the home studio's; the home studio's touch is not lent.
    expect(away.pipeline_dismissed_at).toBe('2026-10-15T08:00:00Z')
    expect(away.last_lead_source_at).toBeNull()
    expect(out.data.snapshots.get('c-race')).toMatchObject({ glofox_membership_status: 'lead', joined_at: OPENED, pipeline_dismissed_at: null })
    expect(out.data.evidence.get('c-away')).toMatchObject({ client_created_at: OPENED, attended_starts: [], dismissed_at: '2026-10-15T08:00:00Z' })
  })

  it('a form-only enquiry stays one: its card does not re-date it', async () => {
    const w = world()
    w.contacts.push(contact({ id: 'c-form', name: 'Alex', email: 'alex@example.test', created_at: '2026-10-10T09:00:00Z', last_lead_source_at: '2026-10-10T09:00:00Z' }))
    const out = await inputs(makeDb(w).db, new Map([['c-form', OPENED]]))
    expect(out.data.form_only).toBe(1)
    expect(out.data.card_only).toBe(0)
    expect(out.data.snapshots.get('c-form').joined_at).toBe('2026-10-10T09:00:00Z')
  })

  it('a card holder whose account un1t.online no longer returns is shaped from the last rows it gave', async () => {
    const w = world({
      un1t_clients: [client(), goneClient({ last_attended_at: '2026-08-10T18:00:00Z' })],
      un1t_events: [{ id: 'e1', location_id: HATCH, un1t_id: 'e1', starts_at: '2026-08-10T18:00:00Z', ends_at: '2026-08-10T19:00:00Z' }],
      // found by its un1t user: the row carries no contact_id
      un1t_bookings: [{ id: 'b1', location_id: HATCH, un1t_id: 'b1', un1t_user_id: 'u-gone', contact_id: null, event_id: 'e1', status: 'attended', source: 'direct', credit_charged: true, external_member_ref: null, remote_created_at: '2026-08-09T10:00:00Z' }],
      un1t_subscriptions: [
        // went with the account: the latest pull did not return it, so it makes no member
        { id: 's-gone', location_id: HATCH, un1t_id: 's-gone', un1t_user_id: 'u-gone', contact_id: 'c-gone', status: 'active', paused_at: null, synced_at: GONE },
        { id: 's-live', location_id: HATCH, un1t_id: 's-live', un1t_user_id: 'u-someone', contact_id: null, status: 'active', paused_at: null, synced_at: SYNCED },
      ],
      contact_studios: [{ id: 'cs1', location_id: HATCH, contact_id: 'c-gone', membership_plan: 'Monthly', membership_status: 'ended', membership_since: SIGNED_UP, membership_ended_at: '2026-08-20T00:00:00Z' }],
    })
    const out = await inputs(makeDb(w).db, new Map([['c-gone', OPENED]]))
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-gone', 'c1'])
    expect(out.data.card_only).toBe(1)
    expect(out.data.skipped_no_contact).toBe(0)
    const s = out.data.snapshots.get('c-gone')
    expect(s.glofox_membership_status).toBe('ex_member')
    expect(s.joined_at).toBe(SIGNED_UP) // the account's own sign-up, never the card's date
    expect(s.last_attended_at).toBe('2026-08-10T18:00:00Z')
    expect(s.recent_bookings).toHaveLength(1)
    expect(out.data.evidence.get('c-gone')).toMatchObject({ client_created_at: SIGNED_UP })
  })

  it('a gone account with no card stays out; someone with a live account is shaped from the live one alone, card or no card', async () => {
    const w = world({
      un1t_clients: [
        client(),
        // c1's older account, gone from un1t.online: left out of c1's snapshot as it is today
        client({ un1t_user_id: 'u1-old', contact_id: 'c1', remote_created_at: '2025-01-01T00:00:00Z', synced_at: GONE }),
        goneClient(),
      ],
    })
    const out = await inputs(makeDb(w).db, new Map([['c1', OPENED]]))
    expect(out.data.contacts.map((c) => c.id)).toEqual(['c1'])
    expect(out.data.card_only).toBe(0)
    expect(out.data.snapshots.get('c1').joined_at).toBe('2026-01-05T10:00:00Z')
  })

  it('a studio with no live linked account still answers its card holders, gone account and no account alike', async () => {
    const w = world({
      // the one live account is linked to nobody, so no one is on the first list
      un1t_clients: [client({ un1t_user_id: 'u-nolink', contact_id: null }), goneClient()],
      contact_pipeline_dismissals: [HERE_COLD],
    })
    const out = await inputs(makeDb(w).db, new Map([['c-away', OPENED], ['c-gone', OPENED]]))
    expect(out.success).toBe(true)
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-away', 'c-gone'])
    expect(out.data).toMatchObject({ card_only: 2, form_only: 0, unlinked: 1, skipped_no_contact: 0 })
    expect(out.data.snapshots.get('c-away').pipeline_dismissed_at).toBe('2026-10-15T08:00:00Z')
    expect(out.data.snapshots.get('c-gone').joined_at).toBe(SIGNED_UP)
  })

  it('with no client row anywhere, a no-account card holder costs reads of contacts and of the studio\'s Cold rows, and none of the un1t tables', async () => {
    const { db, log } = makeDb({ contacts: world().contacts, contact_pipeline_dismissals: [HERE_COLD] })
    const out = await inputs(db, new Map([['c-away', OPENED]]))
    expect(out.data.contacts.map((c) => c.id)).toEqual(['c-away'])
    expect(out.data.snapshots.get('c-away')).toMatchObject({ joined_at: OPENED, pipeline_dismissed_at: '2026-10-15T08:00:00Z' })
    expect([...new Set(log.map((q) => q.table))].sort()).toEqual(['contact_pipeline_dismissals', 'contacts', 'un1t_clients'])
    // and with no card holder to answer, exactly the reads it made before
    const plain = makeDb({ contacts: world().contacts, contact_pipeline_dismissals: [HERE_COLD] })
    await inputs(plain.db, new Map())
    expect([...new Set(plain.log.map((q) => q.table))].sort()).toEqual(['contacts', 'un1t_clients'])
  })

  it('a card holder whose contact row cannot be read is left out; a gone account is counted with the clients that have no contact', async () => {
    const w = world({ un1t_clients: [client(), goneClient({ contact_id: 'c-missing' })] })
    const out = await inputs(makeDb(w).db, new Map([['c-missing', OPENED], ['c-nowhere', OPENED], [null, OPENED]]))
    expect(out.success).toBe(true)
    expect(out.data.contacts.map((c) => c.id)).toEqual(['c1'])
    expect(out.data.card_only).toBe(0)
    expect(out.data.skipped_no_contact).toBe(1)
  })

  it('reads the sync\'s run log to judge a stale account, and no other new table; contacts by id or by studio, nothing about deals', async () => {
    const { db, log } = makeDb(world({ un1t_clients: [client(), goneClient()] }))
    await inputs(db, new Map([['c-away', OPENED], ['c-gone', OPENED]]))
    expect([...new Set(log.map((q) => q.table))].sort()).toEqual(['contact_pipeline_dismissals', 'contact_studios', 'contacts', 'corp_promo_claims', 'un1t_bookings', 'un1t_clients', 'un1t_events', 'un1t_products', 'un1t_subscriptions', 'un1t_sync_runs', 'un1t_transactions', 'un1t_write_events'])
    for (const q of log.filter((x) => x.table !== 'contacts')) expect(q.filters, q.table).toContainEqual(['eq', 'location_id', HATCH])
    // the run log: completed runs only, newest first, one row a read. Once for
    // the clients clock (FRESHCLOCK.1), twice to find the day-ago pull.
    const runReads = log.filter((q) => q.table === 'un1t_sync_runs')
    expect(runReads).toHaveLength(3)
    for (const q of runReads) {
      expect(q.cols).toBe('started_at')
      expect(q.filters).toContainEqual(['eq', 'status', 'ok'])
      expect(q.range).toEqual([0, 0])
    }
    // and when no card holder has an account to judge, the clock's one read is all
    const none = makeDb(world())
    await inputs(none.db, new Map([['c-away', OPENED]]))
    expect(none.log.filter((q) => q.table === 'un1t_sync_runs')).toHaveLength(1)
    const contactQueries = log.filter((q) => q.table === 'contacts')
    const SEVEN = 'id, name, email, location_id, pipeline_dismissed_at, last_lead_source_at, created_at'
    const POINTER = 'id, un1t_user_id'
    for (const q of contactQueries) {
      const shape = q.filters.map((f) => [f[0], f[1]])
      const byId = shape.length === 1 && shape[0][0] === 'in' && shape[0][1] === 'id'
      const byStudio = shape.length === 1 && shape[0][0] === 'eq' && shape[0][1] === 'location_id'
      expect(byId || byStudio).toBe(true)
      // the seven named columns; or, by id only, a holder's own pointer to its un1t.online user
      expect([SEVEN, POINTER]).toContain(q.cols)
      if (q.cols === POINTER) expect(byId).toBe(true)
    }
    // by id: the people with an account, live or gone, and the one card holder filed elsewhere
    const askedById = contactQueries.filter((q) => q.cols === SEVEN && q.filters[0][0] === 'in').flatMap((q) => q.filters[0][2])
    expect(askedById.sort()).toEqual(['c-away', 'c-gone', 'c1'])
    // the pointer is read only for the holders being judged: one with no linked row, one with a stale one
    expect(contactQueries.filter((q) => q.cols === POINTER).flatMap((q) => q.filters[0][2]).sort()).toEqual(['c-away', 'c-gone'])
  })

  it('a failed read for a card holder fails the pass: the studio\'s Cold rows, the holder\'s pointer and the holder\'s own row', async () => {
    const holders = new Map([['c-away', OPENED]])
    const seedOnly = { contacts: world().contacts }
    // the studio's Cold rows (on the short path they are read only for a holder filed elsewhere)
    expect(await inputs(makeDb(seedOnly, { fail: ['contact_pipeline_dismissals'] }).db, holders))
      .toEqual({ success: false, error: 'contact_pipeline_dismissals boom' })
    // A contacts read BY ID that fails while the studio's own contacts read answers:
    // `which(cols)` picks the read to fail by the columns it asked for.
    const failingById = (which) => {
      const { db } = makeDb(seedOnly)
      return {
        from: (table) => {
          const b = db.from(table)
          if (table !== 'contacts') return b
          let cols = null
          const select = b.select
          const byIn = b.in
          b.select = (c, o) => { cols = c; return select(c, o) }
          b.in = (c, v) => {
            const q = byIn(c, v)
            if (c === 'id' && which(cols)) q.then = (res, rej) => Promise.resolve({ data: null, error: { message: 'contacts by id boom' } }).then(res, rej)
            return q
          }
          return b
        },
      }
    }
    expect(await inputs(failingById((cols) => cols === 'id, un1t_user_id'), holders)).toEqual({ success: false, error: 'contacts by id boom' })
    expect(await inputs(failingById((cols) => cols !== 'id, un1t_user_id'), holders)).toEqual({ success: false, error: 'contacts by id boom' })
    // the sync's run log (the clients clock, FRESHCLOCK.1, and the judge of a holder's stale account): unreadable is never "not gone"
    const stale = makeDb(world({ un1t_clients: [client(), goneClient()] }), { fail: ['un1t_sync_runs'] })
    expect(await inputs(stale.db, new Map([['c-gone', OPENED]]))).toEqual({ success: false, error: 'un1t_sync_runs boom' })
  })

  // An account is "gone" only when it has been missing from the COMPLETED pulls for a day.
  it('an account is gone only when a completed pull a day before the latest one had already not returned it', async () => {
    const holders = new Map([['c-gone', OPENED]])
    const answer = async (syncedAt) => (await inputs(makeDb(world({ un1t_clients: [client(), goneClient({ synced_at: syncedAt })] })).db, holders)).data
    // last returned three hours before the latest pull: a hiccup, or a deletion too new to be sure of
    let d = await answer('2026-10-17T08:50:00.000Z')
    expect(d.contacts.map((c) => c.id)).toEqual(['c1'])
    expect(d.account_gone).toEqual(new Set())
    expect(d.card_waiting).toEqual(new Set(['c-gone']))
    expect(d.card_only).toBe(0)
    // last returned BY the day-ago pull itself: missing for a day less one pull, still waits
    d = await answer(DAY_AGO_PULL)
    expect(d.account_gone).toEqual(new Set())
    expect(d.card_waiting).toEqual(new Set(['c-gone']))
    // last returned by the pull before it: the day-ago pull and every completed pull since missed it. Gone, and answered.
    d = await answer('2026-10-16T11:20:00.000Z')
    expect(d.contacts.map((c) => c.id).sort()).toEqual(['c-gone', 'c1'])
    expect(d.account_gone).toEqual(new Set(['c-gone']))
    expect(d.card_waiting).toEqual(new Set())
  })

  it('when the sync has stopped nobody becomes gone, whatever the clock says and whatever stamp a CRM-made row carries', async () => {
    // The last completed pull was 30 hours ago. Since then the CRM created an account,
    // and that row is stamped with the CRM's own clock, ahead of every row the pull returned.
    const LAST_PULL = '2026-10-16T06:00:00.000Z'
    const PULL_BEFORE = '2026-10-15T06:00:00.000Z'
    const MADE = '2026-10-17T11:55:00.000Z'
    const w = world({
      un1t_clients: [
        client({ synced_at: LAST_PULL }),
        // the last completed pull did not return this one: two days old by the clock, one pull by the run log
        client({ un1t_user_id: 'u-mem', contact_id: 'c-gone', remote_created_at: SIGNED_UP, synced_at: PULL_BEFORE }),
        client({ un1t_user_id: 'u-new', contact_id: 'c-race', synced_at: MADE, crm_written_at: MADE }),
      ],
      un1t_sync_runs: [okRun('2026-10-14T06:00:00.000Z'), okRun(PULL_BEFORE), okRun(LAST_PULL)],
    })
    const out = await inputs(makeDb(w).db, new Map([['c1', OPENED], ['c-gone', OPENED], ['c-race', OPENED]]))
    // FRESHCLOCK.1 — the CRM-made row does not move the clients line: the account the last
    // completed pull returned is still one of the pass's people, and so is the new one,
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-race', 'c1'])
    // and the account that pull missed waits for the sync: not gone, however long ago that was.
    expect(out.data.account_gone).toEqual(new Set())
    expect(out.data.card_waiting).toEqual(new Set(['c-gone']))
    expect(out.data.card_only).toBe(0)
  })

  it('a pull that has not completed (still writing, or failed part-way) makes nobody gone, and hides nobody the last completed pull returned', async () => {
    // The sync was down for 25 hours. The first run back has stamped Robin's row and not the others: not a completed pull.
    const BEFORE_OUTAGE = '2026-10-16T10:45:00.000Z'
    const PULL_BEFORE = '2026-10-15T10:30:00.000Z'
    for (const status of ['running', 'error']) {
      const w = world({
        un1t_clients: [
          client({ synced_at: SYNCED }),
          // returned by the last completed pull; the unfinished run has not reached it
          client({ un1t_user_id: 'u-race', contact_id: 'c-race', synced_at: BEFORE_OUTAGE }),
          // missed by the last completed pull: two days behind the newest stamp, one pull behind by the run log
          client({ un1t_user_id: 'u-mem', contact_id: 'c-gone', remote_created_at: SIGNED_UP, synced_at: PULL_BEFORE }),
        ],
        un1t_sync_runs: [okRun(PULL_BEFORE), okRun(BEFORE_OUTAGE), okRun(SYNCED, { status })],
      })
      const out = await inputs(makeDb(w).db, new Map([['c-race', OPENED], ['c-gone', OPENED]]))
      // FRESHCLOCK.1 — the unfinished run does not move the clients line,
      expect(out.data.contacts.map((c) => c.id).sort(), status).toEqual(['c-race', 'c1'])
      // and the account the last completed pull missed is not gone: the unfinished run is no pull to count from.
      expect(out.data.account_gone, status).toEqual(new Set())
      expect(out.data.card_waiting, status).toEqual(new Set(['c-gone']))
    }
  })

  it('with no completed pull on record, or less than a day of them, nobody is gone', async () => {
    for (const runs of [[], [okRun(SYNCED)], [okRun('2026-10-17T06:00:00.000Z'), okRun(SYNCED)]]) {
      const w = world({ un1t_clients: [client(), goneClient()], un1t_sync_runs: runs })
      const out = await inputs(makeDb(w).db, new Map([['c-gone', OPENED]]))
      expect(out.data.account_gone, String(runs.length)).toEqual(new Set())
      expect(out.data.card_waiting, String(runs.length)).toEqual(new Set(['c-gone']))
    }
  })

  it('a holder with two accounts is gone only when both are', async () => {
    const w = world({
      un1t_clients: [
        client(),
        goneClient(), // long gone
        goneClient({ un1t_user_id: 'u-gone-2', synced_at: '2026-10-17T08:50:00.000Z' }), // three hours behind the latest pull
      ],
    })
    const out = await inputs(makeDb(w).db, new Map([['c-gone', OPENED]]))
    expect(out.data.account_gone).toEqual(new Set())
    expect(out.data.card_waiting).toEqual(new Set(['c-gone']))
    // both long gone: one person, answered once
    w.un1t_clients[2] = goneClient({ un1t_user_id: 'u-gone-2', synced_at: '2026-09-15T10:00:00.000Z' })
    const both = await inputs(makeDb(w).db, new Map([['c-gone', OPENED]]))
    expect(both.data.account_gone).toEqual(new Set(['c-gone']))
    expect(both.data.contacts.filter((c) => c.id === 'c-gone')).toHaveLength(1)
  })

  it('an old dead account beside a live one whose link was dropped for a pull: the holder waits, never judged from the dead account', async () => {
    const w = world({
      un1t_clients: [
        client(),
        goneClient(), // the holder's old account: long gone, still linked to them
        client({ un1t_user_id: 'u-live', contact_id: null }), // their live account: this pull could not look its contact up
      ],
    })
    // the contact's own pointer names the live account
    w.contacts = w.contacts.map((c) => (c.id === 'c-gone' ? { ...c, un1t_user_id: 'u-live' } : c))
    const out = await inputs(makeDb(w).db, new Map([['c-gone', OPENED]]))
    expect(out.data.contacts.map((c) => c.id)).toEqual(['c1'])
    expect(out.data.account_gone).toEqual(new Set())
    expect(out.data.card_waiting).toEqual(new Set(['c-gone']))
    // a pointer that names the dead account itself is no second account: gone
    w.contacts = w.contacts.map((c) => (c.id === 'c-gone' ? { ...c, un1t_user_id: 'u-gone' } : c))
    const gone = await inputs(makeDb(w).db, new Map([['c-gone', OPENED]]))
    expect(gone.data.account_gone).toEqual(new Set(['c-gone']))
    expect(gone.data.card_waiting).toEqual(new Set())
  })

  it('a client row that lost its contact link for one pull is still an account: its holder waits, and is never made an enquiry', async () => {
    const w = world({
      // the sync could not look this client's contact up, so this pull wrote the row with no contact
      un1t_clients: [client(), client({ un1t_user_id: 'u-mem', contact_id: null })],
    })
    w.contacts = w.contacts.map((c) => {
      // the contact's own pointer still names that account
      if (c.id === 'c-race') return { ...c, un1t_user_id: 'u-mem' }
      // this pointer names a un1t.online user with no client row at THIS studio: no account here
      if (c.id === 'c-away') return { ...c, un1t_user_id: 'u-elsewhere' }
      return c
    })
    const out = await inputs(makeDb(w).db, new Map([['c-race', OPENED], ['c-away', OPENED]]))
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-away', 'c1'])
    expect(out.data.card_waiting).toEqual(new Set(['c-race']))
    expect(out.data.card_only).toBe(1)
    expect(out.data.unlinked).toBe(1)
  })

  it('names the people it answered from a gone account (account_gone), and nobody else', async () => {
    const w = world({ un1t_clients: [client(), goneClient()], contact_pipeline_dismissals: [HERE_COLD] })
    const out = await inputs(makeDb(w).db, new Map([['c1', OPENED], ['c-away', OPENED], ['c-gone', OPENED]]))
    expect(out.data.contacts.map((c) => c.id).sort()).toEqual(['c-away', 'c-gone', 'c1'])
    // not the live account, and not the card holder with no account at all
    expect(out.data.account_gone).toEqual(new Set(['c-gone']))
    expect(out.data.card_waiting).toEqual(new Set())
    // nobody, when nobody holds a card: on the long path and on the short one
    expect((await inputs(makeDb(w).db, new Map())).data.account_gone).toEqual(new Set())
    expect((await inputs(makeDb({ contacts: world().contacts }).db, new Map([['c-away', OPENED]]))).data.account_gone).toEqual(new Set())
    // and a gone account whose contact row cannot be read is not named: nobody was answered
    const missing = world({ un1t_clients: [client(), goneClient({ contact_id: 'c-missing' })] })
    expect((await inputs(makeDb(missing).db, new Map([['c-missing', OPENED]]))).data.account_gone).toEqual(new Set())
  })

  it('refuses a cardHolders that is not a Map rather than answer as if nobody held a card', async () => {
    const { db, log } = makeDb(world())
    expect(await inputs(db, ['c-away'])).toEqual({ success: false, error: 'cardHolders must be a Map' })
    expect(log).toHaveLength(0)
  })
})

// BIZBRIEF.1 — member standing and weekly flows (the weekly business brief
// and the nightly snapshot's paused / behind columns).
describe('memberStanding and memberWeekFlows', () => {
  const standingSeed = () => seed({
    un1t_subscriptions: [
      ...seed().un1t_subscriptions,
      sub({ un1t_id: 's-d', un1t_user_id: 'd', status: 'paused' }),
      sub({ un1t_id: 's-e', un1t_user_id: 'e', status: 'past_due', past_due_at: '2026-10-15T09:00:00Z' }),
      // One member, two subscriptions: the billing one decides.
      sub({ un1t_id: 's-f1', un1t_user_id: 'f' }),
      sub({ un1t_id: 's-f2', un1t_user_id: 'f', paused_at: '2026-10-01T00:00:00Z' }),
      // A row the latest pull did not see is not counted.
      sub({ un1t_id: 's-g', un1t_user_id: 'g', synced_at: '2026-10-01T00:00:00Z' }),
    ],
  })

  it('counts members, not subscriptions: billing, paused with none billing, and behind', async () => {
    const { db, log } = makeDb(standingSeed())
    expect(await un1tOnlineReads.memberStanding(db, HATCH)).toEqual({ active: 2, paused: 2, behind: 1 })
    for (const q of log) expect(q.filters, q.table).toContainEqual(['eq', 'location_id', HATCH])
    expect(log.map((q) => q.table)).not.toContain('contacts')
  })

  it('a failed read throws: unknown, never zero', async () => {
    const { db } = makeDb(standingSeed(), { fail: ['un1t_subscriptions'] })
    await expect(un1tOnlineReads.memberStanding(db, HATCH)).rejects.toThrow(/boom/)
    await expect(un1tOnlineReads.memberStanding(db, null)).rejects.toThrow(/location/)
  })

  it('counts what moved in a half-open window; what un1t.online keeps no log of is null', async () => {
    const { db, log } = makeDb(standingSeed())
    const flows = await un1tOnlineReads.memberWeekFlows(db, HATCH, { fromIso: '2026-10-10T00:00:00.000Z', toIso: '2026-10-17T00:00:00.000Z' })
    expect(flows).toEqual({ joined: 0, cancelled: 1, pausesStarted: 1, pausesEnded: null, newlyBehind: 1, cleared: null })
    for (const q of log) expect(q.filters, q.table).toContainEqual(['eq', 'location_id', HATCH])
    const earlier = await un1tOnlineReads.memberWeekFlows(db, HATCH, { fromIso: '2026-10-01T00:00:00.000Z', toIso: '2026-10-10T00:00:00.000Z' })
    expect(earlier).toMatchObject({ cancelled: 0, pausesStarted: 1, newlyBehind: 0 })
    expect(earlier.joined).toBeGreaterThan(0)
  })

  it('needs a window, and throws on a failed read', async () => {
    const { db } = makeDb(standingSeed())
    await expect(un1tOnlineReads.memberWeekFlows(db, HATCH, {})).rejects.toThrow(/window/)
    const broken = makeDb(standingSeed(), { fail: ['contact_studios'] })
    await expect(un1tOnlineReads.memberWeekFlows(broken.db, HATCH, { fromIso: '2026-10-10T00:00:00.000Z', toIso: '2026-10-17T00:00:00.000Z' }))
      .rejects.toThrow(/cancelled/)
  })
})
