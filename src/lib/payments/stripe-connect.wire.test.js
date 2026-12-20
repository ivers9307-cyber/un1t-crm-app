// STRIPEACCT.1 — what actually goes over the wire to Stripe for a connected
// account. The other tests in this folder mock the Stripe client, so they
// only prove which arguments WE pass. They passed for six weeks while every
// host refund was refused: since stripe 23 a resource method is
// (id, params, options), so `retrieve(id, { stripeAccount })` sends
// stripeAccount as a QUERY PARAMETER ("Received unknown parameter:
// stripeAccount") instead of the Stripe-Account header.
//
// Here the REAL Stripe library runs against a fake fetch, and the test reads
// the request it built.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import Stripe from 'stripe'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const requests = []
const answers = []
const fakeFetch = async (url, init) => {
  requests.push({ url: String(url), method: init?.method, headers: Object.fromEntries((Array.isArray(init?.headers) ? init.headers : Object.entries(init?.headers || {})).map(([k, v]) => [String(k).toLowerCase(), v])), body: init?.body ? String(init.body) : '' })
  const body = answers.shift() ?? {}
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
}
const client = new Stripe('sk_test_wire', { httpClient: Stripe.createFetchHttpClient(fakeFetch), maxNetworkRetries: 0, telemetry: false })
vi.mock('../stripe', () => ({ getStripe: () => client }))

const { refundPayment, getPayment, createPayment } = await import('./stripe-connect.js')

beforeEach(() => { requests.length = 0; answers.length = 0 })

describe('Stripe Connect calls name the connected account in the header, never as a parameter', () => {
  it('refundPayment: the session read and the refund both carry Stripe-Account', async () => {
    answers.push({ id: 'cs_1', object: 'checkout.session', payment_intent: 'pi_1' }, { id: 're_1', object: 'refund' })
    const r = await refundPayment('cs_1', { amountCents: 100, connectedAccountId: 'acct_host', idempotencyKey: 'refund:o1:r1', refundRowId: 'r1' })
    expect(r).toEqual({ refundId: 're_1' })
    expect(requests).toHaveLength(2)
    const [read, refund] = requests
    expect(read.method).toBe('GET')
    expect(read.url).toMatch(/\/v1\/checkout\/sessions\/cs_1$/) // no query string at all
    expect(read.headers['stripe-account']).toBe('acct_host')
    expect(refund.method).toBe('POST')
    expect(refund.url).toMatch(/\/v1\/refunds$/)
    expect(refund.headers['stripe-account']).toBe('acct_host')
    expect(refund.headers['idempotency-key']).toBe('refund:o1:r1')
    const sent = new URLSearchParams(refund.body)
    expect(Object.fromEntries(sent)).toEqual({ payment_intent: 'pi_1', amount: '100', 'metadata[un1t_order_refund_id]': 'r1' })
    for (const req of requests) expect(`${req.url} ${req.body}`).not.toMatch(/stripeAccount/i)
  })

  // STRIPERECON.1 — the buyer address and the expiry go as form fields; the
  // caller's idempotency key does not go at all.
  it('createPayment: customer_email and expires_at are sent, with Stripe-Account and no Idempotency-Key of ours', async () => {
    answers.push({ id: 'cs_3', object: 'checkout.session', client_secret: 'cs_3_secret' })
    const before = Math.floor(Date.now() / 1000)
    const r = await createPayment({
      amountCents: 2000, currency: 'EUR', description: 'Test event', returnUrl: 'https://crm.example.test/back',
      metadata: { domain: 'un1t_race' }, connectedAccountId: 'acct_host', applicationFeeCents: 100,
      idempotencyKey: 'reg-1', customer: { email: 'buyer@example.test' }, expirePendingAfter: 'PT2H',
    })
    expect(r.providerRef).toBe('cs_3')
    expect(requests).toHaveLength(1)
    const [create] = requests
    expect(create.method).toBe('POST')
    expect(create.url).toMatch(/\/v1\/checkout\/sessions$/)
    expect(create.headers['stripe-account']).toBe('acct_host')
    expect(create.headers['idempotency-key']).not.toBe('reg-1')
    const form = new URLSearchParams(create.body)
    expect(form.get('customer_email')).toBe('buyer@example.test')
    const expiresAt = Number(form.get('expires_at'))
    expect(expiresAt).toBeGreaterThanOrEqual(before + 7200)
    expect(expiresAt).toBeLessThanOrEqual(before + 7200 + 5)
    expect(create.body).not.toMatch(/stripeAccount|idempotency/i)
  })

  it('getPayment: the session read carries Stripe-Account and no parameter', async () => {
    answers.push({ id: 'cs_2', object: 'checkout.session', payment_status: 'paid', amount_total: 2000 })
    expect(await getPayment('cs_2', { connectedAccountId: 'acct_host' })).toEqual({ state: 'completed', amountCents: 2000 })
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toMatch(/\/v1\/checkout\/sessions\/cs_2$/)
    expect(requests[0].headers['stripe-account']).toBe('acct_host')
  })
})

// A floor under the wire test, for Stripe calls it does not run: no server
// file may hand request options as the SECOND argument of a call that takes
// an id first. Two-argument (params, options) calls such as list() and
// create() are right as they are.
describe('no Stripe call passes its options where the params go', () => {
  const ROOT = path.resolve(import.meta.dirname, '../../..')
  const walk = (dir) => readdirSync(path.join(ROOT, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`
    if (statSync(path.join(ROOT, rel)).isDirectory()) return walk(rel)
    return /\.(js|jsx|mjs)$/.test(name) && !/\.test\./.test(name) ? [rel] : []
  })
  const ID_FIRST = /\.(retrieve|update|del|cancel|expire|capture|validate|confirm)\(\s*(?!undefined\b)[^,(){}]+,\s*(\{[^{}]*\b(stripeAccount|idempotencyKey)\b|opts\b|requestOpts\b|options\b)/
  it('in src/lib and the Stripe and host API routes', () => {
    const files = [...walk('src/lib'), ...walk('src/app/api/host'), ...walk('src/app/api/webhooks/stripe')]
    expect(files.length).toBeGreaterThan(200)
    const bad = files.filter((rel) => {
      const src = readFileSync(path.join(ROOT, rel), 'utf8')
      return src.includes('stripe') && ID_FIRST.test(src)
    })
    expect(bad).toEqual([])
  }, 60_000)
  it('the pattern catches the mistake and passes the right forms', () => {
    expect(ID_FIRST.test('stripe.checkout.sessions.retrieve(ref, { stripeAccount: acct })')).toBe(true)
    expect(ID_FIRST.test('stripe.paymentIntents.cancel(id, opts)')).toBe(true)
    expect(ID_FIRST.test('stripe.checkout.sessions.retrieve(ref, undefined, { stripeAccount: acct })')).toBe(false)
    expect(ID_FIRST.test('stripe.balance.retrieve(undefined, opts)')).toBe(false)
    expect(ID_FIRST.test('stripe.paymentMethodDomains.validate(have.id, {}, { stripeAccount: accountId })')).toBe(false)
    expect(ID_FIRST.test('stripe.accounts.retrieve(accountId)')).toBe(false)
  })
})
