// CROSSGAP.1 — copy week / month skip a coach who would clash with a shift
// they already have at ANOTHER studio of the organisation that day. Runs the
// real clash check (src/lib/shift-overlaps.js) over a fake database.
import { describe, it, expect, vi } from 'vitest'

vi.mock('./log', () => ({ logWarn: vi.fn() }))

const { fakeDb, resolveLocations, scopedAssignments } = await import('./time-off.test-helpers')
const { dropOtherStudioClashes } = await import('./roster-copy-clashes')

const ORGS = { 'loc-1': 'org-1', 'loc-2': 'org-1' }
let n = 0
const shift = (profile_id, location_id, start, end, kind = 'class') => ({
  id: `a${++n}`, profile_id, block_id: `blk-${n}`, status: 'scheduled', profiles: { full_name: profile_id },
  start_time_override: null, end_time_override: null,
  shift_blocks: { id: `blk-${n}`, location_id, block_date: '2026-06-08', start_time: start, end_time: end, shift_templates: { name: 'Other', kind }, locations: { name: location_id } },
})
const db = (rows, { readErr = null } = {}) => fakeDb((q) => {
  if (q.table === 'locations') return resolveLocations(q, ORGS)
  if (readErr) return { data: null, error: readErr }
  return scopedAssignments(q, rows)
})
const row = (profileId, startTime, endTime, shiftTemplateId = 'tpl-class') => ({ profileId, shiftTemplateId, shiftDate: '2026-06-08', startTime, endTime })
const SOURCE = [
  { template_id: 'tpl-class', shift_templates: { kind: 'class' } },
  { template_id: 'tpl-admin', shift_templates: { kind: 'admin' } },
]

describe('dropOtherStudioClashes', () => {
  it('skips an overlap or a tight turnaround at the other studio; keeps this studio\'s own shifts and a clear gap', async () => {
    const d = db([
      shift('over', 'loc-2', '09:30:00', '10:30:00'),
      shift('tight', 'loc-2', '10:15:00', '11:00:00'),
      shift('here', 'loc-1', '09:30:00', '10:30:00'),
      shift('clear', 'loc-2', '10:30:00', '11:30:00'),
    ])
    const rows = [row('over', '09:00:00', '10:00:00'), row('tight', '09:00:00', '10:00:00'), row('here', '09:00:00', '10:00:00'), row('clear', '09:00:00', '10:00:00')]
    const out = await dropOtherStudioClashes(d, { locationId: 'loc-1', rows, sourceBlocks: SOURCE })
    expect(out.checked).toBe(true)
    expect(out.skippedClash).toBe(2)
    expect(out.rows.map((r) => r.profileId)).toEqual(['here', 'clear'])
  })

  it('an admin shift needs no travel time; an overlap with one still counts', async () => {
    const d = db([shift('a', 'loc-2', '10:15:00', '11:00:00'), shift('b', 'loc-2', '09:30:00', '10:30:00', 'admin')])
    const out = await dropOtherStudioClashes(d, { locationId: 'loc-1', rows: [row('a', '09:00:00', '10:00:00', 'tpl-admin'), row('b', '09:00:00', '10:00:00', 'tpl-admin')], sourceBlocks: SOURCE })
    expect(out.rows.map((r) => r.profileId)).toEqual(['a'])
    expect(out.skippedClash).toBe(1)
  })

  it('two rows of the same copy never skip each other', async () => {
    const out = await dropOtherStudioClashes(db([]), { locationId: 'loc-1', rows: [row('a', '09:00:00', '10:00:00'), row('a', '09:30:00', '11:00:00')], sourceBlocks: SOURCE })
    expect(out.rows).toHaveLength(2)
  })

  it('an unreadable answer keeps everyone and says so; no rows reads nothing', async () => {
    const out = await dropOtherStudioClashes(db([], { readErr: { message: 'down' } }), { locationId: 'loc-1', rows: [row('a', '09:00:00', '10:00:00')], sourceBlocks: SOURCE })
    expect(out).toMatchObject({ skippedClash: 0, checked: false })
    expect(out.rows).toHaveLength(1)
    const empty = db([])
    expect(await dropOtherStudioClashes(empty, { locationId: 'loc-1', rows: [] })).toEqual({ rows: [], skippedClash: 0, checked: true })
    expect(empty.queries).toEqual([])
  })
})
