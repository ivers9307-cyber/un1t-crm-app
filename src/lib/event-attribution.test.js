// @vitest-environment jsdom
// HOSTSTATS.1 — where an event-page visitor came from: first-touch capture in
// the tab (no cookie), the server-side sanitiser, and the operator labels.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  EVENT_ATTRIBUTION_KEY, rememberEventAttribution, readEventAttribution,
  sanitiseEventAttribution, sourceOf, referrerSourceLabel, attributionSourceLabel,
  isPaymentProviderHost, isPaymentReturn, isPreviewVisit, previewEventUrl, sendEventStep, EVENT_PREVIEW_KEY,
} from './event-attribution'

const HC = '80000000-0000-4000-8000-000000000001'
const SESSION_RE = /^[A-Za-z0-9_-]{8,64}$/

beforeEach(() => { window.sessionStorage.clear(); vi.restoreAllMocks() })

describe('rememberEventAttribution (browser)', () => {
  it('stores the first touch with a session id and keeps it on a later call with other params', () => {
    rememberEventAttribution({ search: `?utm_source=Instagram&utm_medium=social&hc=${HC}`, referrer: 'https://l.instagram.com/' })
    const first = readEventAttribution()
    expect(first.session_id).toMatch(SESSION_RE)
    expect(first).toMatchObject({ utm_source: 'Instagram', utm_medium: 'social', hc: HC, referrer: 'https://l.instagram.com/' })
    rememberEventAttribution({ search: '?utm_source=facebook', referrer: '' })
    expect(readEventAttribution()).toEqual(first)
  })
  it('caps every stored string at 300 characters', () => {
    rememberEventAttribution({ search: `?utm_campaign=${'c'.repeat(500)}`, referrer: '' })
    expect(readEventAttribution().utm_campaign.length).toBe(300)
  })
  it('swallows a storage that throws, and read answers null', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(() => rememberEventAttribution({ search: '?x=1', referrer: '' })).not.toThrow()
    expect(readEventAttribution()).toBeNull()
  })
  it('read answers null for nothing stored or malformed JSON', () => {
    expect(readEventAttribution()).toBeNull()
    window.sessionStorage.setItem(EVENT_ATTRIBUTION_KEY, '{nope')
    expect(readEventAttribution()).toBeNull()
  })
})

describe('sanitiseEventAttribution (server)', () => {
  it('caps and nulls hostile input, never throws', () => {
    const s = sanitiseEventAttribution({ session_id: 'abc', utm_source: 'x'.repeat(500), hc: 'nope', referrer: 'javascript:alert(1)' })
    expect(s.session_id).toBeNull()
    expect(s.utm_source.length).toBe(120)
    expect(s.host_campaign_id).toBeNull()
    expect(s.referrer_host).toBeNull()
    expect(s.source).toBe('direct') // 500 chars is not a token: falls through
  })
  it('a host campaign id wins over every other signal', () => {
    const s = sanitiseEventAttribution({ session_id: 'sess-00001', hc: HC, utm_source: 'instagram' })
    expect(s).toMatchObject({ session_id: 'sess-00001', host_campaign_id: HC, source: 'host_email', utm_source: 'instagram' })
  })
  it('reads the referrer host (lower-cased, no www) and labels the known ones', () => {
    expect(sanitiseEventAttribution({ referrer: 'https://l.instagram.com/?u=x' })).toMatchObject({ referrer_host: 'l.instagram.com', source: 'instagram' })
    expect(sanitiseEventAttribution({ referrer: 'https://WWW.Example.org/p?q=1' })).toMatchObject({ referrer_host: 'example.org', source: 'example.org' })
    expect(sanitiseEventAttribution({}).source).toBe('direct')
    expect(sanitiseEventAttribution({}).utm_medium).toBeNull()
    expect(sanitiseEventAttribution('str')).toBeNull()
    expect(sanitiseEventAttribution(null)).toBeNull()
  })
})

describe('sourceOf / referrerSourceLabel / attributionSourceLabel', () => {
  it('derives the source in order: campaign, utm_source, referrer, direct', () => {
    expect(sourceOf({ host_campaign_id: HC, utm_source: 'ig', referrer_host: 'x.com' })).toBe('host_email')
    expect(sourceOf({ host_campaign_id: null, utm_source: 'IG', referrer_host: 'x.com' })).toBe('instagram')
    expect(sourceOf({ host_campaign_id: null, utm_source: null, referrer_host: 't.co' })).toBe('x')
    expect(sourceOf({ host_campaign_id: null, utm_source: null, referrer_host: null })).toBe('direct')
  })
  it('a utm_source that is not a plain token (letters, digits, _ . -; ≤40) falls through, so the card never shows attacker text', () => {
    expect(sourceOf({ host_campaign_id: null, utm_source: '<script>alert(1)</script>', referrer_host: 'l.instagram.com' })).toBe('instagram')
    expect(sourceOf({ host_campaign_id: null, utm_source: 'Meta Ads', referrer_host: null })).toBe('direct')
    expect(sourceOf({ host_campaign_id: null, utm_source: 'x'.repeat(41), referrer_host: null })).toBe('direct')
    expect(sourceOf({ host_campaign_id: null, utm_source: '-lead', referrer_host: null })).toBe('direct')
    expect(sourceOf({ host_campaign_id: null, utm_source: 'meta_ads.v2-b', referrer_host: null })).toBe('meta_ads.v2-b')
  })
  it('a utm_source spelling a reserved word cannot pose as a server-derived source', () => {
    expect(sourceOf({ host_campaign_id: null, utm_source: 'host_email', referrer_host: 'l.instagram.com' })).toBe('instagram')
    expect(sourceOf({ host_campaign_id: null, utm_source: 'Direct', referrer_host: null })).toBe('direct')
    expect(sourceOf({ host_campaign_id: null, utm_source: 'unknown', referrer_host: null })).toBe('direct')
  })
  it('knows the social and search hosts', () => {
    for (const [host, label] of [['lm.facebook.com', 'facebook'], ['m.facebook.com', 'facebook'], ['wa.me', 'whatsapp'], ['google.ie', 'google'], ['strava.com', 'strava'], ['linkedin.com', 'linkedin'], ['tiktok.com', 'tiktok'], ['youtube.com', 'youtube'], ['example.org', 'example.org']]) {
      expect(referrerSourceLabel(host)).toBe(label)
    }
  })
  it('labels for operators', () => {
    expect(attributionSourceLabel('host_email')).toBe('Host email')
    expect(attributionSourceLabel('direct')).toBe('Direct')
    expect(attributionSourceLabel('whatsapp')).toBe('WhatsApp')
    expect(attributionSourceLabel('qr')).toBe('QR code')
    expect(attributionSourceLabel('example.org')).toBe('example.org')
  })
})

// EVENTFUNNEL.1
describe('one word per network', () => {
  it('ig, insta and instagram.com are instagram; fb is facebook; wa is whatsapp; other words are kept', () => {
    for (const u of ['ig', 'IG', 'insta', 'Instagram.com', 'instagram']) expect(sourceOf({ utm_source: u })).toBe('instagram')
    expect(sourceOf({ utm_source: 'fb' })).toBe('facebook')
    expect(sourceOf({ utm_source: 'wa' })).toBe('whatsapp')
    expect(sourceOf({ utm_source: 'igloo' })).toBe('igloo')
    expect(sanitiseEventAttribution({ utm_source: 'ig' })).toMatchObject({ utm_source: 'ig', source: 'instagram' })
  })
})

describe('a payment provider is never a source', () => {
  it('knows the providers\' hosts and nothing that only looks like one', () => {
    for (const h of ['merchant.revolut.com', 'revolut.com', 'checkout.revolut.com', 'checkout.stripe.com', 'stripe.com', 'js.stripe.com', 'Checkout.Stripe.com', 'merchant.revolut.com:8443']) expect(isPaymentProviderHost(h)).toBe(true)
    for (const h of ['notstripe.com', 'stripe.com.example.test', 'revolut.example.test', 'instagram.com', '', null]) expect(isPaymentProviderHost(h)).toBe(false)
  })
  it('a referrer from one is dropped: the visit reads as if it had no referrer', () => {
    expect(sanitiseEventAttribution({ referrer: 'https://merchant.revolut.com/pay/x' })).toMatchObject({ referrer_host: null, source: 'direct' })
    expect(sanitiseEventAttribution({ referrer: 'https://checkout.stripe.com:8443/c/pay', utm_source: 'ig' })).toMatchObject({ referrer_host: null, source: 'instagram' })
    expect(sourceOf({ referrer_host: 'merchant.revolut.com' })).toBe('direct')
    expect(sourceOf({ utm_source: 'checkout.stripe.com', referrer_host: 'l.instagram.com' })).toBe('instagram')
  })
  it('isPaymentReturn reads the raw first touch', () => {
    expect(isPaymentReturn({ referrer: 'https://merchant.revolut.com/' })).toBe(true)
    expect(isPaymentReturn({ referrer: 'https://l.instagram.com/' })).toBe(false)
    expect(isPaymentReturn({ referrer: 'not a url' })).toBe(false)
    expect(isPaymentReturn(null)).toBe(false)
  })
})

describe('click ids', () => {
  it('the browser keeps them with the first touch', () => {
    rememberEventAttribution({ search: '?fbclid=AbC_1-2.3&gclid=g1&ttclid=t1', referrer: '' })
    expect(readEventAttribution()).toMatchObject({ fbclid: 'AbC_1-2.3', gclid: 'g1', ttclid: 't1' })
  })
  it('the server keeps a plain token of at most 200 characters and drops anything else', () => {
    expect(sanitiseEventAttribution({ fbclid: 'AbC_1-2.3', gclid: ' g1 ' }).click_ids).toEqual({ fbclid: 'AbC_1-2.3', gclid: 'g1' })
    expect(sanitiseEventAttribution({ fbclid: '<script>', gclid: 'x'.repeat(201), ttclid: 7 }).click_ids).toBeNull()
    expect(sanitiseEventAttribution({ ttclid: 'x'.repeat(200) }).click_ids).toEqual({ ttclid: 'x'.repeat(200) })
    expect(sanitiseEventAttribution({}).click_ids).toBeNull()
  })
  it('gclid and ttclid name their network when nothing better does; fbclid never decides', () => {
    expect(sanitiseEventAttribution({ gclid: 'g1' }).source).toBe('google')
    expect(sanitiseEventAttribution({ ttclid: 't1' }).source).toBe('tiktok')
    expect(sanitiseEventAttribution({ fbclid: 'f1' }).source).toBe('direct')
    expect(sanitiseEventAttribution({ fbclid: 'f1', referrer: 'https://l.instagram.com/' }).source).toBe('instagram')
    // A utm_source or a known referrer still wins; an unknown referrer does not.
    expect(sanitiseEventAttribution({ gclid: 'g1', utm_source: 'newsletter' }).source).toBe('newsletter')
    expect(sanitiseEventAttribution({ gclid: 'g1', referrer: 'https://l.facebook.com/' }).source).toBe('facebook')
    expect(sanitiseEventAttribution({ gclid: 'g1', referrer: 'https://example.org/' }).source).toBe('google')
  })
})

describe('staff and host previews', () => {
  it('previewEventUrl adds the mark, keeping a query and a hash', () => {
    expect(previewEventUrl('/event/mob')).toBe('/event/mob?preview=1')
    expect(previewEventUrl('https://un1t.example.test/event/mob?wl=t#top')).toBe('https://un1t.example.test/event/mob?wl=t&preview=1#top')
    expect(previewEventUrl('')).toBe('')
  })
  it('a landing with ?preview=1 marks the tab for good; one without does not', () => {
    rememberEventAttribution({ search: '?utm_source=instagram', referrer: '' })
    expect(isPreviewVisit()).toBe(false)
    rememberEventAttribution({ search: '?preview=1', referrer: '' })
    expect(isPreviewVisit()).toBe(true)
    expect(window.sessionStorage.getItem(EVENT_PREVIEW_KEY)).toBe('1')
    rememberEventAttribution({ search: '', referrer: '' })
    expect(isPreviewVisit()).toBe(true)
  })
  it('the mark is taken off the address bar, and the rest of the query stays', () => {
    window.history.replaceState({}, '', '/event/mob?wl=tok&preview=1')
    rememberEventAttribution()
    expect(isPreviewVisit()).toBe(true)
    expect(window.location.search).toBe('?wl=tok')
    window.history.replaceState({}, '', '/')
  })
})

describe('sendEventStep (browser)', () => {
  const calls = () => globalThis.fetch.mock.calls
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true }))) })
  it('posts the step with the tab session, once per tab and event', () => {
    rememberEventAttribution({ search: '', referrer: '' })
    sendEventStep('mob', 'form_start')
    sendEventStep('mob', 'form_start')
    expect(calls().length).toBe(1)
    expect(calls()[0][0]).toBe('/api/public/events/mob/step')
    expect(JSON.parse(calls()[0][1].body)).toEqual({ session_id: readEventAttribution().session_id, step: 'form_start' })
    sendEventStep('mob', 'checkout_opened')
    sendEventStep('other', 'form_start')
    expect(calls().length).toBe(3)
  })
  it('sends nothing for an unknown step, with no session, or from a preview; never throws', () => {
    sendEventStep('mob', 'form_start') // nothing remembered yet
    rememberEventAttribution({ search: '', referrer: '' })
    sendEventStep('mob', 'paid')
    expect(calls().length).toBe(0)
    rememberEventAttribution({ search: '?preview=1', referrer: '' })
    sendEventStep('mob', 'form_start')
    expect(calls().length).toBe(0)
    window.sessionStorage.clear()
    rememberEventAttribution({ search: '', referrer: '' })
    globalThis.fetch.mockImplementation(() => { throw new Error('offline') })
    expect(() => sendEventStep('mob', 'checkout_opened')).not.toThrow()
  })
})
