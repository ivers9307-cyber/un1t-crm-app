// DOORMODE.1 — the door list's refresh loop and its merge. Timers and the
// clock are handed in, so this runs without a browser.
import { describe, it, expect, vi } from 'vitest'
import { createPoller, mergeRoster, memberKey, POLL_INTERVAL_MS, POLL_MAX_INTERVAL_MS } from './door-poll.js'

function timers() {
  const pending = []
  return {
    pending,
    setTimer: (fn, ms) => { const t = { fn, ms }; pending.push(t); return t },
    clearTimer: (t) => { const i = pending.indexOf(t); if (i >= 0) pending.splice(i, 1) },
    async fire() { const t = pending.shift(); await t.fn(); await Promise.resolve() },
  }
}
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve() }

describe('createPoller', () => {
  it('asks every interval while visible, and hands the data over with when it asked', async () => {
    const t = timers()
    const onData = vi.fn()
    const load = vi.fn(async () => ({ registrations: [] }))
    const p = createPoller({ load, onData, now: () => 77, ...t })
    p.start()
    expect(load).not.toHaveBeenCalled()
    expect(t.pending[0].ms).toBe(POLL_INTERVAL_MS)
    await t.fire(); await flush()
    expect(onData).toHaveBeenCalledWith({ registrations: [] }, { startedAt: 77 })
    expect(t.pending).toHaveLength(1)
    expect(t.pending[0].ms).toBe(POLL_INTERVAL_MS)
  })

  it('never has two requests out at once', async () => {
    const t = timers()
    let release
    const load = vi.fn(() => new Promise((res) => { release = res }))
    const p = createPoller({ load, onData: () => {}, ...t })
    p.start()
    t.fire()
    await flush()
    p.kick(); p.kick()
    await flush()
    expect(load).toHaveBeenCalledTimes(1)
    release({})
    await flush()
    expect(t.pending).toHaveLength(1)
  })

  it('backs off on failure, to a ceiling, and resets on a success', async () => {
    const t = timers()
    let fail = true
    const onError = vi.fn()
    const p = createPoller({ load: async () => { if (fail) throw new Error('offline'); return {} }, onData: () => {}, onError, ...t })
    p.start()
    const waits = []
    for (let i = 0; i < 5; i += 1) { await t.fire(); await flush(); waits.push(t.pending[0].ms) }
    expect(waits).toEqual([24_000, 48_000, POLL_MAX_INTERVAL_MS, POLL_MAX_INTERVAL_MS, POLL_MAX_INTERVAL_MS])
    expect(onError).toHaveBeenCalledTimes(5)
    fail = false
    await t.fire(); await flush()
    expect(t.pending[0].ms).toBe(POLL_INTERVAL_MS)
  })

  it('asks nothing while the tab is hidden, and at once when kicked back', async () => {
    const t = timers()
    let visible = false
    const load = vi.fn(async () => ({}))
    const p = createPoller({ load, onData: () => {}, visible: () => visible, ...t })
    p.start()
    await t.fire(); await flush()
    expect(load).not.toHaveBeenCalled()
    expect(t.pending).toHaveLength(0)
    visible = true
    await p.kick(); await flush()
    expect(load).toHaveBeenCalledTimes(1)
    expect(t.pending).toHaveLength(1)
  })

  it('stop clears the timer and drops a late answer', async () => {
    const t = timers()
    let release
    const onData = vi.fn()
    const p = createPoller({ load: () => new Promise((res) => { release = res }), onData, ...t })
    p.start()
    t.fire(); await flush()
    p.stop()
    release({})
    await flush()
    expect(onData).not.toHaveBeenCalled()
    expect(t.pending).toHaveLength(0)
  })
})

describe('mergeRoster', () => {
  const row = (id, members) => ({ id, team: { name: id, team_members: members } })
  const local = [row('r1', [{ id: 'm1', name: 'Zoe Example', checked_in: true, checked_in_at: 'T1' }, { id: 'm2', name: 'Ben Walsh', checked_in: false }])]
  const server = [row('r1', [{ id: 'm1', name: 'Zoe Example', checked_in: false, checked_in_at: null }, { id: 'm2', name: 'Ben Walsh', checked_in: true, checked_in_at: 'T2' }]), row('r9', [{ id: 'm9', name: 'New Booking', checked_in: false }])]

  it('takes the server list, another device\'s check-in and a new booking included', () => {
    const out = mergeRoster(local, server)
    expect(out).toBe(server)
  })

  it('never un-ticks a check-in this device made, is sending or holds unsent', () => {
    const out = mergeRoster(local, server, new Map([[memberKey('r1', 'm1'), true]]))
    expect(out[0].team.team_members[0]).toMatchObject({ checked_in: true, checked_in_at: 'T1' })
    expect(out[0].team.team_members[1]).toMatchObject({ checked_in: true, checked_in_at: 'T2' })
    expect(out.map((r) => r.id)).toEqual(['r1', 'r9'])
  })

  it('never re-ticks an undo this device just made', () => {
    const out = mergeRoster(local, server, new Map([[memberKey('r1', 'm2'), false]]))
    expect(out[0].team.team_members[1]).toMatchObject({ checked_in: false, checked_in_at: null })
  })

  it('keeps the screen when the answer is not a list', () => {
    expect(mergeRoster(local, null)).toBe(local)
  })
})
