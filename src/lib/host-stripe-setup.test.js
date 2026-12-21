// HOSTSETUP.1 — a host's Stripe account is made once, whoever presses and
// however often, and "ready" is only what the stored row says.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('./payments/stripe-connect', () => ({
  createConnectedAccount: vi.fn(),
  createOnboardingLink: vi.fn(),
  retrieveAccountStatus: vi.fn(),
}))
vi.mock('./payments/apple-pay-domains', () => ({ registerCheckoutDomainsForAccount: vi.fn(async () => ({ ok: true, results: [] })) }))

const { createConnectedAccount, createOnboardingLink, retrieveAccountStatus } = await import('./payments/stripe-connect')
const { registerCheckoutDomainsForAccount } = await import('./payments/apple-pay-domains')
const {
  ensureHostConnectedAccount, startHostStripeOnboarding, refreshHostStripeStatus,
  hostPaymentsState, hostOnStripeRail, hostStripeStatusUpdates, hostAccountIdempotencyKey,
  HOST_STRIPE_STATUS_TIMEOUT_MS,
} = await import('./host-stripe-setup.js')

const ORG = '00000000-0000-4000-8000-00000000000a'
const HOST = '00000000-0000-4000-8000-0000000000c1'
const HOST2 = '00000000-0000-4000-8000-0000000000c2'
const row = (over = {}) => ({
  id: HOST, organization_id: ORG, name: 'A host', email: 'host@example.test',
  payment_provider: 'stripe_connect', stripe_connected_account_id: null, charges_enabled: false,
  payouts_enabled: false, details_submitted: false, onboarding_completed_at: null,
  ...over,
})
const makeDb = (hosts, errors) => createFakeDb({
  tables: { event_hosts: hosts ?? [row(), row({ id: HOST2, name: 'Another host', email: 'other@example.test', stripe_connected_account_id: 'acct_other' })] },
  errors,
})
const stored = (db, id = HOST) => db.tables.event_hosts.find((h) => h.id === id)

// Stripe's idempotency, as the real API behaves: one key, one account.
function stripeWithIdempotency() {
  const made = new Map()
  let n = 0
  createConnectedAccount.mockImplementation(async ({ idempotencyKey }) => {
    if (idempotencyKey && made.has(idempotencyKey)) return made.get(idempotencyKey)
    n += 1
    const id = `acct_${n}`
    if (idempotencyKey) made.set(idempotencyKey, id)
    return id
  })
  return { count: () => n }
}

beforeEach(() => {
  vi.clearAllMocks()
  createOnboardingLink.mockResolvedValue('https://connect.stripe.example/link')
})

describe('hostPaymentsState', () => {
  it('reads the stored row only', () => {
    expect(hostPaymentsState(row())).toBe('none')
    expect(hostPaymentsState(row({ stripe_connected_account_id: 'acct_1' }))).toBe('started')
    expect(hostPaymentsState(row({ stripe_connected_account_id: 'acct_1', details_submitted: true }))).toBe('started')
    expect(hostPaymentsState(row({ stripe_connected_account_id: 'acct_1', charges_enabled: true }))).toBe('ready')
  })

  it('a Revolut host, or no host, has no Stripe setup', () => {
    expect(hostPaymentsState(row({ payment_provider: 'revolut' }))).toBe('not_applicable')
    expect(hostPaymentsState(null)).toBe('not_applicable')
    expect(hostOnStripeRail(row({ payment_provider: 'revolut' }))).toBe(false)
    expect(hostOnStripeRail(row())).toBe(true)
  })

  it('charges_enabled with no account id is not ready (the charge needs the id)', () => {
    expect(hostPaymentsState(row({ charges_enabled: true }))).toBe('none')
  })
})

describe('ensureHostConnectedAccount', () => {
  it('creates the account with the staff path’s parameters and a key made from the host id', async () => {
    createConnectedAccount.mockResolvedValue('acct_new')
    const db = makeDb()
    expect(await ensureHostConnectedAccount(db, stored(db))).toBe('acct_new')
    expect(createConnectedAccount).toHaveBeenCalledWith({
      name: 'A host', email: 'host@example.test', hostId: HOST, idempotencyKey: hostAccountIdempotencyKey(stored(db)),
    })
    expect(stored(db).stripe_connected_account_id).toBe('acct_new')
  })

  it('an existing account is reused and Stripe is not asked', async () => {
    const db = makeDb([row({ stripe_connected_account_id: 'acct_have' })])
    expect(await ensureHostConnectedAccount(db, stored(db))).toBe('acct_have')
    expect(createConnectedAccount).not.toHaveBeenCalled()
  })

  it('two presses that both read "no account" end with one account', async () => {
    const stripe = stripeWithIdempotency()
    const db = makeDb()
    const before = { ...stored(db) } // both requests read the row before either wrote
    const [a, b] = await Promise.all([ensureHostConnectedAccount(db, before), ensureHostConnectedAccount(db, { ...before })])
    expect(a).toBe(b)
    expect(stripe.count()).toBe(1)
    expect(stored(db).stripe_connected_account_id).toBe(a)
  })

  it('when another request stored an account first, the stored one wins and is not overwritten', async () => {
    createConnectedAccount.mockImplementation(async () => {
      // A staff member's press lands between this request's read and its write.
      stored(db).stripe_connected_account_id = 'acct_first'
      return 'acct_second'
    })
    const db = makeDb()
    expect(await ensureHostConnectedAccount(db, { ...stored(db) })).toBe('acct_first')
    expect(stored(db).stripe_connected_account_id).toBe('acct_first')
  })

  it('Stripe made the account but the row write failed: the retry finds the same account and stores it', async () => {
    const stripe = stripeWithIdempotency()
    const errors = { event_hosts: { update: { message: 'connection reset' } } }
    const db = makeDb(undefined, errors)
    await expect(ensureHostConnectedAccount(db, { ...stored(db) })).rejects.toThrow(/could not store/)
    expect(stored(db).stripe_connected_account_id).toBeNull()

    delete errors.event_hosts
    expect(await ensureHostConnectedAccount(db, { ...stored(db) })).toBe('acct_1')
    expect(stripe.count()).toBe(1)
    expect(stored(db).stripe_connected_account_id).toBe('acct_1')
  })

  it('never touches another host’s row', async () => {
    createConnectedAccount.mockResolvedValue('acct_new')
    const db = makeDb()
    await ensureHostConnectedAccount(db, stored(db))
    expect(stored(db, HOST2).stripe_connected_account_id).toBe('acct_other')
    const writes = db.calls.filter((c) => c.table === 'event_hosts' && c.op === 'update')
    expect(writes).toHaveLength(1)
    expect(writes[0].filters).toContainEqual({ column: 'id', op: 'eq', value: HOST })
  })
})

describe('the idempotency key and the one retry', () => {
  const stripeError = (type, statusCode) => Object.assign(new Error(`${type} ${statusCode}`), { type, statusCode })
  // Stripe as it behaves: a key replays whatever it first answered, a failure included.
  function stripeReplaying(firstAnswers = {}) {
    const answers = new Map()
    let n = 0
    createConnectedAccount.mockImplementation(async ({ idempotencyKey }) => {
      if (!answers.has(idempotencyKey)) {
        const planned = firstAnswers[idempotencyKey.endsWith(':retry') ? 'retry' : 'first']
        if (planned) answers.set(idempotencyKey, { error: planned })
        else { n += 1; answers.set(idempotencyKey, { id: `acct_${n}` }) }
      }
      const a = answers.get(idempotencyKey)
      if (a.error) throw a.error
      return a.id
    })
    return { count: () => n }
  }
  const keys = () => createConnectedAccount.mock.calls.map((c) => c[0].idempotencyKey)

  it('the key carries the host id and a hash of the name and email, never either in the clear', () => {
    const key = hostAccountIdempotencyKey(row())
    expect(key).toMatch(new RegExp(`^host-connect-account:${HOST}:[0-9a-f]{16}$`))
    expect(key).not.toContain('example.test')
    expect(hostAccountIdempotencyKey(row())).toBe(key)
    expect(hostAccountIdempotencyKey(row({ name: 'A renamed host' }))).not.toBe(key)
    expect(hostAccountIdempotencyKey(row({ email: 'new@example.test' }))).not.toBe(key)
    expect(hostAccountIdempotencyKey(row({ id: HOST2 }))).not.toBe(key)
    // what does not go to Stripe does not move the key
    expect(hostAccountIdempotencyKey(row({ charges_enabled: true, organization_id: 'other' }))).toBe(key)
  })

  it('a host whose name or email was edited asks under a different key', async () => {
    stripeReplaying()
    const db = makeDb()
    await ensureHostConnectedAccount(db, { ...stored(db) })
    await ensureHostConnectedAccount(db, { ...stored(db), stripe_connected_account_id: null, name: 'A renamed host' })
    expect(new Set(keys()).size).toBe(2)
  })

  it('a 500 on the first key is tried once under the retry key and one account is stored', async () => {
    const stripe = stripeReplaying({ first: stripeError('StripeAPIError', 500) })
    const db = makeDb()
    expect(await ensureHostConnectedAccount(db, { ...stored(db) })).toBe('acct_1')
    const first = hostAccountIdempotencyKey(row())
    expect(keys()).toEqual([first, `${first}:retry`])
    expect(stripe.count()).toBe(1)
    expect(stored(db).stripe_connected_account_id).toBe('acct_1')
  })

  it('pressing again, with the row write lost, replays the same path to the same account', async () => {
    const stripe = stripeReplaying({ first: stripeError('StripeAPIError', 500) })
    const errors = { event_hosts: { update: { message: 'connection reset' } } }
    const db = makeDb(undefined, errors)
    await expect(ensureHostConnectedAccount(db, { ...stored(db) })).rejects.toThrow(/could not store/)
    delete errors.event_hosts
    expect(await ensureHostConnectedAccount(db, { ...stored(db) })).toBe('acct_1')
    expect(stripe.count()).toBe(1)
    const first = hostAccountIdempotencyKey(row())
    expect(keys()).toEqual([first, `${first}:retry`, first, `${first}:retry`])
    expect(stored(db).stripe_connected_account_id).toBe('acct_1')
  })

  it('an idempotency error is retried once the same way', async () => {
    stripeReplaying({ first: stripeError('StripeIdempotencyError', 400) })
    const db = makeDb()
    expect(await ensureHostConnectedAccount(db, { ...stored(db) })).toBe('acct_1')
    expect(createConnectedAccount).toHaveBeenCalledTimes(2)
  })

  it('a 400 is a refused request: not retried, nothing stored', async () => {
    stripeReplaying({ first: stripeError('StripeInvalidRequestError', 400) })
    const db = makeDb()
    await expect(ensureHostConnectedAccount(db, { ...stored(db) })).rejects.toThrow(/StripeInvalidRequestError/)
    expect(createConnectedAccount).toHaveBeenCalledTimes(1)
    expect(stored(db).stripe_connected_account_id).toBeNull()
  })

  it('never loops: a failure on the retry key is the answer', async () => {
    stripeReplaying({ first: stripeError('StripeAPIError', 500), retry: stripeError('StripeAPIError', 503) })
    const db = makeDb()
    await expect(ensureHostConnectedAccount(db, { ...stored(db) })).rejects.toThrow(/503/)
    expect(createConnectedAccount).toHaveBeenCalledTimes(2)
    expect(stored(db).stripe_connected_account_id).toBeNull()
  })
})

describe('startHostStripeOnboarding', () => {
  it('mints the link on the host’s account with the caller’s addresses', async () => {
    createConnectedAccount.mockResolvedValue('acct_new')
    const db = makeDb()
    const url = await startHostStripeOnboarding(db, stored(db), { refreshUrl: 'https://x.example.test/r', returnUrl: 'https://x.example.test/host' })
    expect(url).toBe('https://connect.stripe.example/link')
    expect(createOnboardingLink).toHaveBeenCalledWith({ accountId: 'acct_new', refreshUrl: 'https://x.example.test/r', returnUrl: 'https://x.example.test/host' })
  })
})

describe('refreshHostStripeStatus', () => {
  const live = (charges) => ({ chargesEnabled: charges, payoutsEnabled: charges, detailsSubmitted: true, requirementsCurrentlyDue: [] })

  it('asks Stripe only for a host whose account cannot charge yet', async () => {
    const db = makeDb([row(), row({ id: HOST2, stripe_connected_account_id: 'acct_r', charges_enabled: true })])
    await refreshHostStripeStatus(db, stored(db))
    await refreshHostStripeStatus(db, stored(db, HOST2))
    await refreshHostStripeStatus(db, row({ payment_provider: 'revolut', stripe_connected_account_id: 'acct_x' }))
    expect(retrieveAccountStatus).not.toHaveBeenCalled()
  })

  it('stores what Stripe says and answers the refreshed row', async () => {
    retrieveAccountStatus.mockResolvedValue(live(true))
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })])
    const out = await refreshHostStripeStatus(db, { ...stored(db) })
    expect(out.charges_enabled).toBe(true)
    expect(hostPaymentsState(out)).toBe('ready')
    expect(stored(db).charges_enabled).toBe(true)
    expect(stored(db).onboarding_completed_at).toBeTruthy()
    expect(registerCheckoutDomainsForAccount).toHaveBeenCalledWith(db, 'acct_1')
  })

  it('the live read has a deadline and no network retries', async () => {
    retrieveAccountStatus.mockResolvedValue(live(false))
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })])
    await refreshHostStripeStatus(db, { ...stored(db) })
    expect(HOST_STRIPE_STATUS_TIMEOUT_MS).toBe(4000)
    expect(retrieveAccountStatus).toHaveBeenCalledWith('acct_1', { timeoutMs: 4000, maxNetworkRetries: 0 })
  })

  it('a timeout is a failed read: the stored row is the answer and nothing is written', async () => {
    retrieveAccountStatus.mockRejectedValue(Object.assign(new Error('Request aborted due to timeout being reached (4000ms)'), { type: 'StripeConnectionError' }))
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })])
    const out = await refreshHostStripeStatus(db, { ...stored(db) })
    expect(hostPaymentsState(out)).toBe('started')
    expect(db.calls.filter((c) => c.op === 'update')).toHaveLength(0)
  })

  it('view-as asks Stripe nothing and writes nothing', async () => {
    retrieveAccountStatus.mockResolvedValue(live(true))
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })])
    const before = { ...stored(db) }
    expect(await refreshHostStripeStatus(db, before, { viewOnly: true })).toBe(before)
    expect(retrieveAccountStatus).not.toHaveBeenCalled()
    expect(registerCheckoutDomainsForAccount).not.toHaveBeenCalled()
    expect(db.calls).toHaveLength(0)
  })

  it('a row written in the last minute is not asked about again; an older one is', async () => {
    retrieveAccountStatus.mockResolvedValue(live(false))
    const nowMs = Date.UTC(2026, 11, 1, 12, 0, 0)
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })])
    const at = (agoMs) => ({ ...stored(db), updated_at: new Date(nowMs - agoMs).toISOString() })
    await refreshHostStripeStatus(db, at(30_000), { nowMs })
    expect(retrieveAccountStatus).not.toHaveBeenCalled()
    await refreshHostStripeStatus(db, at(61_000), { nowMs })
    await refreshHostStripeStatus(db, { ...stored(db), updated_at: null }, { nowMs })
    // a stamp in the future (clock skew) proves nothing: ask
    await refreshHostStripeStatus(db, at(-5_000), { nowMs })
    expect(retrieveAccountStatus).toHaveBeenCalledTimes(3)
  })

  it('a Stripe failure leaves the stored row as the answer', async () => {
    retrieveAccountStatus.mockRejectedValue(new Error('down'))
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })])
    const out = await refreshHostStripeStatus(db, { ...stored(db) })
    expect(hostPaymentsState(out)).toBe('started')
  })

  it('a write that fails never shows ready', async () => {
    retrieveAccountStatus.mockResolvedValue(live(true))
    const db = makeDb([row({ stripe_connected_account_id: 'acct_1' })], { event_hosts: { update: { message: 'boom' } } })
    const out = await refreshHostStripeStatus(db, { ...stored(db) })
    expect(hostPaymentsState(out)).toBe('started')
    expect(registerCheckoutDomainsForAccount).not.toHaveBeenCalled()
  })
})

describe('hostStripeStatusUpdates', () => {
  it('stamps onboarding_completed_at once, the first time the account can charge', () => {
    const st = { chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, requirementsCurrentlyDue: ['x'] }
    expect(hostStripeStatusUpdates({ onboarding_completed_at: null }, st, Date.UTC(2026, 11, 1))).toEqual({
      charges_enabled: true, payouts_enabled: true, details_submitted: true, requirements_currently_due: ['x'],
      onboarding_completed_at: '2026-12-01T00:00:00.000Z',
    })
    expect(hostStripeStatusUpdates({ onboarding_completed_at: '2026-01-01T00:00:00Z' }, st)).not.toHaveProperty('onboarding_completed_at')
    expect(hostStripeStatusUpdates({}, { ...st, chargesEnabled: false })).not.toHaveProperty('onboarding_completed_at')
  })
})
