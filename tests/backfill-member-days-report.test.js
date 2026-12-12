// RETAIN.4 — what the member record backfill prints: ids, dates and counts only.
import { describe, it, expect } from 'vitest'
import { formatBackfillReport } from '../scripts/lib/backfill-member-days-report.mjs'

const out = {
  from: '2026-12-01', to: '2026-12-08', days: 8, rows: 1612, changes: 4, skipped: 0,
  changesByKind: { joined: 1, left: 3 }, unrecognised: 2, rowsPerDay: { min: 199, max: 204 },
  checks: { chain_breaks: 1, cut_at_creation: 0 },
  byDay: ['01', '02', '03', '04', '05', '06', '07', '08'].map((d, i) => ({
    day: `2026-12-${d}`, rows: 199 + (i % 6), changes: i === 2 ? 1 : 0, changesByKind: i === 2 ? { left: 1 } : {},
  })),
}

describe('formatBackfillReport', () => {
  it('prints the host, the mode, the days used, a line a week with each day\'s members, and the totals', () => {
    const text = formatBackfillReport(out, { host: 'db.example.test', apply: false, locationId: 'a0000000-0000-0000-0000-000000000001', source: 'glofox' })
    expect(text.split('\n')).toEqual([
      'database db.example.test',
      'DRY RUN studio a0000000-0000-0000-0000-000000000001 (glofox)',
      'days 2026-12-01..2026-12-08',
      'week 2026-12-01..2026-12-07  members 12-01:199 12-02:200 12-03:201 12-04:202 12-05:203 12-06:204 12-07:199  changes left 1',
      'week 2026-12-08..2026-12-08  members 12-08:200  changes none',
      'total days 8  rows 1612  rows a day 199..204',
      'changes joined 1, left 3 (the live days worked out again included)',
      'unrecognised 2',
      'checks history that does not chain 1, cut at their creation day 0',
      'skipped 0',
    ])
  })

  it('says APPLIED for an apply, and none when nothing was rebuilt', () => {
    const empty = { ...out, days: 0, rows: 0, changes: 0, changesByKind: {}, byDay: [], rowsPerDay: { min: null, max: null }, skipped: 3 }
    const text = formatBackfillReport(empty, { host: 'db.example.test', apply: true, locationId: 'loc-1', source: 'un1t_online' })
    expect(text).toContain('APPLIED studio loc-1 (un1t_online)')
    expect(text).toContain('rows a day none')
    expect(text).toContain('changes none')
  })
})
