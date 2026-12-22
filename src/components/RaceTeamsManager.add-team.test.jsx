// @vitest-environment jsdom
//
// "Add team" calls POST /api/events/[id]/teams, which is manager+ at the
// event's studio and respects the time's capacity. The page passes
// canAddEntries, judged where the route judges it; a full time is said in
// words with an "Add anyway" press, the only thing that sends
// confirm_over_capacity. And the cancel confirm says what is true of refunds.
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import RaceTeamsManager from './RaceTeamsManager.jsx'

const race = { id: 'e1', allowed_team_sizes: [1], waves: [{ id: 'w1', start_time: '09:00:00', label: 'Wave 1', display_order: 0 }] }
const registration = { id: 'r1', status: 'confirmed', wave_id: 'w1', payment: null, teams: { id: 't1', name: 'Team One', size: 1, team_members: [] } }
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body })

let posts
let postAnswers
beforeEach(() => {
  posts = []
  postAnswers = []
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: init.body ? JSON.parse(init.body) : null })
      return postAnswers.shift() || answer(200, { success: true, data: {} })
    }
    return answer(200, { success: true, data: [registration] })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function openForm() {
  render(<RaceTeamsManager race={race} canAddEntries />)
  await screen.findByText(/1 team registered/)
  fireEvent.click(screen.getByRole('button', { name: /Add team/ }))
  fireEvent.change(screen.getByPlaceholderText('Team name *'), { target: { value: 'Rockets' } })
  fireEvent.change(screen.getByPlaceholderText('Captain name *'), { target: { value: 'Ann Example' } })
}
const submitForm = () => fireEvent.submit(screen.getByPlaceholderText('Team name *').closest('form'))

describe('RaceTeamsManager — Add team', () => {
  it('hidden without canAddEntries, with a plain line saying who can', async () => {
    render(<RaceTeamsManager race={race} />)
    await screen.findByText(/1 team registered/)
    expect(screen.queryByRole('button', { name: /Add team/ })).toBeNull()
    expect(screen.getByText('Only a manager can add a team.')).toBeTruthy()
  })

  it('shown with canAddEntries, and a first press never confirms going over', async () => {
    await openForm()
    expect(screen.queryByText('Only a manager can add a team.')).toBeNull()
    submitForm()
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].url).toBe('/api/events/e1/teams')
    expect(posts[0].body).toEqual({ team_name: 'Rockets', team_size: 1, wave_id: 'w1', members: [{ name: 'Ann Example', email: null, role: 'captain' }] })
  })

  it('a full time is said in words; "Add anyway" sends the same entry with the yes', async () => {
    postAnswers.push(answer(409, { success: false, code: 'over_capacity', spots_left: 0, error: 'That time is full. If you add them anyway, the event will be over its limit.' }))
    await openForm()
    submitForm()
    expect(await screen.findByText('That time is full. If you add them anyway, the event will be over its limit.')).toBeTruthy()
    const anyway = screen.getByRole('button', { name: 'Add anyway' })
    // A non-submit button inside the form.
    expect(anyway.getAttribute('type')).toBe('button')
    fireEvent.click(anyway)
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1].body).toEqual({ ...posts[0].body, confirm_over_capacity: true })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Add anyway' })).toBeNull())
  })

  it('says the places left when some remain but not enough (the route\'s own sentence)', async () => {
    postAnswers.push(answer(409, { success: false, code: 'over_capacity', spots_left: 1, error: 'That time has 1 place left. Adding these 2 puts it over its limit.' }))
    await openForm()
    submitForm()
    expect(await screen.findByText('That time has 1 place left. Adding these 2 puts it over its limit.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add anyway' })).toBeTruthy()
  })

  it('a 409 with no words still says the time is full', async () => {
    postAnswers.push(answer(409, { success: false, code: 'over_capacity', spots_left: 0 }))
    await openForm()
    submitForm()
    expect(await screen.findByText('That time is full. If you add them anyway, the event will be over its limit.')).toBeTruthy()
  })

  it('a count that could not be checked offers no "Add anyway"', async () => {
    postAnswers.push(answer(503, { success: false, code: 'capacity_unknown', error: 'The places left could not be checked. Try again.' }))
    await openForm()
    submitForm()
    expect(await screen.findByText('The places left could not be checked. Try again.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add anyway' })).toBeNull()
  })
})

describe('RaceTeamsManager — the cancel confirm', () => {
  it('says cancelling does not refund, and where a refund is made', async () => {
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    render(<RaceTeamsManager race={race} canCancelEntries />)
    await screen.findByText(/1 team registered/)
    fireEvent.click(screen.getByRole('button', { name: /Cancel entry/ }))
    expect(confirm).toHaveBeenCalledTimes(1)
    const words = confirm.mock.calls[0][0]
    expect(words).toContain('This does not refund them. A refund is made from Orders.')
    expect(screen.getByRole('button', { name: /Cancel entry/ }).getAttribute('title')).toContain('This does not refund them. A refund is made from Orders.')
    expect(words).not.toMatch(/Revolut/)
    expect(posts).toHaveLength(0)
  })
})
