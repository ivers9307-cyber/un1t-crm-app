// @vitest-environment jsdom
//
// LOOK.4.8: race control. One press starts, finishes or resets a clock: the
// tests hold what each press sends, the order of the lists and the clocks.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import RaceControlPanel from './RaceControlPanel.jsx'

const T0 = Date.parse('2026-06-01T10:00:00Z')
const ago = (s) => new Date(T0 - s * 1000).toISOString()
const team = (name, extra = {}) => ({ name, size: 2, team_members: [{ id: `${name}-1`, name: `${name} Lead`, role: 'captain', is_member: true }, { id: `${name}-2`, name: `${name} Two`, role: 'member' }], ...extra })
const row = (id, name, x = {}) => ({ id, status: 'confirmed', wave_id: 'w1', registered_at: '2026-05-01T00:00:00Z', race_started_at: null, race_finished_at: null, penalties: [], team_composition: 'mixed', teams: team(name), ...x })
const ROWS = [
  row('n1', 'Later', { wave_id: 'w2' }),
  row('n2', 'Sooner'),
  row('n3', 'Unpaid', { status: 'pending_payment' }),
  row('c1', 'Fresh', { race_started_at: ago(65) }),
  row('c2', 'Longest', { race_started_at: ago(600), penalties: [{ id: 'x1', seconds: 30, reason: 'Lap missed' }] }),
  row('d1', 'Fast but late', { race_started_at: ago(3000), race_finished_at: ago(2000), penalties: [{ id: 'x2', seconds: 120, reason: 'Short lap' }] }),
  row('d2', 'Clean', { race_started_at: ago(3000), race_finished_at: ago(1950), team_composition: 'all_members' }),
]
let posts
let refuse
beforeEach(() => {
  posts = []
  refuse = null
  vi.useFakeTimers({ shouldAdvanceTime: true, now: T0 })
  vi.stubGlobal('confirm', vi.fn(() => true))
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (url === '/api/events/e1/control-board') return { ok: true, status: 200, json: async () => ({ success: true, race: { waves: [{ id: 'w1', start_time: '09:00:00', label: 'Early' }, { id: 'w2', start_time: '10:00:00', label: null }] }, registrations: ROWS }) }
    posts.push([url, init.method, init.body])
    if (refuse) return { ok: false, status: 409, json: async () => ({ success: false, error: refuse }) }
    return { ok: true, status: 200, json: async () => ({ success: true }) }
  }))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const open = async () => { render(<RaceControlPanel raceId="e1" brand="Studio" />); await screen.findByText('Longest') }
const polls = () => fetch.mock.calls.filter(([u]) => u === '/api/events/e1/control-board').length
const before = (a, b) => !!(screen.getByText(a).compareDocumentPosition(screen.getByText(b)) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('RaceControlPanel', () => {
  it('Start sends one race-start for that team, with no question', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: /^Start/ })[0])
    await waitFor(() => expect(posts).toEqual([['/api/registrations/n2/race-start', 'POST', undefined]]))
    expect(confirm).not.toHaveBeenCalled()
  })
  it('Finish sends one race-finish for the team longest on the course', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: /^Finish/ })[0])
    await waitFor(() => expect(posts).toEqual([['/api/registrations/c2/race-finish', 'POST', undefined]]))
    expect(confirm).not.toHaveBeenCalled()
  })
  it('Reset sends one race-reset for that team', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: /^Reset/ })[0])
    await waitFor(() => expect(posts).toEqual([['/api/registrations/d2/race-reset', 'POST', undefined]]))
  })
  it('a team that is not confirmed has no Start and says why', async () => {
    await open()
    expect(screen.getAllByRole('button', { name: /^Start/ })).toHaveLength(2)
    expect(screen.getByText(/pending payment/i)).toBeTruthy()
  })
  it('orders on course by longest out, next up by wave, completed by time with penalties', async () => {
    await open()
    expect(before('Longest', 'Fresh')).toBe(true)
    expect(before('Sooner', 'Later')).toBe(true)
    expect(before('Clean', 'Fast but late')).toBe(true) // 17:30 clean beats 16:40 + 2:00
  })
  it('the clocks carry the penalties and tick on their own', async () => {
    await open()
    expect(screen.getByText(/^0?1:05/)).toBeTruthy()
    expect(screen.getByText(/^10:30/)).toBeTruthy()
    expect(screen.getByText(/^18:40/)).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(screen.getByText(/^10:31/)).toBeTruthy()
  })
  it('reads the board again every two seconds', async () => {
    await open()
    const n = polls()
    await act(async () => { await vi.advanceTimersByTimeAsync(4100) })
    expect(polls()).toBe(n + 2)
  })
  it('a refused press says which action and why', async () => {
    refuse = 'Already started'
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: /^Start/ })[0])
    await screen.findByText(/race-start: Already started/)
  })
  it('the filter only hides teams on this screen', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Members only' }))
    expect(screen.queryByText('Longest')).toBeNull()
    expect(screen.getByText('Clean')).toBeTruthy()
    expect(posts).toEqual([])
  })
  it('Adjust opens on that team', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: /^Adjust/ })[0])
    expect(within(await screen.findByRole('dialog')).getByText(/Longest/)).toBeTruthy()
  })
})
