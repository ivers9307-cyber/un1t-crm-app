// EVENTSHARE.1 — what a public event page tells a link preview and a search
// engine: metadata, the canonical address, the share image and the Event block.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import {
  loadSharedEvent, plainDescription, eventCanonicalUrl, eventShareImage, eventPageMetadata,
  isoWithOffset, eventSchedule, eventPlace, eventPriceCents, eventRegistrationState, eventJsonLd, jsonLdScript,
  SHARE_IMAGE_SIZE,
} from './event-share'

const BASE = 'https://gym-a.example.test'
const LOC = { id: 'loc-1', name: 'North Studio', address: '1 Main Street, Dublin', timezone: 'Europe/Dublin', is_host_anchor: false, organization_id: 'org-1' }
const NOW = Date.parse('2026-06-01T12:00:00Z')

const event = (over = {}) => ({
  id: 'ev-1', name: 'Summer Throwdown', slug: 'north-jul18-1000', description: 'A team race.\n\nBring water.',
  kind: 'race', race_date: '2026-07-18', start_time: null, duration_minutes: null,
  location_id: 'loc-1', venue_name: null, venue_address: null, hero_image_url: null, accent_hex: null,
  active: true, status: 'published', updated_at: '2026-05-01T09:00:00Z', capacity_mode: 'teams',
  registration_opens_at: null, registration_closes_at: null,
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 2500, members_only: false,
  payment_currency: 'EUR', pricing_tiers: null, charity_enabled: false, charity: null,
  waves: [{ id: 'w1', start_time: '10:00:00', capacity: null }, { id: 'w2', start_time: '13:30:00', capacity: null }],
  registrations: [], locations: LOC, host: null,
  ...over,
})

describe('loadSharedEvent', () => {
  const seed = () => createFakeDb({
    tables: {
      locations: [{ id: 'loc-1', name: 'North Studio', timezone: 'Europe/Dublin', organization_id: 'org-1' }],
      race_events: [
        { id: 'ev-live', slug: 'live', name: 'Live', location_id: 'loc-1', active: true, status: 'published' },
        { id: 'ev-draft', slug: 'draft', name: 'Draft', location_id: 'loc-1', active: true, status: 'draft' },
        { id: 'ev-off', slug: 'off', name: 'Off', location_id: 'loc-1', active: false, status: 'published' },
      ],
      race_event_slug_aliases: [
        { old_slug: 'old-name', race_event_id: 'ev-live' },
        { old_slug: 'orphan', race_event_id: 'ev-gone' },
      ],
      race_waves: [], race_registrations: [], teams: [], event_hosts: [],
    },
  })

  it('a published, active event is public, with its studio', async () => {
    const found = await loadSharedEvent(seed(), 'live')
    expect(found.state).toBe('public')
    expect(found.event.locations.timezone).toBe('Europe/Dublin')
  })
  it('a draft and a taken-down event are hidden, and carry no row', async () => {
    expect(await loadSharedEvent(seed(), 'draft')).toEqual({ state: 'hidden' })
    expect(await loadSharedEvent(seed(), 'off')).toEqual({ state: 'hidden' })
  })
  it('a retired slug names the event\'s current one', async () => {
    expect(await loadSharedEvent(seed(), 'old-name')).toEqual({ state: 'alias', target: 'live' })
  })
  it('an unknown slug, and an alias whose event is gone, are missing', async () => {
    expect(await loadSharedEvent(seed(), 'nope')).toEqual({ state: 'missing' })
    expect(await loadSharedEvent(seed(), 'orphan')).toEqual({ state: 'missing' })
  })
  it('a failed read is an error, never "missing"', async () => {
    const down = createFakeDb({ tables: { race_events: [] }, errors: { race_events: { select: { message: 'boom' } } } })
    expect(await loadSharedEvent(down, 'live')).toEqual({ state: 'error' })
    const aliasDown = createFakeDb({ tables: { race_events: [], race_event_slug_aliases: [] }, errors: { race_event_slug_aliases: { select: { message: 'boom' } } } })
    expect(await loadSharedEvent(aliasDown, 'nope')).toEqual({ state: 'error' })
    expect(await loadSharedEvent({ from: () => { throw new Error('down') } }, 'x')).toEqual({ state: 'error' })
  })
})

describe('plainDescription', () => {
  it('drops tags and markdown marks and collapses whitespace', () => {
    expect(plainDescription('<p>Bring **water**</p>\n\n- and a [towel](https://example.test/t)')).toBe('Bring water and a towel')
  })
  it('cuts a long text at a word, with an ellipsis, inside the limit', () => {
    const out = plainDescription('word '.repeat(100), 200)
    expect(out.length).toBeLessThanOrEqual(200)
    expect(out.endsWith('word…')).toBe(true)
  })
  it('is empty for nothing', () => {
    expect(plainDescription(null)).toBe('')
  })
})

describe('the share image', () => {
  it('is the event\'s own hero, used as it is', () => {
    const hero = 'https://cdn.example.test/hero.jpg'
    expect(eventShareImage({ event: event({ hero_image_url: hero }), baseUrl: BASE })).toEqual({ url: hero, generated: false })
  })
  it('is the generated card on the tenant host when there is no hero, versioned by the last edit', () => {
    expect(eventShareImage({ event: event(), baseUrl: `${BASE}/` })).toEqual({
      url: `${BASE}/api/public/events/north-jul18-1000/share-image?v=${Date.parse('2026-05-01T09:00:00Z') / 1000}`,
      generated: true,
    })
  })
  it('a hero that is not an http(s) address is not used', () => {
    expect(eventShareImage({ event: event({ hero_image_url: 'javascript:alert(1)' }), baseUrl: BASE }).generated).toBe(true)
  })
})

describe('eventPageMetadata', () => {
  it('names the event, its one address and a picture', () => {
    const m = eventPageMetadata({ event: event(), brand: 'Gym A', baseUrl: BASE })
    const url = `${BASE}/event/north-jul18-1000`
    expect(m.title).toBe('Summer Throwdown — Gym A')
    expect(m.description).toBe('A team race. Bring water.')
    expect(m.alternates).toEqual({ canonical: url })
    expect(m.openGraph).toMatchObject({ type: 'website', url, siteName: 'Gym A', title: m.title, description: m.description })
    expect(m.openGraph.images).toEqual([{ url: expect.stringContaining('/share-image?v='), ...SHARE_IMAGE_SIZE, alt: 'Summer Throwdown' }])
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', images: [m.openGraph.images[0].url] })
    expect(m.robots).toBeUndefined()
  })
  it('the canonical address is the tenant host given, never built from a request', () => {
    expect(eventCanonicalUrl('https://other.example.test/', 'a-b')).toBe('https://other.example.test/event/a-b')
  })
  it('an event with no description still has one line', () => {
    expect(eventPageMetadata({ event: event({ description: null }), brand: 'Gym A', baseUrl: BASE }).description).toBe('Sign up at Gym A.')
  })
})

describe('times carry the studio zone\'s own offset', () => {
  it('summer in Dublin is +01:00, winter +00:00, New York in summer -04:00', () => {
    expect(isoWithOffset(Date.parse('2026-07-18T09:00:00Z'), 'Europe/Dublin')).toBe('2026-07-18T10:00:00+01:00')
    expect(isoWithOffset(Date.parse('2026-12-05T10:00:00Z'), 'Europe/Dublin')).toBe('2026-12-05T10:00:00+00:00')
    expect(isoWithOffset(Date.parse('2026-07-18T14:00:00Z'), 'America/New_York')).toBe('2026-07-18T10:00:00-04:00')
  })
  it('an event starts at its first session and ends after its last one', () => {
    // A race with no stored duration runs 120 minutes.
    expect(eventSchedule(event(), 'Europe/Dublin')).toEqual({ startDate: '2026-07-18T10:00:00+01:00', endDate: '2026-07-18T15:30:00+01:00' })
  })
  it('the same wall clock in another studio zone is another instant', () => {
    expect(eventSchedule(event(), 'America/New_York').startDate).toBe('2026-07-18T10:00:00-04:00')
  })
  it('a date with no time is the bare date; no date is no schedule', () => {
    expect(eventSchedule(event({ waves: [] }), 'Europe/Dublin')).toEqual({ startDate: '2026-07-18' })
    expect(eventSchedule(event({ race_date: null }), 'Europe/Dublin')).toBeNull()
  })
})

describe('eventPlace', () => {
  it('the studio and its address when the event names no venue', () => {
    expect(eventPlace(event())).toEqual({ name: 'North Studio', address: '1 Main Street, Dublin' })
  })
  it('a named venue never borrows the studio\'s address', () => {
    expect(eventPlace(event({ venue_name: 'The Park' }))).toEqual({ name: 'The Park' })
    expect(eventPlace(event({ venue_name: 'The Park', venue_address: '2 Park Road' }))).toEqual({ name: 'The Park', address: '2 Park Road' })
  })
  it('a host\'s anchor location is never a place', () => {
    const anchor = { ...LOC, name: 'Some Host (host events)', is_host_anchor: true }
    expect(eventPlace(event({ locations: anchor }))).toBeNull()
    expect(eventPlace(event({ locations: anchor, venue_name: 'The Park' }))).toEqual({ name: 'The Park' })
  })
})

describe('eventPriceCents', () => {
  const stripeHost = { name: 'Some Host', payment_provider: 'stripe_connect', platform_fee_cents: 150 }
  it('the per-person price, with the booking fee a hosted checkout adds', () => {
    expect(eventPriceCents({ event: event(), pricing: null })).toBe(2500)
    expect(eventPriceCents({ event: event({ host: stripeHost }), pricing: null })).toBe(2650)
  })
  it('a free event is free, and carries no fee', () => {
    expect(eventPriceCents({ event: event({ non_member_fee_cents: null, host: stripeHost }), pricing: null })).toBe(0)
  })
  it('the tier one person gets now wins over the base price', () => {
    const pricing = { base_cents: 2500, current: { price_cents: 1800 }, prices_by_headcount: { 1: 1800, 2: 1800 } }
    expect(eventPriceCents({ event: event(), pricing })).toBe(1800)
  })
})

describe('eventRegistrationState', () => {
  const full = { waves: [{ id: 'w1', start_time: '10:00:00', capacity: 1 }], registrations: [{ status: 'confirmed', wave_id: 'w1', looking_for_team: false, team: { size: 2 } }] }
  it('open, full, not yet open, closed', () => {
    expect(eventRegistrationState(event(), { nowMs: NOW, zone: 'Europe/Dublin' })).toBe('open')
    expect(eventRegistrationState(event(full), { nowMs: NOW, zone: 'Europe/Dublin' })).toBe('full')
    expect(eventRegistrationState(event({ registration_opens_at: '2026-06-10T08:00:00Z' }), { nowMs: NOW, zone: 'Europe/Dublin' })).toBe('not_yet_open')
    expect(eventRegistrationState(event(), { nowMs: Date.parse('2026-08-01T00:00:00Z'), zone: 'Europe/Dublin' })).toBe('closed')
  })
})

describe('eventJsonLd', () => {
  const ld = (over = {}, args = {}) => eventJsonLd({ event: event(over), baseUrl: BASE, brand: 'Gym A', pricing: null, nowMs: NOW, ...args })

  it('is a schema.org Event with the page\'s own facts', () => {
    expect(ld()).toEqual({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: 'Summer Throwdown',
      startDate: '2026-07-18T10:00:00+01:00',
      endDate: '2026-07-18T15:30:00+01:00',
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      url: `${BASE}/event/north-jul18-1000`,
      description: 'A team race. Bring water.',
      image: [expect.stringContaining(`${BASE}/api/public/events/north-jul18-1000/share-image`)],
      location: { '@type': 'Place', name: 'North Studio', address: '1 Main Street, Dublin' },
      organizer: { '@type': 'Organization', name: 'Gym A' },
      offers: { '@type': 'Offer', url: `${BASE}/event/north-jul18-1000`, price: '25.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
    })
  })
  it('a hosted event names its host and states the price with the booking fee', () => {
    const out = ld({ host: { name: 'Some Host', payment_provider: 'stripe_connect', platform_fee_cents: 150 } })
    expect(out.organizer.name).toBe('Some Host')
    expect(out.offers.price).toBe('26.50')
  })
  it('a full event is SoldOut; a closed one states no availability', () => {
    const full = { waves: [{ id: 'w1', start_time: '10:00:00', capacity: 1 }], registrations: [{ status: 'confirmed', wave_id: 'w1', looking_for_team: false, team: { size: 2 } }] }
    expect(ld(full).offers.availability).toBe('https://schema.org/SoldOut')
    expect(ld({}, { nowMs: Date.parse('2026-08-01T00:00:00Z') }).offers.availability).toBeUndefined()
  })
  it('validFrom is when booking opens, on the studio clock', () => {
    expect(ld({ registration_opens_at: '2026-06-10T08:00:00Z' }).offers.validFrom).toBe('2026-06-10T09:00:00+01:00')
  })
  it('never carries a capacity, a count or an internal field', () => {
    const full = { waves: [{ id: 'w1', start_time: '10:00:00', capacity: 37 }], registrations: [{ status: 'confirmed', wave_id: 'w1', looking_for_team: false, team: { size: 2 } }] }
    const text = JSON.stringify(ld({ ...full, host: { name: 'Some Host', payment_provider: 'stripe_connect', platform_fee_cents: 150 } }))
    expect(text).not.toMatch(/capacity|registrations|platform_fee|payment_provider|organization_id|location_id|"37"|:37\b/)
  })
  it('a page with no date (a lead-gen form) has no Event', () => {
    expect(ld({ race_date: null })).toBeNull()
  })
})

describe('jsonLdScript', () => {
  it('operator text cannot close the script block', () => {
    const out = jsonLdScript({ name: '</script><script>alert(1)</script>', note: 'a & b \u2028' })
    expect(out).not.toContain('<')
    expect(out).not.toContain('>')
    expect(out).not.toContain('\u2028')
    expect(JSON.parse(out)).toEqual({ name: '</script><script>alert(1)</script>', note: 'a & b \u2028' })
  })
})
