// HOSTAPP.1 — whose host an app request is. The token decides, alone.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ auth: null }))
vi.mock('next/headers', () => ({ headers: async () => new Headers(h.auth ? { authorization: h.auth } : {}) }))
vi.mock('./auth', () => ({ getBearerUser: vi.fn(), getCurrentUser: vi.fn() }))
vi.mock('./host-auth', () => ({ getCurrentHost: vi.fn(), loadLinkedHost: vi.fn() }))
vi.mock('./supabase', () => ({ createServerClient: () => ({}) }))

const { getBearerUser, getCurrentUser } = await import('./auth')
const { getCurrentHost, loadLinkedHost } = await import('./host-auth')
const { getAppHost, getHostSession } = await import('./app-host-auth')

const HOST = { id: 'h1', name: 'Run Club' }
beforeEach(() => {
  vi.clearAllMocks()
  h.auth = 'Bearer staff-token'
  getBearerUser.mockResolvedValue({ id: 'u1', email: 'ann@example.test' })
  getCurrentUser.mockResolvedValue({ id: 'u1' })
  loadLinkedHost.mockResolvedValue(HOST)
  getCurrentHost.mockResolvedValue({ host: { id: 'cookie-host' }, impersonatedBy: { id: 'admin' } })
})

describe('getHostSession', () => {
  it('active staff linked to a host are that host', async () => {
    expect(await getHostSession()).toEqual({ host: HOST, authUserId: 'u1', email: 'ann@example.test' })
    expect(loadLinkedHost).toHaveBeenCalledWith(expect.anything(), 'u1')
  })
  it('no Bearer token: the portal\'s own session, unchanged', async () => {
    h.auth = null
    expect((await getHostSession()).host.id).toBe('cookie-host')
    expect(getBearerUser).not.toHaveBeenCalled()
  })
  it.each([
    ['a token that is refused (expired, forged, a connector\'s)', () => getBearerUser.mockResolvedValue(null)],
    ['staff who are switched off', () => getCurrentUser.mockResolvedValue(null)],
    ['a login with no host', () => loadLinkedHost.mockResolvedValue(null)],
    ['someone else\'s session behind the token', () => getCurrentUser.mockResolvedValue({ id: 'u2' })],
    ['a master viewing as another person', () => getCurrentUser.mockResolvedValue({ id: 'u2', impersonatingFrom: { id: 'u1' } })],
    ['any view-as session at all', () => getCurrentUser.mockResolvedValue({ id: 'u1', impersonatingFrom: { id: 'u1' } })],
  ])('%s is nobody, and never falls back to the cookie', async (_name, arrange) => {
    arrange()
    expect(await getHostSession()).toBeNull()
    expect(getCurrentHost).not.toHaveBeenCalled()
  })
  it('view-as never even looks a host up', async () => {
    getCurrentUser.mockResolvedValue({ id: 'u2', impersonatingFrom: { id: 'u1' } })
    await getAppHost()
    expect(loadLinkedHost).not.toHaveBeenCalled()
  })
})
