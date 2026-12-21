// @vitest-environment jsdom
//
// HOSTTOOLS.1 — the Teams page finds an entry by name, email or team name.
// The list is the whole event, so the box only filters what is on the page.
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import RaceTeamsManager from './RaceTeamsManager.jsx'

const race = { id: 'e1', allowed_team_sizes: [2], waves: [{ id: 'w1', start_time: '09:00:00', label: 'Wave 1', display_order: 0 }] }
const reg = (id, name, members, contact = null) => ({
  id, status: 'confirmed', wave_id: 'w1', payment: null, looking_for_team: false, contact,
  teams: { id: `t-${id}`, name, size: members.length, team_members: members.map((m, i) => ({ id: `${id}-m${i}`, role: i === 0 ? 'captain' : 'member', ...m })) },
})
const registrations = [
  reg('r1', 'Rockets', [{ name: 'Ann Example', email: 'ann@example.test' }, { name: 'Bob Example', email: null }]),
  reg('r2', 'Comets', [{ name: 'Cara Sample', email: 'cara_s@example.test' }]),
]

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: registrations }) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const find = (value) => fireEvent.change(screen.getByLabelText('Find an entry'), { target: { value } })

describe('RaceTeamsManager — search', () => {
  it('filters the cards by team name, a member\'s name or an email', async () => {
    render(<RaceTeamsManager race={race} />)
    await screen.findByText(/2 teams registered/)
    find('bob')
    expect(screen.getByText('Rockets')).toBeTruthy()
    expect(screen.queryByText('Comets')).toBeNull()
    expect(screen.getByText('1 of 2 entries')).toBeTruthy()
    find('cara_s@example')
    expect(screen.getByText('Comets')).toBeTruthy()
    expect(screen.queryByText('Rockets')).toBeNull()
    find('')
    expect(screen.getByText('Rockets')).toBeTruthy()
    expect(screen.getByText('Comets')).toBeTruthy()
    // The headline count is the event's, not the filter's.
    expect(screen.getByText(/2 teams registered/)).toBeTruthy()
  })
  it('% and _ are plain text, and no match says so', async () => {
    render(<RaceTeamsManager race={race} />)
    await screen.findByText(/2 teams registered/)
    find('%')
    expect(screen.getByText('No entry on this event matches.')).toBeTruthy()
    expect(screen.queryByText('Rockets')).toBeNull()
    find('cara_s')
    expect(screen.getByText('Comets')).toBeTruthy()
    find('car__s')
    expect(screen.getByText('No entry on this event matches.')).toBeTruthy()
  })
})
