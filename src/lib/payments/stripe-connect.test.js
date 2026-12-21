// Stripe Connect refund adapter (EVENTS-HOST.7). Refunds attach to the
// PaymentIntent on the HOST's connected account; the full-refund path also
// returns UN1T's booking fee via refund_application_fee. getStripe is mocked
// so these assert the exact Stripe call shape without a network round-trip.

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { retrieve, create, sessionsCreate, accountsRetrieve, accountsCreate } = vi.hoisted(() => ({
  retrieve: vi.fn(), create: vi.fn(), sessionsCreate: vi.fn(), accountsRetrieve: vi.fn(), accountsCreate: vi.fn(),
}))

vi.mock('../stripe', () => ({
  getStripe: () => ({
    checkout: { sessions: { retrieve, create: sessionsCreate } },
    refunds: { create },
    accounts: { retrieve: accountsRetrieve, create: accountsCreate },
  }),
}))

const { refundPayment, createPayment, getPayment, retrieveAccountStatus, createConnectedAccount } = await import('./stripe-connect.js')

beforeEach(() => {
  retrieve.mockReset()
  create.mockReset()
  sessionsCreate.mockReset()
  retrieve.mockResolvedValue({ id: 'cs_1', payment_intent: 'pi_123' })
  create.mockResolvedValue({ id: 're_456' })
  sessionsCreate.mockResolvedValue({ id: 'cs_new', client_secret: 'cs_new_secret', url: 'https://hosted.example/x' })
})

describe('stripe-connect createPayment (embedded checkout)', () => {
  const base = {
    amountCents: 4700, currency: 'EUR', description: 'Test Race — race entry',
    returnUrl: 'https://crm.test/event/x/confirmed?registration=r1',
    cancelUrl: 'https://crm.test/event/x', metadata: { race_registration_id: 'r1' },
    connectedAccountId: 'acct_host', applicationFeeCents: 200,
  }

  it('requires the connected account id (fails before any Stripe call)', async () => {
    await expect(createPayment({ ...base, connectedAccountId: null })).rejects.toThrow(/connected account/)
    expect(sessionsCreate).not.toHaveBeenCalled()
  })

  it('creates an EMBEDDED session (ui_mode) and returns the client secret, not a hosted url', async () => {
    const res = await createPayment(base)
    const [params, opts] = sessionsCreate.mock.calls[0]
    // Embedded, not hosted redirect.
    expect(params.ui_mode).toBe('embedded_page')
    expect(params.return_url).toBe(base.returnUrl)
    expect(params.redirect_on_completion).toBe('if_required')
    // Hosted-only fields must be ABSENT (Stripe rejects them in embedded mode).
    expect(params.success_url).toBeUndefined()
    expect(params.cancel_url).toBeUndefined()
    // Direct charge on the host account with UN1T's booking fee skimmed.
    expect(opts).toEqual({ stripeAccount: 'acct_host' })
    expect(params.payment_intent_data).toEqual({ application_fee_amount: 200 })
    // Two line items: ticket portion (amount − fee) + the booking fee.
    expect(params.line_items[0].price_data.unit_amount).toBe(4500)
    expect(params.line_items[1].price_data.unit_amount).toBe(200)
    // The buyer renders the widget against the client secret; no url.
    expect(res).toEqual({
      providerRef: 'cs_new',
      checkoutToken: 'cs_new_secret',
      checkoutUrl: null,
      state: 'pending',
      amountCents: 4700,
    })
  })

  it('omits the application fee entirely when it is 0', async () => {
    await createPayment({ ...base, applicationFeeCents: 0 })
    const [params] = sessionsCreate.mock.calls[0]
    expect(params.payment_intent_data).toBeUndefined()
    expect(params.line_items).toHaveLength(1)
    expect(params.line_items[0].price_data.unit_amount).toBe(4700)
  })
})

// STRIPERECON.1 — the buyer's address and the session's life. Before this the
// adapter dropped both, so a session always lived Stripe's 24 hours even when
// the event held an unpaid place for less: the place was released and resold,
// and the first buyer could still pay.
describe('stripe-connect createPayment: buyer email and session expiry', () => {
  const base = {
    amountCents: 4700, currency: 'EUR', description: 'Test Race — race entry',
    returnUrl: 'https://crm.test/event/x/confirmed?registration=r1',
    metadata: { race_registration_id: 'r1' }, connectedAccountId: 'acct_host', applicationFeeCents: 200,
  }
  const NOW_MS = Date.parse('2026-12-19T12:00:00Z')
  const NOW_S = NOW_MS / 1000
  const sent = async (extra) => {
    sessionsCreate.mockClear()
    vi.useFakeTimers()
    vi.setSystemTime(NOW_MS)
    try {
      await createPayment({ ...base, ...extra })
    } finally {
      vi.useRealTimers()
    }
    return sessionsCreate.mock.calls[0]
  }

  it('sends the buyer address as customer_email', async () => {
    const [params] = await sent({ customer: { email: ' buyer@example.test ', fullName: 'Test Buyer' } })
    expect(params.customer_email).toBe('buyer@example.test')
  })
  it.each([undefined, null, {}, { email: '' }, { email: 'not-an-address' }, { email: 'a b@example.test' }, { email: 42 }])(
    'leaves customer_email out for %j (a bad optional value never loses a payment)', async (customer) => {
      const [params] = await sent({ customer })
      expect('customer_email' in params).toBe(false)
    })

  it('a session Stripe refuses for the address is created once more without it', async () => {
    for (const err of [
      Object.assign(new Error('Invalid email address'), { type: 'StripeInvalidRequestError', code: 'email_invalid' }),
      Object.assign(new Error('Invalid email'), { type: 'StripeInvalidRequestError', param: 'customer_email' }),
    ]) {
      sessionsCreate.mockReset()
      sessionsCreate.mockRejectedValueOnce(err).mockResolvedValue({ id: 'cs_retry', client_secret: 's' })
      const res = await createPayment({ ...base, customer: { email: 'buyer@example.test' }, expirePendingAfter: 'PT2H' })
      expect(res.providerRef).toBe('cs_retry')
      expect(sessionsCreate).toHaveBeenCalledTimes(2)
      const [first, second] = sessionsCreate.mock.calls.map(([params]) => params)
      expect(first.customer_email).toBe('buyer@example.test')
      expect('customer_email' in second).toBe(false)
      expect(second).toEqual(Object.fromEntries(Object.entries(first).filter(([k]) => k !== 'customer_email')))
      expect(sessionsCreate.mock.calls[1][1]).toEqual({ stripeAccount: 'acct_host' })
    }
  })
  it('a second refusal, any other error, or an email error with no address sent is thrown with no retry loop', async () => {
    const emailErr = Object.assign(new Error('Invalid email address'), { type: 'StripeInvalidRequestError', code: 'email_invalid' })
    sessionsCreate.mockReset()
    sessionsCreate.mockRejectedValue(emailErr)
    await expect(createPayment({ ...base, customer: { email: 'buyer@example.test' } })).rejects.toBe(emailErr)
    expect(sessionsCreate).toHaveBeenCalledTimes(2)

    const other = Object.assign(new Error('No such account'), { type: 'StripePermissionError', statusCode: 403 })
    sessionsCreate.mockReset()
    sessionsCreate.mockRejectedValue(other)
    await expect(createPayment({ ...base, customer: { email: 'buyer@example.test' } })).rejects.toBe(other)
    expect(sessionsCreate).toHaveBeenCalledTimes(1)

    sessionsCreate.mockReset()
    sessionsCreate.mockRejectedValue(emailErr)
    await expect(createPayment(base)).rejects.toBe(emailErr)
    expect(sessionsCreate).toHaveBeenCalledTimes(1)
  })

  it('a hold shorter than a day ends the session with the hold', async () => {
    const [params] = await sent({ expirePendingAfter: 'PT2H' })
    expect(params.expires_at).toBe(NOW_S + 2 * 3600)
  })
  it('reads days, hours and minutes', async () => {
    expect((await sent({ expirePendingAfter: 'PT1H30M' }))[0].expires_at).toBe(NOW_S + 90 * 60)
    expect((await sent({ expirePendingAfter: 'pt45m' }))[0].expires_at).toBe(NOW_S + 45 * 60)
  })
  it('a hold of a day or more is capped just under Stripe\'s 24 hours', async () => {
    const cap = NOW_S + 24 * 3600 - 60
    expect((await sent({ expirePendingAfter: 'PT48H' }))[0].expires_at).toBe(cap)
    expect((await sent({ expirePendingAfter: 'PT24H' }))[0].expires_at).toBe(cap)
    expect((await sent({ expirePendingAfter: 'P30D' }))[0].expires_at).toBe(cap)
  })
  it('a hold under Stripe\'s 30-minute minimum is floored just above it', async () => {
    expect((await sent({ expirePendingAfter: 'PT5M' }))[0].expires_at).toBe(NOW_S + 31 * 60)
    expect((await sent({ expirePendingAfter: 'PT30M' }))[0].expires_at).toBe(NOW_S + 31 * 60)
  })
  it.each([undefined, null, '', 'soon', 'PT', 'PT0M', 'P1W', 7200])('leaves expires_at out for %j (Stripe\'s default applies)', async (expirePendingAfter) => {
    const [params] = await sent({ expirePendingAfter })
    expect('expires_at' in params).toBe(false)
  })
  it('never hands the caller\'s idempotency key to Stripe', async () => {
    const [, opts] = await sent({ idempotencyKey: 'r1', expirePendingAfter: 'PT2H', customer: { email: 'buyer@example.test' } })
    expect(opts).toEqual({ stripeAccount: 'acct_host' })
  })
})

// HOSTSETUP.1
describe('stripe-connect onboarding: request options', () => {
  beforeEach(() => {
    accountsRetrieve.mockReset()
    accountsCreate.mockReset()
    accountsRetrieve.mockResolvedValue({ charges_enabled: true, payouts_enabled: false, details_submitted: true, requirements: { currently_due: ['x'] } })
    accountsCreate.mockResolvedValue({ id: 'acct_new' })
  })

  it('retrieveAccountStatus passes a timeout and a retry count in the LAST argument, and nothing by default', async () => {
    expect(await retrieveAccountStatus('acct_1')).toEqual({ chargesEnabled: true, payoutsEnabled: false, detailsSubmitted: true, requirementsCurrentlyDue: ['x'] })
    expect(accountsRetrieve).toHaveBeenLastCalledWith('acct_1')
    await retrieveAccountStatus('acct_1', { timeoutMs: 4000, maxNetworkRetries: 0 })
    expect(accountsRetrieve).toHaveBeenLastCalledWith('acct_1', undefined, { timeout: 4000, maxNetworkRetries: 0 })
  })

  it('createConnectedAccount hands Stripe the idempotency key as a request option, only when given one', async () => {
    expect(await createConnectedAccount({ name: 'A host', email: 'host@example.test', hostId: 'h1', idempotencyKey: 'k1' })).toBe('acct_new')
    expect(accountsCreate).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'standard', email: 'host@example.test', metadata: { un1t_host_id: 'h1', un1t_location_id: '' } }), { idempotencyKey: 'k1' })
    await createConnectedAccount({ name: 'A host', hostId: 'h1' })
    expect(accountsCreate.mock.calls.at(-1)[1]).toBeUndefined()
  })
})

describe('stripe-connect getPayment: a caller with its own deadline', () => {
  it('passes a timeout and a retry count as request options, and neither by default', async () => {
    retrieve.mockResolvedValue({ id: 'cs_1', payment_status: 'paid', amount_total: 4700 })
    expect(await getPayment('cs_1', { connectedAccountId: 'acct_host' })).toEqual({ state: 'completed', amountCents: 4700 })
    expect(retrieve).toHaveBeenLastCalledWith('cs_1', undefined, { stripeAccount: 'acct_host' })
    await getPayment('cs_1', { connectedAccountId: 'acct_host', timeoutMs: 3000, maxNetworkRetries: 1 })
    expect(retrieve).toHaveBeenLastCalledWith('cs_1', undefined, { stripeAccount: 'acct_host', timeout: 3000, maxNetworkRetries: 1 })
  })
  it('a session that needed no payment is completed, as the webhook settles it', async () => {
    retrieve.mockResolvedValue({ id: 'cs_1', status: 'complete', payment_status: 'no_payment_required', amount_total: 0 })
    expect(await getPayment('cs_1', { connectedAccountId: 'acct_host' })).toEqual({ state: 'completed', amountCents: 0 })
    retrieve.mockResolvedValue({ id: 'cs_1', status: 'complete', payment_status: 'unpaid', amount_total: 4700 })
    expect((await getPayment('cs_1', { connectedAccountId: 'acct_host' })).state).toBe('pending')
  })
  it('an expired session reads as cancelled, an open one as pending', async () => {
    retrieve.mockResolvedValue({ id: 'cs_1', status: 'expired', payment_status: 'unpaid', amount_total: 4700 })
    expect((await getPayment('cs_1', { connectedAccountId: 'acct_host' })).state).toBe('cancelled')
    retrieve.mockResolvedValue({ id: 'cs_1', status: 'open', payment_status: 'unpaid', amount_total: 4700 })
    expect((await getPayment('cs_1', { connectedAccountId: 'acct_host' })).state).toBe('pending')
  })
})

describe('stripe-connect refundPayment', () => {
  it('requires the connected account id (fails before any Stripe call)', async () => {
    await expect(refundPayment('cs_1', { amountCents: 500 })).rejects.toThrow(/connected account/)
    expect(retrieve).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })

  it('refunds the PaymentIntent on the connected account and returns the refund id', async () => {
    const res = await refundPayment('cs_1', {
      amountCents: 4500,
      connectedAccountId: 'acct_host',
      idempotencyKey: 'refund:o1:4500',
    })
    // (id, params, options): the account is an OPTION, never the second argument
    // (STRIPEACCT.1; stripe-connect.wire.test.js proves it on the wire).
    expect(retrieve).toHaveBeenCalledWith('cs_1', undefined, { stripeAccount: 'acct_host' })
    expect(create).toHaveBeenCalledTimes(1)
    const [params, opts] = create.mock.calls[0]
    expect(params.payment_intent).toBe('pi_123')
    expect(params.amount).toBe(4500)
    // partial-style refund: the booking fee is retained (no refund_application_fee)
    expect(params.refund_application_fee).toBeUndefined()
    expect(opts).toEqual({ stripeAccount: 'acct_host', idempotencyKey: 'refund:o1:4500' })
    expect(res).toEqual({ refundId: 're_456' })
  })

  it('on a full refund also returns UN1T’s booking fee (refund_application_fee)', async () => {
    await refundPayment('cs_1', { amountCents: 4700, connectedAccountId: 'acct_host', refundApplicationFee: true })
    const [params] = create.mock.calls[0]
    expect(params.refund_application_fee).toBe(true)
  })

  it('throws when the session has no payment_intent (not paid) — no refund attempted', async () => {
    retrieve.mockResolvedValue({ id: 'cs_1', payment_intent: null })
    await expect(refundPayment('cs_1', { amountCents: 500, connectedAccountId: 'acct_host' }))
      .rejects.toThrow(/payment_intent/)
    expect(create).not.toHaveBeenCalled()
  })

  it('omits amount when amountCents is 0/absent (Stripe refunds the full remaining charge)', async () => {
    await refundPayment('cs_1', { connectedAccountId: 'acct_host' })
    const [params] = create.mock.calls[0]
    expect(params.amount).toBeUndefined()
  })
})

// REFUNDCANCEL.1 — the refund carries the CRM refund row's id, so the
// charge.refunded webhook can tell this refund from one made in Stripe's dashboard.
describe('stripe-connect refundPayment: the refund row id', () => {
  it('rides as metadata when given, and is absent otherwise', async () => {
    await refundPayment('cs_1', { amountCents: 500, connectedAccountId: 'acct_host', refundRowId: 'rf-1' })
    expect(create.mock.calls.at(-1)[0].metadata).toEqual({ un1t_order_refund_id: 'rf-1' })
    await refundPayment('cs_1', { amountCents: 500, connectedAccountId: 'acct_host' })
    expect(create.mock.calls.at(-1)[0].metadata).toBeUndefined()
  })
})
