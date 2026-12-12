import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { readReplayInput } from './replay-read.js'

const LOC = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const cid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const run = (day, o = {}) => ({ location_id: LOC, day, status: 'ok', ...o })
const md = (n, day, o = {}) => ({ location_id: LOC, contact_id: cid(n), day, platform: 'glofox', standing: 'active', ...o })
const change = (n, day, o = {}) => ({ location_id: LOC, contact_id: cid(n), occurred_on: day, kind: 'left', run_day: '2026-08-03', ...o })

describe('readReplayInput', () => {
  it('brings back more than 1,000 member_days rows whole', async () => {
    const rows = Array.from({ length: 2500 }, (_, i) => md(i + 1, i < 1300 ? '2026-08-03' : '2026-08-04'))
    const db = createFakeDb({ tables: { member_day_runs: [run('2026-08-03'), run('2026-08-04')], member_days: rows, member_changes: [] } })
    const out = await readReplayInput(db, LOC)
    expect(out.okDays).toEqual(['2026-08-03', '2026-08-04'])
    expect(out.rowsByDay.get('2026-08-03')).toHaveLength(1300)
    expect(out.rowsByDay.get('2026-08-04')).toHaveLength(1200)
  })

  it('reads across more than one chunk of days', async () => {
    const db = createFakeDb({ tables: {
      member_day_runs: [run('2026-08-03'), run('2026-08-20'), run('2026-09-10')],
      member_days: [md(1, '2026-08-03'), md(1, '2026-08-20'), md(1, '2026-09-10')], member_changes: [],
    } })
    const out = await readReplayInput(db, LOC, { dayChunk: 7 })
    expect([...out.rowsByDay.keys()]).toEqual(['2026-08-03', '2026-08-20', '2026-09-10'])
    expect([...out.rowsByDay.values()].map((r) => r.length)).toEqual([1, 1, 1])
  })

  it("leaves out a day whose run is not ok, and keeps an empty entry for an ok day with no rows", async () => {
    const db = createFakeDb({ tables: {
      member_day_runs: [run('2026-08-03'), run('2026-08-04', { status: 'failed' }), run('2026-08-05')],
      member_days: [md(1, '2026-08-03'), md(1, '2026-08-04')], member_changes: [],
    } })
    const out = await readReplayInput(db, LOC)
    expect(out.okDays).toEqual(['2026-08-03', '2026-08-05'])
    expect(out.rowsByDay.has('2026-08-04')).toBe(false)
    expect(out.rowsByDay.get('2026-08-05')).toEqual([])
    expect(out.rowsByDay.get('2026-08-03')).toHaveLength(1)
  })

  it("never returns another studio's rows, runs or changes", async () => {
    const db = createFakeDb({ tables: {
      member_day_runs: [run('2026-08-03'), run('2026-08-04', { location_id: OTHER })],
      member_days: [md(1, '2026-08-03'), md(2, '2026-08-03', { location_id: OTHER })],
      member_changes: [change(1, '2026-08-10'), change(2, '2026-08-10', { location_id: OTHER })],
    } })
    const out = await readReplayInput(db, LOC)
    expect(out.okDays).toEqual(['2026-08-03'])
    expect(out.rowsByDay.get('2026-08-03').map((r) => r.contact_id)).toEqual([cid(1)])
    expect([...out.leftOn.keys()]).toEqual([cid(1)])
  })

  it('holds only left changes, each list ascending', async () => {
    const db = createFakeDb({ tables: {
      member_day_runs: [run('2026-08-03')], member_days: [],
      member_changes: [change(1, '2026-09-02'), change(1, '2026-08-20'), change(2, '2026-08-21', { kind: 'paused' }), change(3, '2026-08-22', { kind: 'joined' })],
    } })
    const out = await readReplayInput(db, LOC)
    expect([...out.leftOn.entries()]).toEqual([[cid(1), ['2026-08-20', '2026-09-02']]])
  })

  it('keeps a left change only when the run that wrote it is an ok day', async () => {
    const db = createFakeDb({ tables: {
      member_day_runs: [run('2026-08-03'), run('2026-08-11'), run('2026-08-12', { status: 'failed' })],
      member_days: [],
      member_changes: [
        change(1, '2026-08-10', { run_day: '2026-08-11' }),
        change(2, '2026-08-11', { run_day: '2026-08-12' }), // written by a run that failed
        change(3, '2026-08-12', { run_day: '2026-08-13' }), // written by a run with no row at all
      ],
    } })
    const out = await readReplayInput(db, LOC)
    expect([...out.leftOn.entries()]).toEqual([[cid(1), ['2026-08-10']]])
  })

  it('throws, naming the table, when a read fails', async () => {
    for (const table of ['member_day_runs', 'member_days', 'member_changes']) {
      const db = createFakeDb({
        tables: { member_day_runs: [run('2026-08-03')], member_days: [], member_changes: [] },
        errors: { [table]: { select: { message: 'boom' } } },
      })
      await expect(readReplayInput(db, LOC)).rejects.toThrow(new RegExp(`${table}: boom`))
    }
  })

  it('throws when a read fills the cap rather than return a short record', async () => {
    const db = createFakeDb({ tables: {
      member_day_runs: [run('2026-08-03')], member_days: [md(1, '2026-08-03'), md(2, '2026-08-03'), md(3, '2026-08-03')], member_changes: [],
    } })
    await expect(readReplayInput(db, LOC, { rowCap: 3 })).rejects.toThrow(/member_days: .*cap/)
    await expect(readReplayInput(db, LOC, { rowCap: 4 })).resolves.toBeTruthy()
  })

  it('an empty studio reads as an empty record', async () => {
    const db = createFakeDb({ tables: { member_day_runs: [], member_days: [], member_changes: [] } })
    expect(await readReplayInput(db, LOC)).toEqual({ rowsByDay: new Map(), okDays: [], leftOn: new Map() })
  })
})
