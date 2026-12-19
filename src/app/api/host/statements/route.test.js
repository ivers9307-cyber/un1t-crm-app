// HOSTEARN.1 — GET /api/host/statements: the month list and the CSV are cut
// from the same ledger the Earnings page sums, for the signed-in host only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = { session: null, events: [], payments: [], disputes: [], paymentsError: null, calls: [] }

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => state.session) }))
vi.mock('@/lib/host-portal', () => ({ loadHostToday: vi.fn(async () => ({ zone: 'Europe/Dublin', today: '2026-12-19' })) }))
// A fake that honours the filters it is sent: a query that forgot the host or
// the event filter would hand back another host's rows.
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from(table) {
      const f = { table, in: [] }
      state.calls.push(f)
      const b = {
        select: () => b,
        order: () => b,
        eq: (c, v) => {
          if (table !== 'race_events') return b
          f.host = v
          return Promise.resolve({ data: state.events.filter((e) => e[c] === v), error: null })
        },
        in: (c, v) => { f.in.push([c, v]); return b },
        range: async (from, to) => {
          if (table === 'race_payments' && state.paymentsError) return { data: null, error: state.paymentsError }
          let rows = table === 'stripe_disputes' ? state.disputes : state.payments
          for (const [c, v] of f.in) rows = rows.filter((r) => v.includes(r[c]))
          return { data: rows.slice(from, to + 1), error: null }
        },
      }
      return b
    },
  }),
}))

const { GET } = await import('./route.js')
const { getHostRevenue } = await import('@/lib/host-revenue')
const { createServerClient } = await import('@/lib/supabase')

const paid = (over = {}) => ({
  id: 'p1', race_event_id: 'ev1', amount_cents: 4700, application_fee_cents: 200, net_to_host_cents: 4500,
  refunded_amount_cents: 0, status: 'completed', currency: 'EUR',
  created_at: '2026-06-28T10:00:00Z', completed_at: '2026-07-02T10:00:00Z', ...over,
})
const get = (q = '') => GET(new Request(`http://crm.example.test/api/host/statements${q}`))
const euros = (cents) => (cents / 100).toFixed(2)

beforeEach(() => {
  state.session = { host: { id: 'h1', name: 'Acme Events', payment_provider: 'stripe_connect' } }
  state.events = [
    { id: 'ev1', host_id: 'h1', name: 'Spring Run', race_date: '2026-07-20' },
    { id: 'evX', host_id: 'h2', name: 'Another host', race_date: '2026-07-21' },
  ]
  state.payments = [
    paid({ provider_fee_cents: 93 }),
    paid({ id: 'p2', completed_at: '2026-07-15T10:00:00Z', refunded_amount_cents: 1000, refunded_at: '2026-08-03T10:00:00Z' }),
    // Another host's sale in the same month.
    paid({ id: 'pX', race_event_id: 'evX', completed_at: '2026-07-16T10:00:00Z' }),
  ]
  state.disputes = []
  state.paymentsError = null
  state.calls = []
})

describe('GET /api/host/statements', () => {
  it('answers 401 without a host session and 400 for a malformed month', async () => {
    state.session = null
    expect((await get()).status).toBe(401)
    state.session = { host: { id: 'h1', name: 'Acme Events' } }
    expect((await get('?month=2026-7')).status).toBe(400)
    expect((await get('?month=2026-13')).status).toBe(400)
  })

  it('lists the months money moved in: the completion month and the refund month, never the entry month', async () => {
    const json = await (await get()).json()
    expect(json).toEqual({ success: true, data: { months: ['2026-08', '2026-07'], zone: 'Europe/Dublin' } })
  })

  it('reads only the signed-in host\'s events and never lists another host\'s sale', async () => {
    const csv = await (await get('?month=2026-07')).text()
    expect(state.calls[0]).toMatchObject({ table: 'race_events', host: 'h1' })
    expect(csv).toContain('Spring Run')
    expect(csv).not.toContain('Another host')
    expect(csv.split('\r\n').filter((l) => l.includes(',Sale,'))).toHaveLength(2)
    // A host with no events gets an empty statement, not someone else's.
    state.session = { host: { id: 'h9', name: 'Nobody' } }
    const empty = await (await get('?month=2026-07')).text()
    expect(empty).toContain('Totals,,,0.00,0.00,0.00,0.00,0.00,0.00')
  })

  it('downloads a CSV whose totals are the Earnings figures for that month', async () => {
    const res = await get('?month=2026-07')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/csv; charset=utf-8')
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="statement-2026-07.csv"')
    const csv = await res.text()
    // What the Earnings page reads, for the same rows, cut at the month start.
    const all = await getHostRevenue(createServerClient(), 'h1')
    const fromAugust = await getHostRevenue(createServerClient(), 'h1', { sinceIso: '2026-07-31T23:00:00.000Z' })
    const july = {
      ticket: all.totals.ticket_sales_cents - fromAugust.totals.ticket_sales_cents,
      refunds: all.totals.refunds_cents - fromAugust.totals.refunds_cents,
      net: all.totals.net_cents - fromAugust.totals.net_cents,
    }
    expect(july).toEqual({ ticket: 9000, refunds: 0, net: 9000 - 93 })
    expect(csv).toContain(`Totals,,,${euros(july.ticket)},${euros(july.refunds)},0.00,0.93,${euros(july.net)},4.00`)
    expect(csv).toContain('Payment processing fees are recorded for 1 of 2 payments.')

    const august = await (await get('?month=2026-08')).text()
    expect(august).toContain('2026-08-03,Spring Run,Refund,,10.00,,,-10.00,')
    expect(august).toContain(`Totals,,,0.00,${euros(fromAugust.totals.refunds_cents)},0.00,0.00,${euros(fromAugust.totals.net_cents)},0.00`)
  })

  it('reads every page of a host with more than 1,000 payments', async () => {
    state.payments = Array.from({ length: 1500 }, (_, i) => paid({ id: `p${i}` }))
    const csv = await (await get('?month=2026-07')).text()
    expect(csv.split('\r\n').filter((l) => l.includes(',Sale,'))).toHaveLength(1500)
    expect(csv).toContain(`Totals,,,${euros(1500 * 4500)},`)
  })

  it('answers 500, not a short statement, when the payments read fails', async () => {
    state.paymentsError = { message: 'nope' }
    const res = await get('?month=2026-07')
    expect(res.status).toBe(500)
    expect((await res.json()).success).toBe(false)
  })
})
