import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { QUALIFYING_DAYS, memberCountsOn, monthEndDay, cancellationsIn } from './incentive-members.js'

const LOC = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000a2'
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DAY = '2027-03-31'

const row = (n, over = {}) => ({
  location_id: LOC, contact_id: cid(n), day: DAY, platform: 'glofox', standing: 'active',
  member_since: '2020-01-01', member_since_exact: true, unknown: [], ...over,
})
const run = (day, status = 'ok', loc = LOC) => ({ location_id: loc, day, status })
const change = (n, kind, occurred_on, loc = LOC) => ({ location_id: loc, contact_id: cid(n), kind, occurred_on, run_day: occurred_on })
// 'YYYY-MM-DD' minus n days, pure UTC maths
const minus = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10)

const dbWith = (tables) => createFakeDb({ tables: { member_days: [], member_day_runs: [], member_changes: [], ...tables } })

describe('memberCountsOn', () => {
  it('counts members by standing and applies the 60 day rule', async () => {
    expect(QUALIFYING_DAYS).toBe(60)
    const db = dbWith({
      member_day_runs: [run(DAY)],
      member_days: [
        row(1, { member_since: minus(DAY, 61) }),
        row(2, { member_since: minus(DAY, 60) }),
        row(3, { member_since: minus(DAY, 59) }),
        row(4, { standing: 'paused' }),
        row(5, { standing: 'behind' }),
        row(6, { day: '2027-03-30' }),
        { ...row(7), location_id: OTHER },
      ],
    })
    expect(await memberCountsOn(db, LOC, DAY)).toEqual({ ok: true, active: 3, behind: 1, qualifying: 2 })
  })

  it('restarts the 60 days at a later join, not at a pause', async () => {
    const db = dbWith({
      member_day_runs: [run(DAY)],
      member_days: [row(1), row(2)],
      member_changes: [
        change(1, 'left', minus(DAY, 90)),
        change(1, 'joined', minus(DAY, 30)),
        change(2, 'paused', minus(DAY, 40)),
        change(2, 'resumed', minus(DAY, 10)),
        change(2, 'joined', minus(DAY, 400), OTHER),
      ],
    })
    expect(await memberCountsOn(db, LOC, DAY)).toMatchObject({ active: 2, qualifying: 1 })
  })

  it('ignores a join after the day and a join at another studio', async () => {
    const db = dbWith({
      member_day_runs: [run(DAY)],
      member_days: [row(1)],
      member_changes: [change(1, 'joined', '2027-04-02'), change(1, 'joined', minus(DAY, 5), OTHER)],
    })
    expect((await memberCountsOn(db, LOC, DAY)).qualifying).toBe(1)
  })

  it('uses the latest join when there are several', async () => {
    const db = dbWith({
      member_day_runs: [run(DAY)],
      member_days: [row(1)],
      member_changes: [change(1, 'joined', minus(DAY, 200)), change(1, 'joined', minus(DAY, 20))],
    })
    expect((await memberCountsOn(db, LOC, DAY)).qualifying).toBe(0)
  })

  it('is unknown, not zero, when a start cannot be read', async () => {
    const db = dbWith({
      member_day_runs: [run(DAY)],
      member_days: [row(1), row(2, { member_since: null, platform: 'un1t_online' }), row(3, { unknown: ['member_since'], platform: 'un1t_online' })],
    })
    expect(await memberCountsOn(db, LOC, DAY)).toEqual({ ok: true, active: 3, behind: 0, qualifying: null })
  })

  it('a join change settles a start that member_since cannot', async () => {
    const db = dbWith({
      member_day_runs: [run(DAY)],
      member_days: [row(1, { member_since: null, unknown: ['member_since'] })],
      member_changes: [change(1, 'joined', minus(DAY, 100))],
    })
    expect((await memberCountsOn(db, LOC, DAY)).qualifying).toBe(1)
  })

  it('has no counts for a day without an ok run', async () => {
    const none = dbWith({ member_days: [row(1)] })
    expect(await memberCountsOn(none, LOC, DAY)).toEqual({ ok: false, active: null, behind: null, qualifying: null })
    const failed = dbWith({ member_days: [row(1)], member_day_runs: [run(DAY, 'failed')] })
    expect((await memberCountsOn(failed, LOC, DAY)).ok).toBe(false)
  })

  it('reads past 1000 rows and chunks the change lookup', async () => {
    const days = Array.from({ length: 1200 }, (_, i) => row(i + 1))
    const db = dbWith({ member_day_runs: [run(DAY)], member_days: days, member_changes: [change(1200, 'joined', minus(DAY, 5))] })
    expect(await memberCountsOn(db, LOC, DAY)).toMatchObject({ active: 1200, qualifying: 1199 })
  })

  it('throws when a read fails', async () => {
    const db = createFakeDb({ tables: { member_day_runs: [] }, errors: { member_day_runs: { select: { message: 'boom' } } } })
    await expect(memberCountsOn(db, LOC, DAY)).rejects.toThrow('boom')
  })
})

describe('memberCountsOn, inexact member_since', () => {
  const ZONE = 'Europe/Dublin'
  const inexact = (n, over = {}) => row(n, { member_since: minus(DAY, 3), member_since_exact: false, ...over })
  const start = (n, daysAgo) => ({ location_id: LOC, contact_id: cid(n), kind: 'recurring_start', occurred_at: `${minus(DAY, daysAgo)}T12:00:00Z` })
  const contact = (n, created_at) => ({ id: cid(n), created_at })
  const counts = (tables) => memberCountsOn(dbWith({ member_day_runs: [run(DAY)], ...tables }), LOC, DAY, { zone: ZONE })

  it('uses the latest recurring_start for an inexact glofox member', async () => {
    const r = await counts({
      member_days: [inexact(1), inexact(2)],
      membership_transitions: [start(1, 400), start(1, 100), start(2, 200), start(2, 30)],
    })
    expect(r).toMatchObject({ active: 2, qualifying: 1 })
  })

  it('falls back to the contact created date, or before the log if older', async () => {
    const r = await counts({
      member_days: [inexact(1), inexact(2), inexact(3)],
      contacts: [contact(1, '2025-01-01T10:00:00Z'), contact(2, `${minus(DAY, 30)}T10:00:00Z`), contact(3, `${minus(DAY, 90)}T10:00:00Z`)],
    })
    // 1 predates the log: qualifies. 2 created 30 days ago: no. 3 created 90 days ago: yes.
    expect(r.qualifying).toBe(2)
  })

  it('ignores a recurring_start after the day and one at another studio', async () => {
    const r = await counts({
      member_days: [inexact(1)],
      membership_transitions: [{ ...start(1, 100), location_id: OTHER }, start(1, -2)],
      contacts: [contact(1, '2025-01-01T10:00:00Z')],
    })
    expect(r.qualifying).toBe(1)
  })

  it('is unknown for an inexact un1t_online member', async () => {
    const r = await counts({ member_days: [row(1), inexact(2, { platform: 'un1t_online' })] })
    expect(r).toMatchObject({ active: 2, qualifying: null })
  })

  it('keeps an exact member_since, and a joined change wins over all', async () => {
    const r = await counts({
      member_days: [row(1, { member_since: minus(DAY, 100), member_since_exact: true }), inexact(2), inexact(3, { platform: 'un1t_online' })],
      member_changes: [change(2, 'joined', minus(DAY, 10)), change(3, 'joined', minus(DAY, 90))],
      membership_transitions: [start(2, 300)],
    })
    expect(r.qualifying).toBe(2)
  })

  it('needs a zone when a glofox fallback is wanted', async () => {
    const db = dbWith({ member_day_runs: [run(DAY)], member_days: [inexact(1)] })
    await expect(memberCountsOn(db, LOC, DAY)).rejects.toThrow('zone')
  })
})

describe('monthEndDay', () => {
  it('gives the last calendar day', () => {
    expect(monthEndDay('2027-02-01')).toBe('2027-02-28')
    expect(monthEndDay('2028-02-01')).toBe('2028-02-29')
    expect(monthEndDay('2027-12-01')).toBe('2027-12-31')
    expect(monthEndDay('2027-04-01')).toBe('2027-04-30')
  })
})

describe('cancellationsIn', () => {
  const range = { fromDay: '2027-03-01', toDay: '2027-03-03' }
  const okRuns = ['2027-03-01', '2027-03-02', '2027-03-03'].map((d) => run(d))

  it('counts left changes in the range at the studio', async () => {
    const db = dbWith({
      member_day_runs: okRuns,
      member_changes: [
        change(1, 'left', '2027-03-01'), change(2, 'left', '2027-03-03'), change(3, 'left', '2027-03-04'),
        change(4, 'left', '2027-02-28'), change(5, 'paused', '2027-03-02'), change(6, 'left', '2027-03-02', OTHER),
      ],
    })
    expect(await cancellationsIn(db, LOC, range)).toBe(2)
  })

  it('is null when a day in the range has no ok run', async () => {
    const failed = dbWith({ member_day_runs: [run('2027-03-01'), run('2027-03-02', 'failed'), run('2027-03-03')], member_changes: [change(1, 'left', '2027-03-01')] })
    expect(await cancellationsIn(failed, LOC, range)).toBeNull()
    const missing = dbWith({ member_day_runs: [run('2027-03-01'), run('2027-03-03')] })
    expect(await cancellationsIn(missing, LOC, range)).toBeNull()
  })
})
