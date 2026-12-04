// HIREFEE.1 — DELETE /api/hosts/[id]/hire-card: staff remove a host's saved
// card. Clears the card's display fields, the payment method id and the
// consent; the Stripe customer stays and no fee row is touched.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeBillingDb, HOST, HOST2 } from '@/lib/host-billing.test-helpers'
import { staffUser, hostParams, OTHER_ORG } from '@/lib/host-hire-fee-staff.test-helpers'

let db
vi.mock('@/lib/auth', async (orig) => ({ ...(await orig()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/host-hire-stripe', () => ({ detachReplacedCard: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

const { getCurrentUser } = await import('@/lib/auth')
const { detachReplacedCard } = await import('@/lib/host-hire-stripe')
const { DELETE } = await import('./route.js')
const remove = (hostId = HOST) => DELETE(new Request(`http://localhost/api/hosts/${hostId}/hire-card`, { method: 'DELETE' }), hostParams(hostId))
const hostOf = (id = HOST) => db.tables.event_hosts.find((h) => h.id === id)

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentUser.mockResolvedValue(staffUser('manager'))
  db = makeBillingDb()
  detachReplacedCard.mockResolvedValue('detached')
})

describe('DELETE /api/hosts/[id]/hire-card', () => {
  it('403 for staff; nothing cleared', async () => {
    getCurrentUser.mockResolvedValue(staffUser('staff'))
    expect((await remove()).status).toBe(403)
    expect(hostOf().hire_payment_method_id).toBe('pm_1')
    expect(detachReplacedCard).not.toHaveBeenCalled()
  })

  it("404 for another organisation's host; nothing cleared", async () => {
    getCurrentUser.mockResolvedValue(staffUser('owner', OTHER_ORG))
    expect((await remove()).status).toBe(404)
    expect(hostOf().hire_payment_method_id).toBe('pm_1')
    expect(detachReplacedCard).not.toHaveBeenCalled()
  })

  it('clears the card and the consent; keeps the Stripe customer, the fees and the other host', async () => {
    const feesBefore = JSON.stringify(db.tables.host_hire_fees)
    const otherBefore = JSON.stringify(hostOf(HOST2))
    const res = await remove()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, data: { card: null, consent_at: null } })
    expect(hostOf()).toMatchObject({
      stripe_customer_id: 'cus_1',
      hire_payment_method_id: null, hire_card_brand: null, hire_card_last4: null,
      hire_card_exp_month: null, hire_card_exp_year: null,
      hire_consent_at: null, hire_consent_version: null, hire_consent_by: null,
      venue_hire_fee_cents: 15000,
    })
    expect(JSON.stringify(db.tables.host_hire_fees)).toBe(feesBefore)
    expect(JSON.stringify(hostOf(HOST2))).toBe(otherBefore)
  })

  // HIREFEE.2 — the removed card is detached at Stripe, after the write.
  it('detaches the removed card only after the row no longer holds it', async () => {
    let cardAtDetach
    detachReplacedCard.mockImplementation(async () => { cardAtDetach = hostOf().hire_payment_method_id; return 'detached' })
    expect((await remove()).status).toBe(200)
    expect(detachReplacedCard).toHaveBeenCalledTimes(1)
    expect(detachReplacedCard).toHaveBeenCalledWith(db, { hostId: HOST, oldPaymentMethodId: 'pm_1', newPaymentMethodId: null })
    expect(cardAtDetach).toBeNull()
  })

  it('a failed detach never fails the removal', async () => {
    detachReplacedCard.mockResolvedValue('failed')
    expect((await remove()).status).toBe(200)
    expect(hostOf().hire_payment_method_id).toBeNull()
  })

  it('a failed removal detaches nothing', async () => {
    db = makeBillingDb({ errors: { event_hosts: { update: { message: 'boom', code: 'XX000' } } } })
    expect((await remove()).status).toBe(500)
    expect(detachReplacedCard).not.toHaveBeenCalled()
  })
})
