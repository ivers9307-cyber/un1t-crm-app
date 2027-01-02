// HANDOVER.1 — who may read, leave, change and sort a handover note, through
// the routes themselves, on the fake database. Made-up people.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

const h = vi.hoisted(() => ({ user: null, db: null }))
vi.mock('@/lib/auth', async (original) => ({ ...(await original()), getCurrentUser: vi.fn(async () => h.user) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => h.db, createBrowserClient: () => null }))

const list = await import('@/app/api/schedule/handovers/route')
const one = await import('@/app/api/schedule/handovers/[id]/route')
const sorted = await import('@/app/api/schedule/handovers/[id]/sorted/route')

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [NORTH, SOUTH] = [1, 2].map(id)
const [COACH, NEXT, BOSS, OUTSIDER] = [11, 12, 13, 14].map(id)
const NOON = Date.parse('2027-01-04T12:00:00Z')
const TODAY = '2027-01-04'
const ago = (days) => new Date(NOON - days * 86_400_000).toISOString()

const person = (pid, roles, over = {}) => {
  const locations = Object.keys(roles).map((l) => ({ id: l, name: l, active: true, timezone: 'Europe/Dublin' }))
  return { id: pid, role: Object.values(roles)[0], profileRole: 'staff', active: true, locations, activeLocation: locations[0], rolesByLocation: roles, assignmentsByLocation: {}, ...over }
}
const coach = () => person(COACH, { [NORTH]: 'staff' })
const next = () => person(NEXT, { [NORTH]: 'staff' })
const boss = () => person(BOSS, { [NORTH]: 'manager' })
const outsider = () => person(OUTSIDER, { [SOUTH]: 'owner' })

const note = (n, over = {}) => ({ id: id(100 + n), location_id: NORTH, author_id: COACH, body: `Note ${n}`, created_at: new Date(NOON - n * 60_000).toISOString(), edited_at: null, sorted_at: null, sorted_by: null, ...over })
const rota = ({ date = TODAY, status = 'published', assignment = 'assigned', location = NORTH } = {}) => {
  h.db.tables.rosters.push({ id: id(301), location_id: location, status })
  h.db.tables.shift_blocks.push({ id: id(201), location_id: location, block_date: date, roster_id: id(301) })
  h.db.tables.shift_assignments.push({ id: id(202), block_id: id(201), profile_id: COACH, status: assignment })
}
const call = async (handler, { query = '', body, noteId, method = body ? 'POST' : 'GET' } = {}) => {
  const res = await handler(new Request(`https://crm.example.test/api/schedule/handovers${query}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }), { params: Promise.resolve({ id: noteId }) })
  return { status: res.status, ...(await res.json()) }
}
const read = (location = NORTH) => call(list.GET, { query: `?location_id=${location}` })
const lookBack = (location = NORTH) => call(list.GET, { query: `?location_id=${location}&earlier=1` })
const leave = (body = 'Rower 4 is down', location_id = NORTH) => call(list.POST, { body: { location_id, body } })
const edit = (noteId, body = 'Changed') => call(one.PATCH, { noteId, body: { body }, method: 'PATCH' })
const remove = (noteId) => call(one.DELETE, { noteId, method: 'DELETE' })
const sort = (noteId) => call(sorted.POST, { noteId, method: 'POST' })
const notes = () => h.db.tables.shift_handovers

beforeEach(() => {
  vi.useFakeTimers({ now: NOON, toFake: ['Date'] })
  h.user = coach()
  h.db = createFakeDb({ tables: {
    shift_handovers: [], shift_assignments: [], shift_blocks: [], rosters: [],
    locations: [NORTH, SOUTH].map((l) => ({ id: l, name: l, timezone: 'Europe/Dublin' })),
    profiles: [[COACH, 'Casey Coach'], [NEXT, 'Nel Next'], [BOSS, 'Bo Boss']].map(([pid, full_name]) => ({ id: pid, full_name })),
  } })
})
afterEach(() => vi.useRealTimers())

describe('leaving a note', () => {
  it('somebody on today’s published rota may, and the next person reads it', async () => {
    rota()
    expect(await leave('  Rower 4 is down  ')).toMatchObject({ status: 200, success: true })
    expect(notes()[0]).toMatchObject({ location_id: NORTH, author_id: COACH, body: 'Rower 4 is down' })
    notes()[0].created_at = ago(0)
    expect((await read()).data).toMatchObject({ can_write: true, wrote_today: true, notes: [{ mine: true }] })
    h.user = next()
    expect((await read()).data).toMatchObject({ can_write: false, can_sort: true, wrote_today: false, notes: [{ body: 'Rower 4 is down', author: 'Casey Coach', mine: false }] })
  })
  it.each([
    ['not on the rota at all', null],
    ['a draft rota', { status: 'draft' }],
    ['a cancelled shift', { assignment: 'cancelled' }],
    ['a shift on another day', { date: '2027-01-05' }],
    ['a shift at another studio', { location: SOUTH }],
  ])('%s gives no right to', async (_name, shift) => {
    if (shift) rota(shift)
    expect((await leave()).status).toBe(403)
    expect((await read()).data.can_write).toBe(false)
    expect(notes()).toEqual([])
  })
  it('a manager may without a shift', async () => {
    h.user = boss()
    expect((await leave()).status).toBe(200)
  })
  it('refuses blank and over-long words, and a studio that is not theirs', async () => {
    h.user = boss()
    expect((await leave(' \n ')).status).toBe(400)
    expect((await leave('x'.repeat(501))).status).toBe(400)
    expect((await leave('x'.repeat(500))).status).toBe(200)
    expect((await leave('Hello', SOUTH)).status).toBe(404)
    expect(notes()).toHaveLength(1)
  })
})

describe('reading', () => {
  it('shows open notes from the last 7 days at that studio, newest first', async () => {
    notes().push(note(2), note(1), note(3, { sorted_at: ago(0) }), note(4, { created_at: ago(7.1) }), note(5, { location_id: SOUTH }))
    expect((await read()).data.notes.map((n) => n.body)).toEqual(['Note 1', 'Note 2'])
  })
  it('answers 404 to an outsider and 400 to no studio', async () => {
    h.user = outsider()
    expect((await read()).status).toBe(404)
    expect((await call(list.GET)).status).toBe(400)
  })
  it('a note of mine that was sorted still counts as having left one today', async () => {
    notes().push(note(1, { sorted_at: ago(0) }))
    expect((await read()).data).toMatchObject({ notes: [], wrote_today: true })
  })
  it('yesterday’s note, or one left at another studio, does not', async () => {
    notes().push(note(1, { created_at: '2027-01-03T23:59:00Z' }), note(2, { location_id: SOUTH }))
    expect((await read()).data.wrote_today).toBe(false)
  })
  it('a failed read is an error, never "no notes"', async () => {
    h.db = createFakeDb({ tables: { ...h.db.tables }, errors: { shift_handovers: { select: { message: 'down' } } } })
    const res = await read()
    expect(res.status).toBe(500)
    expect(res.data).toBeUndefined()
  })
})

describe('looking back', () => {
  it('gives the notes that are off the list from the last 30 days, newest first, and who sorted them', async () => {
    notes().push(
      note(1),
      note(2, { sorted_at: ago(0), sorted_by: NEXT }),
      note(3, { created_at: ago(7.1) }),
      note(4, { created_at: ago(29), sorted_at: ago(28), sorted_by: null }),
      note(5, { created_at: ago(30.1), sorted_at: ago(30), sorted_by: NEXT }),
      note(6, { location_id: SOUTH, sorted_at: ago(0), sorted_by: NEXT }),
    )
    const { data } = await lookBack()
    expect(data.notes.map((n) => n.body)).toEqual(['Note 1'])
    expect(data.earlier.map((n) => [n.body, n.author, n.sorted_at, n.sorted_by])).toEqual([
      ['Note 2', 'Casey Coach', ago(0), 'Nel Next'],
      ['Note 3', 'Casey Coach', null, null],
      ['Note 4', 'Casey Coach', ago(28), 'A colleague'],
    ])
  })
  it('is sent only when asked for, and never to an outsider', async () => {
    expect((await read()).data).not.toHaveProperty('earlier')
    h.user = outsider()
    expect((await lookBack()).status).toBe(404)
  })
})

describe('changing, deleting and sorting', () => {
  beforeEach(() => { notes().push(note(1)) })
  it('the writer may change and delete their own', async () => {
    expect((await edit(id(101))).status).toBe(200)
    expect(notes()[0]).toMatchObject({ body: 'Changed', edited_at: ago(0) })
    expect((await remove(id(101))).status).toBe(200)
    expect(notes()).toEqual([])
  })
  it('nobody else may, not even a manager; an outsider is told nothing', async () => {
    h.user = boss()
    expect([(await edit(id(101))).status, (await remove(id(101))).status]).toEqual([403, 403])
    h.user = outsider()
    expect([(await edit(id(101))).status, (await remove(id(101))).status, (await sort(id(101))).status]).toEqual([404, 404, 404])
    expect((await sort('not-an-id')).status).toBe(404)
    expect(notes()[0]).toMatchObject({ body: 'Note 1', sorted_at: null })
  })
  it('a colleague sorts it; the second press keeps the first name, and it can no longer be changed', async () => {
    h.user = next()
    expect((await sort(id(101))).status).toBe(200)
    h.user = boss()
    expect((await sort(id(101))).status).toBe(200)
    expect(notes()[0]).toMatchObject({ sorted_by: NEXT, sorted_at: ago(0) })
    h.user = coach()
    expect([(await edit(id(101))).status, (await remove(id(101))).status]).toEqual([409, 409])
  })
  it('nothing is written while viewing as somebody', async () => {
    rota()
    h.user = { ...coach(), impersonatingFrom: { id: BOSS } }
    expect([(await leave()).status, (await edit(id(101))).status, (await remove(id(101))).status, (await sort(id(101))).status]).toEqual([403, 403, 403, 403])
    expect((await read()).data).toMatchObject({ can_write: false, can_sort: false, notes: [{ mine: false }] })
    expect(notes()).toEqual([note(1)])
  })
})
