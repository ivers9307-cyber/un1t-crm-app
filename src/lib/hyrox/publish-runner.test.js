// TVDATE.1 — the automatic board is not a person: it never overrides today's
// dated TV image. Only a manual push or clear stamps tv_scheduled_content.
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

const { runPublishHyroxBoard } = await import('./publish-runner')

const NOW = Date.UTC(2026, 8, 28, 8, 40)
const BLOCK = { id: 'blk-1', location_id: 'loc-1', starts_on: '2026-09-07', weeks: 8, session_weekdays: [] }

function makeDb() {
  const tables = []
  const result = {
    hyrox_blocks: { data: [BLOCK], error: null },
    locations: { data: { id: 'loc-1', settings: {}, timezone: 'Europe/Dublin' }, error: null },
    tv_displays: { data: [{ id: 'tv-1', tv_content: [{ source_type: 'generated', source_ref: 's-old', triggered_by: 'cron:hyrox-publish' }] }], error: null },
    class_occurrences: { data: [], error: null }, // no live class: the runner reverts its own board
    hyrox_sessions: { data: [], error: null },
  }
  return {
    tables,
    from(table) {
      tables.push(table)
      const r = result[table] ?? { data: null, error: null }
      const b = { then: (res, rej) => Promise.resolve(r).then(res, rej), single: () => Promise.resolve(r) }
      for (const m of ['select', 'eq', 'is', 'gte', 'lte', 'order', 'in', 'upsert', 'delete', 'update']) b[m] = () => b
      return b
    },
  }
}

describe('runPublishHyroxBoard', () => {
  it('the automatic board never stamps an override', async () => {
    const db = makeDb()
    const stats = await runPublishHyroxBoard(db, { nowMs: NOW })
    expect(stats.reverted).toBe(1) // it did write tv_content...
    expect(db.tables).toContain('tv_content')
    expect(db.tables).not.toContain('tv_scheduled_content') // ...but never the dated table
  })
})
