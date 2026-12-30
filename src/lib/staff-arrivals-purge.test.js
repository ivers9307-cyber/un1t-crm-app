// ONBOARD.2 — arrivals go at three years; the shift they belong to stays.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { arrivalsCutoff, purgeStaffArrivals, PURGE_PAGE_SIZE } from './staff-arrivals-purge.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logInfo: vi.fn() }))

const NOW = Date.parse('2030-01-10T05:05:00Z')
const OLD = '2027-01-10T05:04:59.000Z'
const KEPT = '2027-01-10T05:05:01.000Z'
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
afterEach(() => vi.useRealTimers())

describe('purgeStaffArrivals', () => {
  it('counts three calendar years, leap day included', () => {
    expect(arrivalsCutoff(NOW)).toBe('2027-01-10T05:05:00.000Z')
    expect(arrivalsCutoff(Date.parse('2030-03-01T00:00:00Z'))).toBe('2027-03-01T00:00:00.000Z')
  })

  it('deletes old events in pages and clears old stamps, keeping the shift and everything newer', async () => {
    const db = createFakeDb({ tables: {
      staff_attendance_events: [
        ...Array.from({ length: PURGE_PAGE_SIZE + 3 }, (_, i) => ({ id: `e${i}`, event_at: OLD })), { id: 'keep', event_at: KEPT },
      ],
      shift_assignments: [
        { id: 's1', profile_id: 'p', status: 'completed', arrived_at: OLD, arrival_source: 'geofence' },
        { id: 's2', profile_id: 'p', status: 'completed', arrived_at: KEPT, arrival_source: 'manual' },
        { id: 's3', profile_id: 'p', status: 'completed', arrived_at: null, arrival_source: null },
      ],
    } })
    const res = await purgeStaffArrivals(db)
    expect(res).toEqual({ ok: true, outcome: { cutoff: '2027-01-10T05:05:00.000Z', deleted: PURGE_PAGE_SIZE + 3, cleared: 1 } })
    expect(db.tables.staff_attendance_events.map((r) => r.id)).toEqual(['keep'])
    expect(db.tables.shift_assignments).toEqual([
      { id: 's1', profile_id: 'p', status: 'completed', arrived_at: null, arrival_source: null },
      { id: 's2', profile_id: 'p', status: 'completed', arrived_at: KEPT, arrival_source: 'manual' },
      { id: 's3', profile_id: 'p', status: 'completed', arrived_at: null, arrival_source: null },
    ])
  })

  it('a failed read is not ok, so its heartbeat is not stamped', async () => {
    const chain = { select: () => chain, lt: () => chain, order: () => chain, range: async () => ({ data: null, error: { message: 'down' } }) }
    expect((await purgeStaffArrivals({ from: () => chain })).ok).toBe(false)
  })
})
