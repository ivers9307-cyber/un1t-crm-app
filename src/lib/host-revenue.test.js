// Host revenue aggregation (EVENTS-HOST.8) — pure sums over settled payments.

import { describe, it, expect } from 'vitest'
import { aggregateHostRevenue, getHostRevenue } from './host-revenue.js'

const events = [
  { id: 'ev1', name: 'Spring Hyrox', race_date: '2026-03-01' },
  { id: 'ev2', name: 'Summer Throwdown', race_date: '2026-06-01' },
]

// A stripe_connect payment: gross = fee + net (customer paid ticket + €2 fee).
const paid = (over = {}) => ({
  race_event_id: 'ev1', amount_cents: 4700, application_fee_cents: 200,
  net_to_host_cents: 4500, refunded_amount_cents: 0, status: 'completed', currency: 'EUR', ...over,
})

describe('aggregateHostRevenue', () => {
  it('returns zeros for no payments', () => {
    const r = aggregateHostRevenue([], events)
    expect(r.totals.paidCount).toBe(0)
    expect(r.totals.gross_cents).toBe(0)
    expect(r.totals.net_collected_cents).toBe(0)
    expect(r.perEvent).toEqual([])
    expect(r.currency).toBe('EUR')
  })

  it('sums completed payments (gross = fee + net) and ignores unsettled ones', () => {
    const r = aggregateHostRevenue([
      paid(),
      paid(),
      paid({ status: 'pending' }),     // not settled — ignored
      paid({ status: 'failed' }),      // not settled — ignored
      paid({ status: 'abandoned' }),   // not settled — ignored
    ], events)
    expect(r.totals.paidCount).toBe(2)
    expect(r.totals.gross_cents).toBe(9400)
    expect(r.totals.fee_cents).toBe(400)
    expect(r.totals.net_to_host_cents).toBe(9000)
    // internal consistency: gross == fee + net
    expect(r.totals.gross_cents).toBe(r.totals.fee_cents + r.totals.net_to_host_cents)
    expect(r.totals.net_collected_cents).toBe(9400)
  })

  it('counts refunded rows toward gross but tracks refunds and nets them out', () => {
    const r = aggregateHostRevenue([
      paid(),                                                   // full sale
      paid({ status: 'refunded', refunded_amount_cents: 4700 }), // fully refunded
      paid({ refunded_amount_cents: 1000 }),                     // partial refund, stays completed
    ], events)
    expect(r.totals.paidCount).toBe(3)
    expect(r.totals.gross_cents).toBe(14100)
    expect(r.totals.refunded_cents).toBe(5700)
    expect(r.totals.net_collected_cents).toBe(14100 - 5700)
  })

  it('treats a Revolut/internal host (null fee/net) as gross-only, no NaN', () => {
    const r = aggregateHostRevenue([
      { race_event_id: 'ev1', amount_cents: 5000, application_fee_cents: null, net_to_host_cents: null, refunded_amount_cents: null, status: 'completed', currency: 'EUR' },
    ], events)
    expect(r.totals.gross_cents).toBe(5000)
    expect(r.totals.fee_cents).toBe(0)
    expect(r.totals.net_to_host_cents).toBe(0)
    expect(Number.isNaN(r.totals.net_collected_cents)).toBe(false)
  })

  it('breaks down per event and sorts newest event first', () => {
    const r = aggregateHostRevenue([
      paid({ race_event_id: 'ev1' }),
      paid({ race_event_id: 'ev2' }),
      paid({ race_event_id: 'ev2' }),
    ], events)
    expect(r.perEvent.map((e) => e.event_id)).toEqual(['ev2', 'ev1']) // 2026-06 before 2026-03
    const ev2 = r.perEvent.find((e) => e.event_id === 'ev2')
    expect(ev2.paidCount).toBe(2)
    expect(ev2.name).toBe('Summer Throwdown')
    expect(ev2.gross_cents).toBe(9400)
  })

  it('labels an unknown event id gracefully', () => {
    const r = aggregateHostRevenue([paid({ race_event_id: 'ghost' })], events)
    expect(r.perEvent[0].name).toBe('Unknown event')
  })
})

// STRIPEDISPUTE.1 — deduct while Stripe holds the money, restore when it is won.
describe('aggregateHostRevenue with disputes', () => {
  const dispute = (over = {}) => ({ source_id: 'p1', amount_cents: 4700, status: 'needs_response', ...over })

  it('an open chargeback comes off what was collected, per event and in total', () => {
    const r = aggregateHostRevenue([paid({ id: 'p1' }), paid({ id: 'p2', race_event_id: 'ev2' })], events, [dispute()])
    expect(r.totals.gross_cents).toBe(9400)
    expect(r.totals.disputed_cents).toBe(4700)
    expect(r.totals.net_collected_cents).toBe(4700)
    expect(r.perEvent.find((e) => e.event_id === 'ev1').disputed_cents).toBe(4700)
    expect(r.perEvent.find((e) => e.event_id === 'ev2').disputed_cents).toBe(0)
  })

  it('stays off while under review, under appeal and once lost', () => {
    for (const status of ['under_review', 'appeal_needs_response', 'appeal_under_review', 'lost']) {
      const r = aggregateHostRevenue([paid({ id: 'p1' })], events, [dispute({ status })])
      expect(r.totals.disputed_cents).toBe(4700)
      expect(r.totals.net_collected_cents).toBe(0)
    }
  })

  it('a won dispute is restored, and an inquiry never deducts', () => {
    for (const status of ['won', 'warning_needs_response', 'warning_under_review', 'warning_closed', 'prevented', 'made_up']) {
      const r = aggregateHostRevenue([paid({ id: 'p1' })], events, [dispute({ status })])
      expect(r.totals.disputed_cents).toBe(0)
      expect(r.totals.net_collected_cents).toBe(4700)
    }
  })

  it('never takes the same money off twice when a payment is refunded and disputed', () => {
    // €10 already refunded, then the full €47 disputed: only the €37 left can go.
    const partly = aggregateHostRevenue([paid({ id: 'p1', refunded_amount_cents: 1000 })], events, [dispute()])
    expect(partly.totals.refunded_cents).toBe(1000)
    expect(partly.totals.disputed_cents).toBe(3700)
    expect(partly.totals.net_collected_cents).toBe(0)
    const fully = aggregateHostRevenue([paid({ id: 'p1', status: 'refunded', refunded_amount_cents: 4700 })], events, [dispute()])
    expect(fully.totals.disputed_cents).toBe(0)
    expect(fully.totals.net_collected_cents).toBe(0)
  })

  it('a partial dispute takes only its own amount, and two disputes on one payment are capped at the payment', () => {
    expect(aggregateHostRevenue([paid({ id: 'p1' })], events, [dispute({ amount_cents: 2000 })]).totals.disputed_cents).toBe(2000)
    expect(aggregateHostRevenue([paid({ id: 'p1' })], events, [dispute({ amount_cents: 3000 }), dispute({ amount_cents: 3000 })]).totals.disputed_cents).toBe(4700)
  })

  it("ignores a dispute on someone else's payment, on an unsettled payment, and a payment with no id", () => {
    const r = aggregateHostRevenue([paid({ id: 'p1' }), paid({ id: 'p3', status: 'pending' }), paid()], events, [
      dispute({ source_id: 'other-host-payment' }),
      dispute({ source_id: 'p3' }),
      dispute({ source_id: undefined }),
    ])
    expect(r.totals.disputed_cents).toBe(0)
    expect(r.totals.net_collected_cents).toBe(9400)
  })

  it('reports zero disputed when no disputes are passed', () => {
    const r = aggregateHostRevenue([paid({ id: 'p1' })], events)
    expect(r.totals.disputed_cents).toBe(0)
    expect(r.perEvent[0].disputed_cents).toBe(0)
  })
})

describe('getHostRevenue disputes read', () => {
  function makeDb({ payments = [], disputes = [], disputeError = null } = {}) {
    const disputeFilters = []
    return {
      disputeFilters,
      from(table) {
        const b = {}
        if (table === 'race_events') {
          b.select = () => b
          b.eq = async () => ({ data: [{ id: 'ev1', name: 'A', race_date: '2026-03-01' }], error: null })
          return b
        }
        const isDisputes = table === 'stripe_disputes'
        for (const n of ['select', 'in', 'gte', 'order', 'eq']) b[n] = (...a) => { if (isDisputes) disputeFilters.push([n, ...a]); return b }
        b.range = async () => (isDisputes ? { data: disputeError ? null : disputes, error: disputeError } : { data: payments, error: null })
        return b
      },
    }
  }

  it('reads only money-withdrawn disputes on event entries and takes them off', async () => {
    const db = makeDb({ payments: [paid({ id: 'p1' })], disputes: [{ source_id: 'p1', amount_cents: 4700, status: 'lost' }] })
    const r = await getHostRevenue(db, 'h1')
    expect(db.disputeFilters).toContainEqual(['eq', 'source_type', 'race_registration'])
    expect(db.disputeFilters).toContainEqual(['in', 'status', ['needs_response', 'under_review', 'appeal_needs_response', 'appeal_under_review', 'lost']])
    expect(r.totals.disputed_cents).toBe(4700)
    expect(r.totals.net_collected_cents).toBe(0)
  })

  it('does not read disputes for a host with no settled payments', async () => {
    const db = makeDb()
    await getHostRevenue(db, 'h1')
    expect(db.disputeFilters).toEqual([])
  })

  it('throws when the disputes read fails, rather than showing an overstated figure', async () => {
    const db = makeDb({ payments: [paid({ id: 'p1' })], disputeError: { message: 'nope' } })
    await expect(getHostRevenue(db, 'h1')).rejects.toThrow('host revenue: disputes query failed: nope')
  })
})

describe('getHostRevenue window', () => {
  function makeDb() {
    const paymentFilters = []
    return {
      paymentFilters,
      from(table) {
        const b = {}
        if (table === 'race_events') {
          b.select = () => b
          b.eq = async () => ({ data: [{ id: 'ev1', name: 'A', race_date: '2026-03-01' }], error: null })
          return b
        }
        for (const n of ['select', 'in', 'gte', 'order']) b[n] = (...a) => { paymentFilters.push([n, ...a]); return b }
        b.range = async () => ({ data: [], error: null })
        return b
      },
    }
  }

  it('getHostRevenue leaves the payments read unwindowed by default and adds completed_at >= sinceIso when asked', async () => {
    const plain = makeDb()
    await getHostRevenue(plain, 'h1')
    expect(plain.paymentFilters.some((f) => f[0] === 'gte')).toBe(false)

    const windowed = makeDb()
    await getHostRevenue(windowed, 'h1', { sinceIso: '2026-10-10T00:00:00.000Z' })
    expect(windowed.paymentFilters).toContainEqual(['gte', 'completed_at', '2026-10-10T00:00:00.000Z'])
    expect(windowed.paymentFilters).toContainEqual(['in', 'status', ['completed', 'refunded']])
  })
})
