import { describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { fireTikTokInitiateCheckout, fireTikTokPurchase, tiktokMatchKeys, identifyTikTokVisitor } from './tiktok-pixel.js'

const sha = (v) => createHash('sha256').update(v).digest('hex')

describe('TIKTOKPIXEL.1 — TikTok Pixel checkout and purchase', () => {
  it('tracks the checkout with the price, currency, product and event id', () => {
    const ttq = { track: vi.fn() }
    const ok = fireTikTokInitiateCheckout({ ttq, eventId: 'trialcheckout-abc', value: 39, currency: 'eur', contentName: '14 Day Reset' })
    expect(ok).toBe(true)
    expect(ttq.track.mock.calls).toEqual([
      ['InitiateCheckout', { value: 39, currency: 'EUR', content_type: 'product', content_name: '14 Day Reset' }, { event_id: 'trialcheckout-abc' }],
    ])
  })
  it('tracks the purchase once per call under its own id', () => {
    const ttq = { track: vi.fn() }
    expect(fireTikTokPurchase({ ttq, eventId: 'trialpurchase-9', value: 39, currency: 'EUR' })).toBe(true)
    expect(ttq.track.mock.calls).toEqual([['Purchase', { value: 39, currency: 'EUR' }, { event_id: 'trialpurchase-9' }]])
  })
  it('the events themselves carry nothing about the person', () => {
    const ttq = { track: vi.fn(), identify: vi.fn() }
    fireTikTokInitiateCheckout({ ttq, eventId: 'e1', value: 39, currency: 'EUR', email: 'sam@example.com', phone: '0871234567' })
    fireTikTokPurchase({ ttq, eventId: 'e2', value: 39, currency: 'EUR', email: 'sam@example.com' })
    expect(ttq.identify).not.toHaveBeenCalled()
    expect(JSON.stringify(ttq.track.mock.calls)).not.toMatch(/sam@example|0871234567/)
  })
  it('does nothing without the Pixel or without an event id, and never throws', () => {
    expect(fireTikTokInitiateCheckout({ eventId: 'e1', value: 39 })).toBe(false)
    expect(fireTikTokPurchase({ eventId: 'e1', value: 39 })).toBe(false)
    const ttq = { track: vi.fn() }
    expect(fireTikTokInitiateCheckout({ ttq, value: 39 })).toBe(false)
    expect(fireTikTokPurchase({ ttq, value: 39 })).toBe(false)
    expect(ttq.track).not.toHaveBeenCalled()
    const broken = { track: () => { throw new Error('blocked') } }
    expect(fireTikTokInitiateCheckout({ ttq: broken, eventId: 'e1' })).toBe(false)
    expect(fireTikTokPurchase({ ttq: broken, eventId: 'e1' })).toBe(false)
  })
  it('leaves a non-finite price out', () => {
    const ttq = { track: vi.fn() }
    fireTikTokPurchase({ ttq, eventId: 'e1', value: NaN, currency: 'EUR' })
    expect(ttq.track.mock.calls[0][1]).toEqual({ currency: 'EUR' })
  })
})

describe('TIKTOKPIXEL.1 — manual matching', () => {
  it('hashes the normalised email and the E.164 phone', async () => {
    expect(await tiktokMatchKeys({ email: ' Sam@Example.COM ', phone: '087 123 4567' })).toEqual({
      email: sha('sam@example.com'),
      phone_number: sha('+353871234567'),
    })
  })
  it('leaves blanks out', async () => {
    expect(await tiktokMatchKeys({ email: 'not-an-email', phone: '12' })).toEqual({})
    expect(await tiktokMatchKeys({ email: 'sam@example.com' })).toEqual({ email: sha('sam@example.com') })
    expect(await tiktokMatchKeys({})).toEqual({})
  })
  it('hands the Pixel only hashes, never what was typed, and no name', async () => {
    const ttq = { identify: vi.fn(), track: vi.fn() }
    const ok = await identifyTikTokVisitor({ ttq, email: 'sam@example.com', phone: '0871234567', firstName: 'Sam', lastName: 'Byrne' })
    expect(ok).toBe(true)
    expect(ttq.identify.mock.calls).toEqual([[{ email: sha('sam@example.com'), phone_number: sha('+353871234567') }]])
    expect(JSON.stringify(ttq.identify.mock.calls)).not.toMatch(/sam@example|871234567|Sam|Byrne/)
  })
  it('does nothing without the Pixel, without anything to match on, or without a way to hash', async () => {
    expect(await identifyTikTokVisitor({ email: 'sam@example.com' })).toBe(false)
    const ttq = { identify: vi.fn() }
    expect(await identifyTikTokVisitor({ ttq })).toBe(false)
    expect(await identifyTikTokVisitor({ ttq, email: 'sam@example.com', subtle: {} })).toBe(false)
    expect(ttq.identify).not.toHaveBeenCalled()
  })
  it('never throws, and gives up on a hash that does not come back', async () => {
    const broken = { identify: () => { throw new Error('blocked') } }
    expect(await identifyTikTokVisitor({ ttq: broken, email: 'sam@example.com' })).toBe(false)
    const ttq = { identify: vi.fn() }
    const stuck = { digest: () => new Promise(() => {}) }
    expect(await identifyTikTokVisitor({ ttq, email: 'sam@example.com', subtle: stuck })).toBe(false)
    expect(ttq.identify).not.toHaveBeenCalled()
  })
})
