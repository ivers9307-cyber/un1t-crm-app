// TIKTOKEVENTS.1 — the server's TikTok events: what is sent, what is hashed,
// and that nothing goes without consent or a token.
import { describe, it, expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import {
  ttclidIfValid, ttpIfValid, tiktokDataForAttribution, tiktokPurchaseEventId,
  buildTikTokEvent, sendTikTokEvent, trialPurchaseTikTokArgs,
} from './tiktok-events-api'
import { tiktokPurchaseEventIdFor, TIKTOK_PIXEL_ID } from './tiktok-pixel'

const sha = (v) => createHash('sha256').update(v).digest('hex')
const ENV = { TIKTOK_EVENTS_API_TOKEN: 'tok-1' }
const okFetch = () => vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ code: 0, message: 'OK' }) }))
const ARGS = {
  consent: true, eventName: 'InitiateCheckout', eventId: 'trialcheckout-abc12345',
  email: ' Ava@Example.com ', phone: '+353 85 123 4567', externalId: 'c1',
  ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij', clientIp: '203.0.113.9', userAgent: 'UA/1',
  pageUrl: 'https://www.un1tdublin.com/trial', value: 39, currency: 'eur', contentName: '14 Day Reset', eventTime: 1800000000,
}

describe('what the checkout request stores', () => {
  it('stores nothing when the browser sent no tiktok field (no consent)', () => {
    expect(tiktokDataForAttribution(undefined)).toEqual({})
    expect(tiktokDataForAttribution('yes')).toEqual({})
  })
  it('marks consent and keeps only ids that look like ids', () => {
    expect(tiktokDataForAttribution({})).toEqual({ tt_consent: true })
    expect(tiktokDataForAttribution({ ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij', other: 'x' }))
      .toEqual({ tt_consent: true, ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij' })
    expect(tiktokDataForAttribution({ ttclid: '<script>', ttp: 'a b' })).toEqual({ tt_consent: true })
  })
  it('refuses short, long or odd ids', () => {
    expect(ttclidIfValid('short')).toBeNull()
    expect(ttclidIfValid('x'.repeat(501))).toBeNull()
    expect(ttpIfValid('has space in it')).toBeNull()
    expect(ttpIfValid(42)).toBeNull()
  })
})

describe('the event', () => {
  it('hashes the email, phone and contact id and sends the rest as given', () => {
    expect(buildTikTokEvent(ARGS)).toEqual({
      event: 'InitiateCheckout', event_time: 1800000000, event_id: 'trialcheckout-abc12345',
      user: {
        ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij',
        email: sha('ava@example.com'), phone: sha('+353851234567'), external_id: sha('c1'),
        ip: '203.0.113.9', user_agent: 'UA/1',
      },
      page: { url: 'https://www.un1tdublin.com/trial' },
      properties: { value: 39, currency: 'EUR', content_type: 'product', contents: [{ content_name: '14 Day Reset' }] },
    })
  })
  it('carries no raw email, phone, name or contact id', () => {
    const text = JSON.stringify(buildTikTokEvent({ ...ARGS, firstName: 'Ava', lastName: 'Byrne' }))
    for (const raw of ['ava@example.com', 'Ava@Example.com', '353851234567', 'Byrne', '"c1"']) expect(text).not.toContain(raw)
  })
  it('is nothing without a name or an id', () => {
    expect(buildTikTokEvent({ ...ARGS, eventId: null })).toBeNull()
    expect(buildTikTokEvent({ ...ARGS, eventName: '' })).toBeNull()
  })
})

describe('sending', () => {
  it('sends nothing without consent', async () => {
    const fetchImpl = okFetch()
    expect(await sendTikTokEvent({ ...ARGS, consent: undefined }, { fetchImpl, env: ENV })).toEqual({ sent: false, reason: 'no_consent' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('sends nothing without a token', async () => {
    const fetchImpl = okFetch()
    expect(await sendTikTokEvent(ARGS, { fetchImpl, env: {} })).toEqual({ sent: false, reason: 'no_token' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it('posts one web event to the pixel with the token in the header', async () => {
    const fetchImpl = okFetch()
    expect(await sendTikTokEvent(ARGS, { fetchImpl, env: ENV })).toEqual({ sent: true })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://business-api.tiktok.com/open_api/v1.3/event/track/')
    expect(init.headers['Access-Token']).toBe('tok-1')
    const body = JSON.parse(init.body)
    expect(body.event_source).toBe('web')
    expect(body.event_source_id).toBe(TIKTOK_PIXEL_ID)
    expect(body.data).toHaveLength(1)
    expect(body.test_event_code).toBeUndefined()
    expect(init.body).not.toContain('tok-1')
  })
  it('adds the test code when one is set', async () => {
    const fetchImpl = okFetch()
    await sendTikTokEvent(ARGS, { fetchImpl, env: { ...ENV, TIKTOK_TEST_EVENT_CODE: 'TEST123' } })
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).test_event_code).toBe('TEST123')
  })
  it('reports a refusal (HTTP 200 with a non-zero code) and never throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const refused = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ code: 40002, message: 'bad' }) }))
    expect(await sendTikTokEvent(ARGS, { fetchImpl: refused, env: ENV })).toEqual({ sent: false, reason: 'api_error' })
    const down = vi.fn(async () => { throw new Error('network') })
    expect(await sendTikTokEvent(ARGS, { fetchImpl: down, env: ENV })).toEqual({ sent: false, reason: 'exception' })
    expect(JSON.stringify(err.mock.calls)).not.toContain('tok-1')
    err.mockRestore()
  })
})

describe('the purchase', () => {
  const ROW = {
    id: '0b0e7d6e-1111-4222-8333-444455556666', contact_id: 'c1', customer_email: 'ava@example.com', customer_phone: '+353851234567',
    product_name: '14 Day Reset', amount_cents: 3900, currency: 'EUR',
    attribution: { tt_consent: true, ttclid: 'E.C.P.abcdefghij', ttp: 'ttp_abcdefghij', client_ip: '203.0.113.9', client_user_agent: 'UA/1', event_source_url: 'https://www.un1tdublin.com/trial' },
  }
  it('is built from the row, under a hash of the purchase id', () => {
    const a = trialPurchaseTikTokArgs(ROW)
    expect(a).toMatchObject({ consent: true, eventName: 'Purchase', value: 39, currency: 'EUR', ttclid: 'E.C.P.abcdefghij', clientIp: '203.0.113.9' })
    expect(a.eventId).toMatch(/^ttpurchase-[0-9a-f]{32}$/)
    expect(a.eventId).not.toContain(ROW.id)
  })
  it('has no consent when the row has no marker', () => {
    expect(trialPurchaseTikTokArgs({ ...ROW, attribution: { ttclid: 'E.C.P.abcdefghij' } }).consent).toBe(false)
    expect(trialPurchaseTikTokArgs({ id: 'x' }).consent).toBe(false)
  })
  it('the browser derives the same event id', async () => {
    expect(await tiktokPurchaseEventIdFor(ROW.id)).toBe(tiktokPurchaseEventId(ROW.id))
    expect(await tiktokPurchaseEventIdFor(ROW.id, { subtle: {} })).toBeNull()
    expect(tiktokPurchaseEventId(null)).toBeNull()
  })
})
