// MCPBEARER.1, the cookie path: an OAuth-issued token (a Supabase JWT carrying
// `client_id`) opens /api/mcp ONLY, however it is presented. The Bearer path
// refused one already (src/proxy.js, getUserFromBearer in src/lib/auth.js);
// these tests pin the same refusal when the token arrives inside the Supabase
// session cookie, at both places that read that cookie: the proxy's cookie
// gate and getCurrentUser().
//
// The REAL @supabase/ssr client reads the cookie here (it is not mocked), so
// the test covers the session the library actually loads. Supabase Auth is a
// stubbed fetch: nothing leaves the process.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from './helpers/fake-db.js'

const SUPABASE_URL = 'http://localhost:54321'
const SERVICE_KEY = 'service-role-key'
// @supabase/ssr names the cookie after the first label of the project host.
const SESSION_COOKIE = 'sb-localhost-auth-token'

const state = vi.hoisted(() => ({ cookies: [], headers: new Map(), db: null }))

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name) => state.cookies.find((c) => c.name === name),
    getAll: () => state.cookies,
    set: () => {},
  }),
  headers: async () => ({ get: (name) => state.headers.get(name.toLowerCase()) ?? null }),
}))

// The service-role client is the fake database; every other client (the
// cookie-bound SSR client, the Bearer check) stays the real library.
vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const real = await importOriginal()
  return {
    ...real,
    createClient: (url, key, options) => (key === 'service-role-key' ? state.db : real.createClient(url, key, options)),
  }
})

// The proxy's host and page tiers are not under test (as in src/proxy.test.js).
vi.mock('@/lib/brands', () => ({ resolveBrand: () => null, isFrameworkAsset: () => false }))
vi.mock('@/lib/tenant-domains-edge', () => ({ resolveTenantDomainBrand: async () => null }))
vi.mock('@/lib/public-pages-edge', () => ({
  PUBLIC_PAGE_HEADER: 'x-public-page',
  publicOrgIdForHost: async () => null,
  listPublicPageSlugs: async () => [],
  isPublicPagePath: () => false,
  withPublicPageHeader: (h) => new Headers(h),
}))

import { getCurrentUser, getCurrentUserForMcp } from '@/lib/auth'
import { proxy } from '@/proxy'
import { getCurrentHost } from '@/lib/host-auth'
import { POST as sendCampaign } from '@/app/api/campaigns/[id]/send/route'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const STUDIO = '00000000-0000-4000-8000-0000000000b1'
const PERSON = '00000000-0000-4000-8000-0000000000c1'
const CAMPAIGN = '00000000-0000-4000-8000-0000000000d1'
const HOST = '00000000-0000-4000-8000-0000000000e1'

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const jwt = (payload) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.sig`
const OAUTH_TOKEN = jwt({ sub: PERSON, aud: 'authenticated', client_id: 'dummy-client' })
const SESSION_TOKEN = jwt({ sub: PERSON, aud: 'authenticated' })

// The session cookie in the encoding @supabase/ssr writes.
function sessionCookie(accessToken, { expiresIn = 3600 } = {}) {
  const session = {
    access_token: accessToken,
    refresh_token: 'r',
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    expires_in: expiresIn,
    token_type: 'bearer',
    user: { id: PERSON },
  }
  return { name: SESSION_COOKIE, value: `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}` }
}

// Supabase Auth, stubbed. The user endpoint answers the person for either
// token, as it does for a Bearer call at the MCP door. The refresh endpoint
// answers a session carrying `refreshedToken`. Any other request fails the test.
const authCalls = []
let refreshedToken = null
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
async function fakeFetch(input, init) {
  const url = String(input?.url ?? input)
  if (url === `${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token` && refreshedToken) {
    return json(200, {
      access_token: refreshedToken, refresh_token: 'r2', expires_in: 3600, token_type: 'bearer', user: { id: PERSON },
    })
  }
  if (url !== `${SUPABASE_URL}/auth/v1/user`) throw new Error(`unexpected request to ${url}`)
  const bearer = (new Headers(init?.headers).get('authorization') || '').replace(/^Bearer /, '')
  authCalls.push(bearer)
  const known = bearer === OAUTH_TOKEN || bearer === SESSION_TOKEN
  return known
    ? json(200, { id: PERSON, aud: 'authenticated', email: 'coach@example.test' })
    : json(403, { code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' })
}

function seed() {
  return createFakeDb({
    tables: {
      organizations: [{ id: ORG, name: 'Example Org', slug: 'example-org', active: true }],
      locations: [{ id: STUDIO, name: 'Example Studio', organization_id: ORG, active: true }],
      profiles: [{ id: PERSON, email: 'coach@example.test', full_name: 'Sample Coach', role: 'owner', active: true }],
      profile_locations: [{ profile_id: PERSON, location_id: STUDIO, role: 'owner', is_default: true, permissions: { email: true } }],
      // The same login is also linked to a host (the staff-and-host case).
      event_hosts: [{ id: HOST, name: 'Example Host', email: 'host@example.test', organization_id: ORG }],
      host_users: [{ auth_user_id: PERSON, host_id: HOST }],
      campaigns: [{ id: CAMPAIGN, location_id: STUDIO, status: 'draft', name: 'Sample', subject: 'Hello', html_content: '<p>Hello</p>' }],
    },
  })
}

const SEND_PATH = `/api/campaigns/${CAMPAIGN}/send`

function proxyRequest(path = SEND_PATH) {
  return {
    headers: new Headers({ host: 'crm.example.test' }),
    method: 'POST',
    url: `http://localhost${path}`,
    nextUrl: {
      pathname: path,
      search: '',
      searchParams: new URLSearchParams(),
      clone: () => new URL(`http://localhost${path}`),
    },
    cookies: {
      getAll: () => state.cookies,
      get: (name) => state.cookies.find((c) => c.name === name),
      set: () => {},
    },
  }
}

const admitted = (res) => res.headers.get('x-middleware-next') === '1'
const callSend = () => sendCampaign(
  new Request(`http://localhost${SEND_PATH}`, { method: 'POST' }),
  { params: Promise.resolve({ id: CAMPAIGN }) },
)
const campaignStatus = () => state.db.tables.campaigns.find((c) => c.id === CAMPAIGN).status

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', SERVICE_KEY)
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  state.cookies = []
  state.headers = new Map()
  state.db = seed()
  authCalls.length = 0
  refreshedToken = null
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('an OAuth-issued token inside the session cookie (MCPBEARER.1, cookie path)', () => {
  beforeEach(() => {
    state.cookies = [sessionCookie(OAUTH_TOKEN)]
  })

  it('getCurrentUser() resolves nobody', async () => {
    expect(await getCurrentUser()).toBeNull()
  })

  it('the token is never sent to Supabase Auth', async () => {
    await getCurrentUser()
    await proxy(proxyRequest())
    expect(authCalls).not.toContain(OAUTH_TOKEN)
  })

  it('a session route answers 401 and releases nothing', async () => {
    const res = await callSend()
    expect(res.status).toBe(401)
    expect(campaignStatus()).toBe('draft')
  })

  it('the proxy sends the request to /login, on an /api path and on a page', async () => {
    for (const path of [SEND_PATH, '/contacts']) {
      const res = await proxy(proxyRequest(path))
      expect(admitted(res)).toBe(false)
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toContain('/login')
    }
  })

  it('the host portal resolves nobody', async () => {
    expect(await getCurrentHost()).toBeNull()
    expect(authCalls).not.toContain(OAUTH_TOKEN)
  })

  it('the MCP door does not take it from a cookie either', async () => {
    expect(await getCurrentUserForMcp()).toBeNull()
  })
})

describe('what must keep working', () => {
  it('an ordinary session cookie still signs the person in, at the proxy and in getCurrentUser()', async () => {
    state.cookies = [sessionCookie(SESSION_TOKEN)]
    expect((await getCurrentUser())?.id).toBe(PERSON)
    expect(admitted(await proxy(proxyRequest()))).toBe(true)
    expect(admitted(await proxy(proxyRequest('/contacts')))).toBe(true)
  })

  it('an ordinary session cookie still releases the campaign', async () => {
    state.cookies = [sessionCookie(SESSION_TOKEN)]
    const res = await callSend()
    expect(res.status).toBe(200)
    expect(campaignStatus()).toBe('queued')
  })

  it('an ordinary session cookie still resolves a host login', async () => {
    state.cookies = [sessionCookie(SESSION_TOKEN)]
    expect((await getCurrentHost())?.host?.id).toBe(HOST)
  })

  it('no session cookie is signed out, as before', async () => {
    expect(await getCurrentUser()).toBeNull()
    expect(admitted(await proxy(proxyRequest()))).toBe(false)
    expect(authCalls).toEqual([])
  })

  it('the MCP door still resolves the person from an OAuth-issued Bearer token', async () => {
    state.headers.set('authorization', `Bearer ${OAUTH_TOKEN}`)
    expect((await getCurrentUserForMcp())?.id).toBe(PERSON)
    // and getCurrentUser() still refuses the same Bearer
    expect(await getCurrentUser()).toBeNull()
  })
})

// A session past its hour is refreshed while it is read. The token judged, and
// the token verified, is the one that read came back with.
describe('a cookie session that is refreshed on the way in', () => {
  const STALE_TOKEN = jwt({ sub: PERSON, aud: 'authenticated', stale: true })

  beforeEach(() => {
    state.cookies = [sessionCookie(STALE_TOKEN, { expiresIn: -60 })]
  })

  it('a browser session is refreshed and stays signed in, and the proxy writes the new cookie', async () => {
    refreshedToken = SESSION_TOKEN
    expect((await getCurrentUser())?.id).toBe(PERSON)
    const res = await proxy(proxyRequest('/contacts'))
    expect(admitted(res)).toBe(true)
    expect(res.cookies.get(SESSION_COOKIE)?.value).toBeTruthy()
    expect(authCalls).toEqual([SESSION_TOKEN, SESSION_TOKEN])
  })

  it('a refresh that comes back OAuth-issued is refused, and never verified', async () => {
    refreshedToken = OAUTH_TOKEN
    expect(await getCurrentUser()).toBeNull()
    expect(admitted(await proxy(proxyRequest()))).toBe(false)
    expect(authCalls).toEqual([])
  })
})
