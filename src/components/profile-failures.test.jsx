// @vitest-environment jsdom
// LOOK.4 — a load or a save that failed must not read as an empty answer.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({}) }))
vi.mock('./SequencePicker', () => ({ default: () => null }))

const { default: ContactActions } = await import('./ContactActions.jsx')
const { default: BookPanel } = await import('./BookPanel.jsx')

const answer = (body, ok = true) => Promise.resolve({ ok, json: async () => body })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); refresh.mockClear() })

describe('a note that was not saved', () => {
  const open = () => {
    const { container } = render(<ContactActions contactId="c-1" locationId="l-1" canNote />)
    fireEvent.click(screen.getByRole('button', { name: 'Note' }))
    return container.querySelector('textarea')
  }

  it('stays in the box with the reason', async () => {
    vi.stubGlobal('fetch', vi.fn(() => answer({ success: false, error: 'Contact not found' }, false)))
    const box = open()
    fireEvent.change(box, { target: { value: 'Sore knee' } })
    fireEvent.submit(box.form)
    expect((await screen.findByRole('alert')).textContent).toBe('Contact not found')
    expect(box.value).toBe('Sore knee')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('an empty note sends nothing and does not stick on Saving', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const box = open()
    fireEvent.submit(box.form)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(box.form.querySelector('[type="submit"]').disabled).toBe(false)
  })
})

describe('booking times that did not load', () => {
  it('says so, never "No free slots", and tries again', async () => {
    let fail = true
    vi.stubGlobal('fetch', vi.fn((url) => (String(url).includes('/slots')
      ? answer(fail ? { success: false } : { success: true, data: { slots: [] } }, !fail)
      : answer({ success: true, data: [] }))))
    const { container } = render(
      <BookPanel contactId="c-1" locationId="l-1" eventTypes={[EVENT]} />,
    )
    fireEvent.change(container.querySelector('select'), { target: { value: EVENT.id } })
    const day = [...container.querySelectorAll('button')].find((b) => /\d/.test(b.textContent) && !b.disabled)
    fireEvent.click(day)
    await screen.findByText(/Could not load the times/)
    expect(screen.queryByText('No free slots that day.')).toBeNull()
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByText('No free slots that day.')).toBeTruthy())
  })
})

const HOURS = [{ start: '09:00', end: '17:00' }]
const EVENT = {
  id: 'e-1', slug: 'consult', name: 'Free consultation', duration_minutes: 30, max_advance_days: 30,
  availability: { sun: HOURS, mon: HOURS, tue: HOURS, wed: HOURS, thu: HOURS, fri: HOURS, sat: HOURS },
}
