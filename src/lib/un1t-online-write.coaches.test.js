// CLASSCOACH.2 — setClassCoaches: PATCH /events/{id} { coachIds }. Fakes only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('./error-events', () => ({ recordErrorEvent: vi.fn(async () => {}) }))

import { logWarn } from './log'
import { createUn1tWriter, _resetUn1tWriteStateForTests } from './un1t-online-write.js'
import { setClassCoaches, readClassCoaches } from './un1t-online-write-ops.js'
import { judgeUn1tWrite, REQUIRED_PERMISSIONS } from './un1t-online-write-judge.js'
import { LOC, STUDIO, EVENT, res, ok, makeFetch, makeDb, selfRes, ALL_PERMS } from './un1t-online-write.test-helpers.js'

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const PATCH = `PATCH /events/${EVENT}`
const GET = `GET /events/${EVENT}`
const PERMS = [...ALL_PERMS, 'events:read', 'events:update']
const event = (coachIds, over = {}) => ({
  id: EVENT, studio_id: STUDIO, status: 'scheduled', start_time: '2026-12-24T09:00:00.000Z',
  coaches: coachIds.map((user_id) => ({ event_id: EVENT, user_id, created_at: 'x', user: { id: user_id, name: 'N', email: 'coach@example.test' } })),
  ...over,
})

async function setup(routes, { perms = PERMS, db: dbOpts } = {}) {
  const made = makeDb(dbOpts)
  const fetchImpl = makeFetch({ 'GET /api-token': [selfRes(perms)], ...routes })
  const writer = await createUn1tWriter(made.db, LOC, { fetchImpl, sleep: vi.fn(async () => {}) })
  return { ...made, fetchImpl, writer, deps: { writerFactory: async () => writer } }
}
const args = (coachIds) => ({ locationId: LOC, eventId: EVENT, coachIds, origin: 'roster_sync' })

beforeEach(() => { vi.clearAllMocks(); _resetUn1tWriteStateForTests() })

describe('setClassCoaches', () => {
  it('sends only coachIds, once, and records a done ledger row', async () => {
    const t = await setup({ [PATCH]: [ok(event([A]))] })
    const r = await setClassCoaches(t.db, args([A]), t.deps)
    expect(r).toMatchObject({ verdict: 'done', id: EVENT })
    expect(t.fetchImpl.writes().map((c) => [c.key, c.body])).toEqual([[PATCH, { coachIds: [A] }]])
    expect(t.store.un1t_write_events).toEqual([expect.objectContaining({ op: 'set_coaches', origin: 'roster_sync', target: EVENT, stage: 'done' })])
  })
  it('sends an empty list to clear the slot', async () => {
    const t = await setup({ [PATCH]: [ok(event([]))] })
    expect((await setClassCoaches(t.db, args([]), t.deps)).verdict).toBe('done')
    expect(t.fetchImpl.writes()[0].body).toEqual({ coachIds: [] })
  })
  it('after a 5xx, reads the class: landed is done and is not sent again', async () => {
    const t = await setup({ [PATCH]: [res(500, {})], [GET]: [ok(event([A]))] })
    expect(await setClassCoaches(t.db, args([A]), t.deps)).toMatchObject({ verdict: 'done', recovered: 'landed_after_5xx' })
    expect(t.fetchImpl.writes()).toHaveLength(1)
  })
  it('after a 5xx that did not land, sends once more', async () => {
    const t = await setup({ [PATCH]: [res(500, {}), ok(event([A]))], [GET]: [ok(event([B]))] })
    expect((await setClassCoaches(t.db, args([A]), t.deps)).verdict).toBe('done')
    expect(t.fetchImpl.writes()).toHaveLength(2)
  })
  it('passes on a refusal', async () => {
    const t = await setup({ [PATCH]: [res(400, { success: false, error: { code: 'COACHES_INVALID', message: 'no' } })] })
    expect(await setClassCoaches(t.db, args([A]), t.deps)).toMatchObject({ verdict: 'refused', code: 'COACHES_INVALID' })
  })
  it('sends nothing without events:update, or with writes off', async () => {
    const noPerm = await setup({}, { perms: ALL_PERMS })
    expect(await setClassCoaches(noPerm.db, args([A]), noPerm.deps)).toMatchObject({ verdict: 'refused', code: 'UN1T_PERMISSION_MISSING' })
    const off = await setup({}, { db: { settings: {} } })
    expect(await setClassCoaches(off.db, args([A]), off.deps)).toMatchObject({ verdict: 'refused', code: 'UN1T_WRITES_OFF' })
    expect([...noPerm.fetchImpl.writes(), ...off.fetchImpl.writes()]).toEqual([])
  })
  it('refuses a coach id that is not an id, and any other body key', async () => {
    const t = await setup({})
    await expect(setClassCoaches(t.db, args(['x y']), t.deps)).rejects.toThrow(TypeError)
    for (const body of [{ coachIds: 'x' }, { coachIds: [{}] }, { coachIds: [A], clientsLimit: 1 }, { date: '2026-01-01' }]) {
      expect(() => t.writer.assertAllowed('set_coaches', 'PATCH', `/events/${EVENT}`, body), JSON.stringify(body)).toThrow(TypeError)
    }
    expect(() => t.writer.assertAllowed('book', 'PATCH', `/events/${EVENT}`, { coachIds: [A] })).toThrow(TypeError)
    expect(t.fetchImpl.writes()).toEqual([])
  })
})

// un1t.online leaves `coaches` out of a class unless the read asks for it
// (found live, 22 Dec 2026).
describe('the coach list has to be asked for', () => {
  const bare = () => { const { coaches: _coaches, ...rest } = event([]); return ok(rest) }
  const asked = (t) => t.fetchImpl.calls.filter((c) => c.key === GET).map((c) => new URL(c.url).searchParams.get('include'))

  it('asks for it when reading a class', async () => {
    const t = await setup({ [GET]: [ok(event([A]))] })
    await readClassCoaches(t.writer, EVENT)
    expect(asked(t)).toEqual(['coaches'])
  })
  it('settles a write whose answer leaves it out by reading the class, and sends once', async () => {
    const t = await setup({ [PATCH]: [bare()], [GET]: [ok(event([A]))] })
    expect(await setClassCoaches(t.db, args([A]), t.deps)).toMatchObject({ verdict: 'done', id: EVENT })
    expect(asked(t)).toEqual(['coaches'])
    expect(t.fetchImpl.writes()).toHaveLength(1)
  })
})

describe('readClassCoaches', () => {
  it('returns the coach ids, start and status, and no personal detail', async () => {
    const t = await setup({ [GET]: [ok(event([A]))] })
    expect(await readClassCoaches(t.writer, EVENT)).toEqual({ coachIds: [A], startsAt: '2026-12-24T09:00:00.000Z', status: 'scheduled' })
  })
  it('says in the log which part of an answer it could not use, and nothing personal', async () => {
    const t = await setup({ [GET]: [ok(event([A], { studio_id: undefined }))] })
    await readClassCoaches(t.writer, EVENT)
    expect(logWarn).toHaveBeenCalledTimes(1)
    const said = JSON.stringify(logWarn.mock.calls[0])
    expect(logWarn.mock.calls[0][2]).toMatchObject({ idMatches: true, studioMatches: false, coachList: true })
    expect(said).not.toMatch(/example\.test/)
  })
  it('is null when the answer is another class, another studio, or names no coach list', async () => {
    for (const over of [{ id: 'other' }, { studio_id: 'other' }, { coaches: undefined }]) {
      const t = await setup({ [GET]: [ok(event([A], over))] })
      expect(await readClassCoaches(t.writer, EVENT), JSON.stringify(over)).toBeNull()
    }
  })
})

describe('the judge', () => {
  const expect_ = { eventId: EVENT, studioId: STUDIO, coachIds: [A] }
  it('is done only when the answer shows exactly the coaches asked for', () => {
    const judge = (data) => judgeUn1tWrite('set_coaches', { status: 200, body: { success: true, data }, expect: expect_ }).verdict
    expect(judge(event([A]))).toBe('done')
    for (const d of [event([B]), event([A, B]), event([]), event([A], { id: 'other' }), event([A], { studio_id: 'other' }), {}]) expect(judge(d)).toBe('unknown')
  })
  it('needs events:update and events:read', () => {
    expect(REQUIRED_PERMISSIONS.set_coaches).toEqual(['events:update', 'events:read'])
  })
})
