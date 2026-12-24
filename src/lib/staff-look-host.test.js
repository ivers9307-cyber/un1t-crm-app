import { describe, it, expect, beforeEach, vi } from 'vitest'
import { makeFakeDb } from './api-auth.test-helpers.js'
import { _resetHostBrandCache } from './host-brand.js'
import { _resetTenantDomainsCache } from './tenant-domains-edge.js'
import { lookForHost } from './staff-look-host.js'

const domain = (id, hostname, organization_id) =>
  ({ id, hostname, organization_id, brand: {}, active: true, source: 'platform', location_id: null })
const tables = () => ({
  tenant_domains: [domain('a', 'gym-a.repset.ie', 'org-a'), domain('b', 'gym-b.repset.ie', 'org-b'), domain('c', 'gym-c.repset.ie', 'org-c')],
  organizations: [
    { id: 'org-a', name: 'Gym A', staff_look: 'green' },
    { id: 'org-b', name: 'Gym B', staff_look: 'classic' },
    { id: 'org-c', name: 'Gym C', staff_look: 'purple' },
  ],
  locations: [], org_settings: [], company_settings: [],
})

beforeEach(() => {
  _resetHostBrandCache()
  _resetTenantDomainsCache()
})

describe('lookForHost', () => {
  it("gives each web address its own organisation's look", async () => {
    const db = makeFakeDb(tables())
    expect(await lookForHost({ host: 'gym-a.repset.ie', db })).toBe('green')
    expect(await lookForHost({ host: 'GYM-A.repset.ie:3000', db })).toBe('green')
    expect(await lookForHost({ host: 'gym-b.repset.ie', db })).toBe('classic')
  })

  it.each(['crm.repset.ie', 'nobody.repset.ie', 'localhost:3000', '', null, undefined])(
    'is classic for %s, which has no organisation', async (host) => {
      expect(await lookForHost({ host, db: makeFakeDb(tables()) })).toBe('classic')
    })

  it('is classic for a look it does not know', async () => {
    expect(await lookForHost({ host: 'gym-c.repset.ie', db: makeFakeDb(tables()) })).toBe('classic')
  })

  const withOrganizations = (answer) => {
    const inner = makeFakeDb(tables())
    const select = vi.fn(() => ({ eq: () => ({ maybeSingle: answer }) }))
    return { select, db: { from: (t) => (t === 'organizations' ? { select } : inner.from(t)) } }
  }

  it('asks for the look by name and nothing with it', async () => {
    const { db, select } = withOrganizations(async () => ({ data: { staff_look: 'green' }, error: null }))
    expect(await lookForHost({ host: 'gym-a.repset.ie', db })).toBe('green')
    // The other read is the brand chain's own (host-brand.js).
    expect(select.mock.calls.filter(([columns]) => columns !== 'master_location_id')).toEqual([['staff_look']])
  })

  it('is classic when the read fails, throws, or finds nothing', async () => {
    for (const answer of [
      async () => ({ data: { staff_look: 'green' }, error: { message: 'down' } }),
      async () => { throw new Error('down') },
      async () => ({ data: null, error: null }),
    ]) {
      expect(await lookForHost({ host: 'gym-a.repset.ie', db: withOrganizations(answer).db })).toBe('classic')
    }
    expect(await lookForHost({ host: 'gym-a.repset.ie', db: { from() { throw new Error('down') } } })).toBe('classic')
  })
})
