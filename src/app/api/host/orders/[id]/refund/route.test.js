// REFUNDCANCEL.2 — POST /api/host/orders/[id]/refund: a host refunds an entry
// of their own event through the same core as staff.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({ fake: 'db' })) }))
vi.mock('@/lib/log', () => ({ logError: vi.fn() }))
const resolveHostOrder = vi.fn()
vi.mock('@/lib/host-refund', () => ({ resolveHostOrder: (...a) => resolveHostOrder(...a) }))
const runOrderRefund = vi.fn()
vi.mock('@/lib/order-refund', () => ({ runOrderRefund: (...a) => runOrderRefund(...a) }))

const { getCurrentHost } = await import('@/lib/host-auth')
const { POST } = await import('./route.js')

const ORDER = { id: 'o1', source_type: 'race_registration' }
const SESSION = { email: 'host@example.com', host: { id: 'h1', name: 'Run Club', stripe_connected_account_id: 'acct_h1' } }
const post = (body) => POST(
  new Request('http://localhost/api/host/orders/o1/refund', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ id: 'o1' }) },
)

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentHost.mockResolvedValue(SESSION)
  resolveHostOrder.mockResolvedValue(ORDER)
  runOrderRefund.mockResolvedValue({ status: 200, body: { success: true, data: { order_id: 'o1', booking_outcome: 'kept' } } })
})

describe('POST /api/host/orders/[id]/refund', () => {
  it('401 without a host session, before anything is read', async () => {
    getCurrentHost.mockResolvedValue(null)
    expect((await post({ reason: 'x' })).status).toBe(401)
    expect(resolveHostOrder).not.toHaveBeenCalled()
  })
  it("404 for an order that is not an entry of the host's own event, and nothing is refunded", async () => {
    resolveHostOrder.mockResolvedValue(null)
    const res = await post({ reason: 'x' })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ success: false, error: 'Not found' })
    expect(runOrderRefund).not.toHaveBeenCalled()
  })
  it('fences by the signed-in host and the order in the URL', async () => {
    await post({ reason: 'Cannot attend' })
    expect(resolveHostOrder).toHaveBeenCalledWith({ fake: 'db' }, 'h1', 'o1', { connectedAccountId: 'acct_h1' })
  })
  it('runs the shared refund core as the host, passing amount, reason and the choice through', async () => {
    const res = await post({ amount_cents: 1000, reason: ' Goodwill ', cancel_booking: false, request_id: 'request-0001' })
    expect(runOrderRefund).toHaveBeenCalledWith({ fake: 'db' }, ORDER, {
      amountCents: 1000, reason: 'Goodwill', cancelBooking: false, requestId: 'request-0001', actor: { type: 'host', id: 'h1', label: 'Run Club' },
    })
    expect(res.status).toBe(200)
    expect((await res.json()).data.booking_outcome).toBe('kept')
  })
  it('a full refund sends no amount and no choice', async () => {
    await post({ reason: 'Cancelled' })
    expect(runOrderRefund.mock.calls[0][2]).toMatchObject({ amountCents: null, cancelBooking: undefined, requestId: null })
  })
  // An admin viewing the portal AS a host is not the host. The staff refund
  // is owners and masters only; view-as must not be a way around that gate.
  it('refuses a refund under admin view-as, before any order is read', async () => {
    getCurrentHost.mockResolvedValue({ ...SESSION, email: 'admin@example.com', impersonatedBy: { id: 'u9' } })
    const res = await post({ reason: 'x' })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, code: 'view_as', error: 'Refunds are not available while viewing as a host. Refund from the Orders page.' })
    expect(resolveHostOrder).not.toHaveBeenCalled()
    expect(runOrderRefund).not.toHaveBeenCalled()
  })
  it("the core's refusal is passed on unchanged", async () => {
    runOrderRefund.mockResolvedValue({ status: 400, body: { success: false, code: 'booking_choice_required', error: 'Choose whether to cancel the booking or keep it.' } })
    const res = await post({ amount_cents: 1000, reason: 'x' })
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('booking_choice_required')
  })
  it.each([[{}], [{ reason: '   ' }], [{ reason: 'x', amount_cents: 0 }], [{ reason: 'x', amount_cents: 10.5 }], [{ reason: 'x', cancel_booking: 'yes' }], [{ reason: 'x', request_id: 'short' }]])('rejects a bad body %j', async (body) => {
    expect((await post(body)).status).toBe(400)
    expect(runOrderRefund).not.toHaveBeenCalled()
  })
})
