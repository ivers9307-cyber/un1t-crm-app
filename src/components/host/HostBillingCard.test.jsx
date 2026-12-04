// @vitest-environment jsdom
// HIREFEE.1 — the host's saved card: consent gates Save, the card save posts
// the SetupIntent id with consent, and view-as never calls the write routes.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const confirmSetup = vi.fn()
const elementMount = vi.fn()
const stripe = { elements: vi.fn(() => ({ create: vi.fn(() => ({ mount: elementMount, destroy: vi.fn() })) })), confirmSetup }
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(async () => stripe) }))

const { default: HostBillingCard } = await import('./HostBillingCard.jsx')

const BILLING = { fee_cents: 15000, currency: 'EUR', card: null, consent_at: null, publishable_key_present: true }
const CARD = { brand: 'visa', last4: '4242', exp_month: 8, exp_year: 2028 }
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

let fetchMock
beforeEach(() => {
  refresh.mockReset(); confirmSetup.mockReset()
  fetchMock = vi.fn(async (url) => {
    if (url === '/api/host/billing/setup-intent') return answer({ success: true, data: { clientSecret: 'seti_secret' } })
    if (url === '/api/host/billing/card') return answer({ success: true, data: {} })
    return answer({ success: false }, 404)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const mount = (props = {}) => render(<HostBillingCard billing={BILLING} orgName="Studio Group" viewOnly={false} {...props} />)
const openForm = async () => {
  fireEvent.click(screen.getByRole('button', { name: /add a card/i }))
  await screen.findByLabelText(/I authorise/)
}

describe('HostBillingCard', () => {
  it('shows no card yet, then the saved card with brand, last four and expiry', () => {
    mount()
    expect(screen.getByText('No card on file')).toBeTruthy()
    cleanup()
    mount({ billing: { ...BILLING, card: CARD, consent_at: '2026-12-01T10:00:00Z' } })
    expect(screen.getByText(/Visa/)).toBeTruthy()
    expect(screen.getByText(/4242/)).toBeTruthy()
    expect(screen.getByText(/08\/28/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Replace card' })).toBeTruthy()
  })

  it('shows a plain not-set-up state and never loads Stripe when the key is missing', () => {
    mount({ billing: { ...BILLING, publishable_key_present: false } })
    expect(screen.getByText('Card payments are not set up yet')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /add a card/i })).toBeNull()
  })

  it('the consent box is unticked and Save stays disabled until it is ticked', async () => {
    mount()
    await openForm()
    const box = screen.getByLabelText(/I authorise/)
    expect(box.checked).toBe(false)
    expect(screen.getByText(/I authorise Studio Group to charge this card the venue hire fee, currently €150\.00, two days before each event I host at its studios\./)).toBeTruthy()
    const save = screen.getByRole('button', { name: 'Save card' })
    await waitFor(() => expect(save.disabled).toBe(true))
    fireEvent.click(box)
    await waitFor(() => expect(save.disabled).toBe(false))
  })

  it('a successful confirmSetup posts the SetupIntent id with consent, then refreshes', async () => {
    confirmSetup.mockResolvedValue({ setupIntent: { id: 'seti_1' } })
    mount()
    await openForm()
    fireEvent.click(screen.getByLabelText(/I authorise/))
    const save = screen.getByRole('button', { name: 'Save card' })
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmSetup).toHaveBeenCalledWith(expect.objectContaining({ redirect: 'if_required' }))
    const call = fetchMock.mock.calls.find(([u]) => u === '/api/host/billing/card')
    expect(JSON.parse(call[1].body)).toEqual({ setup_intent_id: 'seti_1', consent: true })
  })

  it('a Stripe error is shown and nothing is posted to the card route', async () => {
    confirmSetup.mockResolvedValue({ error: { message: 'Your card was declined.' } })
    mount()
    await openForm()
    fireEvent.click(screen.getByLabelText(/I authorise/))
    const save = screen.getByRole('button', { name: 'Save card' })
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)
    await screen.findByText('Your card was declined.')
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/host/billing/card')).toBe(false)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('under view-as the controls are disabled, the note shows, and no write route is called', () => {
    mount({ viewOnly: true })
    expect(screen.getByText('Viewing as host: billing is read-only')).toBeTruthy()
    const btn = screen.getByRole('button', { name: /add a card/i })
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a failed card POST after Stripe confirmed: retry re-posts without confirming again', async () => {
    confirmSetup.mockResolvedValue({ setupIntent: { id: 'seti_1' } })
    let n = 0
    fetchMock.mockImplementation(async (url) => {
      if (url === '/api/host/billing/setup-intent') return answer({ success: true, data: { clientSecret: 'seti_secret' } })
      if (url === '/api/host/billing/card') return ++n === 1 ? answer({ success: false, error: 'boom' }, 500) : answer({ success: true, data: {} })
      return answer({ success: false }, 404)
    })
    mount()
    await openForm()
    fireEvent.click(screen.getByLabelText(/I authorise/))
    const save = screen.getByRole('button', { name: 'Save card' })
    await waitFor(() => expect(save.disabled).toBe(false))
    fireEvent.click(save)
    await screen.findByText('boom')
    fireEvent.click(screen.getByRole('button', { name: 'Save card' }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmSetup).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls.filter(([u]) => u === '/api/host/billing/card').length).toBe(2)
  })

  it('omits the amount clause from the consent text when the fee is zero', async () => {
    mount({ billing: { ...BILLING, fee_cents: 0 } })
    await openForm()
    expect(screen.getByText('I authorise Studio Group to charge this card the venue hire fee two days before each event I host at its studios.')).toBeTruthy()
  })
})
