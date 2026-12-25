// /event/[slug] — EVENTSHARE.1: a real 404 for a slug that is not a public
// event, the redirect for a renamed event's old slug, and the metadata and
// Event block a shared link and a search engine read.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createFakeDb } from '../../../../tests/helpers/fake-db.js'

const mocks = vi.hoisted(() => ({ db: null }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => mocks.db }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'some-other-host.example.test' }) }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to) => { throw new Error(`NEXT_REDIRECT:${to}`) },
}))
vi.mock('@/fonts/poppins', () => ({ poppinsBody: { variable: 'font-var' } }))
vi.mock('@/components/RaceSignupWidget', () => ({ default: function RaceSignupWidget({ slug }) { return <div data-widget={slug} /> } }))
vi.mock('@/lib/default-site-name', () => ({ resolveGymSiteName: async () => 'Fallback Brand' }))

const { _resetTenantHostCache } = await import('@/lib/tenant-host')
const { default: Page, generateMetadata } = await import('./page.js')

const LOC = '00000000-0000-4000-8000-0000000000a1'
const ORG = '00000000-0000-4000-8000-0000000000b1'
const BASE = 'https://gym-a.repset.ie'

function seed({ events, aliases = [], errors = {} } = {}) {
  mocks.db = createFakeDb({
    tables: {
      organizations: [{ id: ORG, slug: 'gym-a' }],
      locations: [{ id: LOC, organization_id: ORG, name: 'North Studio', address: '1 Main Street', timezone: 'Europe/Dublin' }],
      tenant_domains: [],
      company_settings: [{ location_id: LOC, company_name: 'Gym A' }],
      org_settings: [],
      race_events: events ?? [
        { id: 'ev-1', slug: 'north-jul18-1000', name: 'Summer </script> Throwdown', description: 'A team race.', kind: 'race', location_id: LOC, active: true, status: 'published', race_date: '2999-07-18', non_member_fee_cents: 2500, payment_currency: 'EUR', updated_at: '2026-05-01T09:00:00+00:00' },
        { id: 'ev-2', slug: 'a-draft', name: 'Draft', location_id: LOC, active: true, status: 'draft' },
      ],
      race_event_slug_aliases: aliases,
      race_waves: [{ id: 'w1', race_event_id: 'ev-1', start_time: '10:00:00', capacity: null }],
      race_registrations: [], teams: [], event_hosts: [],
    },
    errors,
  })
}
const props = (slug) => ({ params: Promise.resolve({ slug }) })

beforeEach(() => { _resetTenantHostCache(); vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://crm.example.test'); seed() })

describe('/event/[slug] — who gets a page', () => {
  it('an unknown slug is a real 404', async () => {
    await expect(Page(props('no-such-event'))).rejects.toThrow('NEXT_NOT_FOUND')
  })
  it('an event that is not public is the same 404', async () => {
    await expect(Page(props('a-draft'))).rejects.toThrow('NEXT_NOT_FOUND')
  })
  it('a renamed event\'s old slug goes to its current address', async () => {
    seed({ aliases: [{ old_slug: 'old-name', race_event_id: 'ev-1' }] })
    await expect(Page(props('old-name'))).rejects.toThrow(/^NEXT_REDIRECT:\/event\/north-jul18-1000$/)
  })
  it('an alias whose event is gone is a 404', async () => {
    seed({ aliases: [{ old_slug: 'orphan', race_event_id: 'ev-gone' }] })
    await expect(Page(props('orphan'))).rejects.toThrow('NEXT_NOT_FOUND')
  })
  it('a failed read is not a 404: the page renders and the widget reports', async () => {
    seed({ errors: { race_events: { select: { message: 'boom' } } } })
    const html = renderToStaticMarkup(await Page(props('north-jul18-1000')))
    expect(html).toContain('data-widget="north-jul18-1000"')
    expect(html).not.toContain('application/ld+json')
  })
})

describe('/event/[slug] — what a public event\'s page carries', () => {
  it('the widget and one Event block that operator text cannot break out of', async () => {
    const html = renderToStaticMarkup(await Page(props('north-jul18-1000')))
    expect(html).toContain('data-widget="north-jul18-1000"')
    const block = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)
    expect(block).toBeTruthy()
    expect(block[1]).not.toContain('</')
    const data = JSON.parse(block[1])
    expect(data).toMatchObject({
      '@type': 'Event',
      name: 'Summer </script> Throwdown',
      startDate: '2999-07-18T10:00:00+01:00',
      url: `${BASE}/event/north-jul18-1000`,
      location: { '@type': 'Place', name: 'North Studio', address: '1 Main Street' },
      organizer: { name: 'Gym A' },
      offers: { price: '25.00', priceCurrency: 'EUR', availability: 'https://schema.org/InStock' },
    })
  })
  it('metadata: the tenant\'s own host is canonical, whatever host the request used', async () => {
    const m = await generateMetadata(props('north-jul18-1000'))
    expect(m.alternates.canonical).toBe(`${BASE}/event/north-jul18-1000`)
    expect(m.openGraph).toMatchObject({ url: `${BASE}/event/north-jul18-1000`, siteName: 'Gym A', type: 'website' })
    expect(m.openGraph.images[0].url).toMatch(new RegExp(`^${BASE}/api/public/events/north-jul18-1000/share-image\\?v=\\d+$`))
    expect(m.twitter.card).toBe('summary_large_image')
    expect(JSON.stringify(m)).not.toContain('some-other-host')
  })
  it('metadata: an old slug names the event\'s current address', async () => {
    seed({ aliases: [{ old_slug: 'old-name', race_event_id: 'ev-1' }] })
    expect((await generateMetadata(props('old-name'))).alternates.canonical).toBe(`${BASE}/event/north-jul18-1000`)
  })
  it('metadata: a slug that is not a public event is not to be indexed', async () => {
    expect(await generateMetadata(props('a-draft'))).toEqual({ robots: { index: false, follow: false } })
    expect(await generateMetadata(props('no-such-event'))).toEqual({ robots: { index: false, follow: false } })
  })
  it('metadata: a failed read leaves the defaults', async () => {
    seed({ errors: { race_events: { select: { message: 'boom' } } } })
    expect(await generateMetadata(props('north-jul18-1000'))).toEqual({})
  })
})
