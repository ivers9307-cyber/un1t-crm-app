// EVENTSHARE.1 — which hosts serve the sitemap, robots.txt and an event's
// generated share image with no session.
//
// A link preview (WhatsApp, Instagram) and a search engine arrive with no
// cookie, on the host the event's address is on: a brand host or a tenant's
// own domain. So all three must pass the REAL proxy there. Scaffolding mirrors
// calendar-feed-path.test.js: the real proxy, the real brand registry and the
// real DB brand defaults; only Supabase and the tenant_domains lookup are faked.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ssrClient = {
  auth: {
    getSession: async () => ({ data: { session: null } }),
    getUser: vi.fn(async () => ({ data: { user: null } })),
  },
  from: () => { throw new Error('no table access expected in these tests') },
}
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ssrClient }))

let tenantBrandImpl = async () => null
vi.mock('@/lib/tenant-domains-edge', async (importOriginal) => ({
  ...(await importOriginal()),
  resolveTenantDomainBrand: (...args) => tenantBrandImpl(...args),
}))

import { proxy } from './proxy.js'
import { BRANDS } from './lib/brands.js'
import { DB_BRAND_DEFAULTS } from './lib/tenant-domains-edge.js'

const TENANT_HOST = 'fitness.example.test'
const SHARE_IMAGE = '/api/public/events/north-jul18-1000/share-image'
const PATHS = ['/sitemap.xml', '/robots.txt', SHARE_IMAGE]

function makeReq({ host, path }) {
  return {
    method: 'GET',
    headers: new Headers({ host }),
    url: `https://${host}${path}`,
    nextUrl: { pathname: path, search: '', clone: () => new URL(`https://${host}${path}`) },
    cookies: { getAll: () => [], get: () => undefined, set: () => {} },
  }
}
const admitted = (res) => res.headers.get('x-middleware-next') === '1'

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
  tenantBrandImpl = async () => null
})
afterEach(() => { vi.unstubAllEnvs() })

describe('a tenant\'s own domain serves them with no session', () => {
  for (const path of PATHS) {
    it(path, async () => {
      tenantBrandImpl = async () => ({
        id: `tenant:${TENANT_HOST}`, hostnames: [TENANT_HOST], organizationId: null,
        allowedPaths: [...DB_BRAND_DEFAULTS.allowedPaths],
        rootHandler: 'rewrite', rootRewriteTo: '/welcome', fallbackHandler: 'rewrite', fallbackRewriteTo: '/welcome',
      })
      const res = await proxy(makeReq({ host: TENANT_HOST, path }))
      expect(admitted(res)).toBe(true)
      expect(ssrClient.auth.getUser).not.toHaveBeenCalled()
    })
  }
})

describe('every in-code brand host serves the sitemap and robots.txt', () => {
  for (const brand of BRANDS) {
    for (const path of ['/sitemap.xml', '/robots.txt']) {
      it(`${brand.id} ${path}`, async () => {
        const res = await proxy(makeReq({ host: brand.hostnames[0], path }))
        expect(admitted(res)).toBe(true)
      })
    }
  }
})

describe('the share image rides the public event API\'s own allowlist entry', () => {
  it('on the CRM host', async () => {
    const res = await proxy(makeReq({ host: 'crm.repset.ie', path: SHARE_IMAGE }))
    expect(admitted(res)).toBe(true)
    expect(ssrClient.auth.getUser).not.toHaveBeenCalled()
  })
  it('on every brand that serves the event page', async () => {
    const serving = BRANDS.filter((b) => b.allowedPaths.some((p) => '/event/x'.startsWith(p)))
    expect(serving.length).toBeGreaterThan(0)
    for (const brand of serving) {
      expect(brand.allowedPaths.some((p) => SHARE_IMAGE.startsWith(p)), brand.id).toBe(true)
    }
  })
})
