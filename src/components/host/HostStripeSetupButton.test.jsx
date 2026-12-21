// @vitest-environment jsdom
// HOSTSETUP.1 — the host's "Set up payments" button and the list it sits in.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ href, children, ...rest }) => <a href={href} {...rest}>{children}</a> }))

const { default: HostStripeSetupButton } = await import('./HostStripeSetupButton.jsx')
const { default: HostSetupChecklist } = await import('./HostSetupChecklist.jsx')
const { hostSetupChecklist } = await import('@/lib/host-setup-checklist')

const respond = (status, body) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }))
const assign = vi.fn()
function stub(fetchMock) {
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('location', { ...window.location, assign })
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); assign.mockReset() })

describe('HostStripeSetupButton', () => {
  it('posts to the host’s own route and goes to the Stripe page it answers', async () => {
    const fetchMock = respond(200, { success: true, data: { url: 'https://connect.stripe.example/link' } })
    stub(fetchMock)
    render(<HostStripeSetupButton label="Set up payments" />)
    const button = screen.getByRole('button', { name: 'Set up payments' })
    expect(button.getAttribute('type')).toBe('button')
    fireEvent.click(button)
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://connect.stripe.example/link'))
    expect(fetchMock).toHaveBeenCalledWith('/api/host/stripe/connect', { method: 'POST' })
  })

  it('a second press while the first is under way sends nothing', async () => {
    let release
    const fetchMock = vi.fn(() => new Promise((r) => { release = r }))
    stub(fetchMock)
    render(<HostStripeSetupButton />)
    const button = screen.getByRole('button')
    fireEvent.click(button)
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(button.disabled).toBe(true)
    release({ ok: true, status: 200, json: async () => ({ success: true, data: { url: 'https://connect.stripe.example/link' } }) })
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(1))
  })

  it('a refusal shows a plain line, never the server’s text, and the button works again', async () => {
    stub(respond(502, { success: false, error: 'internal detail' }))
    render(<HostStripeSetupButton />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Stripe setup could not be started. Try again.'))
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByRole('button').disabled).toBe(false)
  })

  it('view-as shows no button', () => {
    stub(vi.fn())
    render(<HostStripeSetupButton viewOnly />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText(/View only/)).toBeTruthy()
  })
})

describe('HostSetupChecklist', () => {
  const host = { id: 'h1', payment_provider: 'stripe_connect', stripe_connected_account_id: 'acct_1', charges_enabled: false, details_submitted: false }

  it('renders each item, the Stripe button for payments and a link where one is fixed', () => {
    const checklist = hostSetupChecklist({ host, events: [], sender: { verified: false, email: null }, brandName: 'Brand X' })
    render(<HostSetupChecklist checklist={checklist} />)
    expect(screen.getByRole('heading', { name: 'Get set up' })).toBeTruthy()
    expect(screen.getByText('0 of 3 done')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Finish setting up payments' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Create an event' }).getAttribute('href')).toBe('/host/events/new')
    expect(screen.getByText(/Brand X sets up your sending address/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('acct_1')
  })

  it('lists what stops the event, one line per blocker, even when two say the same thing', () => {
    const blockers = [{ code: 'no_date', message: 'Fix this.' }, { code: 'no_sessions', message: 'Fix this.' }]
    const checklist = hostSetupChecklist({ host: { ...host, charges_enabled: true }, events: [{ id: 'e1', name: 'Run', status: 'draft' }], blockers })
    render(<HostSetupChecklist checklist={checklist} />)
    expect(screen.getAllByText('Fix this.')).toHaveLength(2)
  })

  it('renders nothing once the list is done, and nothing for no list', () => {
    const done = hostSetupChecklist({ host: { ...host, charges_enabled: true }, events: [{ id: 'e1', status: 'published' }] })
    const { container } = render(<HostSetupChecklist checklist={done} />)
    expect(container.innerHTML).toBe('')
    cleanup()
    expect(render(<HostSetupChecklist checklist={null} />).container.innerHTML).toBe('')
  })

  it('a Revolut host’s list has no payments button', () => {
    render(<HostSetupChecklist checklist={hostSetupChecklist({ host: { id: 'h1', payment_provider: 'revolut' }, events: [] })} />)
    expect(screen.queryByRole('button')).toBeNull()
    expect(document.body.textContent).not.toMatch(/stripe|payments/i)
  })
})
