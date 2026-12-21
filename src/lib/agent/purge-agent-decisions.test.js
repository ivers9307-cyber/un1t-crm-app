// MIAMEASURE.1 — the 180-day retention purge of the record of Mia's turns
// (public.agent_decisions, mig 436). It runs inside /api/cron/purge-agent-runs
// (CRONLIMIT.1), whose own test proves when its heartbeat row is stamped.
//
// WHAT IT MUST DO: delete rows older than RETENTION_DAYS in .range() pages, with
// the cutoff predicate riding along on every delete, leave younger rows, and
// answer ok: false when a scan or a delete failed.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import { purgeAgentDecisions, RETENTION_DAYS, PURGE_PAGE_SIZE, retentionCutoff } from './purge-agent-decisions.js'

const NOW = Date.parse('2026-11-01T10:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const daysAgo = (d) => new Date(NOW - d * DAY).toISOString()
const CUTOFF = new Date(NOW - RETENTION_DAYS * DAY).toISOString()

const row = (id, ageDays) => ({ id, created_at: daysAgo(ageDays) })

/**
 * A small fake of the service-role client. It honours lt / in / order / range,
 * because the properties under test ARE those filters, and records every call.
 * Either the scan or the delete can be made to fail.
 */
function makeDb(rows, { failDelete = false, failScan = false } = {}) {
  const state = { rows: [...rows], tables: [], scans: [], deletes: [], ranges: [], orders: [] }
  const db = {
    _state: state,
    from(table) {
      state.tables.push(table)
      const q = { op: 'select', filters: [], order: null, range: null }
      const matching = () => state.rows.filter(r => q.filters.every(([kind, col, v]) => (
        kind === 'lt' ? r[col] < v : v.includes(r[col])
      )))
      const run = () => {
        if (q.op === 'delete') {
          state.deletes.push({ filters: q.filters })
          if (failDelete) return { data: null, error: { message: 'boom' } }
          const gone = matching()
          state.rows = state.rows.filter(r => !gone.includes(r))
          return { data: gone.map(r => ({ id: r.id })), error: null }
        }
        state.scans.push({ filters: q.filters })
        if (failScan) return { data: null, error: { message: 'scan boom' } }
        let found = matching()
        if (q.order) found = [...found].sort((a, c) => (a[q.order[0]] < c[q.order[0]] ? -1 : 1))
        if (q.range) found = found.slice(q.range[0], q.range[1] + 1)
        return { data: found.map(r => ({ id: r.id })), error: null }
      }
      const b = {
        select() { return b },
        delete() { q.op = 'delete'; return b },
        lt(col, v) { q.filters.push(['lt', col, v]); return b },
        in(col, v) { q.filters.push(['in', col, v]); return b },
        order(col, opts) { q.order = [col, opts]; state.orders.push([col, opts]); return b },
        range(a, z) { q.range = [a, z]; state.ranges.push([a, z]); return b },
        then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject) },
      }
      return b
    },
  }
  return db
}

let db
function setupDb(rows, opts) {
  db = makeDb(rows, opts)
  return db
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW) })
afterEach(() => { vi.useRealTimers() })

describe('deletes rows older than 180 days in pages', () => {
  it('RETENTION_DAYS is 180 and the cutoff is that many days before now', () => {
    expect(RETENTION_DAYS).toBe(180)
    expect(retentionCutoff(NOW)).toBe(CUTOFF)
  })

  it('removes only rows past the cutoff, paging with an ordered .range()', async () => {
    const old = Array.from({ length: PURGE_PAGE_SIZE + 5 }, (_, i) => row(`old-${i}`, 200 + (i % 50)))
    setupDb([...old, row('young-1', 179), row('young-2', 1)])

    expect(await purgeAgentDecisions(db)).toEqual({ ok: true, outcome: { cutoff: CUTOFF, deleted: PURGE_PAGE_SIZE + 5 } })

    expect(db._state.rows.map(r => r.id).sort()).toEqual(['young-1', 'young-2'])
    expect(new Set(db._state.tables)).toEqual(new Set(['agent_decisions']))
    // Two pages: one full, one short.
    expect(db._state.deletes).toHaveLength(2)
    // Every read is ranged and explicitly ordered (the 1,000-row cap).
    expect(db._state.ranges).toEqual([[0, PURGE_PAGE_SIZE - 1], [0, PURGE_PAGE_SIZE - 1]])
    for (const [col, opts] of db._state.orders) {
      expect(col).toBe('created_at')
      expect(opts).toEqual({ ascending: true })
    }
    // The cutoff predicate rides along on every delete.
    for (const d of db._state.deletes) {
      expect(d.filters).toContainEqual(['lt', 'created_at', CUTOFF])
      expect(d.filters).toContainEqual(['in', 'id', expect.any(Array)])
    }
  })

  it('an idle run (nothing past retention) is a clean run', async () => {
    setupDb([row('young', 10)])
    expect(await purgeAgentDecisions(db)).toEqual({ ok: true, outcome: { cutoff: CUTOFF, deleted: 0 } })
    expect(db._state.deletes).toEqual([])
  })
})

describe('says when it failed', () => {
  it.each([{ failDelete: true }, { failScan: true }])('%o answers ok: false', async (opts) => {
    setupDb([row('old', 200)], opts)
    expect(await purgeAgentDecisions(db)).toMatchObject({ ok: false, outcome: { deleted: 0 } })
  })
})
