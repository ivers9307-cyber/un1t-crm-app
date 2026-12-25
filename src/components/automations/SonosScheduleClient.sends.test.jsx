// @vitest-environment jsdom
//
// LOOK: what each control on the studio music page sends, and how often.
// Written against the page before it was restyled, so the new look is held to
// the same requests.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
}))

import SonosScheduleClient from './SonosScheduleClient.jsx'

// 14:00 in Dublin on a Tuesday, while Dublin and New York are 5 hours apart.
const NOW = Date.parse('2026-12-15T14:00:00Z')
const HOUSE = {
  success: true, connected: true, reachable: true,
  players: [{ id: 'p1', name: 'Turf' }, { id: 'p2', name: 'Desk' }, { id: 'p3', name: 'Yoga' }],
  favorites: [{ id: 'f1', name: 'Warm up' }, { id: 'f2', name: 'Loud' }],
  groups: [{ id: 'g1', name: 'Gym floor', playerIds: ['p1', 'p2'] }],
}
const WINDOW = { days: [1, 2], on: '06:00', off: '09:00', volume: 40, favorite_id: 'f2', player_volumes: { p1: 55, gone: 20 } }
const ROW = { id: 's1', name: 'Weekdays', enabled: true, player_ids: ['p1', 'p2'], windows: [WINDOW], override: null, last_state: { at: '2026-12-15T09:00:00Z' } }
const LIVE = { success: true, live: true, playbackState: 'PLAYBACK_STATE_PLAYING', volume: 40, track: { name: 'Track one', artist: 'Someone' }, source: 'Warm up' }

let sent, world
beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  sent = []
  world = { house: HOUSE, rows: [ROW], timezone: 'Europe/Dublin', live: LIVE, answer: () => ({ success: true }) }
  global.fetch = vi.fn(async (url, init) => {
    const method = init?.method || 'GET'
    const u = String(url)
    const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
    if (method !== 'GET') {
      sent.push({ method, url: u, ...(init.body ? { body: JSON.parse(init.body) } : {}) })
      const a = world.answer(u, method)
      return reply(a, a.success === false ? 500 : 200)
    }
    if (u === '/api/sonos/household') return reply(world.house)
    if (u === '/api/sonos/schedules') return world.rows ? reply({ success: true, schedules: world.rows, timezone: world.timezone }) : reply({ success: false, error: 'Could not load the schedules.' }, 500)
    if (u.startsWith('/api/sonos/now-playing')) return reply(world.live)
    throw new Error(`unexpected read ${u}`)
  })
})
afterEach(() => { cleanup(); vi.useRealTimers(); delete global.fetch })

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const press = async (el) => { fireEvent.click(el); await settle() }
async function open() {
  render(<SonosScheduleClient locationName="Test Studio" />)
  await settle(); await settle()
}
const button = (name) => screen.getByRole('button', { name })
const reads = (part) => fetch.mock.calls.filter(([u, i]) => !i?.method && String(u).includes(part)).length

describe('Studio music: what the schedule controls send', () => {
  it('opening the page writes nothing', async () => {
    await open()
    expect(screen.getByDisplayValue('Weekdays')).toBeTruthy()
    await settle(61_000)
    expect(sent).toEqual([])
  })

  it('reads the household once, the schedules every minute and each strip every 10 seconds', async () => {
    await open()
    expect([reads('/household'), reads('/schedules'), reads('schedule_id=s1'), reads('group_id=g1')]).toEqual([1, 1, 1, 1])
    await settle(60_000)
    expect([reads('/household'), reads('/schedules'), reads('schedule_id=s1'), reads('group_id=g1')]).toEqual([1, 2, 7, 7])
  })

  it('Save sends the whole schedule once, with only the chosen speakers’ own volumes', async () => {
    await open()
    fireEvent.change(screen.getByDisplayValue('Weekdays'), { target: { value: '  Early  ' } })
    await press(button('Save'))
    expect(sent).toEqual([{ method: 'PATCH', url: '/api/sonos/schedules/s1', body: {
      name: 'Early', player_ids: ['p1', 'p2'], enabled: true,
      windows: [{ days: [1, 2], on: '06:00', off: '09:00', volume: 40, favorite_id: 'f2', player_volumes: { p1: 55 } }],
    } }])
    expect(screen.getByText(/^Saved/)).toBeTruthy()
  })

  it('the switch saves the opposite state with the same fields, in one press', async () => {
    await open()
    await press(button('Turn schedule off'))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ method: 'PATCH', url: '/api/sonos/schedules/s1', body: { name: 'Weekdays', enabled: false, player_ids: ['p1', 'p2'] } })
    expect(button('Turn schedule on')).toBeTruthy()
  })

  it('a refused save says why and keeps everything typed', async () => {
    world.answer = () => ({ success: false, error: 'Two windows overlap.' })
    await open()
    fireEvent.change(screen.getByDisplayValue('Weekdays'), { target: { value: 'Early' } })
    await press(button('Save'))
    expect(screen.getByText('Two windows overlap.')).toBeTruthy()
    expect(screen.getByDisplayValue('Early')).toBeTruthy()
  })

  it('choosing speakers and editing a window travel with the next Save only', async () => {
    await open()
    await press(button('Yoga')); await press(button('Desk')); await press(button('Mon'))
    fireEvent.change(screen.getByDisplayValue('06:00'), { target: { value: '05:30' } })
    fireEvent.change(screen.getByDisplayValue('Loud'), { target: { value: 'f1' } })
    fireEvent.change(screen.getByLabelText('Turf volume'), { target: { value: '70' } })
    expect(sent).toEqual([])
    await press(button('Save'))
    expect(sent[0].body.player_ids).toEqual(['p1', 'p3'])
    expect(sent[0].body.windows).toEqual([{ days: [2], on: '05:30', off: '09:00', volume: 40, favorite_id: 'f1', player_volumes: { p1: 70 } }])
  })

  it('Reset puts a speaker back on the window volume', async () => {
    await open()
    await press(button('Reset')); await press(button('Save'))
    expect(sent[0].body.windows[0]).not.toHaveProperty('player_volumes')
  })

  it('Add window starts from volume 30 and the first favourite', async () => {
    await open()
    await press(button('Add window')); await press(button('Save'))
    expect(sent[0].body.windows).toHaveLength(2)
    expect(sent[0].body.windows[1]).toMatchObject({ volume: 30, favorite_id: 'f1' })
  })

  it('Add a schedule creates one that is off and empty', async () => {
    await open()
    await press(button('Add a schedule'))
    expect(sent).toEqual([{ method: 'POST', url: '/api/sonos/schedules', body: { name: 'New schedule', enabled: false, player_ids: [], windows: [] } }])
  })

  it('Run now posts once with no body', async () => {
    await open()
    await press(button('Run now'))
    expect(sent).toEqual([{ method: 'POST', url: '/api/sonos/schedules/s1/run-now' }])
    expect(screen.getByText(/the active window is playing now/)).toBeTruthy()
  })

  it('Delete takes two presses; Cancel sends nothing', async () => {
    await open()
    await press(button('Delete schedule'))
    await press(button('Cancel'))
    expect(sent).toEqual([])
    await press(button('Delete schedule'))
    await press(button('Yes, delete'))
    expect(sent).toEqual([{ method: 'DELETE', url: '/api/sonos/schedules/s1' }])
  })

  it('Leave the music alone sends the override alone, ending at the studio’s own midnight', async () => {
    await open()
    await press(button('until midnight'))
    expect(sent).toEqual([{ method: 'PATCH', url: '/api/sonos/schedules/s1', body: { override: { state: 'off', until: '2026-12-16T00:00:00.000Z' } } }])
  })

  it('midnight is the studio’s, not Dublin’s', async () => {
    world.timezone = 'America/New_York'
    await open()
    await press(button('until midnight'))
    expect(sent[0].body.override.until).toBe('2026-12-16T05:00:00.000Z')
  })

  it('for 1 hour and for 3 hours count from now', async () => {
    await open()
    await press(button('for 1 hour')); await press(button('for 3 hours'))
    expect(sent.map((s) => Math.round((Date.parse(s.body.override.until) - NOW) / 3600e3))).toEqual([1, 3])
  })

  it('Clear override sends null', async () => {
    world.rows = [{ ...ROW, override: { state: 'off', until: '2026-12-15T18:00:00Z' } }]
    await open()
    expect(screen.getByText(/Leaving the music alone until Tue.* 15 Dec.* 18:00/)).toBeTruthy()
    await press(button('Clear override'))
    expect(sent).toEqual([{ method: 'PATCH', url: '/api/sonos/schedules/s1', body: { override: null } }])
  })

  it('Sonos not answering: the schedules show with nothing to change them', async () => {
    world.house = { success: true, connected: true, reachable: false }
    await open()
    expect(screen.getByDisplayValue('Weekdays').disabled).toBe(true)
    for (const name of ['Save', 'Run now', 'Delete schedule', 'Add a schedule', 'for 1 hour']) expect(screen.queryByRole('button', { name })).toBeNull()
  })
})

describe('Studio music: what the live controls send', () => {
  // The first strip on the page is the speaker group's.
  const strip = () => ({ press: (title, i = 0) => press(screen.getAllByTitle(title)[i]) })

  it('pause, previous and next each post once for the group', async () => {
    await open()
    for (const t of ['Pause', 'Previous', 'Next']) await strip().press(t)
    expect(sent).toEqual(['pause', 'skip_previous', 'skip_next'].map((action) => ({ method: 'POST', url: '/api/sonos/control', body: { group_id: 'g1', action } })))
  })

  it('a schedule’s own strip names the schedule', async () => {
    await open()
    await strip().press('Pause', 1)
    expect(sent).toEqual([{ method: 'POST', url: '/api/sonos/control', body: { schedule_id: 's1', action: 'pause' } }])
  })

  it('play when nothing is playing', async () => {
    world.live = { ...LIVE, playbackState: 'PLAYBACK_STATE_PAUSED' }
    await open()
    await strip().press('Play')
    expect(sent[0].body).toEqual({ group_id: 'g1', action: 'play' })
  })

  it('three quick volume presses are one request of 15; up then down is none', async () => {
    await open()
    fireEvent.click(screen.getAllByTitle('Volume up')[0]); fireEvent.click(screen.getAllByTitle('Volume up')[0]); fireEvent.click(screen.getAllByTitle('Volume up')[0])
    expect(sent).toEqual([])
    await settle(300)
    expect(sent).toEqual([{ method: 'POST', url: '/api/sonos/control', body: { group_id: 'g1', action: 'volume_up', value: 15 } }])
    fireEvent.click(screen.getAllByTitle('Volume up')[0]); fireEvent.click(screen.getAllByTitle('Volume down')[0])
    await settle(300)
    expect(sent).toHaveLength(1)
    fireEvent.click(screen.getAllByTitle('Volume down')[0])
    await settle(300)
    expect(sent[1].body).toEqual({ group_id: 'g1', action: 'volume_down', value: 5 })
  })

  it('dragging the slider sends only when it is let go', async () => {
    await open()
    const slider = screen.getAllByRole('slider')[0]
    fireEvent.change(slider, { target: { value: '60' } }); fireEvent.change(slider, { target: { value: '65' } })
    expect(sent).toEqual([])
    fireEvent.mouseUp(slider); await settle()
    expect(sent).toEqual([{ method: 'POST', url: '/api/sonos/control', body: { group_id: 'g1', action: 'set_volume', value: 65 } }])
  })

  it('choosing a favourite plays it at once', async () => {
    await open()
    fireEvent.change(screen.getAllByLabelText('Play favourite')[0], { target: { value: 'f2' } }); await settle()
    expect(sent).toEqual([{ method: 'POST', url: '/api/sonos/control', body: { group_id: 'g1', action: 'load_favorite', value: 'f2' } }])
  })

  it('volume that could not be read says so, with no figure', async () => {
    world.live = { ...LIVE, volume: null, volumeFailed: true }
    world.rows = []
    await open()
    expect(screen.getByText(/Volume couldn.t be read/)).toBeTruthy()
    expect(within(document.body).queryByRole('slider')).toBeNull()
  })
})

describe('Studio music: what could not be read', () => {
  it('schedules that never loaded are said to be unread, not "No schedules yet", and the next minute recovers', async () => {
    world.rows = null
    await open()
    expect(screen.getByRole('alert').textContent).toContain('We couldn’t load the schedules')
    expect(screen.queryByText(/No schedules yet/)).toBeNull()
    world.rows = [ROW]
    await settle(60_000)
    expect(screen.queryByText('We couldn’t load the schedules')).toBeNull()
    expect(screen.getByDisplayValue('Weekdays')).toBeTruthy()
    // A later failure keeps what is on screen.
    world.rows = null
    await settle(60_000)
    expect(screen.getByDisplayValue('Weekdays')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Could not load the schedules')
  })

  it('a strip whose first read fails says so and recovers on the next poll', async () => {
    const answer = global.fetch.getMockImplementation()
    let down = true
    global.fetch.mockImplementation((url, init) => (down && String(url).startsWith('/api/sonos/now-playing') ? Promise.reject(new TypeError('offline')) : answer(url, init)))
    await open()
    expect(screen.getAllByText(/couldn.t check what.s playing/)).toHaveLength(2)
    down = false
    await settle(10_000)
    expect(screen.queryByText(/couldn.t check what.s playing/)).toBeNull()
    expect(screen.getAllByTitle('Pause')).toHaveLength(2)
  })
})
