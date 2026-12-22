// CLASSCOACH.2 — the roster-to-un1t.online coach sync. Fakes only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('./error-events', () => ({ recordErrorEvent: vi.fn(async () => {}) }))

import { logWarn } from './log'
import { createUn1tWriter, _resetUn1tWriteStateForTests } from './un1t-online-write.js'
import { syncClassCoaches, MAX_CLASSES_PER_RUN } from './class-coach-sync.js'
import { LOC, STUDIO, res, ok, makeFetch, makeDb, selfRes, ALL_PERMS } from './un1t-online-write.test-helpers.js'

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const NOW = new Date('2026-12-22T10:00:00Z')
const START = '2026-12-24T09:00:00.000Z'
const EV = (n) => `e0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (n = 1, over = {}) => ({ event_id: EV(n), starts_at: START, status: 'filled', coaches: [{ profile_id: 'p1' }], ...over })
const live = (n, coachIds, over = {}) => ok({ id: EV(n), studio_id: STUDIO, status: 'scheduled', start_time: START, coaches: coachIds.map((user_id) => ({ user_id })), ...over })
const LINKS = [{ location_id: LOC, profile_id: 'p1', un1t_user_id: A }, { location_id: LOC, profile_id: 'p2', un1t_user_id: B }]
const saved = (over) => ({ location_id: LOC, un1t_event_id: EV(1), coach_ids: null, pending_ids: null, manual: false, last_code: null, checked_at: '2026-12-22T09:45:00Z', ...over })

async function run({ rows = [row()], routes = {}, states = [], links = LINKS, on = true, perms = [...ALL_PERMS, 'events:read', 'events:update'], ...dbOpts } = {}) {
  const made = makeDb({
    settings: { un1t_online: { writes_enabled: true, class_coaches_enabled: on } },
    tables: { un1t_coach_links: links, un1t_class_coaches: states },
    ...dbOpts,
  })
  const fetchImpl = makeFetch({ 'GET /api-token': [selfRes(perms)], ...routes })
  const out = await syncClassCoaches(made.db, LOC, {
    now: () => NOW,
    loadRows: async () => (Array.isArray(rows) ? { rows, error: null } : rows),
    writerFactory: (d, loc) => createUn1tWriter(d, loc, { fetchImpl, sleep: async () => {} }),
  })
  return { ...made, fetchImpl, out, state: made.store.un1t_class_coaches }
}

beforeEach(() => { vi.clearAllMocks(); _resetUn1tWriteStateForTests() })

describe('syncClassCoaches', () => {
  it('does nothing, and calls nobody, while the studio switch is off', async () => {
    const t = await run({ on: false })
    expect(t.out).toMatchObject({ ok: true, off: true })
    expect(t.fetchImpl.calls).toEqual([])
  })

  it('fills an empty class and remembers what it set', async () => {
    const t = await run({ routes: { [`GET /events/${EV(1)}`]: [live(1, [])], [`PATCH /events/${EV(1)}`]: [live(1, [A])] } })
    expect(t.out).toMatchObject({ ok: true, set: 1, failed: 0 })
    expect(t.fetchImpl.writes().map((c) => c.body)).toEqual([{ coachIds: [A] }])
    expect(t.state).toEqual([expect.objectContaining({ un1t_event_id: EV(1), coach_ids: [A], pending_ids: null, manual: false })])
  })

  it('leaves a coach a person set, and sends nothing', async () => {
    const t = await run({ routes: { [`GET /events/${EV(1)}`]: [live(1, [B])] } })
    expect(t.out).toMatchObject({ ok: true, set: 0, manual: 1 })
    expect(t.fetchImpl.writes()).toEqual([])
    expect(t.state[0]).toMatchObject({ manual: true })
  })

  it('follows a swap on a class it filled', async () => {
    const t = await run({
      rows: [row(1, { coaches: [{ profile_id: 'p2' }] })], states: [saved({ coach_ids: [A] })],
      routes: { [`GET /events/${EV(1)}`]: [live(1, [A])], [`PATCH /events/${EV(1)}`]: [live(1, [B])] },
    })
    expect(t.fetchImpl.writes()[0].body).toEqual({ coachIds: [B] })
    expect(t.state[0]).toMatchObject({ coach_ids: [B] })
  })

  it('does not call un1t.online for a class that is already settled', async () => {
    const t = await run({ states: [saved({ coach_ids: [A] })] })
    expect(t.out.ok).toBe(true)
    expect(t.fetchImpl.calls).toEqual([])
  })

  it('records why a class could not be read, and logs it', async () => {
    const refused = (status, code) => res(status, { success: false, error: { status, code, message: 'no' } })
    for (const [answer, code] of [[refused(403, 'FORBIDDEN'), 'http_403'], [refused(400, 'SOME_CODE'), 'SOME_CODE'], [live(1, [], { studio_id: undefined }), 'unreadable']]) {
      vi.clearAllMocks(); _resetUn1tWriteStateForTests()
      const t = await run({ routes: { [`GET /events/${EV(1)}`]: [answer] } })
      expect(t.out, code).toMatchObject({ set: 0, failed: 1 })
      expect(t.state[0].last_code).toBe(code)
      expect(logWarn, code).toHaveBeenCalled()
      expect(t.fetchImpl.writes()).toEqual([])
    }
  })

  it('leaves a class whose shift is not published', async () => {
    const t = await run({ rows: [row(1, { status: 'draft' })], states: [saved({ coach_ids: [A] })] })
    expect(t.fetchImpl.calls).toEqual([])
  })

  it('never writes a class that moved, was cancelled or has started', async () => {
    for (const over of [{ start_time: '2026-12-24T10:00:00.000Z' }, { status: 'cancelled' }]) {
      const t = await run({ routes: { [`GET /events/${EV(1)}`]: [live(1, [], over)] } })
      expect(t.fetchImpl.writes(), JSON.stringify(over)).toEqual([])
    }
    const past = await run({ rows: [row(1, { starts_at: '2026-12-22T09:00:00.000Z' })] })
    expect(past.fetchImpl.calls).toEqual([])
  })

  it('records a refusal, backs off, and carries on to the next class', async () => {
    const t = await run({
      rows: [row(1), row(2)],
      routes: {
        [`GET /events/${EV(1)}`]: [live(1, [])], [`PATCH /events/${EV(1)}`]: [res(400, { success: false, error: { code: 'COACHES_INVALID' } })],
        [`GET /events/${EV(2)}`]: [live(2, [])], [`PATCH /events/${EV(2)}`]: [live(2, [A])],
      },
    })
    expect(t.out).toMatchObject({ ok: true, set: 1, failed: 1 })
    expect(t.state[0]).toMatchObject({ pending_ids: null, last_code: 'COACHES_INVALID' })
    expect(t.state[0].coach_ids).toEqual([])
  })

  it('keeps the pending note when the outcome is unknown', async () => {
    const t = await run({ routes: { [`GET /events/${EV(1)}`]: [live(1, []), res(404, {})], [`PATCH /events/${EV(1)}`]: [res(500, {})] } })
    expect(t.state[0]).toMatchObject({ pending_ids: [A], last_code: 'unknown' })
  })

  it('still knows its own coach when a crash follows an unclear write', async () => {
    // The CRM set A but never learned so; the roster now says B and the send does not land.
    const t = await run({
      rows: [row(1, { coaches: [{ profile_id: 'p2' }] })], states: [saved({ pending_ids: [A] })],
      routes: { [`GET /events/${EV(1)}`]: [live(1, [A]), res(404, {})], [`PATCH /events/${EV(1)}`]: [res(500, {})] },
    })
    expect(t.state[0]).toMatchObject({ coach_ids: [A], pending_ids: [B] })
  })

  it('writes nothing when it cannot note what it is about to do', async () => {
    const t = await run({ routes: { [`GET /events/${EV(1)}`]: [live(1, [])] }, fail: { 'un1t_class_coaches.upsert': { code: '08006', message: 'down' } } })
    expect(t.fetchImpl.writes()).toEqual([])
    expect(t.out.failed).toBe(1)
  })

  it('looks at a bounded number of classes a run', async () => {
    const n = MAX_CLASSES_PER_RUN + 3
    const routes = {}
    for (let i = 1; i <= n; i++) { routes[`GET /events/${EV(i)}`] = [live(i, [])]; routes[`PATCH /events/${EV(i)}`] = [live(i, [A])] }
    const t = await run({ rows: Array.from({ length: n }, (_, i) => row(i + 1)), routes })
    expect(t.out).toMatchObject({ set: MAX_CLASSES_PER_RUN, deferred: 3 })
  })

  it('stops quietly when the shared request budget is spent, leaving it to bookings', async () => {
    const t = await run({ rate: () => 999 })
    expect(t.out).toMatchObject({ ok: true, set: 0 })
    expect(t.fetchImpl.writes()).toEqual([])
  })

  it('fails the run on a failed read, a missing permission or no answer from the roster', async () => {
    expect((await run({ rows: { rows: null, error: { message: 'x' } } })).out).toMatchObject({ ok: false, reason: 'read_failed' })
    expect((await run({ fail: { 'un1t_coach_links.select': { code: 'X' } } })).out).toMatchObject({ ok: false, reason: 'read_failed' })
    expect((await run({ perms: ALL_PERMS })).out).toMatchObject({ ok: false, reason: 'UN1T_PERMISSION_MISSING' })
  })

  // CLASSCOACH.3
  describe('matching by name', () => {
    const NEW = [row(1, { coaches: [{ profile_id: 'p3', name: 'Alex Example' }] })]
    const LIST = ok([{ id: A, first_name: 'ALEX', last_name: 'Example ', status: 'active' }])
    const writes = { [`GET /events/${EV(1)}`]: [live(1, [])], [`PATCH /events/${EV(1)}`]: [live(1, [A])] }

    it('matches a new coach with the same name and fills their class in the same run', async () => {
      const t = await run({ rows: NEW, links: [], routes: { 'GET /users/coaches': [LIST], ...writes } })
      expect(t.out).toMatchObject({ ok: true, set: 1, matched: 1 })
      expect(t.store.un1t_coach_links).toEqual([expect.objectContaining({ location_id: LOC, profile_id: 'p3', un1t_user_id: A })])
    })

    it('never overrides "Not a coach there", and does not ask un1t.online', async () => {
      const t = await run({ rows: NEW, links: [{ location_id: LOC, profile_id: 'p3', un1t_user_id: null }] })
      expect(t.fetchImpl.calls).toEqual([])
      expect(t.store.un1t_coach_links[0].un1t_user_id).toBeNull()
    })

    it('does not list coaches when everyone rostered is matched', async () => {
      const t = await run({ routes: writes })
      expect(t.fetchImpl.calls.some((c) => c.path?.includes('/users/coaches') || c.url?.includes('/users/coaches'))).toBe(false)
      expect(t.out.set).toBe(1)
    })

    it('a list that cannot be read, or a match that cannot be saved, still fills the matched classes', async () => {
      const rows = [row(1), row(2, { coaches: NEW[0].coaches })]
      const unread = await run({ rows, routes: { 'GET /users/coaches': [res(500, {}), res(500, {}), res(500, {}), res(500, {})], ...writes } })
      expect(unread.out).toMatchObject({ ok: true, set: 1, matched: 0 })
      const unsaved = await run({ rows, links: [LINKS[0]], routes: { 'GET /users/coaches': [ok([{ id: B, name: 'Alex Example' }])], ...writes }, fail: { 'un1t_coach_links.upsert': { code: '23505' } } })
      expect(unsaved.out).toMatchObject({ ok: true, set: 1, matched: 0 })
    })
  })
})
