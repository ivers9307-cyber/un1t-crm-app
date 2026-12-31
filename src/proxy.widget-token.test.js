// WIDGET.4 — an iPhone widget's credential must get past the proxy.
//
// The widget routes check an `rwt_` token themselves (withAuth +
// allowWidgetToken), but the proxy did not know the token: it tried it as a
// Supabase JWT, fell to the cookie gate and sent the widget to /login. No
// widget had ever reached the server. The route tests all passed, because none
// of them went through the proxy, so these do.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCAN_TIMEOUT_MS } from '../tests/helpers/scan-timeout.js'

const COOKIE_TOKEN = 'cookie.session.token'
const ssrClient = {
  auth: {
    getSession: vi.fn(async () => ({ data: { session: { access_token: COOKIE_TOKEN } } })),
    getUser: vi.fn(async () => ({ data: { user: null } })),
  },
}
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ssrClient }))
vi.mock('@/lib/brands', () => ({ resolveBrand: () => null, isFrameworkAsset: () => false }))
vi.mock('@/lib/tenant-domains-edge', () => ({ resolveTenantDomainBrand: async () => null }))
vi.mock('@/lib/public-pages-edge', () => ({
  PUBLIC_PAGE_HEADER: 'x-public-page',
  publicOrgIdForHost: async () => null,
  listPublicPageSlugs: async () => [],
  isPublicPagePath: () => false,
  withPublicPageHeader: (h) => new Headers(h),
}))

import { proxy } from './proxy.js'
import { generateWidgetToken } from './lib/widget-token.js'

const TOKEN = generateWidgetToken()

function makeReq(pathname, method, token = TOKEN) {
  const headers = new Headers({ host: 'crm.repset.ie' })
  if (token) headers.set('authorization', `Bearer ${token}`)
  return {
    headers,
    method,
    url: `http://localhost${pathname}`,
    nextUrl: { pathname, searchParams: new URLSearchParams(), clone: () => new URL(`http://localhost${pathname}`) },
    cookies: { getAll: () => [], get: () => undefined, set: () => {} },
  }
}

const admitted = (res) => res.headers.get('x-middleware-next') === '1'
const sentToLogin = (res) => res.status === 307 && res.headers.get('location').includes('/login')

/** Every route that opted in, read from the source, with the method it exports. */
function optedInRoutes() {
  const apiDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'app/api')
  return fs.readdirSync(apiDir, { recursive: true })
    .filter((f) => path.basename(f) === 'route.js')
    .map((f) => ({ f, src: fs.readFileSync(path.join(apiDir, f), 'utf8') }))
    .filter(({ src }) => /allowWidgetToken\s*:\s*true\b/.test(src))
    .map(({ f, src }) => ({
      pathname: `/api/${path.dirname(f).split(path.sep).join('/')}`.replace(/\[[^\]]+\]/g, 'device-1'),
      method: src.match(/export const (GET|POST|PUT|PATCH|DELETE) = withAuth/)[1],
    }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
})
afterEach(() => vi.unstubAllEnvs())

describe('WIDGET.4 — the widget credential at the proxy', () => {
  it('reaches every route that opted in to widget tokens', async () => {
    const routes = optedInRoutes()
    expect(routes).toHaveLength(7)
    const refused = []
    for (const { pathname, method } of routes) {
      const res = await proxy(makeReq(pathname, method))
      if (!admitted(res)) refused.push(`${method} ${pathname}`)
    }
    expect(refused).toEqual([])
    // Not a Supabase JWT, so the auth service is never asked about it.
    expect(ssrClient.auth.getUser).not.toHaveBeenCalledWith(TOKEN)
  }, SCAN_TIMEOUT_MS)

  it.each([
    ['another API route', '/api/contacts', 'GET'],
    ['a sibling of an opted-in route', '/api/home-queue', 'GET'],
    ['a path under an opted-in route', '/api/studio-management/unlock/extra', 'POST'],
    ['a device route that did not opt in', '/api/shelly/devices/device-1', 'POST'],
    ['two segments where the device id goes', '/api/shelly/devices/a/b/toggle', 'POST'],
    ['the wrong method', '/api/studio-management/unlock', 'GET'],
    ['a page', '/contacts', 'GET'],
  ])('opens nothing else: %s', async (_name, pathname, method) => {
    expect(sentToLogin(await proxy(makeReq(pathname, method)))).toBe(true)
  })

  it.each([
    ['no credential', null],
    ['a bare prefix', 'rwt_'],
    ['some other token', 'not-a-widget-token'],
  ])('a widget route still refuses %s', async (_name, token) => {
    expect(sentToLogin(await proxy(makeReq('/api/studio-management/unlock', 'POST', token)))).toBe(true)
  })
})
