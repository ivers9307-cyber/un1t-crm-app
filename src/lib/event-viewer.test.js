// EVENTFUNNEL.1 — a staff member or a host on a public event page is not a
// visitor; a resolver that fails counts the visit.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn(async () => null) }))
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => null) }))

const { getCurrentUser } = await import('@/lib/auth')
const { getCurrentHost } = await import('@/lib/host-auth')
const { isStaffOrHostViewer } = await import('./event-viewer')

beforeEach(() => vi.clearAllMocks())

describe('isStaffOrHostViewer', () => {
  it('nobody signed in is a visitor', async () => {
    expect(await isStaffOrHostViewer()).toBe(false)
  })
  it('a staff session is not a visitor, and the host resolver is not asked', async () => {
    getCurrentUser.mockResolvedValueOnce({ id: 'u1' })
    expect(await isStaffOrHostViewer()).toBe(true)
    expect(getCurrentHost).not.toHaveBeenCalled()
  })
  it('a host session is not a visitor', async () => {
    getCurrentHost.mockResolvedValueOnce({ host: { id: 'h1' } })
    expect(await isStaffOrHostViewer()).toBe(true)
  })
  it('a resolver that throws counts the visit, and the other is still asked', async () => {
    getCurrentUser.mockRejectedValueOnce(new Error('auth down'))
    getCurrentHost.mockResolvedValueOnce({ host: { id: 'h1' } })
    expect(await isStaffOrHostViewer()).toBe(true)
    getCurrentUser.mockRejectedValueOnce(new Error('auth down'))
    getCurrentHost.mockRejectedValueOnce(new Error('auth down'))
    expect(await isStaffOrHostViewer()).toBe(false)
  })
})
