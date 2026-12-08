// APPROVALSOON.1: the alert that goes while there is still time to decide.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const notify = vi.fn()
vi.mock('@/lib/push-dedup', () => ({ notifyUsersAtRolesOnce: (...args) => notify(...args) }))
const logError = vi.fn()
const logWarn = vi.fn()
vi.mock('@/lib/log', () => ({ logError: (...a) => logError(...a), logWarn: (...a) => logWarn(...a) }))

import { resetLocationZoneCache } from '@/lib/location-time'
import {
  SOON_HOURS, SOON_MIN_AGE_MS, SOON_MIN_LEFT_MS,
  inStudioDay, soonAlertDueMs, isSoonAlertDue, soonAlertPayload, sendSoonAlerts,
} from './approvals-soon'

// December: Dublin is on UTC, so a 'Z' time reads as the studio's clock.
const DUBLIN = 'Europe/Dublin'
const NEW_YORK = 'America/New_York'
const at = (iso) => Date.parse(iso)
const iso = (ms) => (ms == null ? null : new Date(ms).toISOString())
const due = (startsAt, createdAt, zone = DUBLIN) =>
  iso(soonAlertDueMs({ startsAtMs: at(startsAt), createdAtMs: createdAt ? at(createdAt) : null, zone }))

describe('the numbers', () => {
  it('three hours before, an hour after the first alert, thirty minutes left at least', () => {
    expect(SOON_HOURS).toBe(3)
    expect(SOON_MIN_AGE_MS).toBe(3_600_000)
    expect(SOON_MIN_LEFT_MS).toBe(1_800_000)
  })
})

describe('inStudioDay', () => {
  it('is 07:00 up to 21:00 on the studio clock', () => {
    expect(inStudioDay(at('2026-12-09T06:59:00Z'), DUBLIN)).toBe(false)
    expect(inStudioDay(at('2026-12-09T07:00:00Z'), DUBLIN)).toBe(true)
    expect(inStudioDay(at('2026-12-09T20:59:00Z'), DUBLIN)).toBe(true)
    expect(inStudioDay(at('2026-12-09T21:00:00Z'), DUBLIN)).toBe(false)
  })

  it('reads the studio\'s own clock', () => {
    // 12:00 UTC is 07:00 in New York in December.
    expect(inStudioDay(at('2026-12-09T11:59:00Z'), NEW_YORK)).toBe(false)
    expect(inStudioDay(at('2026-12-09T12:00:00Z'), NEW_YORK)).toBe(true)
  })

  it('is false for no instant', () => {
    expect(inStudioDay(NaN, DUBLIN)).toBe(false)
    expect(inStudioDay(null, DUBLIN)).toBe(false)
  })
})

describe('soonAlertDueMs: a request made well ahead', () => {
  it('is three hours before a lunchtime class', () => {
    expect(due('2026-12-09T13:00:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-09T10:00:00.000Z')
  })

  it('is 20:00 the evening before a 07:00 class: 04:00 is no time to be told', () => {
    expect(due('2026-12-09T07:00:00Z', '2026-12-08T14:00:00Z')).toBe('2026-12-08T20:00:00.000Z')
  })

  it('is 20:00 the evening before a 06:00 class', () => {
    expect(due('2026-12-09T06:00:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-08T20:00:00.000Z')
  })

  it('the first class it is told about on the morning itself starts at 10:00', () => {
    expect(due('2026-12-09T09:59:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-08T20:00:00.000Z')
    expect(due('2026-12-09T10:00:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-09T07:00:00.000Z')
  })

  it('a class just after midnight is told at 20:00 that evening, not the evening before that', () => {
    expect(due('2026-12-09T00:30:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-08T20:00:00.000Z')
    expect(due('2026-12-10T00:00:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-09T20:00:00.000Z')
  })

  it('a late evening class is told three hours before, while the day lasts', () => {
    expect(due('2026-12-09T23:59:00Z', '2026-12-07T10:00:00Z')).toBe('2026-12-09T20:59:00.000Z')
  })

  it('with no time of making, it is the three-hour moment', () => {
    expect(due('2026-12-09T13:00:00Z', null)).toBe('2026-12-09T10:00:00.000Z')
  })
})

describe('soonAlertDueMs: a request made close to the class', () => {
  it('waits an hour after the request: the first alert has only just gone', () => {
    expect(due('2026-12-09T13:00:00Z', '2026-12-09T09:30:00Z')).toBe('2026-12-09T10:30:00.000Z')
    expect(due('2026-12-09T13:00:00Z', '2026-12-09T10:30:00Z')).toBe('2026-12-09T11:30:00.000Z')
  })

  it('goes up to thirty minutes before the class, and not after', () => {
    expect(due('2026-12-09T13:00:00Z', '2026-12-09T11:30:00Z')).toBe('2026-12-09T12:30:00.000Z')
    expect(due('2026-12-09T13:00:00Z', '2026-12-09T11:31:00Z')).toBe(null)
    expect(due('2026-12-09T13:00:00Z', '2026-12-09T12:50:00Z')).toBe(null)
  })

  it('an evening request for a 07:00 class, made before 20:00, is told an hour later', () => {
    expect(due('2026-12-09T07:00:00Z', '2026-12-08T19:30:00Z')).toBe('2026-12-08T20:30:00.000Z')
  })

  it('a request made in the last hour of the day for a 07:00 class gets no second alert: there is no moment left', () => {
    expect(due('2026-12-09T07:00:00Z', '2026-12-08T20:10:00Z')).toBe(null)
    expect(due('2026-12-09T07:00:00Z', '2026-12-08T21:30:00Z')).toBe(null)
  })

  it('a late evening request for a 09:00 class is told at 07:00', () => {
    expect(due('2026-12-09T09:00:00Z', '2026-12-08T21:30:00Z')).toBe('2026-12-09T07:00:00.000Z')
  })

  it('a request made in the small hours is told at 07:00, when the class leaves the time', () => {
    expect(due('2026-12-09T08:00:00Z', '2026-12-09T05:00:00Z')).toBe('2026-12-09T07:00:00.000Z')
    expect(due('2026-12-09T07:15:00Z', '2026-12-09T05:00:00Z')).toBe(null)
  })
})

describe('soonAlertDueMs: clocks', () => {
  it('uses the studio\'s zone for the three-hour moment and for the night', () => {
    // 13:00 in New York is 18:00 UTC in December.
    expect(due('2026-12-09T18:00:00Z', '2026-12-07T15:00:00Z', NEW_YORK)).toBe('2026-12-09T15:00:00.000Z')
    // 07:00 in New York is 12:00 UTC; 20:00 the evening before is 01:00 UTC.
    expect(due('2026-12-09T12:00:00Z', '2026-12-07T15:00:00Z', NEW_YORK)).toBe('2026-12-09T01:00:00.000Z')
  })

  it('follows summer time', () => {
    // 07:00 in Dublin on 1 July is 06:00 UTC; 20:00 the evening before is 19:00 UTC.
    expect(due('2026-07-01T06:00:00Z', '2026-06-29T10:00:00Z')).toBe('2026-06-30T19:00:00.000Z')
  })

  it('is null for a start that cannot be read', () => {
    expect(soonAlertDueMs({ startsAtMs: NaN, zone: DUBLIN })).toBe(null)
    expect(soonAlertDueMs({ startsAtMs: null, zone: DUBLIN })).toBe(null)
    expect(soonAlertDueMs()).toBe(null)
  })
})

describe('isSoonAlertDue', () => {
  const base = {
    kind: 'class_booking', status: 'pending', zone: DUBLIN,
    startsAtMs: at('2026-12-09T13:00:00Z'), createdAtMs: at('2026-12-07T10:00:00Z'),
  }

  it('is not due before the moment, and is from it until the class starts', () => {
    expect(isSoonAlertDue({ ...base, nowMs: at('2026-12-09T09:59:00Z') })).toBe(false)
    expect(isSoonAlertDue({ ...base, nowMs: at('2026-12-09T10:00:00Z') })).toBe(true)
    expect(isSoonAlertDue({ ...base, nowMs: at('2026-12-09T12:55:00Z') })).toBe(true)
    expect(isSoonAlertDue({ ...base, nowMs: at('2026-12-09T13:00:00Z') })).toBe(false)
  })

  it('only for a pending class booking', () => {
    const nowMs = at('2026-12-09T10:00:00Z')
    expect(isSoonAlertDue({ ...base, nowMs, kind: 'pause' })).toBe(false)
    expect(isSoonAlertDue({ ...base, nowMs, kind: 'class_cancellation' })).toBe(false)
    expect(isSoonAlertDue({ ...base, nowMs, status: 'approved' })).toBe(false)
    expect(isSoonAlertDue({ ...base, nowMs, status: 'expired' })).toBe(false)
  })

  it('never in the studio\'s night, even when a tick ran late', () => {
    const early = { ...base, startsAtMs: at('2026-12-09T09:00:00Z') }
    // Due at 20:00 on the 8th. A tick at 23:00 holds; the 07:00 tick sends.
    expect(isSoonAlertDue({ ...early, nowMs: at('2026-12-08T20:00:00Z') })).toBe(true)
    expect(isSoonAlertDue({ ...early, nowMs: at('2026-12-08T23:00:00Z') })).toBe(false)
    expect(isSoonAlertDue({ ...early, nowMs: at('2026-12-09T07:00:00Z') })).toBe(true)
  })

  it('is not due when there is no moment for it', () => {
    expect(isSoonAlertDue({ ...base, startsAtMs: at('2026-12-09T07:00:00Z'), createdAtMs: at('2026-12-08T21:30:00Z'), nowMs: at('2026-12-09T06:45:00Z') })).toBe(false)
  })

  it('is not due without a readable start or a clock', () => {
    expect(isSoonAlertDue({ ...base, startsAtMs: NaN, nowMs: at('2026-12-09T10:00:00Z') })).toBe(false)
    expect(isSoonAlertDue({ ...base, nowMs: undefined })).toBe(false)
    expect(isSoonAlertDue()).toBe(false)
  })
})

describe('soonAlertPayload', () => {
  const row = {
    id: 'req-1', location_id: 'loc-1', kind: 'class_booking', status: 'pending',
    details: { class_name: 'STRENGTH', class_time: 'tomorrow at 7', starts_at: '2026-12-09T07:00:00Z', customer_name: 'Orla Testperson' },
  }

  it('names the class and its time on the studio clock', () => {
    const p = soonAlertPayload(row, { zone: DUBLIN })
    expect(p.title).toBe('Booking request still waiting')
    expect(p.body).toBe('STRENGTH, Wed 9 Dec, 07:00: a booking request for this class has not been decided yet.')
  })

  it('renders the time from the stored start, never from the label somebody wrote', () => {
    expect(soonAlertPayload(row, { zone: DUBLIN }).body).not.toContain('tomorrow')
    expect(soonAlertPayload(row, { zone: NEW_YORK }).body).toContain('Wed 9 Dec, 02:00')
  })

  it('never names the customer', () => {
    expect(JSON.stringify(soonAlertPayload(row, { zone: DUBLIN }))).not.toContain('Orla')
  })

  it('opens Approvals on the phone and rides the approvals category', () => {
    const p = soonAlertPayload(row, { zone: DUBLIN })
    expect(p.category).toBe('agent_requests')
    expect(p.data).toEqual({ type: 'agent_request', request_id: 'req-1' })
    expect(p.emailSubject).toBe('A booking request is still waiting')
  })

  it('cleans the class name, and says "A class" when there is none', () => {
    const messy = { ...row, details: { ...row.details, class_name: '  HYROX\n\tENGINE  ' } }
    expect(soonAlertPayload(messy, { zone: DUBLIN }).body.startsWith('HYROX ENGINE, Wed 9 Dec')).toBe(true)
    const long = { ...row, details: { ...row.details, class_name: 'x'.repeat(200) } }
    expect(soonAlertPayload(long, { zone: DUBLIN }).body.startsWith(`${'x'.repeat(80)}, `)).toBe(true)
    const none = { ...row, details: { starts_at: row.details.starts_at } }
    expect(soonAlertPayload(none, { zone: DUBLIN }).body.startsWith('A class, Wed 9 Dec')).toBe(true)
  })
})

// The only read is the studios' zones.
function zoneDb(zones = { 'loc-1': DUBLIN }, { error = null } = {}) {
  const reads = []
  return {
    reads,
    from(table) {
      return {
        select: () => ({
          in: (_col, ids) => ({
            order: async () => {
              reads.push({ table, ids })
              if (error) return { data: null, error }
              return { data: ids.filter((id) => id in zones).map((id) => ({ id, timezone: zones[id] })), error: null }
            },
          }),
        }),
      }
    },
  }
}

const pending = (over = {}) => ({
  id: 'req-1', location_id: 'loc-1', kind: 'class_booking', status: 'pending',
  created_at: '2026-12-07T10:00:00Z',
  details: { class_name: 'STRENGTH', starts_at: '2026-12-09T13:00:00Z' },
  ...over,
})
const SENT = { sent: 2, skipped: 0, invalidated: 0, failed: 0, deduped: 0 }
const NOW = at('2026-12-09T10:05:00Z')

describe('sendSoonAlerts', () => {
  beforeEach(() => {
    notify.mockReset()
    notify.mockResolvedValue(SENT)
    logError.mockReset()
    logWarn.mockReset()
    resetLocationZoneCache()
  })

  it('alerts owners and managers once per request, keyed on the request', async () => {
    const db = zoneDb()
    const out = await sendSoonAlerts(db, [pending()], { nowMs: NOW })
    expect(out).toEqual({ alerted: 1, failed: 0, zones_unread: 0 })
    expect(notify).toHaveBeenCalledTimes(1)
    const [dbArg, key, locationId, roles, payload] = notify.mock.calls[0]
    expect(dbArg).toBe(db)
    expect(key).toBe('agent_request_soon:req-1')
    expect(locationId).toBe('loc-1')
    expect(roles).toEqual(['owner', 'manager'])
    expect(payload.body).toBe('STRENGTH, Wed 9 Dec, 13:00: a booking request for this class has not been decided yet.')
  })

  it('sends nothing before the moment', async () => {
    const out = await sendSoonAlerts(zoneDb(), [pending()], { nowMs: at('2026-12-09T09:45:00Z') })
    expect(out).toEqual({ alerted: 0, failed: 0, zones_unread: 0 })
    expect(notify).not.toHaveBeenCalled()
  })

  it('reads nothing and sends nothing when no row could be due', async () => {
    const db = zoneDb()
    const rows = [
      pending({ kind: 'pause' }),
      pending({ status: 'approved' }),
      pending({ details: { class_name: 'STRENGTH' } }),
      pending({ details: { class_name: 'STRENGTH', starts_at: '2026-12-09T09:00:00Z' } }),
      pending({ location_id: null }),
      null,
    ]
    expect(await sendSoonAlerts(db, rows, { nowMs: NOW })).toEqual({ alerted: 0, failed: 0, zones_unread: 0 })
    expect(await sendSoonAlerts(db, [], { nowMs: NOW })).toEqual({ alerted: 0, failed: 0, zones_unread: 0 })
    expect(await sendSoonAlerts(db, null, { nowMs: NOW })).toEqual({ alerted: 0, failed: 0, zones_unread: 0 })
    expect(db.reads).toHaveLength(0)
    expect(notify).not.toHaveBeenCalled()
  })

  it('a later tick, when everyone already has it, counts nothing', async () => {
    notify.mockResolvedValue({ sent: 0, skipped: 0, invalidated: 0, failed: 0, deduped: 2 })
    expect(await sendSoonAlerts(zoneDb(), [pending()], { nowMs: NOW })).toEqual({ alerted: 0, failed: 0, zones_unread: 0 })
    expect(logWarn).not.toHaveBeenCalled()
  })

  it('an alert that reached somebody by email counts', async () => {
    notify.mockResolvedValue({ sent: 0, skipped: 1, invalidated: 0, failed: 0, deduped: 0, emailed: 1 })
    expect((await sendSoonAlerts(zoneDb(), [pending()], { nowMs: NOW })).alerted).toBe(1)
  })

  it('an alert that reached nobody is counted as failed and left for the next tick', async () => {
    notify.mockResolvedValue({ sent: 0, skipped: 0, invalidated: 0, failed: 2, deduped: 0 })
    expect(await sendSoonAlerts(zoneDb(), [pending()], { nowMs: NOW })).toEqual({ alerted: 0, failed: 1, zones_unread: 0 })
    expect(logWarn).toHaveBeenCalledTimes(1)
    expect(logWarn.mock.calls[0][2]).toEqual({ id: 'req-1', location_id: 'loc-1' })
  })

  it('a failed read of who to tell is a failure, not a quiet studio', async () => {
    notify.mockResolvedValue({ sent: 0, skipped: 0, invalidated: 0, failed: 0, deduped: 0, recipients_failed: 1 })
    expect((await sendSoonAlerts(zoneDb(), [pending()], { nowMs: NOW })).failed).toBe(1)
  })

  it('one row that throws does not stop the next', async () => {
    notify.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(SENT)
    const rows = [pending(), pending({ id: 'req-2' })]
    expect(await sendSoonAlerts(zoneDb(), rows, { nowMs: NOW })).toEqual({ alerted: 1, failed: 1, zones_unread: 0 })
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the studios\' clocks cannot be read: a guess could ring at four in the morning', async () => {
    const db = zoneDb({}, { error: { message: 'down' } })
    expect(await sendSoonAlerts(db, [pending()], { nowMs: NOW })).toEqual({ alerted: 0, failed: 0, zones_unread: 1 })
    expect(notify).not.toHaveBeenCalled()
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('judges each studio on its own clock', async () => {
    // A 13:00 class in each studio's own time. At 10:05 in Dublin the Dublin
    // one is due; in New York it is 05:05 and its class is eight hours off.
    const db = zoneDb({ 'loc-1': DUBLIN, 'loc-ny': NEW_YORK })
    const rows = [
      pending(),
      pending({ id: 'req-ny', location_id: 'loc-ny', details: { class_name: 'ENGINE', starts_at: '2026-12-09T18:00:00Z' } }),
    ]
    expect((await sendSoonAlerts(db, rows, { nowMs: NOW })).alerted).toBe(1)
    expect(notify.mock.calls.map((c) => c[1])).toEqual(['agent_request_soon:req-1'])
    // Five hours on it is 10:05 in New York.
    notify.mockClear()
    await sendSoonAlerts(db, [rows[1]], { nowMs: NOW + 5 * 3_600_000 })
    expect(notify.mock.calls.map((c) => c[1])).toEqual(['agent_request_soon:req-ny'])
    expect(notify.mock.calls[0][4].body).toContain('ENGINE, Wed 9 Dec, 13:00')
  })

  it('reads the zones once for the whole tick', async () => {
    const db = zoneDb()
    await sendSoonAlerts(db, [pending(), pending({ id: 'req-2' }), pending({ id: 'req-3' })], { nowMs: NOW })
    expect(db.reads).toHaveLength(1)
    expect(db.reads[0]).toEqual({ table: 'locations', ids: ['loc-1'] })
  })
})
