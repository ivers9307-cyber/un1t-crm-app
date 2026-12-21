// EVENTCONFIRM.1 — the confirmed page's read: the event's own page to share
// (on the tenant host, never the request's), a map link from the venue's
// ADDRESS only, whether the confirmation email holds the manage link, and
// never the manage link or its token itself: a registration id is not a secret.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fakeDb } from '@/lib/event-waitlist.test-helpers'
import { signEntryManageToken } from '@/lib/entry-manage-tokens'

let db
let row
let payments
let paymentsError
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), getClientIp: vi.fn(() => '1.2.3.4'), rateLimitResponse: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/tenant-host', () => ({ resolveCustomerBaseUrl: vi.fn(async () => 'https://gym.example.test') }))

const { GET } = await import('./route.js')

const R1 = '80000000-0000-4000-8000-000000000001'
const ROW = {
  id: R1, status: 'confirmed', registered_at: '2026-11-15T12:00:00Z', team_composition: 'all_non_members',
  race: { id: 'e1', name: 'Mobility', slug: 'mob', kind: 'workshop', race_date: '2026-07-18', location_id: 'L1', venue_name: null, venue_address: '1 Example St, Dublin 2', duration_minutes: null,
    confirmation_email_template_id: null, confirmation_email_intro: null,
    locations: { name: 'Example Studio', address: '9 Other Rd', timezone: 'Europe/Dublin', is_host_anchor: false } },
  wave: { id: 'w1', start_time: '10:00:00', label: null },
  teams: { id: 't1', name: 'Ann Example', size: 1, team_members: [{ id: 'm1', name: 'Ann Example', role: 'captain', is_member: false }] },
}
// The request arrives on ANOTHER host: the links must not follow it.
const get = () => GET(new Request(`https://crm.internal.test/api/public/event-registrations/${R1}`), { params: Promise.resolve({ id: R1 }) })
const withRace = (patch) => ({ ...ROW, race: { ...ROW.race, ...patch } })

beforeEach(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-secret'
  row = ROW
  payments = [{ kind: null, confirmation_email_sent_at: '2026-11-15T12:01:00Z' }]
  paymentsError = null
  db = fakeDb((q) => {
    if (q.table === 'race_registrations') return { data: row, error: null }
    if (q.table === 'race_payments') return paymentsError ? { data: null, error: paymentsError } : { data: payments, error: null }
    return { data: null, error: null }
  })
})

describe('GET /api/public/event-registrations/[id] — share, map and the manage link', () => {
  it('shares the event page on the tenant host, with a WhatsApp link that carries name, day and page', async () => {
    const { data } = await (await get()).json()
    expect(data.share.url).toBe('https://gym.example.test/event/mob')
    expect(data.share.title).toBe('Mobility · Saturday 18 July 2026')
    const text = decodeURIComponent(data.share.whatsapp_url.slice('https://wa.me/?text='.length))
    expect(text).toBe('Mobility · Saturday 18 July 2026\nhttps://gym.example.test/event/mob?utm_source=whatsapp')
    expect(JSON.stringify(data.share)).not.toContain('crm.internal.test')
  })

  it('the share and map links carry no person and no registration', async () => {
    const { data } = await (await get()).json()
    const links = JSON.stringify([data.share, data.race.map_url])
    expect(links).not.toContain('Ann')
    expect(links).not.toContain(R1)
  })

  it('the map link searches the venue address; a studio address when no venue address; none for a host anchor or a bare name', async () => {
    expect((await (await get()).json()).data.race.map_url).toBe('https://www.google.com/maps/search/?api=1&query=1%20Example%20St%2C%20Dublin%202')
    row = withRace({ venue_address: null })
    expect((await (await get()).json()).data.race.map_url).toContain('query=9%20Other%20Rd')
    row = withRace({ venue_address: null, venue_name: 'The Hall', locations: { name: 'Example Host (host events)', address: 'Internal label', timezone: 'Europe/Dublin', is_host_anchor: true } })
    const anchor = await (await get()).json()
    expect(anchor.data.race.map_url).toBeNull()
    expect(JSON.stringify(anchor)).not.toContain('Internal label')
  })

  it('never returns the manage link or its token', async () => {
    const body = JSON.stringify(await (await get()).json())
    const token = signEntryManageToken({ registrationId: R1 }, 'test-secret')
    expect(body).not.toContain('/event/entry/')
    expect(body).not.toContain(token.split('.')[0].slice(0, 24))
    expect(body).not.toMatch(/manage_url|entry_token|manage_token/)
  })

  it('says a confirmation was emailed only when the entry\'s own entry payment is stamped as sent', async () => {
    expect((await (await get()).json()).data.email).toEqual({ sent: true, manage_link: true })
    payments = []
    expect((await (await get()).json()).data.email).toEqual({ sent: false, manage_link: false })
    // Confirmed by hand, or the email was held by the consent gate: a payment with no stamp.
    payments = [{ kind: null, confirmation_email_sent_at: null }]
    expect((await (await get()).json()).data.email).toEqual({ sent: false, manage_link: false })
    // A date-change top-up's receipt is not the confirmation.
    payments = [{ kind: 'move_gap', confirmation_email_sent_at: '2026-11-16T10:00:00Z' }]
    expect((await (await get()).json()).data.email.sent).toBe(false)
  })

  it('reads only this entry\'s payments, and an unreadable read says nothing was sent', async () => {
    await get()
    const q = db.queries.find((x) => x.table === 'race_payments')
    expect(q.ops).toContainEqual(['eq', 'race_registration_id', R1])
    paymentsError = { message: 'boom' }
    expect((await (await get()).json()).data.email).toEqual({ sent: false, manage_link: false })
  })

  it('never says so for a lead-gen sign-up', async () => {
    row = withRace({ kind: 'lead_gen' })
    expect((await (await get()).json()).data.email).toEqual({ sent: false, manage_link: false })
  })

  it('only booleans leave: no stamp, no payment', async () => {
    const body = await (await get()).json()
    expect(Object.values(body.data.email).every((v) => typeof v === 'boolean')).toBe(true)
    expect(JSON.stringify(body)).not.toMatch(/confirmation_email_sent_at|2026-11-15T12:01|payment/)
  })

  it('the manage link is promised only when that email holds it: the built-in email and {{manage_url}} copy, spaced or not', async () => {
    expect((await (await get()).json()).data.email.manage_link).toBe(true)
    row = withRace({ confirmation_email_intro: 'See you there. Change it: {{manage_url}}' })
    expect((await (await get()).json()).data.email.manage_link).toBe(true)
    row = withRace({ confirmation_email_intro: 'See you there. Change it: {{ manage_url }}' })
    expect((await (await get()).json()).data.email.manage_link).toBe(true)
    row = withRace({ confirmation_email_intro: 'See you there.' })
    expect((await (await get()).json()).data.email).toEqual({ sent: true, manage_link: false })
    row = withRace({ confirmation_email_template_id: 'tpl-1' })
    expect((await (await get()).json()).data.email.manage_link).toBe(false)
  })

  it('the operator copy itself never leaves', async () => {
    row = withRace({ confirmation_email_intro: 'Private operator sentence' })
    expect(JSON.stringify(await (await get()).json())).not.toContain('Private operator sentence')
  })
})
