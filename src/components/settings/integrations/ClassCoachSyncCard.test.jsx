// @vitest-environment jsdom
// CLASSCOACH.2 — the class coach switch and links.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import ClassCoachSyncCard from './ClassCoachSyncCard'

const DATA = {
  enabled: false, writes_enabled: true,
  staff: [{ id: 'p1', name: 'Alex Example', un1t_user_id: null }, { id: 'p2', name: 'Sam Sample', un1t_user_id: 'c2' }],
  coaches: [{ id: 'c1', name: 'Alex E', active: false }, { id: 'c2', name: 'Sam S', active: true }],
}
let answers
beforeEach(() => {
  answers = [{ success: true, data: DATA }]
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => answers.shift() })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const sent = () => JSON.parse(fetch.mock.calls.at(-1)[1].body)

describe('ClassCoachSyncCard', () => {
  it('starts off and turns on', async () => {
    render(<ClassCoachSyncCard locationId="L1" writesEnabled />)
    const box = await screen.findByRole('switch', { name: /published roster/i })
    expect(box.getAttribute('aria-checked')).toBe('false')
    answers.push({ success: true, data: {} })
    fireEvent.click(box)
    await waitFor(() => expect(box.getAttribute('aria-checked')).toBe('true'))
    expect(sent()).toEqual({ enabled: true })
  })

  it('matches a person, and will not offer a coach who is taken', async () => {
    render(<ClassCoachSyncCard locationId="L1" writesEnabled />)
    const select = await screen.findByLabelText('Alex Example')
    expect([...select.options].find((o) => o.value === 'c2').disabled).toBe(true)
    answers.push({ success: true, data: {} })
    fireEvent.change(select, { target: { value: 'c1' } })
    await waitFor(() => expect(select.value).toBe('c1'))
    expect(sent()).toEqual({ link: { profile_id: 'p1', un1t_user_id: 'c1' } })
  })

  it('shows a refusal and leaves the switch as it was', async () => {
    render(<ClassCoachSyncCard locationId="L1" writesEnabled />)
    const box = await screen.findByRole('switch')
    answers.push({ success: false, error: 'Turn writes on first.' })
    fireEvent.click(box)
    expect((await screen.findByRole('alert')).textContent).toContain('Turn writes on first.')
    expect(box.getAttribute('aria-checked')).toBe('false')
  })

  it('cannot be switched on while writes are off', async () => {
    render(<ClassCoachSyncCard locationId="L1" writesEnabled={false} />)
    expect((await screen.findByRole('switch')).disabled).toBe(true)
  })
})
