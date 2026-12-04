// SAAS-3 — middleware Bearer gate. Before this change the proxy accepted
// only a shared integration key or a Supabase JWT: per-org `unitk_`
// keys failed both paths, fell through to cookie auth and got redirected
// to /login — dead on arrival regardless of route-level support. These
// tests pin both Bearer paths, and (APIKEYS.4) that the retired shared
// key is refused at the edge even while its old env vars are still set.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  makeFakeDb, twoOrgFixture,
  RETIRED_SHARED_KEY, ORG1_KEY, ORG2_KEY_REVOKED, UNKNOWN_KEY,
} from './lib/api-auth.test-helpers.js'

let db
// PAGES.1 task 15b — the slug list the mocked page tier answers.
const pages = vi.hoisted(() => ({ slugs: [] }))
// The cookie gate reads the session, then asks getUser about that session's
// own token (cookieSessionUser), so the jar always holds a token here and
// getUser decides who it is, as it always did.
const COOKIE_TOKEN = 'cookie.session.token'
const cookieSession = (token = COOKIE_TOKEN) => ({ data: { session: { access_token: token } } })
const ssrClient = {
  auth: {
    getSession: vi.fn(async () => cookieSession()),
    getUser: vi.fn(async () => ({ data: { user: null } })),
  },
  from: (table) => db.from(table),
}
const createServerClient = vi.fn(() => ssrClient)
vi.mock('@supabase/ssr', () => ({ createServerClient: (...a) => createServerClient(...a) }))
vi.mock('@/lib/brands', () => ({ resolveBrand: () => null, isFrameworkAsset: () => false }))
// SAAS-8 — the DB brand tier is mocked to a miss here, same as the
// in-code tier above: this file pins the Bearer gate, and a null keeps
// the CRM-hostname flow identical. The DB tier's own behaviour is
// covered in proxy.tenant-domains.test.js + tenant-domains-edge.test.js.
vi.mock('@/lib/tenant-domains-edge', () => ({ resolveTenantDomainBrand: async () => null }))
// PAGES.1 — the page-slug tier is mocked to "no pages" for the same reason; its
// behaviour is pinned in public-pages-edge.test.js + public-compliance-paths.
vi.mock('@/lib/public-pages-edge', () => ({
  PUBLIC_PAGE_HEADER: 'x-public-page',
  publicOrgIdForHost: async () => null,
  listPublicPageSlugs: async () => pages.slugs,
  isPublicPagePath: () => false,
  withPublicPageHeader: (h) => {
    const next = new Headers(h)
    next.set('x-public-page', '1')
    return next
  },
}))

import { proxy } from './proxy.js'

function makeReq({ path = '/api/bookings', token = null, method, search = '' } = {}) {
  const headers = new Headers({ host: 'crm.un1tdublin.com' })
  if (token) headers.set('authorization', `Bearer ${token}`)
  return {
    headers,
    method,
    url: `http://localhost${path}${search}`,
    nextUrl: {
      pathname: path,
      searchParams: new URLSearchParams(search),
      clone: () => new URL(`http://localhost${path}${search}`),
    },
    cookies: { getAll: () => [], get: () => undefined, set: () => {} },
  }
}

const admitted = (res) => res.headers.get('x-middleware-next') === '1'

beforeEach(() => {
  vi.clearAllMocks()
  ssrClient.auth.getUser.mockResolvedValue({ data: { user: null } })
  ssrClient.auth.getSession.mockResolvedValue(cookieSession())
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key')
  db = makeFakeDb(twoOrgFixture())
  pages.slugs = []
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('proxy Bearer gate', () => {
  // APIKEYS.4 — the shared integration key's edge admit is
  // gone. The old key is just an unknown Bearer: it rides the JWT path,
  // fails it, and the cookie gate sends it to /login. The old env vars are
  // deliberately SET, so the refusal proves the proxy no longer reads them.
  it('the retired shared integration key is NOT admitted, even with both old envs set', async () => {
    vi.stubEnv('CRM_API_KEY', RETIRED_SHARED_KEY)
    vi.stubEnv('CRM_API_KEY_ORG_ID', 'org-1')
    const res = await proxy(makeReq({ token: RETIRED_SHARED_KEY }))
    expect(admitted(res)).toBe(false)
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/login')
  })

  it('active per-org unitk_ key is admitted (real hash lookup in api_keys)', async () => {
    const res = await proxy(makeReq({ token: ORG1_KEY }))
    expect(admitted(res)).toBe(true)
    // unitk_ tokens are never Supabase JWTs — the auth API must not be hit.
    expect(ssrClient.auth.getUser).not.toHaveBeenCalled()
  })

  it('revoked per-org key is NOT admitted — falls to the cookie gate → /login', async () => {
    const res = await proxy(makeReq({ token: ORG2_KEY_REVOKED }))
    expect(admitted(res)).toBe(false)
    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toContain('/login')
  })

  it('unknown unitk_ token is NOT admitted and skips the JWT path', async () => {
    const res = await proxy(makeReq({ token: UNKNOWN_KEY }))
    expect(admitted(res)).toBe(false)
    // The only getUser call allowed is the cookie-session check, about the
    // cookie's own token: the key itself is never sent.
    for (const call of ssrClient.auth.getUser.mock.calls) {
      expect(call).toEqual([COOKIE_TOKEN])
    }
  })

  it('non-unitk Bearer still rides the Supabase JWT path (mobile) — unchanged', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ token: 'some.supabase.jwt' }))
    expect(admitted(res)).toBe(true)
    expect(ssrClient.auth.getUser).toHaveBeenCalledWith('some.supabase.jwt')
  })

  it('missing SUPABASE_SERVICE_ROLE_KEY fails closed for unitk_ keys (no throw)', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    const res = await proxy(makeReq({ token: ORG1_KEY }))
    expect(admitted(res)).toBe(false)
    expect(res.status).toBe(307)
  })

  // FLEET-CMD.1 — self-guarding device routes must reach their handler.
  //
  // These 307'd to /login on stillorgan-tv2 (2026-08-02): the agent received
  // the login PAGE, tried to JSON.parse the HTML, and crash-looped. Nothing in
  // CI could catch it, because no test ran the agent against a real proxy.
  describe('device-authenticated API prefixes', () => {
    it('lets the fleet agent through to its own bearer check', async () => {
      const res = await proxy(makeReq({ path: '/api/fleet/commands/next' }))
      expect(admitted(res)).toBe(true)
    })

    it('lets the fleet agent post a result', async () => {
      const res = await proxy(makeReq({ path: '/api/fleet/commands/abc/result' }))
      expect(admitted(res)).toBe(true)
    })

    it('still gates the STAFF fleet surface behind a session', async () => {
      // /api/admin/fleet/* issues commands and mints device tokens. If the
      // prefix match ever loosened to catch it, anyone could shut down a Pi.
      const res = await proxy(makeReq({ path: '/api/admin/fleet/commands' }))
      expect(admitted(res)).toBe(false)
    })

    it('keeps the bridge prefix working (regression)', async () => {
      const res = await proxy(makeReq({ path: '/api/bridge/heartbeat' }))
      expect(admitted(res)).toBe(true)
    })
  })

  // REPSET-PUB.3A — the App Store reviewer login gate.
  //
  // Same class as the fleet block above, with a harder consequence: this route
  // is called with NO session (minting one is its job), so a missing
  // publicPaths entry 401s every attempt and Apple can never sign in. That is
  // a rejection under Guideline 2.1 discovered days into a review queue, not a
  // crash-loop someone can watch — nothing else in CI would surface it.
  describe('App Store reviewer login gate', () => {
    it('admits the unauthenticated POST to its handler', async () => {
      const res = await proxy(makeReq({ path: '/api/mobile/review-login', method: 'POST' }))
      expect(admitted(res)).toBe(true)
      // Admitted on the path alone — no session lookup, no Bearer.
      expect(ssrClient.auth.getUser).not.toHaveBeenCalled()
    })

    it('does NOT open the rest of the mobile surface', async () => {
      for (const path of ['/api/mobile/me', '/api/mobile/impersonate', '/api/mobile/today-feed']) {
        const res = await proxy(makeReq({ path }))
        expect(admitted(res), `${path} must stay session-gated`).toBe(false)
      }
    })

    it('matches EXACT-or-slash — a future sibling route is not silently public', async () => {
      // REPSET-PUB.3A-b — the rest of publicPaths is bare-prefix matched, so
      // this entry would also have admitted /api/mobile/review-login-debug,
      // /api/mobile/review-login-status and anything else someone later names
      // with that stem. Nobody adding such a route would think to check the
      // proxy allowlist, which is exactly how an unauthenticated endpoint
      // ships by accident.
      for (const path of [
        '/api/mobile/review-login-debug',
        '/api/mobile/review-loginx',
        '/api/mobile/review-login-status',
      ]) {
        const res = await proxy(makeReq({ path, method: 'POST' }))
        expect(admitted(res), `${path} must NOT be public`).toBe(false)
      }
    })

    it('still admits a child path under the gate itself', async () => {
      const res = await proxy(makeReq({ path: '/api/mobile/review-login/', method: 'POST' }))
      expect(admitted(res)).toBe(true)
    })
  })
})

// PAGES.1 task 15b — the page editor's preview iframe loads /<slug>?edit=1,
// including for a DRAFT page that is not in the public slug list. A staff
// session that passed the cookie gate gets the x-public-page stamp so AppShell
// renders the preview bare; nothing else changes.
describe('staff ?edit=1 page preview', () => {
  const stamped = (res) => res.headers.get('x-middleware-request-x-public-page')

  beforeEach(() => {
    pages.slugs = ['trial']
  })

  it('a staff session with ?edit=1 on /january (a draft, not in the slug list) passes with x-public-page', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/january', search: '?edit=1' }))
    expect(admitted(res)).toBe(true)
    expect(stamped(res)).toBe('1')
  })

  it('the same path without ?edit=1 passes WITHOUT the header', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/january' }))
    expect(admitted(res)).toBe(true)
    expect(stamped(res)).toBeNull()
  })

  it('/settings?edit=1 (reserved) passes without the header', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/settings', search: '?edit=1' }))
    expect(admitted(res)).toBe(true)
    expect(stamped(res)).toBeNull()
  })

  it('/Settings?edit=1 (a reserved segment in another case) passes without the header', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/Settings', search: '?edit=1' }))
    expect(admitted(res)).toBe(true)
    expect(stamped(res)).toBeNull()
  })

  it('a forged inbound x-public-page is stripped: only the proxy stamps it, and only on ?edit=1', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const forged = (search) => {
      const req = makeReq({ path: '/january', search })
      req.headers.set('x-public-page', 'forged')
      return req
    }
    // With ?edit=1 the outgoing header is the proxy's own (withPublicPageHeader writes '1').
    const preview = await proxy(forged('?edit=1'))
    expect(admitted(preview)).toBe(true)
    expect(stamped(preview)).toBe('1')
    // Without it the forged copy never reaches the page.
    const plain = await proxy(forged(''))
    expect(admitted(plain)).toBe(true)
    expect(stamped(plain)).toBeNull()
    // The request headers are re-stated downstream (so a forged copy left behind would show here).
    expect(plain.headers.get('x-middleware-request-host')).toBe('crm.un1tdublin.com')
  })

  it('an anonymous /january?edit=1 is redirected to /login as before', async () => {
    const res = await proxy(makeReq({ path: '/january', search: '?edit=1' }))
    expect(admitted(res)).toBe(false)
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get('location')).pathname).toBe('/login')
  })

  it('an /api/ path with ?edit=1 never gets the header', async () => {
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/api/january', search: '?edit=1' }))
    expect(stamped(res)).toBeNull()
  })
})

// MCP.1 — /api/mcp authenticates itself with an OAuth-issued Supabase token
// (a JWT whose payload carries `client_id`). Such a token is a different kind
// of credential from a session: it is scoped to the MCP server and must open
// NOTHING else. The proxy lets /api/mcp through unauthenticated (the route
// answers its own 401 challenge) and refuses an OAuth token on every other
// /api path by never asking Supabase about it, so it falls to the cookie gate.
describe('MCP.1 — OAuth-issued tokens', () => {
  const mkJwt = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`

  it('refuses an OAuth token (client_id) on an ordinary /api route without calling getUser', async () => {
    const oauthToken = mkJwt({ sub: 'u1', client_id: 'c1' })
    const res = await proxy(makeReq({ path: '/api/bookings', token: oauthToken }))
    expect(admitted(res)).toBe(false)
    // Only the cookie-session check asks, and about the cookie's own token.
    for (const call of ssrClient.auth.getUser.mock.calls) {
      expect(call).toEqual([COOKIE_TOKEN])
    }
  })

  // The same token inside the session cookie is refused too: the rule is per
  // token, not per transport. getUser would say yes, so it is never asked.
  it('refuses an OAuth token carried in the session cookie, on an /api route and on a page', async () => {
    const oauthToken = mkJwt({ sub: 'u1', client_id: 'c1' })
    ssrClient.auth.getSession.mockResolvedValue(cookieSession(oauthToken))
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    for (const path of ['/api/bookings', '/contacts']) {
      const res = await proxy(makeReq({ path }))
      expect(admitted(res)).toBe(false)
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toContain('/login')
    }
    expect(ssrClient.auth.getUser).not.toHaveBeenCalled()
  })

  it('a cookie with no session is signed out without asking Supabase Auth', async () => {
    ssrClient.auth.getSession.mockResolvedValue({ data: { session: null } })
    ssrClient.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/api/bookings' }))
    expect(admitted(res)).toBe(false)
    expect(ssrClient.auth.getUser).not.toHaveBeenCalled()
  })

  it('admits /api/mcp without any token (the route authenticates itself)', async () => {
    const res = await proxy(makeReq({ path: '/api/mcp', method: 'POST' }))
    expect(admitted(res)).toBe(true)
  })

  it('does not extend the exemption to same-stem siblings of /api/mcp', async () => {
    for (const path of ['/api/mcp-admin', '/api/mcpfoo']) {
      const res = await proxy(makeReq({ path }))
      expect(admitted(res)).toBe(false)
    }
  })

  it('admits /api/mcp/<child> and an OAuth token sent TO /api/mcp (public check runs before the Bearer gate)', async () => {
    expect(admitted(await proxy(makeReq({ path: '/api/mcp/sse' })))).toBe(true)
    const res = await proxy(makeReq({ path: '/api/mcp', method: 'POST', token: mkJwt({ sub: 'u1', client_id: 'c1' }) }))
    expect(admitted(res)).toBe(true)
  })

  it('still admits a session JWT on an ordinary /api route', async () => {
    ssrClient.auth.getUser.mockResolvedValueOnce({ data: { user: { id: 'u1' } } })
    const res = await proxy(makeReq({ path: '/api/bookings', token: mkJwt({ sub: 'u1' }) }))
    expect(admitted(res)).toBe(true)
  })
})
