// CLASSCOACH.1 — the preview's one server read, against the schema-checked fake.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db'
import { resetLocationZoneCache } from './location-time'

vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))
const { loadClassCoachPreview } = await import('./class-coach-preview-data')

const HERE = 'loc-here'
const OTHER = 'loc-other'
const WEEK = '2027-01-11'

const occ = (id, starts_at, ends_at, over = {}) => ({
  id, location_id: HERE, source_platform: 'un1t_online', name: 'DUO', starts_at, ends_at, cancelled_at: null, ...over,
})
const block = (id, over = {}) => ({
  id, location_id: HERE, block_date: '2027-01-11', start_time: '05:45:00', end_time: '08:00:00', template_id: 't1', roster_id: 'r-pub', ...over,
})
const tables = (over = {}) => ({
  locations: [{ id: HERE, timezone: 'Europe/Dublin' }, { id: OTHER, timezone: 'Europe/Dublin' }],
  class_occurrences: [
    occ('c2', '2027-01-11T07:00:00Z', '2027-01-11T08:00:00Z'),
    occ('c1', '2027-01-11T06:00:00Z', '2027-01-11T07:00:00Z'),
  ],
  shift_templates: [{ id: 't1', name: 'Morning', kind: 'class', start_time: '05:45:00', end_time: '08:00:00' }],
  rosters: [{ id: 'r-pub', status: 'published' }, { id: 'r-draft', status: 'draft' }],
  shift_blocks: [block('b1')],
  profiles: [{ id: 'p1', full_name: 'Alex Example ' }, { id: 'p2', full_name: 'Jordan Sample' }],
  shift_assignments: [{ id: 'a1', block_id: 'b1', profile_id: 'p1', status: 'scheduled' }],
  ...over,
})
const load = (db) => loadClassCoachPreview(db, { locationId: HERE, weekStart: WEEK })

beforeEach(() => resetLocationZoneCache())

describe('loadClassCoachPreview', () => {
  it('answers the week in class order with the rostered coach and the counts', async () => {
    const { data, error } = await load(createFakeDb({ tables: tables() }))
    expect(error).toBeNull()
    expect(data).toMatchObject({ week_start: WEEK, week_end: '2027-01-17', summary: { total: 2, filled: 2, none: 0 } })
    expect(data.classes.map((c) => [c.id, c.start, c.coaches.map((x) => x.name)])).toEqual([
      ['c1', '06:00', ['Alex Example']], ['c2', '07:00', ['Alex Example']],
    ])
  })

  it('leaves out cancelled classes, other weeks, other studios and classes from another platform', async () => {
    const at = ['2027-01-11T06:00:00Z', '2027-01-11T07:00:00Z']
    const db = createFakeDb({ tables: tables({ class_occurrences: [
      occ('keep', ...at),
      occ('cancelled', ...at, { cancelled_at: '2027-01-02T00:00:00Z' }),
      occ('elsewhere', ...at, { location_id: OTHER }),
      occ('glofox', ...at, { source_platform: 'glofox' }),
      occ('before', '2027-01-10T23:00:00Z', '2027-01-10T23:30:00Z'),
      occ('after', '2027-01-18T06:00:00Z', '2027-01-18T07:00:00Z'),
    ] }) })
    expect((await load(db)).data.classes.map((c) => c.id)).toEqual(['keep'])
  })

  it("never uses another studio's shift", async () => {
    const db = createFakeDb({ tables: tables({ shift_blocks: [block('b1', { location_id: OTHER })] }) })
    expect((await load(db)).data.summary).toMatchObject({ filled: 0, none: 2 })
  })

  it('a shift on a draft roster, or on none, is draft', async () => {
    for (const roster_id of ['r-draft', null]) {
      const db = createFakeDb({ tables: tables({ shift_blocks: [block('b1', { roster_id })] }) })
      expect((await load(db)).data.summary, String(roster_id)).toMatchObject({ draft: 2, filled: 0 })
    }
  })

  it.each(['class_occurrences', 'shift_assignments', 'locations'])('a failed %s read is an error, never an empty week', async (table) => {
    const db = createFakeDb({ tables: tables(), errors: { [table]: { select: { message: 'down' } } } })
    const res = await load(db)
    expect(res.data).toBeNull()
    expect(res.error).toBeTruthy()
  })
})
