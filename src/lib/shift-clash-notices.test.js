// CROSSGAP.1 — the other studio's managers hear about a clash confirmed from
// this one: queued once per pair, sent in staff push hours, settled without a
// push when the clash has gone, and never sent to the coach or to the person
// who made the change.
//
// A hand-rolled db: shift_clash_notices (mig 904) is not in the captured
// schema snapshot yet, so createFakeDb would refuse the table.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const afterMock = vi.fn()
vi.mock('next/server', () => ({ after: (fn) => afterMock(fn) }))
vi.mock('./push-dedup', () => ({ notifyUsersOnce: vi.fn(), notifyUsersAtRolesOnce: vi.fn() }))
vi.mock('./push', () => ({ readRoleRecipientIds: vi.fn() }))
vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

const { notifyUsersOnce } = await import('./push-dedup')
const { readRoleRecipientIds } = await import('./push')
const {
  recordClashNotices, recordAndSendClashNotices, deliverClashNotice, deliverClashNotices, runClashNoticeSweep,
  clashNoticeText, CLASH_NOTICE_EMAIL_SUBJECT, CLASH_NOTICE_LEASE_MS, MAX_SWEEP_ATTEMPTS,
} = await import('./shift-clash-notices')
const { RUNWAY_NOTIFY_ROLES } = await import('./roster-runway-notify')

// Fri 4 Dec 2026: Dublin is on UTC.
const NOON = Date.UTC(2026, 11, 4, 12, 0)
const LATE = Date.UTC(2026, 11, 4, 23, 0)
const HOUR = 60 * 60 * 1000

/** A query log and a per-table answer: `answers[table](query)` → { data, error }. */
function fakeDb(answers = {}) {
  const queries = []
  const from = (table) => {
    const q = { table, op: 'select', calls: [], payload: null }
    queries.push(q)
    const b = {
      select: (cols, opts) => { q.calls.push(['select', cols, opts]); return b },
      insert: (rows) => { q.op = 'insert'; q.payload = rows; return b },
      upsert: (rows, opts) => { q.op = 'upsert'; q.payload = rows; q.calls.push(['upsert', opts]); return b },
      update: (row) => { q.op = 'update'; q.payload = row; return b },
      eq: (c, v) => { q.calls.push(['eq', c, v]); return b },
      in: (c, v) => { q.calls.push(['in', c, v]); return b },
      is: (c, v) => { q.calls.push(['is', c, v]); return b },
      order: (c, o) => { q.calls.push(['order', c, o]); return b },
      limit: (n) => { q.calls.push(['limit', n]); return b },
      then: (res, rej) => Promise.resolve((answers[table] || (() => ({ data: null, error: null })))(q)).then(res, rej),
    }
    return b
  }
  return { from, queries }
}

const assignment = (id, location_id, location, name, start, end, over = {}) => ({
  id, profile_id: 'u-robin', status: 'scheduled', start_time_override: null, end_time_override: null,
  shift_blocks: { id: `blk-${id}`, location_id, block_date: '2026-12-05', start_time: start, end_time: end, shift_templates: { name, kind: 'class' }, locations: { name: location } },
  profiles: { full_name: 'Robin' },
  ...over,
})
// Hatch wrote Robin onto 9–10am; Stillorgan already had him at 10:15.
const WRITTEN = assignment('a-new', 'loc-hatch', 'Hatch', 'Hatch AM', '09:00:00', '10:00:00')
const THEIRS = assignment('a-other', 'loc-still', 'Stillorgan', 'Still AM', '10:15:00', '11:00:00')

const owed = (over = {}) => ({
  id: 'n1', location_id: 'loc-still', coach_id: 'u-robin', actor_id: 'u-hatch-mgr',
  assignment_id: 'a-new', other_assignment_id: 'a-other', attempts: 0,
  created_at: new Date(NOON - HOUR).toISOString(), locations: { timezone: 'Europe/Dublin' },
  ...over,
})

function deliveryDb({ pair = [WRITTEN, THEIRS], pairErr = null, notices = [] } = {}) {
  return fakeDb({
    shift_assignments: () => ({ data: pairErr ? null : pair, error: pairErr }),
    shift_clash_notices: (q) => (q.op === 'select' ? { data: notices, error: null } : { data: null, error: null }),
  })
}
const stamps = (db) => db.queries.filter((q) => q.table === 'shift_clash_notices' && q.op === 'update' && 'outcome' in (q.payload || {}))

beforeEach(() => {
  afterMock.mockReset()
  notifyUsersOnce.mockReset().mockResolvedValue({ sent: 2, failed: 0, deduped: 0 })
  readRoleRecipientIds.mockReset().mockResolvedValue({ ids: ['u-still-mgr', 'u-still-owner', 'u-robin', 'u-hatch-mgr'], error: null })
})

describe('recordClashNotices', () => {
  const clash = (over = {}) => ({
    assignmentId: 'a-new', profileId: 'u-robin', type: 'travel', text: 'Robin is on Still AM…',
    other: { assignment_id: 'a-other', location_id: 'loc-still' }, ...over,
  })

  it('queues one row per pair, for the OTHER studio only, once', async () => {
    const db = fakeDb({ shift_clash_notices: () => ({ data: [{ id: 'n1' }], error: null }) })
    const ids = await recordClashNotices(db, {
      clashes: [
        clash(),
        clash(), // the same pair asked twice
        clash({ other: { assignment_id: 'a-here', location_id: 'loc-hatch' } }), // this studio's own shift
        clash({ other: { assignment_id: null, location_id: 'loc-still' } }), // a peer never written
        clash({ assignmentId: null }), // the write did not land
      ],
      fromLocationId: 'loc-hatch', blockDate: '2026-12-05', actorId: 'u-hatch-mgr',
    })
    expect(ids).toEqual(['n1'])
    const q = db.queries[0]
    expect(q.op).toBe('upsert')
    expect(q.calls).toContainEqual(['upsert', { onConflict: 'assignment_id,other_assignment_id', ignoreDuplicates: true }])
    expect(q.payload).toEqual([{
      location_id: 'loc-still', from_location_id: 'loc-hatch', coach_id: 'u-robin', actor_id: 'u-hatch-mgr',
      assignment_id: 'a-new', other_assignment_id: 'a-other', block_date: '2026-12-05', clash: 'travel', message: 'Robin is on Still AM…',
    }])
  })

  it('nothing owed to another studio: writes nothing', async () => {
    const db = fakeDb()
    expect(await recordClashNotices(db, { clashes: [clash({ other: { assignment_id: 'x', location_id: 'loc-hatch' } })], fromLocationId: 'loc-hatch' })).toEqual([])
    expect(db.queries).toEqual([])
  })

  it('never throws: a failed write queues nothing and the save stands', async () => {
    const db = fakeDb({ shift_clash_notices: () => ({ data: null, error: { message: 'down' } }) })
    expect(await recordClashNotices(db, { clashes: [clash()], fromLocationId: 'loc-hatch' })).toEqual([])
  })

  it('recordAndSend hands the new ids to after(), and not without any', async () => {
    const db = fakeDb({ shift_clash_notices: () => ({ data: [{ id: 'n1' }], error: null }) })
    await recordAndSendClashNotices(db, { clashes: [clash()], fromLocationId: 'loc-hatch' })
    expect(afterMock).toHaveBeenCalledTimes(1)
    await recordAndSendClashNotices(fakeDb(), { clashes: [], fromLocationId: 'loc-hatch' })
    expect(afterMock).toHaveBeenCalledTimes(1)
  })
})

describe('clashNoticeText', () => {
  const written = { name: 'Hatch AM', start: '09:00:00', end: '10:00:00', location_name: 'Hatch', date: '2026-12-05' }
  const other = { name: 'Still AM', start: '10:15:00', end: '11:00:00', location_name: 'Stillorgan' }

  it('says who, where, and why, from the managers\' side', () => {
    const t = clashNoticeText({ coachName: 'Robin', written, other, type: 'travel', gapMinutes: 15 })
    expect(t.title).toBe('Tight turnaround: Robin')
    expect(t.body).toContain('Robin was put on Hatch AM')
    expect(t.body).toContain('15 min from Still AM')
    expect(t.body).toContain('at Stillorgan')
    expect(clashNoticeText({ coachName: 'Robin', written, other, type: 'overlap' }).title).toBe('Double booking: Robin')
  })
})

describe('deliverClashNotice', () => {
  it('sends to the other studio\'s roster builders, never the coach or the person who made it', async () => {
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed(), { nowMs: NOON })).toEqual({ status: 'sent' })
    expect(readRoleRecipientIds).toHaveBeenCalledWith(db, 'loc-still', RUNWAY_NOTIFY_ROLES)
    const [, key, recipients, payload] = notifyUsersOnce.mock.calls[0]
    expect(key).toBe('shift_clash:n1')
    expect(recipients).toEqual(['u-still-mgr', 'u-still-owner'])
    expect(payload).toMatchObject({
      category: 'schedule', emailSubject: CLASH_NOTICE_EMAIL_SUBJECT, title: 'Tight turnaround: Robin',
      data: { type: 'shift_clash', block_date: '2026-12-05', location_id: 'loc-still' },
    })
    expect(stamps(db).map((q) => q.payload.outcome)).toEqual(['sent'])
  })

  it('quiet hours hold the notice, and nothing is read or stamped', async () => {
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed({ created_at: new Date(LATE - HOUR).toISOString() }), { nowMs: LATE })).toEqual({ status: 'deferred' })
    expect(db.queries).toEqual([])
    expect(notifyUsersOnce).not.toHaveBeenCalled()
  })

  it('a clash fixed since (removed, cancelled or moved apart) is resolved without a push', async () => {
    for (const pair of [
      [WRITTEN],
      [WRITTEN, { ...THEIRS, status: 'cancelled' }],
      [WRITTEN, { ...THEIRS, start_time_override: '11:00:00', end_time_override: '12:00:00' }],
    ]) {
      notifyUsersOnce.mockClear()
      const db = deliveryDb({ pair })
      expect(await deliverClashNotice(db, owed(), { nowMs: NOON })).toEqual({ status: 'resolved' })
      expect(notifyUsersOnce).not.toHaveBeenCalled()
    }
  })

  it('older than a day: stale, nothing sent', async () => {
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed({ created_at: new Date(NOON - 25 * HOUR).toISOString() }), { nowMs: NOON })).toEqual({ status: 'stale' })
    expect(notifyUsersOnce).not.toHaveBeenCalled()
  })

  it('nobody to tell once the coach and the actor are left out: settled nobody', async () => {
    readRoleRecipientIds.mockResolvedValue({ ids: ['u-robin', 'u-hatch-mgr'], error: null })
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed(), { nowMs: NOON })).toEqual({ status: 'nobody' })
    expect(stamps(db).map((q) => q.payload.outcome)).toEqual(['nobody'])
  })

  it('an unreadable shift or manager list leaves the notice owed', async () => {
    expect(await deliverClashNotice(deliveryDb({ pairErr: { message: 'down' } }), owed(), { nowMs: NOON })).toEqual({ status: 'error' })
    readRoleRecipientIds.mockResolvedValue({ ids: [], error: { message: 'down' } })
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed(), { nowMs: NOON })).toEqual({ status: 'error' })
    expect(stamps(db)).toEqual([])
  })

  it('every send failed, or another attempt holds every claim: left owed for the next tick', async () => {
    notifyUsersOnce.mockResolvedValue({ sent: 0, failed: 2, deduped: 0 })
    expect(await deliverClashNotice(deliveryDb(), owed(), { nowMs: NOON })).toEqual({ status: 'deferred' })
    notifyUsersOnce.mockResolvedValue({ sent: 0, failed: 0, deduped: 2 })
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed(), { nowMs: NOON })).toEqual({ status: 'deferred' })
    expect(stamps(db)).toEqual([])
  })

  it('a sweep retry counts its attempt, and gives up past the cap', async () => {
    const db = deliveryDb()
    expect(await deliverClashNotice(db, owed({ attempts: 1 }), { nowMs: NOON, key: 'shift_clash:n1:r9' })).toEqual({ status: 'sent' })
    expect(db.queries.find((q) => q.op === 'update' && 'attempts' in q.payload).payload).toEqual({ attempts: 2 })
    expect(notifyUsersOnce.mock.calls[0][1]).toBe('shift_clash:n1:r9')

    notifyUsersOnce.mockClear()
    const capped = deliveryDb()
    expect(await deliverClashNotice(capped, owed({ attempts: MAX_SWEEP_ATTEMPTS }), { nowMs: NOON, key: 'shift_clash:n1:r9' })).toEqual({ status: 'gave_up' })
    expect(notifyUsersOnce).not.toHaveBeenCalled()
  })
})

describe('deliverClashNotices / runClashNoticeSweep', () => {
  it('the save\'s attempt reads only its own owed rows, under the plain key', async () => {
    const db = deliveryDb({ notices: [owed()] })
    expect(await deliverClashNotices(db, ['n1'], { nowMs: NOON })).toEqual([{ status: 'sent' }])
    const read = db.queries.find((q) => q.table === 'shift_clash_notices' && q.op === 'select')
    expect(read.calls).toContainEqual(['in', 'id', ['n1']])
    expect(read.calls).toContainEqual(['is', 'notified_at', null])
    expect(notifyUsersOnce.mock.calls[0][1]).toBe('shift_clash:n1')
  })

  it('the sweep leaves a fresh row to its save, retries the rest under a slot key, and counts', async () => {
    const db = deliveryDb({
      notices: [
        owed({ id: 'fresh', created_at: new Date(NOON - CLASH_NOTICE_LEASE_MS / 2).toISOString() }),
        owed({ id: 'n1' }),
        owed({ id: 'old', created_at: new Date(NOON - 30 * HOUR).toISOString() }),
      ],
    })
    expect(await runClashNoticeSweep(db, { nowMs: NOON })).toMatchObject({ owed: 3, leased: 1, sent: 1, stale: 1, errors: 0 })
    expect(notifyUsersOnce).toHaveBeenCalledTimes(1)
    expect(notifyUsersOnce.mock.calls[0][1]).toMatch(/^shift_clash:n1:r\d+$/)
  })

  it('never throws: an unreadable queue is one error', async () => {
    const db = fakeDb({ shift_clash_notices: () => ({ data: null, error: { message: 'down' } }) })
    expect(await runClashNoticeSweep(db, { nowMs: NOON })).toMatchObject({ owed: 0, errors: 1 })
  })
})
