// HIREFEE.1 — GET /api/host/billing: the signed-in host's fee setting, card,
// consent and their own fees (never another host's), with no internal lease.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  makeBillingDb, hostRow, feeRow, hostSession, HOST, HOST2, FEE, FEE_OLD, FEE2, EV, EV_OLD, EV2, eventRow,
} from '@/lib/host-billing.test-helpers'

let session
let db
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => session) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))

const { GET } = await import('./route.js')
const get = () => GET(new Request('http://localhost/api/host/billing'), {})

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'pk_test_x')
  session = hostSession()
  db = makeBillingDb({
    events: [eventRow(), eventRow({ id: EV_OLD, name: 'Autumn Relay', race_date: '2026-11-14' }), eventRow({ id: EV2, host_id: HOST2 })],
    fees: [
      feeRow({ id: FEE_OLD, race_event_id: EV_OLD, status: 'charged', charge_due_at: '2026-11-12T09:00:00.000Z', charged_at: '2026-11-12T09:01:00.000Z', paid_via: 'auto' }),
      feeRow({ status: 'charging', next_attempt_at: '2026-12-10T09:00:00.000Z' }),
      feeRow({ id: FEE2, race_event_id: EV2, host_id: HOST2 }),
    ],
  })
})
afterEach(() => vi.unstubAllEnvs())

describe('GET /api/host/billing', () => {
  it('401 without a host session', async () => {
    session = null
    expect((await get()).status).toBe(401)
  })

  it("returns the host's fee, card, consent and only their own fees, newest first", async () => {
    const res = await get()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data).toMatchObject({
      fee_cents: 15000,
      currency: 'EUR',
      card: { brand: 'visa', last4: '4242', exp_month: 12, exp_year: 2030 },
      consent_at: '2026-11-01T10:00:00.000Z',
      publishable_key_present: true,
    })
    expect(body.data.fees.map((f) => f.id)).toEqual([FEE, FEE_OLD])
    expect(body.data.fees[0]).toEqual({
      id: FEE, event_id: EV, event_name: 'Winter Throwdown', race_date: '2026-12-12', amount_cents: 15000,
      status: 'charging', charge_due_at: '2026-12-10T09:00:00.000Z', charged_at: null, state_label: 'Due Thu 10 Dec',
    })
    expect(body.data.fees[1]).toMatchObject({ event_name: 'Autumn Relay', state_label: 'Paid 12 Nov' })
  })

  it('never exposes the charge lease, the card id, the customer, failure text or the refund reason', async () => {
    Object.assign(db.tables.host_hire_fees[0], { status: 'charged', refunded_amount_cents: 5000, refund_reason: 'Staff-only note' })
    const text = JSON.stringify(await (await get()).json())
    for (const key of ['next_attempt_at', 'payment_method_id', 'stripe_customer_id', 'hire_payment_method_id', 'failure_message', 'hire_consent_by', 'stripe_payment_intent_id', 'refund_reason']) {
      expect(text).not.toContain(key)
    }
    expect(text).not.toContain('pm_1')
    expect(text).not.toContain('cus_1')
    expect(text).not.toContain('Staff-only note')
  })

  it('card is null when none is saved; key presence follows the env', async () => {
    vi.stubEnv('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', '')
    db = makeBillingDb({ hosts: [hostRow({ hire_payment_method_id: null, hire_card_brand: null, hire_card_last4: null, hire_consent_at: null })], fees: [] })
    const { data } = await (await get()).json()
    expect(data).toMatchObject({ card: null, consent_at: null, fees: [], publishable_key_present: false })
  })

  it('reads only by the session host id', async () => {
    await get()
    const feeReads = db.calls.filter((c) => c.table === 'host_hire_fees')
    expect(feeReads.length).toBeGreaterThan(0)
    for (const c of feeReads) expect(c.filters).toContainEqual({ column: 'host_id', op: 'eq', value: HOST })
  })
})
