// ONBOARD.7 — asking to use the app without location. Invented names and ids.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

const waits = []
vi.mock('next/server', async () => ({ ...(await vi.importActual('next/server')), after: (run) => { waits.push(run()) } }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/push-dedup', () => ({ notifyUsersOnce: vi.fn(async () => {}) }))
vi.mock('@/lib/time-off-leave', () => ({ resolveTimeOffApproverIds: vi.fn(async () => ({ ids: ['boss', 'me'], error: null })) }))
vi.mock('@/lib/location-rule', () => ({ loadLocationRule: vi.fn() }))
import { notifyUsersOnce } from '@/lib/push-dedup'
import { loadLocationRule } from '@/lib/location-rule'
import { answerExcuse, askToBeExcused } from './location-excuses.js'
import { locationExcusesProvider } from './approvals/providers/location-excuses.js'

const me = { id: 'me', full_name: 'Robin Vale' }
const boss = (role = 'manager', id = 'boss', at = 'l1') => ({
  id, role, profileRole: 'staff', activeLocation: { id: at }, locations: [{ id: at, role, features: {} }], assignmentsByLocation: { [at]: { role, permissions: {} } },
})
const ASK = { id: 'x1', profile_id: 'me', location_id: 'l1', status: 'waiting', note: 'my own reason', created_at: '2027-01-13T10:00:00Z', decided_at: null, decided_by: null }
const make = (asks = [ASK], errors) => createFakeDb({
  tables: {
    profiles: [{ id: 'me', full_name: 'Robin Vale' }],
    profile_locations: [{ id: 'pl1', profile_id: 'me', location_id: 'l1', geofence_exempt: false }, { id: 'pl2', profile_id: 'me', location_id: 'l2', geofence_exempt: false }],
    location_excuses: asks.map((a) => ({ ...a })),
  },
  errors,
})
beforeEach(() => { waits.length = 0; vi.clearAllMocks() })

describe('asking', () => {
  const studios = [{ id: 'l1', asked: true }, { id: 'l2', asked: false }]
  it('files one ask where location is asked for, and tells whoever approves time off', async () => {
    loadLocationRule.mockResolvedValue(studios)
    const db = make([])
    expect(await askToBeExcused({ db, user: me, note: 'my own reason' })).toEqual({ ok: true })
    await Promise.all(waits)
    expect(db.tables.location_excuses.map((r) => [r.profile_id, r.location_id, r.note])).toEqual([['me', 'l1', 'my own reason']])
    const [, , ids, message] = notifyUsersOnce.mock.calls[0]
    expect(ids).toEqual(['boss'])
    // It shows on a lock screen, and it can be about their health.
    expect(JSON.stringify(message)).not.toContain('my own reason')
  })
  it('asking twice is one ask, and says yes', async () => {
    loadLocationRule.mockResolvedValue(studios)
    const db = make([], { location_excuses: { insert: { code: '23505', message: 'dup' } } })
    expect(await askToBeExcused({ db, user: me })).toEqual({ ok: true })
    expect(notifyUsersOnce).not.toHaveBeenCalled()
  })
  it('says so when it was not saved', async () => {
    loadLocationRule.mockResolvedValue(studios)
    expect(await askToBeExcused({ db: make([], { location_excuses: { insert: { message: 'down' } } }), user: me })).toMatchObject({ ok: false, status: 500 })
  })
})

describe('answering', () => {
  const answer = (db, decision, user = boss()) => answerExcuse({ db, user, id: 'x1', decision })
  it('excused: clocks in by hand from now on, and their note is gone', async () => {
    const db = make()
    expect(await answer(db, 'excuse')).toEqual({ ok: true })
    expect(db.tables.location_excuses[0]).toMatchObject({ status: 'excused', note: null, decided_by: 'boss' })
    expect(db.tables.profile_locations.map((r) => r.geofence_exempt)).toEqual([true, false])
  })
  it('they agreed to use location: nothing is exempted, and the note is gone', async () => {
    const db = make()
    expect(await answer(db, 'close')).toEqual({ ok: true })
    expect(db.tables.location_excuses[0]).toMatchObject({ status: 'closed', note: null })
    expect(db.tables.profile_locations[0].geofence_exempt).toBe(false)
  })
  it('an exemption that was not saved leaves the ask waiting, so the app stays open to them', async () => {
    const db = make([ASK], { profile_locations: { update: { message: 'down' } } })
    expect(await answer(db, 'excuse')).toMatchObject({ ok: false, status: 500 })
    expect(db.tables.location_excuses[0]).toMatchObject({ status: 'waiting', note: 'my own reason', decided_by: null })
    expect(notifyUsersOnce).not.toHaveBeenCalled()
  })
  it('needs the time off permission at the ask’s own studio', async () => {
    for (const user of [boss('staff'), boss('owner', 'boss', 'l2')]) expect(await answer(make(), 'excuse', user)).toMatchObject({ ok: false, status: 404 })
  })
  it('nobody answers their own', async () => {
    expect(await answer(make(), 'excuse', boss('owner', 'me'))).toMatchObject({ ok: false, status: 403 })
  })
  it('is answered once', async () => {
    expect(await answer(make([{ ...ASK, status: 'closed' }]), 'excuse')).toMatchObject({ ok: false, status: 409 })
  })
})

describe('on Approvals', () => {
  it('lists what is waiting at the studio on screen', async () => {
    const db = make([ASK, { ...ASK, id: 'x2', location_id: 'l2' }, { ...ASK, id: 'x3', status: 'closed' }])
    const { count, items } = await locationExcusesProvider.fetchPending(db, boss())
    expect(count).toBe(1)
    expect(items[0]).toMatchObject({ id: 'x1', title: 'Robin Vale', subtitle: '“my own reason”' })
    expect(await locationExcusesProvider.countPending(db, boss())).toBe(1)
  })
})
