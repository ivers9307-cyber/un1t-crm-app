// XEROHONEST.1 — after a refresh, the connection handed back holds the NEW token.
// It used to hold the expired one, so listing a login's Xero organisations
// answered 401 the first time and worked the second.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'

let db
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))

const { withFreshToken, listConnectedTenants } = await import('./client.js')

const connRow = (expires_at) => ({
  id: 'conn-1', location_id: 'loc-1', tenant_id: 'tenant-1',
  access_token: 'old-access', refresh_token: 'old-refresh', expires_at,
})
let fetchMock

beforeEach(() => {
  vi.stubEnv('XERO_CLIENT_ID', 'id')
  vi.stubEnv('XERO_CLIENT_SECRET', 'secret')
  vi.stubEnv('XERO_REDIRECT_URI', 'https://crm.example.test/cb')
  fetchMock = vi.fn(async (url) => String(url).includes('/connect/token')
    ? new Response(JSON.stringify({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 1800 }), { status: 200 })
    : new Response('[]', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('withFreshToken', () => {
  it('hands back the refreshed tokens, the same ones it saved', async () => {
    db = createFakeDb({ tables: { xero_connections: [connRow('2020-01-01T00:00:00.000Z')] } })
    const { conn } = await withFreshToken('loc-1')
    const saved = db.tables.xero_connections[0]
    expect(conn).toMatchObject({ tenant_id: 'tenant-1', access_token: 'new-access', refresh_token: 'new-refresh' })
    expect(saved).toMatchObject({ access_token: 'new-access', refresh_token: 'new-refresh' })
    expect(conn.expires_at).toBe(saved.expires_at)
  })

  it('so listing the organisations straight after a refresh sends the live token', async () => {
    db = createFakeDb({ tables: { xero_connections: [connRow('2020-01-01T00:00:00.000Z')] } })
    const { conn } = await withFreshToken('loc-1')
    await listConnectedTenants(conn.access_token)
    expect(fetchMock.mock.calls.at(-1)[1].headers.Authorization).toBe('Bearer new-access')
  })

  it('leaves a token that is still good as it is', async () => {
    db = createFakeDb({ tables: { xero_connections: [connRow('2099-01-01T00:00:00.000Z')] } })
    const { conn } = await withFreshToken('loc-1')
    expect(conn.access_token).toBe('old-access')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
