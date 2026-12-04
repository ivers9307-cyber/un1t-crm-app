import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/tv-schedule', () => ({ stampTodayOverridden: vi.fn(async () => {}) }))
vi.mock('@/lib/tv-board-zone', () => ({ boardZoneForLocation: vi.fn(async () => 'Asia/Dubai') }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { stampTodayOverridden } from '@/lib/tv-schedule'
import { boardZoneForLocation } from '@/lib/tv-board-zone'
import { logError } from '@/lib/log'
import { overrideTodaysDatedImage } from './tv-override'

const DB = { tag: 'db' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-01T23:30:00Z'))
})

describe('overrideTodaysDatedImage', () => {
  it('stamps each TV with the studio date, resolving the zone once', async () => {
    await overrideTodaysDatedImage(DB, 'loc-1', ['tv-1', 'tv-2'])
    expect(boardZoneForLocation).toHaveBeenCalledTimes(1)
    expect(boardZoneForLocation).toHaveBeenCalledWith(DB, 'loc-1')
    expect(stampTodayOverridden.mock.calls).toEqual([[DB, 'tv-1', '2026-12-02'], [DB, 'tv-2', '2026-12-02']])
  })
  it('does nothing for no TVs', async () => {
    await overrideTodaysDatedImage(DB, 'loc-1', [])
    expect(boardZoneForLocation).not.toHaveBeenCalled()
    expect(stampTodayOverridden).not.toHaveBeenCalled()
  })
  it('never throws', async () => {
    stampTodayOverridden.mockRejectedValue(new Error('down'))
    await expect(overrideTodaysDatedImage(DB, 'loc-1', ['tv-1'])).resolves.toBeUndefined()
  })
  it('logs a thrown failure under tv-override, with no token or short code', async () => {
    boardZoneForLocation.mockRejectedValueOnce(new Error('zone down'))
    await expect(overrideTodaysDatedImage(DB, 'loc-1', ['tv-1'])).resolves.toBeUndefined()
    expect(logError).toHaveBeenCalledTimes(1)
    const [scope, , ctx] = logError.mock.calls[0]
    expect(scope).toBe('tv-override')
    expect(ctx).toMatchObject({ locationId: 'loc-1', error: 'zone down' })
    expect(ctx).not.toHaveProperty('token')
    expect(ctx).not.toHaveProperty('short_code')
  })
})
