// STRIPEDISPUTE.1 — what actually goes over the wire to Stripe when a dispute
// is recorded. The REAL Stripe library runs against a fake fetch (the
// STRIPEACCT.1 lesson: a mocked client cannot tell whether the connected
// account travels as the Stripe-Account header or as a refused parameter).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Stripe from 'stripe'

vi.mock('./ops-alerts', () => ({ sendOpsAlert: vi.fn(async () => ({ channel: 'email' })) }))
vi.mock('./dispute-master-alert', () => ({ alertMastersOfDispute: vi.fn(async () => true) }))
vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

const requests = []
const answers = []
const fakeFetch = async (url, init) => {
  requests.push({
    url: String(url),
    method: init?.method,
    headers: Object.fromEntries((Array.isArray(init?.headers) ? init.headers : Object.entries(init?.headers || {})).map(([k, v]) => [String(k).toLowerCase(), v])),
  })
  return new Response(JSON.stringify(answers.shift() ?? {}), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
}
const client = new Stripe('sk_test_wire', { httpClient: Stripe.createFetchHttpClient(fakeFetch), maxNetworkRetries: 0, telemetry: false })

const { recordStripeDispute } = await import('./stripe-disputes.js')
const { logWarn } = await import('./log')

beforeEach(() => { requests.length = 0; answers.length = 0; vi.clearAllMocks() })

describe('recordStripeDispute names the connected account in the header, never as a parameter', () => {
  it('the dispute re-read and the session lookup both carry Stripe-Account', async () => {
    answers.push(
      { id: 'du_1', object: 'dispute', status: 'needs_response', payment_intent: 'pi_1', amount: 4500, currency: 'eur' },
      { object: 'list', data: [] },
    )
    const db = { from: () => { throw new Error('no database read expected for a charge that is not ours') } }
    const out = await recordStripeDispute(db, { type: 'charge.dispute.created', account: 'acct_host', data: { object: { id: 'du_1', payment_intent: 'pi_1' } } }, client)
    expect(out).toEqual({ recorded: false, reason: 'not_ours' })
    expect(logWarn).not.toHaveBeenCalled() // the re-read was accepted, not refused
    expect(requests).toHaveLength(2)
    const [read, list] = requests
    expect(read.method).toBe('GET')
    expect(read.url).toMatch(/\/v1\/disputes\/du_1$/) // no query string at all
    expect(read.headers['stripe-account']).toBe('acct_host')
    expect(list.method).toBe('GET')
    expect(list.url).toMatch(/\/v1\/checkout\/sessions\?/)
    expect(Object.fromEntries(new URL(list.url).searchParams)).toEqual({ payment_intent: 'pi_1', limit: '1' })
    expect(list.headers['stripe-account']).toBe('acct_host')
    for (const req of requests) expect(req.url).not.toMatch(/stripeAccount/i)
  })
})
