// @vitest-environment jsdom
//
// DOORMODE.1 — the door tool: the answer to every tap and scan, the unsent
// queue, the refresh that never overwrites this device's own check-ins, and
// the camera scanner with its fallbacks. Fictional names only.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'

vi.mock('@/lib/door-scan', async (importOriginal) => ({ ...(await importOriginal()), reloadPage: vi.fn() }))
// DOORSCAN.2 — jsQR, the reader for a browser with no BarcodeDetector. `gone`
// stands for a decoder that could not be loaded.
const jsqr = vi.hoisted(() => ({ decode: null, gone: false }))
vi.mock('jsqr', () => ({ get default() { return jsqr.gone ? undefined : (...a) => jsqr.decode(...a) } }))

const { reloadPage, SCANNER_MESSAGE } = await import('@/lib/door-scan')
const { default: EventCheckinClient } = await import('./EventCheckinClient.jsx')
import { queueKey, QUEUE_CAP, QUEUE_STALE_MS } from '@/lib/door-queue'
import { signCheckinToken } from '@/lib/event-checkin-tokens'

const EVENT = 'e1'
const member = (id, name, extra = {}) => ({ id, name, email: `${name.split(' ')[0].toLowerCase()}@example.test`, checked_in: false, checked_in_at: null, pay: 'paid', ...extra })
const row = (id, members, extra = {}) => ({ id, wave_id: 'w', wave_label: '12:30', wave_time: '12:30', _order: 0, team: { name: `Team ${id}`, team_members: members }, ...extra })
const ROSTER = () => [
  row('r1', [member('m1', 'Zoe Example')]),
  row('r2', [member('m2', 'Ben Walsh'), member('m3', 'Cara Walsh')]),
  row('r3', [member('m4', 'Amy Done', { checked_in: true, checked_in_at: '2026-12-22T14:32:00Z' })]),
]
const OTHERS = [
  { id: 'r8', status: 'pending_payment', refunded: false, wave_label: null, team: { name: 'Pat', team_members: [{ id: 'm8', name: 'Pat Unpaid', email: null }] } },
  { id: 'r9', status: 'cancelled', refunded: true, wave_label: null, team: { name: 'Cy', team_members: [{ id: 'm9', name: 'Cy Gone', email: null }] } },
]
const answer = (status, json) => ({ ok: status >= 200 && status < 300, status, json: async () => json })
const okIn = (data = {}) => answer(200, { success: true, data: { checked_in: true, already_checked_in: false, ...data } })
const list = (registrations, others = []) => answer(200, { success: true, data: { registrations, others, counts: {} } })
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const stored = (scope = 'staff') => JSON.parse(window.localStorage.getItem(queueKey(scope, EVENT)) || '[]')
const posts = (fetchMock) => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
const tap = (name) => fireEvent.click(screen.getByRole('button', { name }))

let fetchMock
beforeEach(() => {
  reloadPage.mockClear()
  jsqr.decode = vi.fn(() => null)
  jsqr.gone = false
  fetchMock = vi.fn(async () => okIn())
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete document.featurePolicy
  window.localStorage.clear()
  window.sessionStorage.clear()
  delete window.BarcodeDetector
  delete window.navigator.mediaDevices
})

describe('the answer to a tap', () => {
  it('checked in: the name, the party and the time slot, in a live region', async () => {
    fetchMock.mockResolvedValue(okIn({ name: 'Ben Walsh', race_registration_id: 'r2', team_member_id: 'm2' }))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Ben Walsh/)
    const title = await screen.findByText('Ben Walsh checked in')
    const live = title.closest('[role="status"]')
    expect(live.getAttribute('aria-live')).toBe('polite')
    expect(live.textContent).toMatch(/Party of 2 · 12:30/)
    expect(screen.getByText('2 of 4 in')).toBeTruthy()
  })

  it('already checked in: says so, with when on the studio\'s clock, and counts them once', async () => {
    fetchMock.mockResolvedValue(okIn({ already_checked_in: true, checked_in_at: '2026-12-22T14:32:00Z', name: 'Zoe Example', race_registration_id: 'r1', team_member_id: 'm1' }))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} zone="America/New_York" />)
    tap(/^Zoe Example/)
    expect(await screen.findByText('Already checked in')).toBeTruthy()
    expect(screen.getByText(/Zoe Example · at .*09:32/)).toBeTruthy()
    expect(screen.getByText('2 of 4 in')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('not paid, cancelled, not found and a view-as refusal each say what happened, and nobody is ticked', async () => {
    const cases = [
      [answer(409, { success: false, code: 'not_checkable', status: 'pending_payment' }), 'Not paid'],
      [answer(409, { success: false, code: 'not_checkable', status: 'cancelled' }), 'Cancelled'],
      [answer(404, { success: false, error: 'Not found' }), 'Not found'],
      [answer(403, { success: false, code: 'view_as', error: 'Check-in is not available while viewing as a host.' }), 'Not checked in'],
    ]
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    for (const [res, title] of cases) {
      fetchMock.mockResolvedValueOnce(res)
      tap(/^Zoe Example/)
      expect(await screen.findByText(title)).toBeTruthy()
      await waitFor(() => expect(screen.getByRole('button', { name: /^Zoe Example/, pressed: false })).toBeTruthy())
      expect(screen.getByText('1 of 4 in')).toBeTruthy()
    }
    expect(stored()).toEqual([])
  })

  it('a request that fails is never shown as checked in and sent', async () => {
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    expect(await screen.findByText('Checked in — waiting to send', { selector: 'span.text-lg' })).toBeTruthy()
    expect(screen.queryByText('Zoe Example checked in')).toBeNull()
  })
})

describe('the door list', () => {
  it('says how each entry stands for money, in words', () => {
    const regs = [row('r1', [member('m1', 'Zoe Example', { pay: 'paid' })]), row('r2', [member('m2', 'Ben Walsh', { pay: 'added' })]), row('r3', [member('m3', 'Cy Third', { pay: 'refunded' })]), row('r4', [member('m4', 'Di Fourth', { pay: 'free' })]), row('r5', [member('m5', 'Ed Fifth', { pay: 'none' })])]
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={regs} />)
    expect(screen.getByRole('button', { name: /^Zoe Example.*Paid/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Ben Walsh.*Added by host/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Cy Third.*Refunded/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Di Fourth.*Free/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Ed Fifth.*No payment recorded/ })).toBeTruthy()
  })

  it('a search finds an unpaid or cancelled entry, apart from the list and not tappable', () => {
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} others={OTHERS} />)
    expect(screen.queryByText('Pat Unpaid')).toBeNull()
    fireEvent.change(screen.getByLabelText('Search attendees'), { target: { value: 'pat' } })
    const section = screen.getByRole('region', { name: 'Not on the door list' })
    expect(section.textContent).toMatch(/Pat Unpaid.*Not paid/)
    expect(screen.queryByRole('button', { name: /Pat Unpaid/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('Search attendees'), { target: { value: 'gone cy' } })
    expect(screen.getByRole('region', { name: 'Not on the door list' }).textContent).toMatch(/Cy Gone.*Cancelled · refunded/)
  })

  it('every control at the door is a button with a phone-sized target', () => {
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    expect(screen.getByRole('button', { name: /^Zoe Example/ }).className).toContain('min-h-[56px]')
    expect(screen.getByRole('tab', { name: 'To arrive 3' }).className).toContain('min-h-[44px]')
    expect(screen.getByRole('button', { name: 'Check in both' }).className).toContain('min-h-[44px]')
    expect(screen.getByRole('button', { name: 'Scan ticket' }).className).toContain('min-h-[56px]')
  })

  it('an admin viewing as the host sees the list and can check nobody in', () => {
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} apiBase="/api/host/events/e1/checkin" host readOnly />)
    expect(screen.getByText(/check-in is switched off/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Scan ticket' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Check in both' })).toBeNull()
    const zoe = screen.getByRole('button', { name: /^Zoe Example/ })
    expect(zoe.disabled).toBe(true)
    fireEvent.click(zoe)
    expect(posts(fetchMock)).toEqual([])
  })
})

describe('the unsent queue', () => {
  it('keeps a check-in that got no answer: ids and a time only, shown as waiting, counted', async () => {
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    expect(await screen.findByText('1 check-in waiting to send')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'In 2' }))
    expect(screen.getByRole('button', { name: /^Zoe Example.*Checked in — waiting to send/ })).toBeTruthy()
    const q = stored()
    expect(q).toHaveLength(1)
    expect(Object.keys(q[0]).sort()).toEqual(['m', 'r', 't'])
    expect(q[0]).toMatchObject({ r: 'r1', m: 'm1' })
    expect(window.localStorage.getItem(queueKey('staff', EVENT))).not.toMatch(/Zoe|example\.test/)
  })

  it('a 5xx is kept too; a 4xx refusal is not', async () => {
    fetchMock.mockResolvedValueOnce(answer(503, {}))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    await screen.findByText('1 check-in waiting to send')
    fetchMock.mockResolvedValueOnce(answer(409, { success: false, code: 'not_checkable', status: 'cancelled' }))
    tap(/^Ben Walsh/)
    await screen.findByText('Cancelled')
    expect(stored().map((i) => i.m)).toEqual(['m1'])
    expect(screen.getByText('1 check-in waiting to send')).toBeTruthy()
  })

  it('survives a reload, per event and per door', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }]))
    window.localStorage.setItem(queueKey('host', EVENT), JSON.stringify([{ r: 'r2', m: 'm2', t: Date.now() }]))
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    expect(await screen.findByText('1 check-in waiting to send')).toBeTruthy()
    expect(screen.getByText('2 of 4 in')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Zoe Example/ })).toBeNull()
    expect(screen.getByRole('button', { name: /^Ben Walsh/, pressed: false })).toBeTruthy()
  })

  it('replays in the order tapped when the connection returns, then clears', async () => {
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    await screen.findByText('1 check-in waiting to send')
    tap(/^Cara Walsh/)
    await screen.findByText('2 check-ins waiting to send')
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? okIn() : list(ROSTER().map((r) => ({ ...r, team: { ...r.team, team_members: r.team.team_members.map((m) => ({ ...m, checked_in: ['m1', 'm3', 'm4'].includes(m.id) })) } })))))
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(await screen.findByText('2 saved check-ins sent')).toBeTruthy()
    expect(screen.queryByText(/waiting to send/)).toBeNull()
    expect(posts(fetchMock).map(([, init]) => JSON.parse(init.body).team_member_id)).toEqual(['m1', 'm3'])
    expect(posts(fetchMock).every(([url]) => url === '/api/events/e1/checkin')).toBe(true)
    expect(stored()).toEqual([])
    expect(screen.getByText('3 of 4 in')).toBeTruthy()
  })

  it('a replay the server refuses is shown to the person and the row is un-ticked, never dropped silently', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }]))
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? answer(409, { success: false, code: 'not_checkable', status: 'cancelled' }) : list(ROSTER())))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/A saved check-in was not accepted/)
    expect(alert.textContent).toMatch(/Zoe Example: Zoe Example: this entry was cancelled\./)
    expect(stored()).toEqual([])
    expect(screen.getByText('1 of 4 in')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a check-in more than a day old is not sent on its own: a person sends or discards it', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() - QUEUE_STALE_MS - 60_000 }]))
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? okIn() : list(ROSTER())))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    expect(await screen.findByText(/1 check-in from more than a day ago was never sent/)).toBeTruthy()
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(posts(fetchMock)).toEqual([])
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    await waitFor(() => expect(stored()).toEqual([]))
  })

  it('discarding a day-old check-in takes it off the device and un-ticks the row', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() - QUEUE_STALE_MS - 60_000 }]))
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    expect(stored()).toEqual([])
    expect(screen.getByText('1 of 4 in')).toBeTruthy()
    expect(posts(fetchMock)).toEqual([])
  })

  it(`holds at most ${QUEUE_CAP}: the next one is refused aloud and not ticked`, async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify(Array.from({ length: QUEUE_CAP }, (_, i) => ({ r: `x${i}`, m: 'm', t: Date.now() }))))
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await screen.findByText(`${QUEUE_CAP} check-ins waiting to send`)
    tap(/^Zoe Example/)
    expect(await screen.findByText(/already holds 200 unsent check-ins/)).toBeTruthy()
    expect(stored()).toHaveLength(QUEUE_CAP)
    expect(screen.getByRole('button', { name: /^Zoe Example/, pressed: false })).toBeTruthy()
  })

  it('undoing a check-in that was never sent takes it off the device and asks the server nothing', async () => {
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    await screen.findByText('1 check-in waiting to send')
    const before = fetchMock.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await screen.findByText('Zoe Example marked not in')
    expect(stored()).toEqual([])
    expect(fetchMock.mock.calls.length).toBe(before)
    expect(screen.getByText('1 of 4 in')).toBeTruthy()
  })
})

describe('a browser that keeps nothing for the page', () => {
  it('works with no offline queue and says so once: a check-in with no answer fails aloud', async () => {
    const blocked = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new DOMException('The operation is insecure.', 'SecurityError') })
    try {
      fetchMock.mockResolvedValueOnce(okIn({ race_registration_id: 'r2', team_member_id: 'm2' }))
      render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
      expect(await screen.findAllByText(/This browser will not keep anything for this page/)).toHaveLength(1)
      tap(/^Ben Walsh/)
      await screen.findByText('Ben Walsh checked in')
      fetchMock.mockImplementation(offline)
      tap(/^Zoe Example/)
      expect(await screen.findByText('Could not check in')).toBeTruthy()
      expect(screen.getByText('No connection. Try again.')).toBeTruthy()
      await waitFor(() => expect(screen.getByRole('button', { name: /^Zoe Example/, pressed: false })).toBeTruthy())
      expect(screen.queryByText(/waiting to send/)).toBeNull()
      expect(screen.getByText('2 of 4 in')).toBeTruthy()
      fetchMock.mockResolvedValueOnce(answer(503, {}))
      tap(/^Zoe Example/)
      expect(await screen.findByText('The server could not take it just now. Try again.')).toBeTruthy()
      expect(screen.getAllByText(/This browser will not keep anything for this page/)).toHaveLength(1)
    } finally {
      blocked.mockRestore()
    }
  })
})

describe('no connection, or a server that could not take it', () => {
  const del = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')

  it('a tap says which of the two it was', async () => {
    fetchMock.mockResolvedValueOnce(answer(503, {}))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    expect(await screen.findByText('Zoe Example. The server could not take it just now: it will be sent again.')).toBeTruthy()
    fetchMock.mockImplementation(offline)
    tap(/^Ben Walsh/)
    expect(await screen.findByText('Ben Walsh. No connection: it will send when the signal is back.')).toBeTruthy()
  })

  it('"Send now" that meets a server error says so beside the count; no connection says that', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }]))
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? answer(500, { success: false }) : list(ROSTER())))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    expect(await screen.findByText('1 check-in waiting to send · Could not send: server error. Will keep trying.')).toBeTruthy()
    fetchMock.mockImplementation(offline)
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    expect(await screen.findByText('1 check-in waiting to send · Could not send: no connection. Will keep trying.')).toBeTruthy()
    expect(stored()).toHaveLength(1)
  })

  it('one check-in the server fails on three times running stops holding the rest back, and waits for a person', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }, { r: 'r2', m: 'm3', t: Date.now() }]))
    const sentTo = () => posts(fetchMock).map(([, init]) => JSON.parse(init.body).team_member_id)
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method !== 'POST') return list(ROSTER())
      return JSON.parse(init.body).team_member_id === 'm1' ? answer(500, { success: false }) : okIn()
    })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await waitFor(() => expect(sentTo()).toEqual(['m1']))
    await screen.findByText(/Could not send: server error/)
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    await waitFor(() => expect(sentTo()).toEqual(['m1', 'm1']))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send now' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }))
    // Third failure: it is passed over and the one behind it goes.
    await waitFor(() => expect(sentTo()).toEqual(['m1', 'm1', 'm1', 'm3']))
    expect(await screen.findByText('1 check-in could not be sent: the server would not take it')).toBeTruthy()
    expect(stored().map((i) => i.m)).toEqual(['m1'])
    expect(screen.queryByRole('button', { name: 'Send now' })).toBeNull()
    // Not tried again on its own…
    await act(async () => { window.dispatchEvent(new Event('online')) })
    expect(sentTo()).toHaveLength(4)
    // …only when a person sends it; or they discard it.
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sentTo()).toHaveLength(5))
    expect(stored().map((i) => i.m)).toEqual(['m1'])
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }))
    expect(stored()).toEqual([])
    expect(screen.queryByText(/could not be sent/)).toBeNull()
  })

  it('an undo of a check-in that is being sent this moment wins: it is undone on the server once it lands', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }]))
    let land
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === 'POST') return new Promise((res) => { land = () => res(okIn({ race_registration_id: 'r1', team_member_id: 'm1' })) })
      if (init?.method === 'DELETE') return Promise.resolve(answer(200, { success: true, data: { checked_in: false } }))
      return Promise.resolve(list(ROSTER()))
    })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1)) // the replay is out
    fireEvent.click(screen.getByRole('tab', { name: 'In 2' }))
    tap(/^Zoe Example/)
    expect(await screen.findByText('Zoe Example marked not in')).toBeTruthy()
    expect(screen.getByText('1 of 4 in')).toBeTruthy()
    expect(del()).toHaveLength(0)
    await act(async () => { land() })
    await waitFor(() => expect(del()).toHaveLength(1))
    expect(del()[0][0]).toBe('/api/events/e1/checkin?team_member_id=m1&race_registration_id=r1')
    const order = fetchMock.mock.calls.map(([, init]) => init?.method).filter((m) => m !== 'GET')
    expect(order).toEqual(['POST', 'DELETE'])
    await waitFor(() => expect(stored()).toEqual([]))
    expect(screen.getByText('1 of 4 in')).toBeTruthy()
    expect(screen.queryByText(/saved check-in sent/)).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'To arrive 3' }))
    expect(screen.getByRole('button', { name: /^Zoe Example/, pressed: false })).toBeTruthy()
  })

  it('an undo of a queued check-in further back in the pass is simply never sent', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }, { r: 'r2', m: 'm3', t: Date.now() }]))
    let land
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === 'POST') return new Promise((res) => { land = () => res(okIn()) })
      return Promise.resolve(list(ROSTER().map((r) => (r.id === 'r1' ? row('r1', [member('m1', 'Zoe Example', { checked_in: true })]) : r))))
    })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await waitFor(() => expect(posts(fetchMock)).toHaveLength(1))
    fireEvent.click(screen.getByRole('tab', { name: 'In 3' }))
    tap(/^Cara Walsh/)
    await screen.findByText('Cara Walsh marked not in')
    await act(async () => { land() })
    await waitFor(() => expect(stored()).toEqual([]))
    expect(posts(fetchMock).map(([, init]) => JSON.parse(init.body).team_member_id)).toEqual(['m1'])
    expect(del()).toHaveLength(0)
  })
})

describe('signed out', () => {
  it('a refresh that answers 401 says to sign in again, not "No connection"', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(async () => answer(401, { success: false, error: 'Unauthorized' }))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
    expect(screen.getByText('You are signed out. Sign in again to refresh this list.')).toBeTruthy()
    expect(screen.queryByText(/No connection/)).toBeNull()
  })

  it('a replay that answers 401 keeps every check-in and says to sign in again', async () => {
    window.localStorage.setItem(queueKey('staff', EVENT), JSON.stringify([{ r: 'r1', m: 'm1', t: Date.now() }]))
    fetchMock.mockImplementation(async () => answer(401, { success: false, error: 'Unauthorized' }))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    expect(await screen.findByText('1 check-in waiting to send · You are signed out. Sign in again, then send them.')).toBeTruthy()
    expect(screen.queryByText(/No connection/)).toBeNull()
    expect(stored()).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('the refresh', () => {
  const serverSays = (inIds) => ROSTER().map((r) => ({ ...r, team: { ...r.team, team_members: r.team.team_members.map((m) => ({ ...m, checked_in: inIds.includes(m.id), checked_in_at: inIds.includes(m.id) ? '2026-12-22T15:00:00Z' : null })) } }))
  const gets = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'GET')

  it('asks the same route for the list on an interval, and shows another device\'s check-in', async () => {
    vi.useFakeTimers()
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'GET' ? list(serverSays(['m2', 'm4'])) : okIn()))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} apiBase="/api/host/events/e1/checkin" host />)
    expect(gets()).toHaveLength(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
    expect(gets()).toHaveLength(1)
    expect(gets()[0][0]).toBe('/api/host/events/e1/checkin')
    expect(screen.getByText('2 of 4 in')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
    expect(gets()).toHaveLength(2)
  })

  it('never overwrites a check-in held unsent, nor one made while the poll was out', async () => {
    vi.useFakeTimers()
    let releaseList
    fetchMock.mockImplementation((url, init) => {
      if (init?.method === 'GET') return new Promise((res) => { releaseList = () => res(list(serverSays(['m4']))) })
      const body = JSON.parse(init.body)
      return body.team_member_id === 'm1' ? offline() : Promise.resolve(okIn({ race_registration_id: body.race_registration_id, team_member_id: body.team_member_id }))
    })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await act(async () => { tap(/^Zoe Example/); await vi.advanceTimersByTimeAsync(0) }) // no answer: held
    expect(screen.getByText('1 check-in waiting to send')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000) }) // the replay fails, then the poll goes out
    expect(gets()).toHaveLength(1)
    await act(async () => { tap(/^Ben Walsh/); await vi.advanceTimersByTimeAsync(1) }) // sent while the poll is out
    expect(screen.getByText('3 of 4 in')).toBeTruthy()
    await act(async () => { releaseList(); await vi.advanceTimersByTimeAsync(1) }) // the stale list lands
    expect(screen.getByText('3 of 4 in')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Zoe Example/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Ben Walsh/ })).toBeNull()
  })

  it('has one request out at a time, backs off when it fails and says the list may be stale', async () => {
    vi.useFakeTimers()
    let open = 0
    let most = 0
    fetchMock.mockImplementation(async () => { open += 1; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 30_000)); open -= 1; throw new TypeError('Failed to fetch') })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
    await act(async () => { window.dispatchEvent(new Event('online')); window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(20_000) })
    expect(gets()).toHaveLength(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000) }) // the first fails at 42s
    expect(screen.getByText('No connection: this list may be out of date')).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(23_000) }) // 24s later, not 12s
    expect(gets()).toHaveLength(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(gets()).toHaveLength(2)
    expect(most).toBe(1)
  })

  it('asks nothing while the tab is hidden', async () => {
    vi.useFakeTimers()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(gets()).toHaveLength(0)
    visibility.mockReturnValue('visible')
    fetchMock.mockImplementation(async () => list(ROSTER()))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(1) })
    expect(gets()).toHaveLength(1)
    visibility.mockRestore()
  })
})

describe('the camera scanner', () => {
  function camera({ detect = async () => [], getUserMedia } = {}) {
    const track = { stop: vi.fn() }
    const gum = getUserMedia || vi.fn(async () => ({ getTracks: () => [track] }))
    Object.defineProperty(window.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } })
    window.BarcodeDetector = class { detect(...a) { return detect(...a) } static async getSupportedFormats() { return ['qr_code'] } }
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(async () => {})
    return { track, gum }
  }
  const ticket = (eventId = EVENT, r = 'r1', m = 'm1') => `https://crm.example.test/events/${eventId}/checkin/scan?t=${signCheckinToken({ eventId, registrationId: r, memberId: m }, 'any')}`

  // A phone with a camera and no BarcodeDetector (iPhone Safari, Firefox).
  function plainCamera() {
    const track = { stop: vi.fn() }
    const gum = vi.fn(async () => ({ getTracks: () => [track] }))
    Object.defineProperty(window.navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: gum } })
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(async () => {})
    vi.spyOn(window.HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280)
    vi.spyOn(window.HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720)
    const ctx = { drawImage: vi.fn(), getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(4) })) }
    const getContext = vi.spyOn(window.HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    return { track, gum, ctx, getContext }
  }

  it('without BarcodeDetector it reads the ticket with jsQR: one POST down the same route, once however long the ticket stays in view', async () => {
    vi.useFakeTimers()
    const code = ticket()
    let inView = true
    const { gum, ctx, getContext } = plainCamera()
    jsqr.decode = vi.fn(() => (inView ? { data: code } : null))
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? okIn({ name: 'Zoe Example', race_registration_id: 'r1', team_member_id: 'm1' }) : list(ROSTER())))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    await act(async () => { tap('Scan ticket'); await vi.advanceTimersByTimeAsync(1_000) })
    expect(gum).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false })
    expect(screen.getByText('Zoe Example checked in')).toBeTruthy()
    expect(posts(fetchMock)).toHaveLength(1)
    expect(posts(fetchMock)[0][0]).toBe('/api/events/e1/checkin')
    expect(JSON.parse(posts(fetchMock)[0][1].body)).toEqual({ code })
    // Frames are scaled down (1280x720 to 640x360) and jsQR is not asked to invert.
    expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.any(window.HTMLVideoElement), 0, 0, 640, 360)
    expect(jsqr.decode).toHaveBeenLastCalledWith(expect.any(Uint8ClampedArray), 640, 360, { inversionAttempts: 'dontInvert' })
    // Held in view for 20 seconds: still one check-in, and never more than
    // eight frames a second, all on the one canvas.
    const before = jsqr.decode.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(posts(fetchMock)).toHaveLength(1)
    const perSecond = (jsqr.decode.mock.calls.length - before) / 20
    expect(perSecond).toBeGreaterThan(4)
    expect(perSecond).toBeLessThanOrEqual(8)
    expect(getContext).toHaveBeenCalledTimes(1)
    // Out of view for longer than the window, then shown again: a new scan.
    inView = false
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
    inView = true
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(posts(fetchMock)).toHaveLength(2)
  })

  it('on the jsQR reader the camera and the decoding stop on Stop, when the tab is hidden and when the page is left', async () => {
    vi.useFakeTimers()
    const { track, gum } = plainCamera()
    const view = render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    const quiet = async () => {
      const n = jsqr.decode.mock.calls.length
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
      expect(jsqr.decode.mock.calls.length).toBe(n)
    }
    await act(async () => { tap('Scan ticket'); await vi.advanceTimersByTimeAsync(1_000) })
    expect(jsqr.decode.mock.calls.length).toBeGreaterThan(0)
    await act(async () => { tap('Stop scanning') })
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(document.querySelector('video')).toBeNull()
    await quiet()

    await act(async () => { tap('Scan ticket'); await vi.advanceTimersByTimeAsync(1_000) })
    expect(gum).toHaveBeenCalledTimes(2)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(track.stop).toHaveBeenCalledTimes(2)
    await quiet()
    visibility.mockRestore()

    await act(async () => { tap('Scan ticket'); await vi.advanceTimersByTimeAsync(1_000) })
    expect(gum).toHaveBeenCalledTimes(3)
    view.unmount()
    expect(track.stop).toHaveBeenCalledTimes(3)
    const n = jsqr.decode.mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(jsqr.decode.mock.calls.length).toBe(n)
  })

  it('when the decoder cannot be loaded it says scanning is not supported, stops the camera and leaves the list', async () => {
    jsqr.gone = true
    const { track, gum } = plainCamera()
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap('Scan ticket')
    expect((await screen.findByRole('alert')).textContent).toMatch(/Scanning is not supported in this browser\. Find the person in the list/)
    expect(gum).toHaveBeenCalledTimes(1)
    expect(track.stop).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /^Zoe Example/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Scan ticket' })).toBeTruthy()
    expect(document.querySelector('video')).toBeNull()
    expect(posts(fetchMock)).toHaveLength(0)
  })

  it('with no camera API at all it says so and never loads the decoder', async () => {
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap('Scan ticket')
    expect((await screen.findByRole('alert')).textContent).toBe(SCANNER_MESSAGE.no_camera)
    expect(jsqr.decode).not.toHaveBeenCalled()
    expect(document.querySelector('video')).toBeNull()
  })

  it('with the camera refused it says so and leaves the list', async () => {
    camera({ getUserMedia: vi.fn(async () => { throw Object.assign(new Error('no'), { name: 'NotAllowedError' }) }) })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap('Scan ticket')
    expect((await screen.findByRole('alert')).textContent).toMatch(/The camera is blocked/)
    expect(screen.getByRole('button', { name: /^Zoe Example/ })).toBeTruthy()
    expect(document.querySelector('video')).toBeNull()
  })

  it('stops the camera on Stop, when the tab is hidden and when the page is left', async () => {
    const { track, gum } = camera()
    const view = render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap('Scan ticket')
    await waitFor(() => expect(gum).toHaveBeenCalledWith({ video: { facingMode: { ideal: 'environment' } }, audio: false }))
    await screen.findByRole('button', { name: 'Stop scanning' })
    await act(async () => { await Promise.resolve() })
    tap('Stop scanning')
    await waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1))
    expect(document.querySelector('video')).toBeNull()

    tap('Scan ticket')
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(2))
    await act(async () => { await Promise.resolve() })
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(track.stop).toHaveBeenCalledTimes(2))
    visibility.mockRestore()

    tap('Scan ticket')
    await waitFor(() => expect(gum).toHaveBeenCalledTimes(3))
    await act(async () => { await Promise.resolve() })
    view.unmount()
    expect(track.stop).toHaveBeenCalledTimes(3)
  })

  it('sends what it read to the same route as a tap, once however long the ticket stays in view', async () => {
    vi.useFakeTimers()
    const code = ticket()
    let inView = true
    camera({ detect: async () => (inView ? [{ rawValue: code }] : []) })
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? okIn({ name: 'Zoe Example', race_registration_id: 'r1', team_member_id: 'm1', already_checked_in: posts(fetchMock).length > 1 }) : list(ROSTER().map((r) => (r.id === 'r1' ? row('r1', [member('m1', 'Zoe Example', { checked_in: true })]) : r)))))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} apiBase="/api/host/events/e1/checkin" host />)
    await act(async () => { tap('Scan ticket'); await vi.advanceTimersByTimeAsync(1_000) })
    expect(screen.getByText('Zoe Example checked in')).toBeTruthy()
    expect(posts(fetchMock)).toHaveLength(1)
    // Held in view for 20 seconds, far past the 3-second window: still one.
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000) })
    expect(posts(fetchMock)).toHaveLength(1)
    expect(posts(fetchMock)[0][0]).toBe('/api/host/events/e1/checkin')
    expect(JSON.parse(posts(fetchMock)[0][1].body)).toEqual({ code })
    expect(jsqr.decode).not.toHaveBeenCalled() // the browser read it: jsQR is never used
    expect(screen.getByText('2 of 4 in')).toBeTruthy()
    // Out of view for less than the window, then back: still the same scan.
    inView = false
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    inView = true
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(posts(fetchMock)).toHaveLength(1)
    // Out of view for longer than the window, then shown again: a new scan,
    // which the server answers "already".
    inView = false
    await act(async () => { await vi.advanceTimersByTimeAsync(4_000) })
    inView = true
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
    expect(posts(fetchMock)).toHaveLength(2)
    expect(screen.getByText('Already checked in')).toBeTruthy()
    expect(screen.getByText('2 of 4 in')).toBeTruthy()
  })

  it('never reloads for the camera policy while a check-in is on its way or held unsaved', async () => {
    document.featurePolicy = { allowsFeature: () => false }
    let release
    fetchMock.mockImplementation((url, init) => (init?.method === 'POST' ? new Promise((res) => { release = () => res(okIn({ race_registration_id: 'r1', team_member_id: 'm1' })) }) : Promise.resolve(list(ROSTER()))))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    tap('Scan ticket')
    expect((await screen.findByRole('alert')).textContent).toMatch(/this page has to be reloaded, and it is holding a check-in that has not been sent or saved yet/)
    expect(reloadPage).not.toHaveBeenCalled()
    await act(async () => { release() })
    await screen.findByText('Zoe Example checked in')
    tap('Scan ticket')
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('never reloads while the queue is in memory only (the browser refused to save it)', async () => {
    document.featurePolicy = { allowsFeature: () => false }
    fetchMock.mockImplementation(offline)
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError') })
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap(/^Zoe Example/)
    expect(await screen.findByText(/This browser could not save it: keep this page open\./)).toBeTruthy()
    tap('Scan ticket')
    expect((await screen.findByRole('alert')).textContent).toMatch(/has to be reloaded/)
    expect(reloadPage).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it('shows the server\'s refusal of a ticket for another event, and ticks nobody', async () => {
    camera({ detect: async () => [{ rawValue: ticket('e-other') }] })
    fetchMock.mockImplementation(async (url, init) => (init?.method === 'POST' ? answer(404, { success: false, code: 'not_a_ticket', error: 'That is not a ticket for this event.' }) : list(ROSTER())))
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap('Scan ticket')
    expect(await screen.findByText('Not a ticket for this event', {}, { timeout: 3000 })).toBeTruthy()
    expect(screen.getByText('1 of 4 in')).toBeTruthy()
    expect(stored()).toEqual([])
  })

  it('offline, a scan of someone on this device\'s list is held by row id; any other ticket is not', async () => {
    let read = ticket()
    camera({ detect: async () => [{ rawValue: read }] })
    fetchMock.mockImplementation(offline)
    render(<EventCheckinClient eventId={EVENT} isRace={false} registrations={ROSTER()} />)
    tap('Scan ticket')
    expect(await screen.findByText('1 check-in waiting to send', {}, { timeout: 3000 })).toBeTruthy()
    expect(stored().map((i) => [i.r, i.m])).toEqual([['r1', 'm1']])
    expect(JSON.stringify(stored())).not.toContain('checkin/scan')
    read = ticket('e-other', 'r1', 'm1')
    expect(await screen.findByText('Not a ticket for this event', {}, { timeout: 3000 })).toBeTruthy()
    read = ticket(EVENT, 'r-unknown', 'm-unknown')
    expect(await screen.findByText(/this ticket is not on the list this device has/, {}, { timeout: 3000 })).toBeTruthy()
    expect(stored()).toHaveLength(1)
  })
})
