// @vitest-environment jsdom
//
// LOOK.4.6: what the Teams page sends when an entry is cancelled, removed or
// moved to another time, and when a person is edited, added or taken off.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import RaceTeamsManager from './RaceTeamsManager.jsx'
import { answerAsk } from './answer-ask.test-helper.js'

const race = { id: 'e1', allowed_team_sizes: [2], waves: [{ id: 'w1', start_time: '09:00:00', label: 'Early', display_order: 0 }, { id: 'w2', start_time: '10:00:00', label: null, display_order: 1 }] }
const REG = {
  id: 'r1', status: 'confirmed', wave_id: 'w1', wave: { start_time: '09:00:00' }, payment: { id: 'p1', status: 'completed' }, last_move: null,
  teams: { id: 't1', name: 'Low Tides', size: 2, team_members: [
    { id: 'm1', name: 'Ann Example', email: 'ann@example.test', role: 'captain', answers_display: [{ label: 'Injuries', value: 'Left knee' }] },
    { id: 'm2', name: 'Bo Example', email: null, role: 'member' },
  ] },
}
let calls
const answer = (over = {}) => ({ ok: true, status: 200, json: async () => ({ success: true, data: {}, ...over }) })
beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (url === '/api/events/e1/teams') return answer({ data: [REG], moved_out: [] })
    calls.push([url, init.method, init.body ? JSON.parse(init.body) : null])
    return answer()
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const open = async () => {
  render(<RaceTeamsManager race={race} canCancelEntries canMoveEntries />)
  await screen.findByText(/1 team registered/)
}
const reloads = () => fetch.mock.calls.filter(([u]) => u === '/api/events/e1/teams').length

describe('RaceTeamsManager: what each action sends', () => {
  it('Cancel entry asks, says it does not refund, then POSTs the cancel alone', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Cancel entry/ }))
    expect(answerAsk(true)).toMatch(/"Low Tides"'s entry\?.*This does not refund them\. A refund is made from Orders\./)
    await waitFor(() => expect(reloads()).toBe(2))
    expect(calls).toEqual([['/api/registrations/r1/cancel', 'POST', null]])
  })
  it('a declined Cancel entry sends nothing', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Cancel entry/ }))
    answerAsk(false)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(calls).toEqual([])
  })
  it('Remove asks, then DELETEs the entry', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove$/ })[0])
    expect(answerAsk(true)).toMatch(/^Remove team "Low Tides" from this race\?/)
    await waitFor(() => expect(reloads()).toBe(2))
    expect(calls).toEqual([['/api/event-registrations/r1', 'DELETE', null]])
  })
  it('a new wave is saved as soon as it is picked, without asking', async () => {
    await open()
    fireEvent.change(screen.getByTitle('Move to a different wave'), { target: { value: 'w2' } })
    await waitFor(() => expect(reloads()).toBe(2))
    expect(calls).toEqual([['/api/event-registrations/r1', 'PUT', { wave_id: 'w2' }]])
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('editing a person PUTs the trimmed name and email', async () => {
    await open()
    fireEvent.click(screen.getAllByTitle('Edit')[1])
    fireEvent.change(screen.getByDisplayValue('Bo Example'), { target: { value: ' Bo Changed ' } })
    fireEvent.click(screen.getByRole('button', { name: /Save/ }))
    await waitFor(() => expect(reloads()).toBe(2))
    expect(calls).toEqual([['/api/team-members/m2', 'PUT', { name: 'Bo Changed', email: null }]])
  })
  it('taking a person off asks, then DELETEs that person', async () => {
    await open()
    fireEvent.click(screen.getAllByTitle('Remove')[1])
    expect(answerAsk(true)).toBe('Remove Bo Example from this team?')
    await waitFor(() => expect(reloads()).toBe(2))
    expect(calls).toEqual([['/api/team-members/m2', 'DELETE', null]])
  })
  it('adding a person POSTs to the team', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Add member/ }))
    fireEvent.change(screen.getByPlaceholderText('Member name *'), { target: { value: 'Cy Example' } })
    fireEvent.change(screen.getByPlaceholderText('Email (optional)'), { target: { value: 'cy@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    await waitFor(() => expect(reloads()).toBe(2))
    expect(calls).toEqual([['/api/teams/t1/members', 'POST', { name: 'Cy Example', email: 'cy@example.test' }]])
  })
  it('a person\'s own answers sit on their row, and nobody else\'s', async () => {
    await open()
    expect(screen.getAllByText('Left knee')).toHaveLength(1)
  })
  it('a refused cancel shows the reason and does not reload', async () => {
    await open()
    fetch.mockImplementationOnce(async () => ({ ok: false, status: 409, json: async () => ({ success: false, error: 'Already started' }) }))
    fireEvent.click(screen.getByRole('button', { name: /Cancel entry/ }))
    answerAsk(true)
    await screen.findByText(/Already started/)
    expect(reloads()).toBe(1)
  })
})
