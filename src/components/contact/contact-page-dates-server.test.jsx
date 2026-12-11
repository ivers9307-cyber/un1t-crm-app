// CONTACTDATES.1 — the dates on the contact page's server-rendered cards are
// the studio's, whatever zone the server is in.
//
// These cards are server components: only the server writes their text, so a
// date written with `toLocale…` and no zone was the host's UTC day (and time),
// never corrected. A time was an hour early for an Irish summer date; a day was
// wrong in the hour around a studio's midnight. Each card is now handed the
// zone of the studio its record belongs to.
//
// The server here runs in UTC (as the host does) and every studio is in
// another zone, with instants in the last hour before New York's midnight and
// the first hour after Dublin's: no assertion can pass on the machine's zone.
process.env.TZ = 'UTC'

import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))
vi.mock('next/dynamic', () => ({ default: () => () => null }))
vi.mock('@/components/PersonActionBar', () => ({ default: () => null }))
vi.mock('@/components/AutomationsExemptToggle', () => ({ default: () => null }))

const { default: ContactHeaderBand, cancellationLinkChip } = await import('./ContactHeaderBand.jsx')
const { default: GlofoxProfileCard } = await import('./GlofoxProfileCard.jsx')
const { default: ContactStudiosCard } = await import('./ContactStudiosCard.jsx')
const { default: Un1tPaymentsCard } = await import('./Un1tPaymentsCard.jsx')
const { default: ContactWhoRail } = await import('./ContactWhoRail.jsx')

afterEach(() => { process.env.TZ = 'UTC' })

const NY = 'America/New_York'
const DUB = 'Europe/Dublin'
const NY_STUDIO = 'a0000000-0000-4000-8000-00000000000e'
const DUB_STUDIO = 'a0000000-0000-4000-8000-00000000000d'
const ZONES = { [NY_STUDIO]: NY, [DUB_STUDIO]: DUB }

// 23:30 on 14 Jul in New York (EDT): 15 Jul in UTC.
const NY_LAST_HOUR_SUMMER = '2026-07-15T03:30:00.000Z'
// 23:30 on 1 Dec in New York (EST): 2 Dec in UTC.
const NY_LAST_HOUR_WINTER = '2026-12-02T04:30:00.000Z'
// 00:30 on 15 Jul in Dublin (IST): 14 Jul in UTC.
const DUB_FIRST_HOUR_SUMMER = '2026-07-14T23:30:00.000Z'
// A resume date still ahead, in New York's last summer hour.
const NY_RESUME = '2099-07-15T03:30:00.000Z'

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

describe('the server runs in UTC here', () => {
  it('or nothing below would prove anything', () => {
    expect(new Date(NY_LAST_HOUR_SUMMER).getDate()).toBe(15)
    expect(new Date(DUB_FIRST_HOUR_SUMMER).getDate()).toBe(14)
  })
})

describe('ContactHeaderBand — each day on its studio\'s clock', () => {
  const CONTACT = { id: 'c-1', name: 'Alex Example', location_id: NY_STUDIO, created_at: NY_LAST_HOUR_SUMMER }
  const METRICS = { ltvCents: 0, arrearsCents: 0, attended: 0, deals: 0, currency: 'EUR' }
  const band = (props) => renderToStaticMarkup(
    <ContactHeaderBand contact={CONTACT} metrics={METRICS} timezone={NY} zones={ZONES} {...props} />,
  )

  it('"added" is the day the contact was made at their home studio', () => {
    expect(text(band())).toContain('· added 14 Jul 2026')
  })

  it('"Last attended" is on the clock of the studio the page reads it for', () => {
    const html = band({ metrics: { ...METRICS, lastAttendedAt: DUB_FIRST_HOUR_SUMMER }, lastAttendedZone: DUB })
    expect(text(html)).toContain('Last attended 15 Jul 2026')
    const ny = band({ metrics: { ...METRICS, lastAttendedAt: NY_LAST_HOUR_WINTER }, lastAttendedZone: NY })
    expect(text(ny)).toContain('Last attended 1 Dec 2026')
  })

  it('"Last attended" with no zone of its own is on the home studio\'s clock', () => {
    const html = band({ metrics: { ...METRICS, lastAttendedAt: NY_LAST_HOUR_WINTER } })
    expect(text(html)).toContain('Last attended 1 Dec 2026')
  })

  it('a paused membership resumes on the home studio\'s day', () => {
    const html = band({ contact: { ...CONTACT, glofox_membership_state: 'paused', glofox_membership_resume_at: NY_RESUME } })
    expect(text(html)).toContain('Paused · resumes 14 Jul 2099')
  })

  it('the cancellation form chip dates the link on its own studio\'s clock', () => {
    const link = { location_id: DUB_STUDIO, channel: 'email', used_at: DUB_FIRST_HOUR_SUMMER }
    expect(band({ cancellationLink: link })).toContain('title="Submitted 15/7/2026 — see Approvals"')
  })

  it('cancellationLinkChip: submitted, opened and sent, each on the studio\'s clock', () => {
    const future = '2099-01-01T00:00:00.000Z'
    expect(cancellationLinkChip({ used_at: NY_LAST_HOUR_SUMMER }, NY).title).toBe('Submitted 14/7/2026 — see Approvals')
    expect(cancellationLinkChip({ opened_at: NY_LAST_HOUR_WINTER, expires_at: future }, NY).title).toBe('Opened 1/12/2026, not submitted yet')
    expect(cancellationLinkChip({ issued_at: DUB_FIRST_HOUR_SUMMER, channel: 'whatsapp', expires_at: future }, DUB).title).toBe('Sent by WhatsApp 15/7/2026, not opened yet')
  })
})

describe('GlofoxProfileCard — the Glofox studio\'s clock', () => {
  const sec = (iso) => Math.floor(Date.parse(iso) / 1000)
  const CONTACT = {
    id: 'c-1',
    glofox_member_id: 'gx-1',
    glofox_membership_state: 'paused',
    glofox_membership_paused_at: NY_LAST_HOUR_WINTER,
    glofox_membership_resume_at: NY_RESUME,
    glofox_membership_expiry: NY_LAST_HOUR_SUMMER,
    recent_bookings: [
      { glofox_id: 'b-1', event_name: 'Summer class', status: 'BOOKED', attended: true, time_start: sec(NY_LAST_HOUR_SUMMER) },
      { glofox_id: 'b-2', event_name: 'Winter class', status: 'BOOKED', attended: true, time_start: sec(NY_LAST_HOUR_WINTER) },
    ],
  }
  const card = (props) => text(renderToStaticMarkup(<GlofoxProfileCard contact={CONTACT} mode="full" timezone={NY} {...props} />))

  it('a booking\'s class day and time are the studio\'s, summer and winter', () => {
    const html = card()
    expect(html).toContain('Summer class Tue, 14 Jul, 23:30')
    expect(html).toContain('Winter class Tue, 1 Dec, 23:30')
  })

  it('a viewer in another zone reads the same clock, with the studio\'s zone named', () => {
    const html = card({ viewerZone: DUB })
    expect(html).toContain('Summer class Tue, 14 Jul, 23:30 EDT')
    expect(html).toContain('Winter class Tue, 1 Dec, 23:30 EST')
  })

  it('the membership\'s dates are the studio\'s days', () => {
    const html = card()
    expect(html).toContain('14 Jul 2099') // resumes
    expect(html).toContain('1 Dec 2026') // paused since
    expect(html).toContain('14 Jul 2026') // expiry
    expect(html).not.toContain('15 Jul 2026')
    expect(html).not.toContain('2 Dec 2026')
  })
})

describe('ContactStudiosCard — each studio\'s own clock', () => {
  it('"since" and "member since" are each studio\'s day', () => {
    const studios = [
      { location_id: NY_STUDIO, location: { name: 'Studio NY' }, kind: 'member', status: 'active', first_seen_at: NY_LAST_HOUR_SUMMER, membership_status: 'active', membership_since: NY_LAST_HOUR_WINTER },
      { location_id: DUB_STUDIO, location: { name: 'Studio Dublin' }, kind: 'lead', status: 'active', first_seen_at: DUB_FIRST_HOUR_SUMMER },
    ]
    const html = text(renderToStaticMarkup(<ContactStudiosCard studios={studios} primaryLocationId={NY_STUDIO} zones={ZONES} timezone={DUB} />))
    expect(html).toMatch(/Studio NY .*since 14 Jul 2026.*member since 1 Dec 2026/)
    expect(html).toMatch(/Studio Dublin .*since 15 Jul 2026/)
  })
})

describe('Un1tPaymentsCard — each studio\'s own clock', () => {
  it('overdue since, payments and invoices are the studio\'s days', () => {
    const studios = [{
      locationId: NY_STUDIO,
      locationName: 'Studio NY',
      pastDues: [{ since: NY_LAST_HOUR_SUMMER, amountCents: 1000, currency: 'EUR' }],
      transactions: [{ at: NY_LAST_HOUR_WINTER, productTitle: 'Class pack', amountCents: 5000, currency: 'EUR' }],
      invoices: [{ at: NY_LAST_HOUR_SUMMER, status: 'paid', amountCents: 5000, currency: 'EUR' }],
    }]
    const html = text(renderToStaticMarkup(<Un1tPaymentsCard studios={studios} zones={ZONES} timezone={DUB} />))
    expect(html).toContain('Payment overdue since 14 Jul 2026')
    expect(html).toContain('Class pack 1 Dec 2026')
    expect(html).toContain('Invoice 14 Jul 2026')
  })
})

describe('ContactWhoRail — hands each card its studio\'s zone', () => {
  const CONTACT = {
    id: 'c-1',
    location_id: NY_STUDIO,
    glofox_member_id: 'gx-1',
    glofox_membership_expiry: NY_LAST_HOUR_SUMMER,
    recent_bookings: [],
  }
  const BILLING = { studios: [{ locationId: DUB_STUDIO, locationName: 'Studio Dublin', pastDues: [], transactions: [{ at: DUB_FIRST_HOUR_SUMMER, productTitle: 'Class pack', amountCents: 5000, currency: 'EUR' }], invoices: [] }] }
  const rail = (props) => text(renderToStaticMarkup(
    <ContactWhoRail contact={CONTACT} identityEmails={[]} identityPhones={[]} glofoxMode="full" zones={ZONES} timezone={NY} {...props} />,
  ))

  it('one studio: the Glofox card on the home studio\'s clock, each payment on its studio\'s', () => {
    const html = rail({ un1tBilling: BILLING, contactStudios: [{ location_id: NY_STUDIO, location: { name: 'Studio NY' }, status: 'active', first_seen_at: NY_LAST_HOUR_WINTER }] })
    expect(html).toContain('Expired 14 Jul 2026') // Glofox expiry, New York
    expect(html).toContain('since 1 Dec 2026') // Studios card, New York
    expect(html).toContain('Class pack 15 Jul 2026') // un1t.online, Dublin
  })

  it('two studios: each membership card on its own studio\'s clock', () => {
    const memberships = [
      { locationId: NY_STUDIO, platform: 'glofox', name: 'Studio NY' },
      { locationId: DUB_STUDIO, platform: 'un1t_online', name: 'Studio Dublin', status: 'active', kind: 'client' },
    ]
    const html = rail({ un1tBilling: BILLING, memberships, lensAll: true, timezone: DUB })
    expect(html).toContain('Expired 14 Jul 2026') // Glofox expiry on New York's clock, though the home zone given is Dublin
    expect(html).toContain('Class pack 15 Jul 2026') // un1t.online, Dublin
  })
})
