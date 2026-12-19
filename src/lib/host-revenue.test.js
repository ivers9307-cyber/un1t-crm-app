// Host revenue aggregation (EVENTS-HOST.8) — pure sums over settled payments.

import { describe, it, expect } from 'vitest'
import { aggregateHostRevenue, getHostRevenue, loadHostLedger, buildHostLedger, summarizeHostLedger, paymentEarnings, NET_BASIS } from './host-revenue.js'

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

// HOSTEARN.1 — the five labelled figures every host surface shows.
describe('host earnings figures', () => {
  const one = (over = {}, disputes = []) => aggregateHostRevenue([paid({ id: 'p1', ...over })], events, disputes).totals

  it('gross ticket sales leave out the booking fee the buyer paid on top', () => {
    const t = one()
    expect(t.ticket_sales_cents).toBe(4500)
    expect(t.booking_fee_cents).toBe(200)
    expect(t.net_cents).toBe(4500)
  })

  it('a multi-seat order is one booking whose ticket portion is the charge less every seat\'s booking fee', () => {
    // Three seats at 45.00 with a 2.00 booking fee each: the buyer paid 141.00.
    const t = one({ amount_cents: 14100, application_fee_cents: 600, net_to_host_cents: 13500, member_count: 1, non_member_count: 2 })
    expect(t.paidCount).toBe(1)
    expect(t.ticket_sales_cents).toBe(13500)
    expect(t.booking_fee_cents).toBe(600)
  })

  it('a full refund costs the host the ticket: the booking fee goes back with it', () => {
    const t = one({ status: 'refunded', refunded_amount_cents: 4700 })
    expect(t.refunds_cents).toBe(4500)
    expect(t.net_cents).toBe(0)
    // What the buyer got back is the whole charge.
    expect(t.refunded_cents).toBe(4700)
  })

  it('a refunded payment with no amount on it was refunded in full', () => {
    const t = one({ status: 'refunded', refunded_amount_cents: null })
    expect(t.refunds_cents).toBe(4500)
    expect(t.net_cents).toBe(0)
  })

  it('a partial refund comes off the host alone', () => {
    const t = one({ refunded_amount_cents: 1000 })
    expect(t.refunds_cents).toBe(1000)
    expect(t.net_cents).toBe(3500)
  })

  it('a dispute held takes the disputed charge off, booking fee included', () => {
    const t = one({}, [{ source_id: 'p1', amount_cents: 4700, status: 'needs_response' }])
    expect(t.disputes_cents).toBe(4700)
    expect(t.net_cents).toBe(-200)
    expect(one({}, [{ source_id: 'p1', amount_cents: 4700, status: 'won' }]).net_cents).toBe(4500)
  })

  it('a free entry is a booking with no money and no fee to know', () => {
    const t = one({ amount_cents: 0, application_fee_cents: null, net_to_host_cents: null })
    expect(t.paidCount).toBe(1)
    expect(t.ticket_sales_cents).toBe(0)
    expect(t.fee_expected_count).toBe(0)
    expect(t.net_basis).toBe(NET_BASIS.AFTER_FEES)
    expect(t.net_cents).toBe(0)
  })

  it('a date change price difference is ticket sales, with no booking fee, and is not a booking', () => {
    const r = aggregateHostRevenue([
      paid({ id: 'p1' }),
      paid({ id: 'p2', kind: 'move_gap', amount_cents: 1500, application_fee_cents: null, net_to_host_cents: 1500 }),
    ], events)
    expect(r.totals.paidCount).toBe(1)
    expect(r.totals.ticket_sales_cents).toBe(6000)
    expect(r.totals.booking_fee_cents).toBe(200)
  })

  it('a Revolut/internal payment has no booking fee: the ticket is the charge', () => {
    const t = one({ application_fee_cents: null, net_to_host_cents: null, amount_cents: 5000 })
    expect(t.ticket_sales_cents).toBe(5000)
    expect(t.net_basis).toBe(NET_BASIS.BEFORE_FEES)
  })

  it('an unsettled payment has no figures', () => {
    expect(paymentEarnings(paid({ status: 'pending' }))).toBeNull()
  })
})

describe('host earnings processing fees', () => {
  it('no fee recorded: the net is before fees and the fee total is not a made-up number', () => {
    const t = aggregateHostRevenue([paid({ id: 'p1' }), paid({ id: 'p2' })], events).totals
    expect(t.net_basis).toBe(NET_BASIS.BEFORE_FEES)
    expect(t.fee_known_count).toBe(0)
    expect(t.fee_expected_count).toBe(2)
    expect(t.processing_fee_cents).toBe(0)
    expect(t.net_cents).toBe(9000)
  })

  it('every fee recorded: the net is after fees', () => {
    const t = aggregateHostRevenue([paid({ id: 'p1', provider_fee_cents: 93 }), paid({ id: 'p2', provider_fee_cents: 91 })], events).totals
    expect(t.net_basis).toBe(NET_BASIS.AFTER_FEES)
    expect(t.processing_fee_cents).toBe(184)
    expect(t.net_cents).toBe(9000 - 184)
  })

  it('some fees recorded: the known ones come off and the net says it is partial', () => {
    const t = aggregateHostRevenue([paid({ id: 'p1', provider_fee_cents: 93 }), paid({ id: 'p2' })], events).totals
    expect(t.net_basis).toBe(NET_BASIS.PARTIAL_FEES)
    expect(t.fee_known_count).toBe(1)
    expect(t.fee_expected_count).toBe(2)
    expect(t.net_cents).toBe(9000 - 93)
  })

  it('a recorded fee of zero is known, and the fee stays on a refunded sale', () => {
    expect(aggregateHostRevenue([paid({ id: 'p1', provider_fee_cents: 0 })], events).totals.net_basis).toBe(NET_BASIS.AFTER_FEES)
    const t = aggregateHostRevenue([paid({ id: 'p1', provider_fee_cents: 93, status: 'refunded', refunded_amount_cents: 4700 })], events).totals
    expect(t.net_cents).toBe(-93)
  })

  it('the basis is judged per event too', () => {
    const r = aggregateHostRevenue([paid({ id: 'p1', provider_fee_cents: 93 }), paid({ id: 'p2', race_event_id: 'ev2' })], events)
    expect(r.perEvent.find((e) => e.event_id === 'ev1').net_basis).toBe(NET_BASIS.AFTER_FEES)
    expect(r.perEvent.find((e) => e.event_id === 'ev2').net_basis).toBe(NET_BASIS.BEFORE_FEES)
  })
})

describe('host earnings windows', () => {
  const ledger = buildHostLedger([
    // Entered in June, paid in July, refunded in part in August.
    paid({ id: 'p1', created_at: '2026-06-28T10:00:00Z', completed_at: '2026-07-02T09:00:00Z', refunded_amount_cents: 1000, refunded_at: '2026-08-05T12:00:00Z' }),
    paid({ id: 'p2', created_at: '2026-07-10T10:00:00Z', completed_at: '2026-07-10T10:01:00Z' }),
  ], [{ source_id: 'p2', amount_cents: 4700, status: 'lost', created_at: '2026-09-01T08:00:00Z' }])
  const within = (a, b) => summarizeHostLedger(ledger, events, { startMs: Date.parse(a), endMs: Date.parse(b) })

  it('a sale counts when the payment completed, not when the entry was made', () => {
    expect(within('2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z').totals.ticket_sales_cents).toBe(0)
    const july = within('2026-07-01T00:00:00Z', '2026-08-01T00:00:00Z')
    expect(july.totals.ticket_sales_cents).toBe(9000)
    expect(july.totals.refunds_cents).toBe(0)
    expect(july.lines.map((l) => l.type)).toEqual(['sale', 'sale'])
  })

  it('a refund counts when it was refunded and a dispute when it was opened', () => {
    const aug = within('2026-08-01T00:00:00Z', '2026-09-01T00:00:00Z')
    expect(aug.totals.ticket_sales_cents).toBe(0)
    expect(aug.totals.refunds_cents).toBe(1000)
    expect(aug.totals.net_cents).toBe(-1000)
    expect(aug.totals.paidCount).toBe(0)
    const sep = within('2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z')
    expect(sep.totals.disputes_cents).toBe(4700)
  })

  it('the windows add up to the all-time figures', () => {
    const all = summarizeHostLedger(ledger, events).totals
    const parts = [['2026-07-01', '2026-08-01'], ['2026-08-01', '2026-09-01'], ['2026-09-01', '2026-10-01']]
      .map(([a, b]) => within(`${a}T00:00:00Z`, `${b}T00:00:00Z`).totals)
    for (const k of ['ticket_sales_cents', 'refunds_cents', 'disputes_cents', 'net_cents']) {
      expect(parts.reduce((s, t) => s + t[k], 0)).toBe(all[k])
    }
  })

  it('the window end is exclusive and a line with no time is in no window', () => {
    expect(within('2026-07-02T09:00:00Z', '2026-07-10T10:01:00Z').lines).toHaveLength(1)
    const undated = buildHostLedger([paid({ id: 'p9' })])
    expect(summarizeHostLedger(undated, events).totals.ticket_sales_cents).toBe(4500)
    expect(summarizeHostLedger(undated, events, { startMs: 0 }).totals.ticket_sales_cents).toBe(0)
  })
})

describe('loadHostLedger', () => {
  // A fake that honours the filters the loader sends, so a missing host or
  // event filter shows up as another host's money in the answer.
  function makeDb({ events: evs, payments, disputes = [] }) {
    const calls = []
    return {
      calls,
      from(table) {
        const f = { table, eq: [], in: [], range: null }
        calls.push(f)
        const b = {
          select: () => b,
          order: () => b,
          eq: (c, v) => { f.eq.push([c, v]); return table === 'race_events' ? Promise.resolve({ data: evs.filter((e) => e.host_id === v), error: null }) : b },
          in: (c, v) => { f.in.push([c, v]); return b },
          range: async (from, to) => {
            f.range = [from, to]
            let rows = table === 'stripe_disputes' ? disputes : payments
            for (const [c, v] of f.in) rows = rows.filter((r) => v.includes(r[c]))
            return { data: rows.slice(from, to + 1), error: null }
          },
        }
        return b
      },
    }
  }
  const evs = [
    { id: 'ev1', host_id: 'h1', name: 'A', race_date: '2026-03-01' },
    { id: 'evX', host_id: 'h2', name: 'Other host', race_date: '2026-03-02' },
  ]

  it('reads only the host\'s own events and never another host\'s payments', async () => {
    const db = makeDb({ events: evs, payments: [paid({ id: 'p1' }), paid({ id: 'p2', race_event_id: 'evX' })] })
    const r = await getHostRevenue(db, 'h1')
    expect(r.totals.ticket_sales_cents).toBe(4500)
    expect(r.perEvent.map((e) => e.event_id)).toEqual(['ev1'])
    expect(db.calls[0].eq).toEqual([['host_id', 'h1']])
    const none = await getHostRevenue(makeDb({ events: evs, payments: [paid({ id: 'p2', race_event_id: 'evX' })] }), 'h3')
    expect(none.totals.paidCount).toBe(0)
  })

  it('pages past the 1,000-row cap', async () => {
    const payments = Array.from({ length: 2300 }, (_, i) => paid({ id: `p${i}` }))
    const db = makeDb({ events: evs, payments })
    const ledger = await loadHostLedger(db, 'h1')
    expect(ledger.lines).toHaveLength(2300)
    const ranges = db.calls.filter((c) => c.table === 'race_payments').map((c) => c.range)
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
    expect(summarizeHostLedger(ledger, ledger.events).totals.ticket_sales_cents).toBe(2300 * 4500)
  })

  it('cuts "since" from the whole ledger by when the money moved', async () => {
    const db = makeDb({ events: evs, payments: [
      paid({ id: 'p1', completed_at: '2026-09-01T00:00:00Z', refunded_amount_cents: 1000, refunded_at: '2026-10-20T00:00:00Z' }),
      paid({ id: 'p2', completed_at: '2026-10-15T00:00:00Z' }),
    ] })
    const r = await getHostRevenue(db, 'h1', { sinceIso: '2026-10-10T00:00:00.000Z' })
    expect(r.totals.ticket_sales_cents).toBe(4500)
    expect(r.totals.refunds_cents).toBe(1000)
    expect(r.totals.net_cents).toBe(3500)
  })
})
