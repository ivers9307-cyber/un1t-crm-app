// @vitest-environment jsdom
// HIREFEE.1 — the host's venue hire fee rows: Pay now only on an outstanding
// fee, the payment confirmed with the server, and the 409 cases worded plainly.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

const confirmPayment = vi.fn()
const confirmCardPayment = vi.fn()
const elementsGroup = { create: vi.fn(() => ({ mount: vi.fn(), destroy: vi.fn() })), submit: vi.fn(), update: vi.fn() }
const stripe = { elements: vi.fn(() => elementsGroup), confirmPayment, confirmCardPayment }
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(async () => stripe) }))

const { default: HostHireFeeList } = await import('./HostHireFeeList.jsx')

const fee = (id, status, state_label, extra = {}) => ({
  id, event_id: `e-${id}`, event_name: `Event ${id}`, race_date: '2026-12-12', amount_cents: 15000, status, charge_due_at: null, charged_at: null, state_label, ...extra,
})
const FEES = [fee('f1', 'pending', 'Due Thu 10 Dec'), fee('f2', 'charged', 'Paid 26 Nov'), fee('f3', 'outstanding', 'Could not be taken')]
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })

let routes
beforeEach(() => {
  refresh.mockReset(); confirmPayment.mockReset(); confirmCardPayment.mockReset()
  stripe.elements.mockClear(); elementsGroup.update.mockReset()
  elementsGroup.submit.mockReset(); elementsGroup.submit.mockResolvedValue({})
  routes = {
    '/api/host/billing/fees/f3/pay': () => answer({ success: true, data: { clientSecret: 'pi_secret' } }),
    '/api/host/billing/fees/f3/pay/confirm': () => answer({ success: true, data: { status: 'charged' } }),
  }
  vi.stubGlobal('fetch', vi.fn(async (url) => (routes[url] ? routes[url]() : answer({ success: false }, 404))))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const mount = (props = {}) => render(<HostHireFeeList fees={FEES} currency="EUR" viewOnly={false} publishableKeyPresent {...props} />)
const startPay = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
  const btn = await screen.findByRole('button', { name: /^Pay €150\.00$/ })
  await waitFor(() => expect(btn.disabled).toBe(false))
  return btn
}

describe('HostHireFeeList', () => {
  it('lists each fee with its event, amount and the API state label', () => {
    mount()
    expect(screen.getByText('Event f1')).toBeTruthy()
    expect(screen.getByText('Due Thu 10 Dec')).toBeTruthy()
    expect(screen.getByText('Paid 26 Nov')).toBeTruthy()
    expect(screen.getByText('Could not be taken')).toBeTruthy()
    expect(screen.getAllByText('€150.00').length).toBe(3)
  })

  it('shows Pay now only on the outstanding row', () => {
    mount()
    expect(screen.getAllByRole('button', { name: 'Pay now' }).length).toBe(1)
  })

  it('says there are no fees yet when the list is empty', () => {
    mount({ fees: [] })
    expect(screen.getByText('No venue hire fees yet.')).toBeTruthy()
  })

  it('pays: confirmPayment then the confirm route with the PaymentIntent id, then refreshes', async () => {
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_1' } })
    mount()
    fireEvent.click(await startPay())
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmPayment).toHaveBeenCalledWith(expect.objectContaining({ elements: elementsGroup, clientSecret: 'pi_secret', redirect: 'if_required' }))
    expect(elementsGroup.submit).toHaveBeenCalled()
    const start = fetch.mock.calls.find(([u]) => u.endsWith('/pay'))
    expect(JSON.parse(start[1].body)).toEqual({ save_card: false })
    const call = fetch.mock.calls.find(([u]) => u.endsWith('/pay/confirm'))
    expect(JSON.parse(call[1].body)).toEqual({ payment_intent_id: 'pi_1' })
  })

  it('opens the card form in deferred mode for the fee amount, card only, before any intent exists', async () => {
    mount()
    await startPay()
    expect(stripe.elements).toHaveBeenCalledWith(expect.objectContaining({ mode: 'payment', amount: 15000, currency: 'eur', paymentMethodTypes: ['card'] }))
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refreshes without confirming anything at Stripe when the fee is already paid', async () => {
    routes['/api/host/billing/fees/f3/pay'] = () => answer({ success: true, data: { already_paid: true } })
    mount()
    fireEvent.click(await startPay())
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmPayment).not.toHaveBeenCalled()
  })

  it('a 409 on pay says a payment is already in progress', async () => {
    routes['/api/host/billing/fees/f3/pay'] = () => answer({ success: false, code: 'payment_in_progress' }, 409)
    mount()
    fireEvent.click(await startPay())
    await screen.findByText('A payment for this fee is already in progress. Refresh in a minute.')
    expect(confirmPayment).not.toHaveBeenCalled()
  })

  it('a 409 on confirm says the payment was received and does not invite paying again', async () => {
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_1' } })
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: false, code: 'needs_review' }, 409)
    mount()
    fireEvent.click(await startPay())
    await screen.findByText('Payment received. It can take a few minutes to show as paid.')
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull()
  })

  it('a card error is shown and the confirm route is not called', async () => {
    confirmPayment.mockResolvedValue({ error: { message: 'Your card was declined.' } })
    mount()
    fireEvent.click(await startPay())
    await screen.findByText('Your card was declined.')
    expect(fetch.mock.calls.some(([u]) => u.endsWith('/pay/confirm'))).toBe(false)
  })

  it('under view-as, Pay now is disabled and calls nothing', () => {
    mount({ viewOnly: true })
    const btn = screen.getByRole('button', { name: 'Pay now' })
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows a plain not-set-up line instead of Pay now when the key is missing', () => {
    mount({ publishableKeyPresent: false })
    expect(screen.queryByRole('button', { name: 'Pay now' })).toBeNull()
    expect(screen.getByText('Card payments are not set up yet')).toBeTruthy()
  })

  it('a not_paid 409 says it has not gone through, keeps the form open, and a retry only re-posts', async () => {
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_1' } })
    let n = 0
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => (++n === 1
      ? answer({ success: false, code: 'not_paid' }, 409)
      : answer({ success: true, data: { status: 'charged' } }))
    mount()
    fireEvent.click(await startPay())
    await screen.findByText('That payment has not gone through yet. Try again in a moment.')
    expect(screen.queryByText(/Payment received/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Pay €150\.00$/ }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmPayment).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls.filter(([u]) => u.endsWith('/pay')).length).toBe(1)
  })

  it('an unknown 409 code is treated as not paid', async () => {
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_1' } })
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: false, code: 'something_new' }, 409)
    mount()
    fireEvent.click(await startPay())
    await screen.findByText('That payment has not gone through yet. Try again in a moment.')
  })

  it('a failed confirm POST after Stripe succeeded: retry re-posts without confirming again', async () => {
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_1' } })
    let n = 0
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => (++n === 1
      ? answer({ success: false, error: 'boom' }, 500)
      : answer({ success: true, data: { status: 'charged' } }))
    mount()
    fireEvent.click(await startPay())
    await screen.findByText('boom')
    fireEvent.click(screen.getByRole('button', { name: /^Pay €150\.00$/ }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmPayment).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls.filter(([u]) => u.endsWith('/pay/confirm')).length).toBe(2)
  })

  it('explains the pay form pays this fee only', async () => {
    mount()
    await startPay()
    expect(screen.getByText('This pays this fee only.')).toBeTruthy()
  })

  it('closes the pay form when the refreshed list no longer has the fee outstanding', async () => {
    const { rerender } = mount()
    await startPay()
    rerender(<HostHireFeeList fees={[FEES[0], FEES[1], { ...FEES[2], status: 'charged', state_label: 'Paid 3 Dec' }]} currency="EUR" viewOnly={false} publishableKeyPresent />)
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Pay €150\.00$/ })).toBeNull())
  })

  it('after fee A confirmed at Stripe but its POST failed, Pay now on fee B runs B\'s own full flow', async () => {
    const two = [fee('f3', 'outstanding', 'Could not be taken'), fee('f4', 'outstanding', 'Could not be taken')]
    confirmPayment.mockResolvedValueOnce({ paymentIntent: { id: 'pi_A' } }).mockResolvedValueOnce({ paymentIntent: { id: 'pi_B' } })
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: false, error: 'boom' }, 500)
    routes['/api/host/billing/fees/f4/pay'] = () => answer({ success: true, data: { clientSecret: 'pi_secret_b' } })
    routes['/api/host/billing/fees/f4/pay/confirm'] = () => answer({ success: true, data: { status: 'charged' } })
    mount({ fees: two })
    fireEvent.click(screen.getAllByRole('button', { name: 'Pay now' })[0])
    const payA = await screen.findByRole('button', { name: /^Pay €150\.00$/ })
    await waitFor(() => expect(payA.disabled).toBe(false))
    fireEvent.click(payA)
    await screen.findByText('boom')
    fireEvent.click(screen.getAllByRole('button', { name: 'Pay now' })[0])
    const payB = await screen.findByRole('button', { name: /^Pay €150\.00$/ })
    await waitFor(() => expect(payB.disabled).toBe(false))
    fireEvent.click(payB)
    await waitFor(() => expect(refresh).toHaveBeenCalled())
    expect(confirmPayment).toHaveBeenCalledTimes(2)
    const call = fetch.mock.calls.find(([u]) => u === '/api/host/billing/fees/f4/pay/confirm')
    expect(JSON.parse(call[1].body)).toEqual({ payment_intent_id: 'pi_B' })
  })

  it('a success notice is announced as status, not alert', async () => {
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_1' } })
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: false, code: 'needs_review' }, 409)
    mount()
    fireEvent.click(await startPay())
    expect((await screen.findByText('Payment received. It can take a few minutes to show as paid.')).getAttribute('role')).toBe('status')
  })

  it('fee A paid at Stripe (needs_review) stays marked received with no Pay now when Pay now starts on fee B', async () => {
    const two = [fee('f3', 'outstanding', 'Could not be taken'), fee('f4', 'outstanding', 'Could not be taken')]
    confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_A' } })
    routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: false, code: 'needs_review' }, 409)
    routes['/api/host/billing/fees/f4/pay'] = () => answer({ success: true, data: { clientSecret: 'pi_secret_b' } })
    mount({ fees: two })
    fireEvent.click(screen.getAllByRole('button', { name: 'Pay now' })[0])
    const payA = await screen.findByRole('button', { name: /^Pay €150\.00$/ })
    await waitFor(() => expect(payA.disabled).toBe(false))
    fireEvent.click(payA)
    await screen.findByText('Payment received. It can take a few minutes to show as paid.')
    fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
    await screen.findByRole('button', { name: /^Pay €150\.00$/ })
    expect(screen.getByText('Payment received. It can take a few minutes to show as paid.')).toBeTruthy()
    expect(screen.queryAllByRole('button', { name: 'Pay now' }).length).toBe(0)
  })

  // ── HIREFEE.2: the saved card, and keeping a new one ────────────────────
  describe('with a saved card', () => {
    const SAVED = { brand: 'visa', last4: '4242' }
    const mountSaved = (props = {}) => mount({ savedCard: SAVED, orgName: 'Studio Group', feeCents: 15000, ...props })
    const SAVED_BTN = 'Pay €150.00 with Visa •••• 4242'
    beforeEach(() => {
      routes['/api/host/billing/fees/f3/pay'] = () => answer({ success: true, data: { clientSecret: 'pi_saved_secret' } })
    })

    it('Pay now offers the saved card first and a different card second, with no card form yet', async () => {
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      expect(await screen.findByRole('button', { name: SAVED_BTN })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Use a different card' })).toBeTruthy()
      expect(stripe.elements).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    })

    it('pays with the saved card: asks the server, confirms the intent (its card already attached; 3-D Secure on the page), then the confirm route', async () => {
      confirmCardPayment.mockResolvedValue({ paymentIntent: { id: 'pi_s' } })
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: SAVED_BTN }))
      await waitFor(() => expect(refresh).toHaveBeenCalled())
      const start = fetch.mock.calls.find(([u]) => u.endsWith('/pay'))
      expect(JSON.parse(start[1].body)).toEqual({ use_saved_card: true })
      expect(confirmCardPayment).toHaveBeenCalledWith('pi_saved_secret')
      expect(confirmCardPayment.mock.calls[0]).toHaveLength(1)
      const call = fetch.mock.calls.find(([u]) => u.endsWith('/pay/confirm'))
      expect(JSON.parse(call[1].body)).toEqual({ payment_intent_id: 'pi_s' })
      expect(confirmPayment).not.toHaveBeenCalled()
    })

    it('a declined saved card is shown, the confirm route is not called, and a different card is still offered', async () => {
      confirmCardPayment.mockResolvedValue({ error: { message: 'Your card was declined.' } })
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: SAVED_BTN }))
      await screen.findByText('Your card was declined.')
      expect(fetch.mock.calls.some(([u]) => u.endsWith('/pay/confirm'))).toBe(false)
      expect(screen.getByRole('button', { name: 'Use a different card' })).toBeTruthy()
    })

    it('no_saved_card from the server asks for a different card', async () => {
      routes['/api/host/billing/fees/f3/pay'] = () => answer({ success: false, code: 'no_saved_card' }, 409)
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: SAVED_BTN }))
      await screen.findByText('Your saved card could not be used. Use a different card.')
      expect(confirmCardPayment).not.toHaveBeenCalled()
    })

    it('another 409 says a payment is already in progress', async () => {
      routes['/api/host/billing/fees/f3/pay'] = () => answer({ success: false, code: 'payment_processing' }, 409)
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: SAVED_BTN }))
      await screen.findByText('A payment for this fee is already in progress. Refresh in a minute.')
    })

    it('already paid: refreshes, nothing confirmed at Stripe', async () => {
      routes['/api/host/billing/fees/f3/pay'] = () => answer({ success: true, data: { already_paid: true } })
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: SAVED_BTN }))
      await waitFor(() => expect(refresh).toHaveBeenCalled())
      expect(confirmCardPayment).not.toHaveBeenCalled()
    })

    it('a failed confirm POST after the saved card was confirmed: a retry only re-posts', async () => {
      confirmCardPayment.mockResolvedValue({ paymentIntent: { id: 'pi_s' } })
      let n = 0
      routes['/api/host/billing/fees/f3/pay/confirm'] = () => (++n === 1
        ? answer({ success: false, error: 'boom' }, 500)
        : answer({ success: true, data: { status: 'charged' } }))
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: SAVED_BTN }))
      await screen.findByText('boom')
      fireEvent.click(screen.getByRole('button', { name: SAVED_BTN }))
      await waitFor(() => expect(refresh).toHaveBeenCalled())
      expect(confirmCardPayment).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls.filter(([u]) => u.endsWith('/pay')).length).toBe(1)
    })

    it('under view-as, Pay now is disabled and calls nothing', () => {
      mountSaved({ viewOnly: true })
      const btn = screen.getByRole('button', { name: 'Pay now' })
      expect(btn.disabled).toBe(true)
      fireEvent.click(btn)
      expect(fetch).not.toHaveBeenCalled()
    })

    it('Use a different card opens the card form with the save box unticked', async () => {
      mountSaved()
      fireEvent.click(screen.getByRole('button', { name: 'Pay now' }))
      fireEvent.click(await screen.findByRole('button', { name: 'Use a different card' }))
      const box = await screen.findByRole('checkbox', { name: /Save this card for future venue hire fees/ })
      expect(box.checked).toBe(false)
      expect(screen.queryByRole('button', { name: SAVED_BTN })).toBeNull()
    })
  })

  describe('keeping a new card', () => {
    const mountKeep = () => mount({ orgName: 'Studio Group', feeCents: 15000 })

    it('shows the save box unticked, with the standing consent wording beside it', async () => {
      mountKeep()
      await startPay()
      const box = screen.getByRole('checkbox', { name: /Save this card for future venue hire fees/ })
      expect(box.checked).toBe(false)
      expect(screen.getByText('I authorise Studio Group to charge this card the venue hire fee, currently €150.00, two days before each event I host at its studios.')).toBeTruthy()
    })

    it('ticking it tells Stripe the card is to be kept and the server to make the intent keep it', async () => {
      confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_k' } })
      routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: true, data: { status: 'charged', card_saved: true } })
      mountKeep()
      const pay = await startPay()
      const box = screen.getByRole('checkbox', { name: /Save this card/ })
      fireEvent.click(box)
      expect(elementsGroup.update).toHaveBeenLastCalledWith({ setupFutureUsage: 'off_session' })
      fireEvent.click(pay)
      await waitFor(() => expect(refresh).toHaveBeenCalled())
      const start = fetch.mock.calls.find(([u]) => u.endsWith('/pay'))
      expect(JSON.parse(start[1].body)).toEqual({ save_card: true })
    })

    it('unticking it again clears the request', async () => {
      mountKeep()
      await startPay()
      const box = screen.getByRole('checkbox', { name: /Save this card/ })
      fireEvent.click(box)
      fireEvent.click(box)
      expect(elementsGroup.update).toHaveBeenLastCalledWith({ setupFutureUsage: null })
    })

    it('paid but the card could not be saved: says so, and never invites paying again', async () => {
      confirmPayment.mockResolvedValue({ paymentIntent: { id: 'pi_k' } })
      routes['/api/host/billing/fees/f3/pay/confirm'] = () => answer({ success: true, data: { status: 'charged', card_saved: false } })
      mountKeep()
      const pay = await startPay()
      fireEvent.click(screen.getByRole('checkbox', { name: /Save this card/ }))
      fireEvent.click(pay)
      await screen.findByText('Payment received. The card could not be saved, so add it under Card on file.')
      expect(refresh).toHaveBeenCalled()
      expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull()
    })

    it('a card form error stops before the server is asked', async () => {
      elementsGroup.submit.mockResolvedValue({ error: { message: 'Your card number is incomplete.' } })
      mountKeep()
      fireEvent.click(await startPay())
      await screen.findByText('Your card number is incomplete.')
      expect(fetch).not.toHaveBeenCalled()
    })
  })
})
