// @vitest-environment jsdom
//
// LOOK.7: View as user. Who is listed, the one request a press sends, and that
// a refusal stays on the page. (Stopping is in view-as-banners.test.jsx.)
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, act, screen } from '@testing-library/react'
import ImpersonatePickerFull from './ImpersonatePickerFull.jsx'

const USERS = [
  { id: 'u1', full_name: 'Avery Owner', email: 'avery@example.test', role: 'owner', active: true, locations: ['Alpha'] },
  { id: 'u2', full_name: 'Blake Coach', email: 'blake@example.test', role: 'staff', active: true, locations: ['Bravo'] },
  { id: 'u3', full_name: 'Casey Gone', email: 'casey@example.test', role: 'staff', active: false, locations: [] },
]
const stub = (json) => {
  vi.stubGlobal('fetch', vi.fn(async () => { if (json instanceof Error) throw json; return { ok: json.success, json: async () => json } }))
  const assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, assign })
  return assign
}
const names = () => USERS.map((u) => u.full_name).filter((n) => screen.queryByText(n))
const search = () => screen.getByPlaceholderText(/^Search name/)
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('View as user', () => {
  it('lists active people; the filters narrow by name, address, studio and role; inactive only when asked', () => {
    stub({ success: true })
    render(<ImpersonatePickerFull users={USERS} />)
    expect(names()).toEqual(['Avery Owner', 'Blake Coach'])
    for (const q of ['blake', 'BLAKE@', 'bravo']) {
      fireEvent.change(search(), { target: { value: q } })
      expect(names()).toEqual(['Blake Coach'])
    }
    fireEvent.change(search(), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Owner' }))
    expect(names()).toEqual(['Avery Owner'])
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show inactive' }))
    expect(names()).toEqual(['Avery Owner', 'Blake Coach', 'Casey Gone'])
  })

  it.each([['', null], ['Checking a rota', 'Checking a rota']])('one press sends the person and the reason (%j), then opens the CRM as them', async (typed, reason) => {
    const assign = stub({ success: true })
    render(<ImpersonatePickerFull users={USERS} />)
    if (typed) fireEvent.change(screen.getByPlaceholderText(/^e\.g\. Investigating/), { target: { value: typed } })
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /^View as/ })[1]) })
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, opts] = fetch.mock.calls[0]
    expect([url, opts.method, JSON.parse(opts.body)]).toEqual(['/api/impersonate', 'POST', { target_user_id: 'u2', reason }])
    expect(assign).toHaveBeenCalledWith('/')
  })

  it.each([[{ success: false, error: 'Not allowed' }, 'Not allowed'], [new Error('No connection'), 'No connection']])('a refusal stays here and can be pressed again', async (answer, words) => {
    const assign = stub(answer)
    render(<ImpersonatePickerFull users={USERS} />)
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /^View as/ })[0]) })
    expect(screen.getByText(words)).toBeTruthy()
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getAllByRole('button', { name: /^View as/ })[0].disabled).toBe(false)
  })
})
