// BLOCKEDIT.1 review 4 / CROSSGAP.1 — the "a coach cannot be in two places at
// once" check shared by every write path. Org-scoped (ORGSCOPE.1), never
// throws, never widens; an overlap anywhere, or two class shifts at two
// studios less than thirty minutes apart.
import { describe, it, expect, vi } from 'vitest'

vi.mock('./log', () => ({ logWarn: vi.fn() }))

const { fakeDb, resolveLocations, scopedAssignments, locationScopeOf } = await import('./time-off.test-helpers')
const { findShiftClashes, newClashes, clashQuestion, clashForClient } = await import('./shift-overlaps')

const ORGS = { 'loc-1': 'org-1', 'loc-2': 'org-1', 'loc-x': 'org-x' }
let n = 0
const other = (location_id, name, start, end, over = {}) => ({
  id: `a${++n}`, profile_id: 'u1', block_id: `blk-${n}`, status: 'scheduled', profiles: { full_name: 'Coach A' },
  start_time_override: null, end_time_override: null,
  shift_blocks: { id: `blk-${n}`, location_id, block_date: '2026-09-30', start_time: start, end_time: end, shift_templates: { name, kind: over.kind ?? 'class' }, locations: { name: `Studio ${location_id}` } },
  ...over,
})

function db(rows, { locationsErr = null, readErr = null } = {}) {
  return fakeDb((q) => {
    if (q.table === 'locations') return locationsErr ? { data: null, error: locationsErr } : resolveLocations(q, ORGS)
    if (readErr) return { data: null, error: readErr }
    return scopedAssignments(q, rows)
  })
}
const item = (start_time, end_time, over = {}) => ({
  key: 'u1', profileId: 'u1', locationId: 'loc-1', blockId: 'b1', blockDate: '2026-09-30', start_time, end_time, kind: 'class', ...over,
})

describe('findShiftClashes', () => {
  it("judges each coach's OWN window against their other shifts that day, at this studio and its siblings only", async () => {
    const d = db([other('loc-1', 'Evening', '13:00:00', '15:00:00'), other('loc-2', 'Sibling', '10:00:00', '11:00:00'), other('loc-x', 'Foreign', '12:00:00', '14:00:00')])
    const { clashes, checked } = await findShiftClashes(d, [item('12:00:00', '14:00:00')])
    expect(checked).toBe(true)
    expect(clashes.map((c) => c.text)).toEqual(['Coach A is already on Evening 13:00–15:00 at Studio loc-1 that day — overlaps this shift.'])
    const read = d.queries.find((q) => q.table === 'shift_assignments')
    expect(locationScopeOf(read).sort()).toEqual(['loc-1', 'loc-2'])
    expect(read.calls).toContainEqual(['in', 'shift_blocks.block_date', ['2026-09-30']])
  })

  it('the other shift is read at ITS coach\'s own hours, not the block\'s', async () => {
    const d = db([other('loc-2', 'Early', '05:45:00', '08:00:00', { start_time_override: '05:45:00', end_time_override: '09:00:00' })])
    const { clashes } = await findShiftClashes(d, [item('08:30:00', '10:00:00')])
    expect(clashes).toHaveLength(1)
    expect(clashes[0].type).toBe('overlap')
    expect(clashes[0].text).toContain('Early 05:45–09:00 at Studio loc-2')
  })

  it('two class shifts at two studios under thirty minutes apart are a travel clash; an admin shift is not', async () => {
    const d = db([other('loc-2', 'Morning', '09:15:00', '10:30:00'), other('loc-2', 'Towels', '09:10:00', '09:12:00', { kind: 'admin' })])
    const { clashes } = await findShiftClashes(d, [item('05:45:00', '09:00:00')])
    expect(clashes.map((c) => [c.type, c.gap_minutes])).toEqual([['travel', 15]])
    expect(clashes[0].text).toBe('Coach A is on Morning 09:15–10:30 at Studio loc-2 that day, 15 min from this shift: not enough time to get between studios (30 min).')
  })

  it('back-to-back at the same studio is not a clash', async () => {
    const { clashes } = await findShiftClashes(db([other('loc-1', 'Next', '09:05:00', '10:00:00')]), [item('08:00:00', '09:00:00')])
    expect(clashes).toEqual([])
  })

  it('shifts written in the same request are judged against each other', async () => {
    const d = db([])
    const { byKey } = await findShiftClashes(d, [
      item('09:00:00', '10:00:00', { key: 'b1', blockId: 'b1', shiftName: 'Hatch AM', locationName: 'Hatch' }),
      item('10:10:00', '11:00:00', { key: 'b2', blockId: 'b2', locationId: 'loc-2', shiftName: 'Still AM', locationName: 'Stillorgan', name: 'Robin' }),
    ])
    expect(byKey.get('b1').map((c) => c.type)).toEqual(['travel'])
    expect(byKey.get('b2')[0].text).toContain('Hatch AM 09:00–10:00 at Hatch')
    expect(byKey.get('b2')[0].other.pending).toBe(true)
  })

  it('a cancelled assignment is not a shift, and the shift being written is not its own clash', async () => {
    const rows = [other('loc-1', 'Evening', '13:00:00', '15:00:00', { status: 'cancelled' }), other('loc-1', 'Self', '12:00:00', '14:00:00', { block_id: 'b1' })]
    const { clashes } = await findShiftClashes(db(rows), [item('12:00:00', '14:00:00')])
    expect(clashes).toEqual([])
  })

  it('no items: reads nothing', async () => {
    const d = db([])
    expect((await findShiftClashes(d, [])).clashes).toEqual([])
    expect(d.queries).toEqual([])
  })

  it('never throws: an unreadable read is unchecked with no clashes; unreadable siblings narrow to this studio', async () => {
    const down = await findShiftClashes(db([], { readErr: { message: 'down' } }), [item('12:00', '14:00')])
    expect(down).toMatchObject({ clashes: [], checked: false })
    const d = db([other('loc-2', 'Sibling', '12:00:00', '13:00:00')], { locationsErr: { message: 'down' } })
    const narrowed = await findShiftClashes(d, [item('12:00', '14:00')])
    expect(narrowed).toMatchObject({ clashes: [], checked: false })
    expect(locationScopeOf(d.queries.find((q) => q.table === 'shift_assignments'))).toEqual(['loc-1'])
  })
})

describe('newClashes / clashQuestion / clashForClient', () => {
  const c = (assignment_id, type, text = 'x') => ({ profileId: 'u1', type, text, name: 'Coach A', gap_minutes: null, other: { assignment_id } })

  it('an edit is asked about only the clashes it creates, and a worse kind of clash is new', () => {
    expect(newClashes([c('a1', 'overlap'), c('a2', 'travel')], [c('a1', 'overlap')])).toEqual([c('a2', 'travel')])
    expect(newClashes([c('a1', 'overlap')], [c('a1', 'travel')])).toEqual([c('a1', 'overlap')])
  })

  it('asks every clash once', () => {
    expect(clashQuestion([c('a1', 'overlap', 'One.'), c('a2', 'overlap', 'One.'), c('a3', 'travel', 'Two.')])).toBe('One. Two.')
  })

  it('gives the client names and words, no assignment ids', () => {
    expect(clashForClient(c('a1', 'overlap', 'One.'))).toEqual({ profile_id: 'u1', name: 'Coach A', type: 'overlap', gap_minutes: null, text: 'One.' })
  })
})
