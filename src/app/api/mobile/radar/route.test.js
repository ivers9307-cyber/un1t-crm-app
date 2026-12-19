// GET /api/mobile/radar through the real withAuth wrapper: signed in (401),
// an active studio (400, 'No active location' with no full stop, as before),
// the MOBILE churn_radar permission (403 'Forbidden'), in that order.
//
// MOBILE-RADAR.2 — the answer's `canAct` is the WEB churn_radar permission at
// the active studio (the real hasPermission, not a mock): the mobile key alone
// never sets it, and the web key alone never opens the glance.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { person, LOC_A, LOC_B } from '../../../../../tests/helpers/role-sweep-callers.js'

vi.mock('@/lib/auth', async (importOriginal) => ({ ...(await importOriginal()), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', async (importOriginal) => ({ ...(await importOriginal()), createServerClient: vi.fn(() => ({})) }))
vi.mock('@/lib/radar-availability', async (importOriginal) => ({ ...(await importOriginal()), radarAvailability: vi.fn(async () => ({ available: false })) }))

const { getCurrentUser } = await import('@/lib/auth')
const { radarAvailability } = await import('@/lib/radar-availability')
const { GET } = await import('./route.js')

const RADAR_A = person({ [LOC_A]: { role: 'manager', permissions: { mobile: { churn_radar: true } } } }, LOC_A)
const NO_RADAR_A = person({ [LOC_A]: { role: 'staff', permissions: { mobile: { churn_radar: false } } } }, LOC_A)
const call = () => GET(new Request('http://localhost/api/mobile/radar'))

beforeEach(() => { vi.clearAllMocks() })

describe('GET /api/mobile/radar gate', () => {
  it('401 signed out', async () => {
    getCurrentUser.mockResolvedValue(null)
    const res = await call()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ success: false, error: 'Unauthorized' })
  })

  it('400 without an active studio, before the permission', async () => {
    getCurrentUser.mockResolvedValue({ ...NO_RADAR_A, activeLocation: null })
    const res = await call()
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ success: false, error: 'No active location' })
  })

  it('403 without the mobile churn_radar permission, nothing read', async () => {
    getCurrentUser.mockResolvedValue(NO_RADAR_A)
    const res = await call()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
    expect(radarAvailability).not.toHaveBeenCalled()
  })

  it('a caller with the permission gets the glance', async () => {
    getCurrentUser.mockResolvedValue(RADAR_A)
    const res = await call()
    expect(res.status).toBe(200)
    // A manager has no web churn_radar by default: the glance, and no more.
    expect(await res.json()).toEqual({ success: true, data: { churn: null, lead: null, canAct: false } })
  })
})

describe('GET /api/mobile/radar canAct (MOBILE-RADAR.2)', () => {
  const MOBILE = { mobile: { churn_radar: true } }
  const canActFor = async (caller) => {
    getCurrentUser.mockResolvedValue(caller)
    const res = await call()
    expect(res.status).toBe(200)
    return (await res.json()).data.canAct
  }

  it('the mobile key alone is the glance only: canAct false', async () => {
    expect(await canActFor(person({ [LOC_A]: { role: 'staff', permissions: MOBILE } }, LOC_A))).toBe(false)
    expect(await canActFor(person({ [LOC_A]: { role: 'manager', permissions: MOBILE } }, LOC_A))).toBe(false)
  })

  it('an explicit web churn_radar with the mobile key: canAct true', async () => {
    const caller = person({ [LOC_A]: { role: 'manager', permissions: { churn_radar: true, ...MOBILE } } }, LOC_A)
    expect(await canActFor(caller)).toBe(true)
  })

  it('an owner and a head coach hold both by default: canAct true', async () => {
    expect(await canActFor(person({ [LOC_A]: { role: 'owner' } }, LOC_A))).toBe(true)
    expect(await canActFor(person({ [LOC_A]: { role: 'head_coach' } }, LOC_A))).toBe(true)
  })

  it('an explicit web churn_radar false wins over the role default', async () => {
    const caller = person({ [LOC_A]: { role: 'owner', permissions: { churn_radar: false, ...MOBILE } } }, LOC_A)
    expect(await canActFor(caller)).toBe(false)
  })

  it('the web permission at ANOTHER studio is not the permission here', async () => {
    const caller = person({
      [LOC_A]: { role: 'staff', permissions: MOBILE },
      [LOC_B]: { role: 'owner', permissions: { churn_radar: true, ...MOBILE } },
    }, LOC_A)
    expect(await canActFor(caller)).toBe(false)
  })

  it('the web permission alone does not open the glance: still 403, nothing read', async () => {
    const caller = person({ [LOC_A]: { role: 'manager', permissions: { churn_radar: true, mobile: { churn_radar: false } } } }, LOC_A)
    getCurrentUser.mockResolvedValue(caller)
    const res = await call()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ success: false, error: 'Forbidden' })
    expect(radarAvailability).not.toHaveBeenCalled()
  })

  it('canAct is a boolean on every 200, a failed section included', async () => {
    // the route logs the failed read; that line is not this test's subject
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      radarAvailability.mockRejectedValueOnce(new Error('membership source unreadable'))
      getCurrentUser.mockResolvedValue(person({ [LOC_A]: { role: 'owner' } }, LOC_A))
      const body = await (await call()).json()
      expect(body).toEqual({ success: true, data: { churn: null, lead: null, canAct: true, churnError: 'fetch_failed' } })
      expect(logged).toHaveBeenCalled()
    } finally {
      logged.mockRestore()
    }
  })
})
