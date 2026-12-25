// HOSTPORTAL.1 — /host/earnings: balance, all time, by event, payouts, statements.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { HOST_META } from '@/components/host/host-ui'

const redirect = vi.fn((url) => { throw new Error(`REDIRECT:${url}`) })
vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect }))

const state = { session: null, revenue: null, revenueThrows: false }

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => state.session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({}) }))
vi.mock('@/lib/host-revenue', () => ({
  getHostRevenue: vi.fn(async () => {
    if (state.revenueThrows) throw new Error('boom')
    return state.revenue
  }),
}))
vi.mock('@/components/host/HostPayouts', () => ({
  HostPayoutsProvider: function HostPayoutsProvider({ children }) { return children },
  HostBalance: function HostBalance() { return null },
  HostPayoutList: function HostPayoutList() { return null },
}))
vi.mock('@/components/host/HostStatements', () => ({ default: function HostStatements() { return null } }))

const { default: Page } = await import('./page.js')
const { logWarn } = await import('@/lib/log')
const { HostPayoutsProvider, HostBalance, HostPayoutList } = await import('@/components/host/HostPayouts')
const { default: HostStatements } = await import('@/components/host/HostStatements')

function walk(el, visit) {
  if (!el || typeof el !== 'object') return
  if (Array.isArray(el)) { el.forEach((c) => walk(c, visit)); return }
  visit(el)
  walk(el.props?.children, visit)
}
function all(el, type) { const out = []; walk(el, (n) => { if (n.type === type) out.push(n) }); return out }
function text(el) {
  let s = ''
  const go = (n) => {
    if (n == null || typeof n === 'boolean') return
    if (typeof n === 'string' || typeof n === 'number') { s += n; return }
    if (Array.isArray(n)) { n.forEach(go); return }
    go(n.props?.children)
  }
  go(el)
  return s
}
function tileLabels(el) {
  const out = []
  walk(el, (n) => {
    if (n.type === 'p' && n.props?.className === HOST_META) out.push(text(n))
  })
  return out
}
function hrefs(el) { const out = []; walk(el, (n) => { if (n.props?.href) out.push(n.props.href) }); return out }

// HOSTEARN.1 — figures as host-revenue.js returns them: buyers were charged
// 500.00, of which 25.00 was booking fees; 10.00 was refunded.
const totals = {
  paidCount: 5, gross_cents: 50000, fee_cents: 2500, booking_fee_cents: 2500,
  ticket_sales_cents: 47500, refunds_cents: 1000, disputes_cents: 0,
  processing_fee_cents: 0, fee_expected_count: 5, fee_known_count: 0,
  net_cents: 46500, net_basis: 'before_fees',
}
const withFees = { ...totals, processing_fee_cents: 900, fee_known_count: 5, net_cents: 45600, net_basis: 'after_fees' }
const perEvent = [
  { event_id: 'e1', name: 'Autumn Run', race_date: '2026-10-01', paidCount: 3, gross_cents: 30000, ticket_sales_cents: 28500, net_cents: 28500, net_basis: 'before_fees' },
  { event_id: 'e2', name: 'Winter Run', race_date: '2026-09-01', paidCount: 2, gross_cents: 20000, ticket_sales_cents: 19000, net_cents: 18000, net_basis: 'before_fees' },
]

beforeEach(() => {
  redirect.mockClear()
  logWarn.mockClear()
  state.session = { host: { id: 'h1', payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_1' } }
  state.revenue = { currency: 'EUR', totals, perEvent }
  state.revenueThrows = false
})

describe('host earnings page', () => {
  it('redirects to login without a session', async () => {
    state.session = null
    await expect(Page()).rejects.toThrow('REDIRECT:/host/login')
  })

  it('wraps everything in one payouts provider, in order', async () => {
    const el = await Page()
    expect(el.type).toBe(HostPayoutsProvider)
    const order = []
    walk(el, (n) => {
      if (n.type === 'h1') order.push('h1')
      if (n.type === HostBalance) order.push('balance')
      if (n.type === HostPayoutList) order.push('payouts')
      if (n.type === HostStatements) order.push('statements')
      if (n.type === 'h2') order.push(text(n))
    })
    expect(order).toEqual(['h1', 'balance', 'All time', 'By event', 'payouts', 'statements'])
    expect(text(all(el, 'h1')[0])).toBe('Earnings')
  })

  it('labels every figure: gross ticket sales, refunds, processing fees and net', async () => {
    state.revenue = { currency: 'EUR', totals: withFees, perEvent }
    const el = await Page()
    expect(tileLabels(el)).toEqual(['Gross ticket sales', 'Refunds', 'Payment processing fees', 'Net'])
    const t = text(el)
    expect(t).toContain('Gross ticket sales€475.00')
    expect(t).toContain('Refunds€10.00')
    expect(t).toContain('Payment processing fees€9.00')
    expect(t).toContain('Net€456.00')
    expect(t).toContain('5 paid bookings · €456.00 net')
    expect(t).not.toContain('before processing fees')
  })

  it('never shows what buyers were charged, booking fee included, as the host\'s money', async () => {
    const t = text(await Page())
    expect(t).not.toContain('€500.00')
    expect(t).not.toContain('€25.00')
    expect(t).toContain('The booking fee is paid by the buyer on top of the ticket price')
  })

  it('says a processing fee is not recorded instead of showing zero, and calls the net before fees', async () => {
    const el = await Page()
    expect(tileLabels(el)).toEqual(['Gross ticket sales', 'Refunds', 'Payment processing fees', 'Net before processing fees'])
    const t = text(el)
    expect(t).toContain('Payment processing feesNot recorded')
    expect(t).not.toContain('Payment processing fees€0.00')
    expect(t).toContain('Net before processing fees€465.00')
    expect(t).toContain('5 paid bookings · €465.00 net before processing fees')
    expect(t).toContain('your Stripe dashboard has the exact payouts')
  })

  it('tells a Stripe host what these figures cannot see', async () => {
    const t = text(await Page())
    expect(t).toContain('These figures come from the bookings and refunds made here.')
    expect(t).toContain('A refund made directly in Stripe, and Stripe\'s own dispute fees, can differ.')
    expect(t).toContain('Your Stripe dashboard is the record of your payouts.')
    state.session = { host: { id: 'h1', payment_provider: 'revolut' } }
    expect(text(await Page())).not.toContain('Stripe')
  })

  it('shows the recorded fees and how many payments they cover when only some are recorded', async () => {
    state.revenue = { currency: 'EUR', totals: { ...totals, processing_fee_cents: 360, fee_known_count: 2, net_cents: 46140, net_basis: 'partial_fees' }, perEvent }
    const el = await Page()
    const t = text(el)
    expect(t).toContain('Payment processing fees€3.60for 2 of 5 payments')
    expect(tileLabels(el)).toContain('Net before some processing fees')
    expect(tileLabels(el)).not.toContain('Net before processing fees')
    expect(t).toContain('Net before some processing fees€461.40')
    expect(t).toContain('net before some processing fees')
  })

  it('shows a non-Stripe host sales, refunds and what is left, with no fee or net wording', async () => {
    state.session = { host: { id: 'h1', payment_provider: 'revolut' } }
    const el = await Page()
    expect(tileLabels(el)).toEqual(['Gross ticket sales', 'Refunds', 'After refunds'])
    const t = text(el)
    expect(t).toContain('After refunds€465.00')
    expect(t).not.toContain('Net')
    expect(t).not.toContain('net')
    expect(t).not.toContain('processing')
    expect(t).not.toContain('booking fee')
    expect(t).not.toContain('Stripe')
  })

  it('shows the Stripe link only for a connected Stripe host', async () => {
    let el = await Page()
    expect(hrefs(el)).toContain('https://dashboard.stripe.com')
    state.session = { host: { id: 'h1', payment_provider: 'stripe_connect', stripe_connected_account_id: null } }
    el = await Page()
    expect(hrefs(el)).not.toContain('https://dashboard.stripe.com')
  })

  it('lists by-event rows with the same net, linking to the event', async () => {
    const el = await Page()
    const t = text(el)
    expect(t).toContain('Autumn Run')
    expect(t).toContain('3 sold')
    expect(t).toContain('€285.00')
    // Winter Run: 190.00 of tickets, 10.00 refunded.
    expect(t).toContain('€180.00')
    expect(t).not.toContain('€200.00')
    expect(hrefs(el)).toEqual(expect.arrayContaining(['/host/events/e1', '/host/events/e2']))
  })

  it('logs a warning when the revenue read throws', async () => {
    state.revenueThrows = true
    await Page()
    expect(logWarn).toHaveBeenCalledWith('host-earnings', 'revenue read failed', { err: expect.any(Error) })
  })

  it('shows the unavailable line when revenue throws', async () => {
    state.revenueThrows = true
    const el = await Page()
    expect(text(el)).toContain('Revenue is unavailable right now.')
    expect(tileLabels(el)).toHaveLength(0)
    expect(all(el, HostStatements)).toHaveLength(1)
  })

  it('shows no tiles or by-event rows when nothing has sold', async () => {
    state.revenue = { currency: 'EUR', totals: { ...totals, paidCount: 0 }, perEvent: [] }
    const el = await Page()
    expect(text(el)).toContain('No ticket sales yet.')
    expect(tileLabels(el)).toHaveLength(0)
    expect(text(el)).not.toContain('By event')
  })

  it('passes no function props to the client components', async () => {
    const el = await Page()
    for (const type of [HostPayoutsProvider, HostBalance, HostPayoutList, HostStatements]) {
      for (const n of all(el, type)) {
        expect(Object.entries(n.props).filter(([k, v]) => k !== 'children' && typeof v === 'function')).toEqual([])
      }
    }
  })

  // STRIPEDISPUTE.1
  it('shows a Disputes held tile only when money is disputed, and the net is already less it', async () => {
    let el = await Page()
    expect(tileLabels(el)).not.toContain('Disputes held')
    state.revenue = { currency: 'EUR', totals: { ...totals, disputes_cents: 4700, net_cents: 41800 }, perEvent }
    el = await Page()
    expect(tileLabels(el)).toEqual(['Gross ticket sales', 'Refunds', 'Disputes held', 'Payment processing fees', 'Net before processing fees'])
    expect(text(el)).toContain('Disputes held€47.00')
    expect(text(el)).toContain('5 paid bookings · €418.00 net before processing fees')
  })
})
