// HIREFEE.1 — /host/billing server page: redirects, plain-data props, view-as.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect: vi.fn((url) => { throw new Error(`REDIRECT:${url}`) }) }))

const state = { session: null, billing: null, billingThrows: false }
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => state.session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({}) }))
vi.mock('@/lib/host-billing', () => ({
  loadHostBilling: vi.fn(async () => { if (state.billingThrows) throw new Error('boom'); return state.billing }),
}))
vi.mock('@/lib/host-org-brand', () => ({ resolveHostOrgBrand: vi.fn(async () => ({ name: 'Brand X', shortName: 'BX' })) }))
vi.mock('@/components/host/HostBillingCard', () => ({ default: function HostBillingCard() { return null } }))
vi.mock('@/components/host/HostHireFeeList', () => ({ default: function HostHireFeeList() { return null } }))

const { default: Page } = await import('./page.js')
const { default: HostBillingCard } = await import('@/components/host/HostBillingCard')
const { default: HostHireFeeList } = await import('@/components/host/HostHireFeeList')

function walk(el, visit) {
  if (!el || typeof el !== 'object') return
  if (Array.isArray(el)) { el.forEach((c) => walk(c, visit)); return }
  visit(el)
  walk(el.props?.children, visit)
}
function find(el, type) { let out = null; walk(el, (n) => { if (n.type === type) out = n }); return out }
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
const FEE = { id: 'f1', event_id: 'e1', event_name: 'Event', race_date: '2026-12-12', amount_cents: 15000, status: 'pending', charge_due_at: null, charged_at: null, state_label: 'Due Thu 10 Dec' }
const BILLING = { fee_cents: 15000, currency: 'EUR', card: null, consent_at: null, fees: [FEE] }

beforeEach(() => {
  state.session = { host: { id: 'h1', name: 'Host One' } }
  state.billing = BILLING
  state.billingThrows = false
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_x'
})

describe('host billing page', () => {
  it('redirects to login when signed out', async () => {
    state.session = null
    await expect(Page()).rejects.toThrow('REDIRECT:/host/login')
  })

  it('shows the fee line and hands plain data to the two components', async () => {
    const el = await Page()
    expect(text(el)).toContain('Venue hire: €150.00 per event, charged two days before.')
    const card = find(el, HostBillingCard)
    expect(card.props.orgName).toBe('Brand X')
    expect(card.props.viewOnly).toBe(false)
    expect(card.props.billing.publishable_key_present).toBe(true)
    const list = find(el, HostHireFeeList)
    expect(list.props.fees).toEqual([FEE])
    for (const comp of [card, list]) {
      for (const v of Object.values(comp.props)) expect(typeof v).not.toBe('function')
    }
  })

  it('hands the fee list the saved card (brand and last four only) when it has consent, and the consent wording inputs', async () => {
    state.billing = { ...BILLING, card: { brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2028 }, consent_at: '2026-11-01T10:00:00.000Z' }
    const list = find(await Page(), HostHireFeeList)
    expect(list.props.savedCard).toEqual({ brand: 'visa', last4: '4242' })
    expect(list.props.orgName).toBe('Brand X')
    expect(list.props.feeCents).toBe(15000)
  })

  it('no saved card for the fee list without a card, or a card without consent', async () => {
    expect(find(await Page(), HostHireFeeList).props.savedCard).toBeNull()
    state.billing = { ...BILLING, card: { brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2028 }, consent_at: null }
    expect(find(await Page(), HostHireFeeList).props.savedCard).toBeNull()
  })

  it('passes view-only when a staff member is viewing as the host', async () => {
    state.session = { host: { id: 'h1', name: 'Host One' }, impersonatedBy: { id: 'u1' } }
    const el = await Page()
    expect(find(el, HostBillingCard).props.viewOnly).toBe(true)
    expect(find(el, HostHireFeeList).props.viewOnly).toBe(true)
  })

  it('says no fee applies when the fee is zero and there are no rows', async () => {
    state.billing = { ...BILLING, fee_cents: 0, fees: [] }
    const el = await Page()
    expect(text(el)).toContain('No venue hire fee applies to your events')
    expect(find(el, HostBillingCard)).toBeNull()
  })

  it('still shows past fee rows when the fee is now zero', async () => {
    state.billing = { ...BILLING, fee_cents: 0 }
    expect(find(await Page(), HostHireFeeList)).not.toBeNull()
  })

  it('reports the page unavailable when the read throws, never a zero', async () => {
    state.billingThrows = true
    expect(text(await Page())).toContain('Billing is unavailable right now.')
  })
})
