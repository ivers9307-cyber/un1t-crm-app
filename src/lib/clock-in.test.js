// ONBOARD.7 — clocking in by hand. Invented ids.
import { describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
import { clockIn, clockInCard, loadClockInShifts } from './clock-in.js'

const user = { id: 'me' }
// 16:30 to 18:00 in Dublin, winter time.
const at = (hhmm) => Date.parse(`2027-01-13T${hhmm}:00Z`)
const make = ({ block = {}, row = {}, roster = 'published', errors } = {}) => createFakeDb({
  tables: {
    locations: [{ id: 'l1', name: 'Studio A', timezone: 'Europe/Dublin' }],
    rosters: [{ id: 'r1', status: roster }],
    shift_blocks: [{ id: 'b1', location_id: 'l1', roster_id: 'r1', block_date: '2027-01-13', start_time: '16:30:00', end_time: '18:00:00', ...block }],
    shift_assignments: [{ id: 'a1', block_id: 'b1', profile_id: 'me', status: 'scheduled', arrived_at: null, ...row }],
    staff_attendance_events: [],
  },
  errors,
})
const open = async (db, now) => (await loadClockInShifts(db, 'me', now)).length === 1

describe('which shifts are open', () => {
  it('from 45 minutes before the start until the end', async () => {
    const db = make()
    expect(await Promise.all(['15:44', '15:45', '18:00', '18:01'].map((t) => open(db, at(t))))).toEqual([false, true, true, false])
  })
  it('theirs, published and still on', async () => {
    for (const over of [{ row: { profile_id: 'other' } }, { row: { status: 'cancelled' } }, { roster: 'draft' }]) expect(await open(make(over), at('16:30'))).toBe(false)
  })
  it('follows a start time changed for them alone', async () => {
    expect(await open(make({ row: { start_time_override: '17:30:00' } }), at('16:00'))).toBe(false)
  })
  it('a shift past midnight stays open the next day', async () => {
    expect(await open(make({ block: { start_time: '22:00:00', end_time: '02:00:00' } }), Date.parse('2027-01-14T01:00:00Z'))).toBe(true)
  })
  it('is shown on the studio’s clock', async () => {
    const [s] = await loadClockInShifts(make({ block: { block_date: '2027-07-14' } }), 'me', Date.parse('2027-07-14T15:30:00Z'))
    expect(clockInCard(s)).toEqual({ id: 'a1', studio: 'Studio A', start: '16:30', end: '18:00', arrived: null })
  })
})

describe('clocking in', () => {
  it('records the server’s time and that they did it themselves', async () => {
    const db = make()
    const res = await clockIn({ db, user, assignmentId: 'a1', nowMs: at('16:20') })
    expect(res).toMatchObject({ ok: true, shift: { arrived: '16:20' } })
    expect(db.tables.shift_assignments[0]).toMatchObject({ arrived_at: '2027-01-13T16:20:00.000Z', arrival_source: 'self' })
    expect(db.tables.staff_attendance_events).toEqual([expect.objectContaining({ profile_id: 'me', source: 'self', match_outcome: 'matched', matched_assignment_id: 'a1' })])
  })
  it('never moves an arrival already recorded', async () => {
    const db = make({ row: { arrived_at: '2027-01-13T16:10:00.000Z', arrival_source: 'geofence' } })
    expect(await clockIn({ db, user, assignmentId: 'a1', nowMs: at('16:20') })).toMatchObject({ ok: true, shift: { arrived: '16:10' } })
    expect(db.tables.shift_assignments[0].arrival_source).toBe('geofence')
    expect(db.tables.staff_attendance_events).toEqual([])
  })
  it('refuses a colleague’s shift, and one that is not open, in the same words', async () => {
    const theirs = await clockIn({ db: make({ row: { profile_id: 'other' } }), user, assignmentId: 'a1', nowMs: at('16:20') })
    const early = await clockIn({ db: make(), user, assignmentId: 'a1', nowMs: at('09:00') })
    expect(theirs).toEqual(early)
    expect(early.status).toBe(404)
  })
  it('says so when it was not saved', async () => {
    const db = make({ errors: { shift_assignments: { update: { message: 'down' } } } })
    expect(await clockIn({ db, user, assignmentId: 'a1', nowMs: at('16:20') })).toMatchObject({ ok: false, status: 500 })
    expect(db.tables.staff_attendance_events).toEqual([])
  })
  it('keeps the arrival when only the history row failed', async () => {
    const db = make({ errors: { staff_attendance_events: { insert: { message: 'down' } } } })
    expect((await clockIn({ db, user, assignmentId: 'a1', nowMs: at('16:20') })).ok).toBe(true)
    expect(db.tables.shift_assignments[0].arrival_source).toBe('self')
  })
})
