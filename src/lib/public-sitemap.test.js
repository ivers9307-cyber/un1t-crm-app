// EVENTSHARE.1 — a host's sitemap lists the public event pages whose address
// is on that host, and nothing of another tenant's.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { sitemapEntriesForHost } from './public-sitemap'

const NOW = Date.parse('2026-06-01T12:00:00Z')
const HOST = 'gym-a.repset.ie'

const ev = (id, over = {}) => ({
  id, slug: id, name: id, location_id: 'loc-a1', active: true, status: 'published',
  race_date: '2026-07-18', updated_at: '2026-05-01T09:00:00+00:00', host_id: null, series_id: null, ...over,
})

function seed({ events = [], domains = [{ id: 'd1', hostname: HOST, organization_id: 'org-a', source: 'platform', active: true, location_id: null }] } = {}) {
  return createFakeDb({
    tables: {
      organizations: [{ id: 'org-a', slug: 'gym-a' }, { id: 'org-b', slug: 'gym-b' }],
      locations: [
        { id: 'loc-a1', organization_id: 'org-a', timezone: 'Europe/Dublin' },
        { id: 'loc-a2', organization_id: 'org-a', timezone: 'Europe/Dublin' },
        { id: 'loc-anchor', organization_id: 'org-a', timezone: 'Europe/Dublin' },
        { id: 'loc-b1', organization_id: 'org-b', timezone: 'Europe/Dublin' },
      ],
      tenant_domains: domains,
      race_events: events,
      event_hosts: [
        { id: 'host-1', organization_id: 'org-a', slug: 'some-host', anchor_location_id: 'loc-anchor', updated_at: '2026-04-01T00:00:00+00:00' },
        { id: 'host-2', organization_id: 'org-a', slug: 'quiet-host', anchor_location_id: 'loc-anchor', updated_at: '2026-04-01T00:00:00+00:00' },
      ],
      event_series: [{ id: 'ser-1', slug: 'monthly', location_id: 'loc-a1' }],
    },
  })
}

const run = (db, host = HOST) => sitemapEntriesForHost(db, host, { nowMs: NOW, resolveOrgId: async (h) => ({ [HOST]: 'org-a', 'north.gym-a.example.test': 'org-a', 'gym-b.repset.ie': 'org-b' }[h] || null) })
const urls = async (db, host) => (await run(db, host)).map((e) => e.url)

describe('sitemapEntriesForHost', () => {
  it('lists published, active, upcoming events on the host, with when each last changed', async () => {
    const db = seed({ events: [ev('open'), ev('draft', { status: 'draft' }), ev('off', { active: false }), ev('past', { race_date: '2026-05-31' }), ev('today', { race_date: '2026-06-01' })] })
    expect(await run(db)).toEqual([
      { url: `https://${HOST}/event/today`, lastModified: '2026-05-01T09:00:00+00:00' },
      { url: `https://${HOST}/event/open`, lastModified: '2026-05-01T09:00:00+00:00' },
    ])
  })
  it('never lists another organisation\'s events', async () => {
    const db = seed({ events: [ev('ours'), ev('theirs', { location_id: 'loc-b1' })] })
    expect(await urls(db)).toEqual([`https://${HOST}/event/ours`])
  })
  it('a studio with its own domain is listed there, and not on the organisation\'s host', async () => {
    const domains = [
      { id: 'd1', hostname: HOST, organization_id: 'org-a', source: 'platform', active: true, location_id: null },
      { id: 'd2', hostname: 'north.gym-a.example.test', organization_id: 'org-a', source: 'custom', active: true, location_id: 'loc-a2' },
    ]
    const db = seed({ domains, events: [ev('at-one'), ev('at-two', { location_id: 'loc-a2' })] })
    expect(await urls(db)).toEqual([`https://${HOST}/event/at-one`])
    expect(await urls(db, 'north.gym-a.example.test')).toEqual(['https://north.gym-a.example.test/event/at-two'])
  })
  it('a host with no organisation (the CRM) and an empty Host header list nothing', async () => {
    const db = seed({ events: [ev('open')] })
    expect(await run(db, 'crm.repset.ie')).toEqual([])
    expect(await run(db, null)).toEqual([])
  })
  it('the Host header is matched whatever its case or port', async () => {
    expect(await urls(seed({ events: [ev('open')] }), 'GYM-A.repset.ie:443')).toEqual([`https://${HOST}/event/open`])
  })
  it('adds a host page and a series page that have a listed event, dated by their newest change', async () => {
    const db = seed({ events: [
      ev('hosted', { location_id: 'loc-anchor', host_id: 'host-1', updated_at: '2026-05-20T00:00:00+00:00' }),
      ev('date-1', { series_id: 'ser-1' }),
      ev('date-2', { series_id: 'ser-1', race_date: '2026-08-18', updated_at: '2026-05-25T00:00:00+00:00' }),
    ] })
    const out = await run(db)
    expect(out).toContainEqual({ url: `https://${HOST}/h/some-host`, lastModified: '2026-05-20T00:00:00+00:00' })
    expect(out).toContainEqual({ url: `https://${HOST}/event/series/monthly`, lastModified: '2026-05-25T00:00:00+00:00' })
    expect(out.map((e) => e.url)).not.toContain(`https://${HOST}/h/quiet-host`)
  })
  it('reads past 1,000 events', async () => {
    const events = Array.from({ length: 1205 }, (_, i) => ev(`e-${String(i).padStart(4, '0')}`))
    const out = await urls(seed({ events }))
    expect(out.length).toBe(1205)
    expect(new Set(out).size).toBe(1205)
  })
  it('a failed read throws: an empty sitemap is not an answer', async () => {
    const db = createFakeDb({ tables: { locations: [] }, errors: { locations: { select: { message: 'boom' } } } })
    await expect(run(db)).rejects.toThrow(/read failed/)
  })
})
