// Stripe client config guards (EVENTS-HOST.2). The key check runs BEFORE the
// singleton cache, so "unset → throws" holds regardless of test order.

import { describe, it, expect, afterEach } from 'vitest'
import { getStripe, isStripeConfigured, verifyStripeWebhook, verifyStripePlatformWebhook, isStripePlatformWebhookConfigured } from './stripe.js'

const origKey = process.env.STRIPE_SECRET_KEY
const origWh = process.env.STRIPE_WEBHOOK_SECRET
const origPlatformWh = process.env.STRIPE_PLATFORM_WEBHOOK_SECRET

afterEach(() => {
  if (origKey === undefined) delete process.env.STRIPE_SECRET_KEY
  else process.env.STRIPE_SECRET_KEY = origKey
  if (origWh === undefined) delete process.env.STRIPE_WEBHOOK_SECRET
  else process.env.STRIPE_WEBHOOK_SECRET = origWh
  if (origPlatformWh === undefined) delete process.env.STRIPE_PLATFORM_WEBHOOK_SECRET
  else process.env.STRIPE_PLATFORM_WEBHOOK_SECRET = origPlatformWh
})

describe('stripe client config', () => {
  it('getStripe throws a clear error when STRIPE_SECRET_KEY is unset', () => {
    delete process.env.STRIPE_SECRET_KEY
    expect(() => getStripe()).toThrow(/STRIPE_SECRET_KEY is not configured/)
  })

  it('isStripeConfigured reflects the env var', () => {
    delete process.env.STRIPE_SECRET_KEY
    expect(isStripeConfigured()).toBe(false)
    process.env.STRIPE_SECRET_KEY = 'sk_test_x'
    expect(isStripeConfigured()).toBe(true)
  })

  it('verifyStripeWebhook throws when STRIPE_WEBHOOK_SECRET is unset', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x'
    delete process.env.STRIPE_WEBHOOK_SECRET
    expect(() => verifyStripeWebhook('{}', 'sig')).toThrow(/STRIPE_WEBHOOK_SECRET is not configured/)
  })

  it('verifyStripePlatformWebhook throws when its own secret is unset, never falling back to the Connect secret', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x'
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_connect'
    delete process.env.STRIPE_PLATFORM_WEBHOOK_SECRET
    expect(isStripePlatformWebhookConfigured()).toBe(false)
    expect(() => verifyStripePlatformWebhook('{}', 'sig')).toThrow(/STRIPE_PLATFORM_WEBHOOK_SECRET is not configured/)
  })

  it('verifyStripePlatformWebhook accepts a payload signed with its secret and refuses one signed with the Connect secret', () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_x'
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_connect'
    process.env.STRIPE_PLATFORM_WEBHOOK_SECRET = 'whsec_platform'
    expect(isStripePlatformWebhookConfigured()).toBe(true)
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'charge.refunded', data: { object: {} } })
    const sign = (secret) => getStripe().webhooks.generateTestHeaderString({ payload, secret })
    expect(verifyStripePlatformWebhook(payload, sign('whsec_platform')).id).toBe('evt_1')
    expect(() => verifyStripePlatformWebhook(payload, sign('whsec_connect'))).toThrow()
  })
})
