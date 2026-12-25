// @vitest-environment jsdom
//
// LOOK.4.9: the Challenges page: deleting asks first, and the form sends what
// it always sent.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const replace = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ROUTER }))
const ROUTER = { replace }
vi.mock('@/components/use-location-brand', () => ({ useLocationBrand: () => ({ productNames: { points: 'Points' } }) }))
import { answerAsk } from '@/components/answer-ask.test-helper.js'
import ChallengesPage from './page.js'

const C = (id, name, starts_on, ends_on, x = {}) => ({ id, name, starts_on, ends_on, mode: 'individual', metric: 'classes', target: null, location_id: 'l1', ...x })
const ROWS = [C('c1', 'Past push', '2020-01-01', '2020-02-01'), C('c2', 'Later push', '2999-01-01', '2999-02-01', { mode: 'collective', target: 5000 })]
let calls, list
beforeEach(() => {
  calls = []
  list = { ok: true, status: 200, json: async () => ({ success: true, data: ROWS, brands: {} }) }
  document.cookie = 'un1t_active_location=l1'
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (!init) return list
    calls.push([url, init.method, init.body ? JSON.parse(init.body) : null])
    return { ok: true, status: 200, json: async () => ({ success: true }) }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); replace.mockClear() })

describe('/challenges', () => {
  it('Delete asks; No sends nothing, Yes deletes that one', async () => {
    render(<ChallengesPage />)
    await screen.findByText('Past push')
    const del = () => fireEvent.click(screen.getAllByRole('button', { name: /^Delete/ })[0])
    del()
    expect(answerAsk(false)).toBe('Delete "Later push"? This cannot be undone.')
    expect(calls).toEqual([])
    del()
    answerAsk(true)
    await waitFor(() => expect(screen.queryByText('Later push')).toBeNull())
    expect(calls).toEqual([['/api/challenges/c2', 'DELETE', null]])
  })
  it('New challenge posts the form with the active studio', async () => {
    render(<ChallengesPage />)
    fireEvent.click(await screen.findByRole('button', { name: /New challenge/ }))
    fireEvent.change(screen.getByPlaceholderText('June Points Blitz'), { target: { value: ' Row a lot ' } })
    const [a, b] = document.querySelectorAll('input[type="date"]')
    fireEvent.change(a, { target: { value: '2999-03-01' } })
    fireEvent.change(b, { target: { value: '2999-03-31' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create challenge' }))
    await waitFor(() => expect(calls).toEqual([['/api/challenges', 'POST', { name: 'Row a lot', mode: 'individual', metric: 'points', starts_on: '2999-03-01', ends_on: '2999-03-31', is_flagship: false, target: null, location_id: 'l1' }]]))
  })
  it('a started challenge sends its name and target only', async () => {
    render(<ChallengesPage />)
    await screen.findByText('Past push')
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[1])
    fireEvent.change(screen.getByPlaceholderText('June Points Blitz'), { target: { value: 'New name' } })
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }))
    await waitFor(() => expect(calls).toEqual([['/api/challenges/c1', 'PUT', { name: 'New name', target: null }]]))
  })
  it('a list that could not be loaded says so, and is not shown as empty', async () => {
    list = { ok: false, status: 500, json: async () => ({ success: false, error: 'Read failed' }) }
    render(<ChallengesPage />)
    await screen.findByText(/Read failed/)
    expect(screen.queryByText(/No challenges yet/)).toBeNull()
  })
  it('no permission goes home', async () => {
    list = { ok: false, status: 403, json: async () => ({ success: false }) }
    render(<ChallengesPage />)
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
  })
})
