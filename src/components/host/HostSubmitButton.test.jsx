// @vitest-environment jsdom
// PUBLISHCHECK.1 — the Publish button shows what stops the event going on sale.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

const { default: HostSubmitButton } = await import('./HostSubmitButton.jsx')

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
beforeEach(() => { refresh.mockClear() })

const DATE = { code: 'date_passed', message: 'The date of the event has passed. Move it to a date still to come.', fix: 'event' }
const STRIPE = { code: 'stripe_not_connected', message: 'Connect a Stripe account so this event can take card payments. You can do that from your home page.', fix: 'payments' }

describe('HostSubmitButton', () => {
  it('with nothing in the way it is just the button', () => {
    render(<HostSubmitButton eventId="e1" blockers={[]} />)
    expect(screen.getByRole('button', { name: 'Publish' }).getAttribute('type')).toBe('button')
    expect(screen.queryByText(/Before this event can go on sale/)).toBeNull()
  })

  it('lists what is missing and where to fix it', () => {
    render(<HostSubmitButton eventId="e1" blockers={[DATE, STRIPE]} setupHref="/host/events/e1/setup" />)
    expect(screen.getByText('Before this event can go on sale:')).toBeTruthy()
    expect(screen.getByText(/The date of the event has passed/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Edit the event' }).getAttribute('href')).toBe('/host/events/e1/setup')
    expect(screen.getByRole('link', { name: 'Open your home page' }).getAttribute('href')).toBe('/host')
  })

  it('on the event\'s own form there is no link back to the form', () => {
    render(<HostSubmitButton eventId="e1" blockers={[DATE]} />)
    expect(screen.queryByRole('link', { name: 'Edit the event' })).toBeNull()
  })

  it('a publish the route refuses shows the route\'s own reasons', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      json: async () => ({ success: false, error: 'This event cannot go on sale yet.', code: 'publish_blocked', issues: [STRIPE] }),
    })))
    render(<HostSubmitButton eventId="e1" blockers={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(screen.getByText(/Connect a Stripe account/)).toBeTruthy())
    expect(refresh).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Publish' }).disabled).toBe(false)
  })

  it('any other failure shows its message; a success refreshes the page', async () => {
    const fetchMock = vi.fn(async () => ({ ok: false, json: async () => ({ success: false, error: 'Cannot publish an event that is published.' }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<HostSubmitButton eventId="e1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(screen.getByText('Cannot publish an event that is published.')).toBeTruthy())
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: { id: 'e1', status: 'published' } }) })
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(fetchMock.mock.calls[0][0]).toBe('/api/host/events/e1/submit')
  })
})

describe('HostSubmitButton after a save', () => {
  it('a fresh list from the page replaces the reasons of an earlier refusal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      json: async () => ({ success: false, error: 'This event cannot go on sale yet.', code: 'publish_blocked', issues: [DATE] }),
    })))
    const first = []
    const { rerender } = render(<HostSubmitButton eventId="e1" blockers={first} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    await waitFor(() => expect(screen.getByText(/The date of the event has passed/)).toBeTruthy())
    rerender(<HostSubmitButton eventId="e1" blockers={[]} />)
    expect(screen.queryByText(/The date of the event has passed/)).toBeNull()
    expect(screen.queryByText(/Before this event can go on sale/)).toBeNull()
  })
})
