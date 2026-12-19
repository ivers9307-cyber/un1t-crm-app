// @vitest-environment jsdom
// EVENT-MOVE.5 — the checkout labels a move_gap payment "Price difference"
// and shows no roster; an entry payment keeps its team lines.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react'

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('@stripe/stripe-js', () => ({ loadStripe: vi.fn(() => new Promise(() => {})) }))
vi.mock('@/lib/revolut-embed', () => ({
  loadRevolutSdk: vi.fn(() => new Promise(() => {})),
  revolutMode: () => 'sandbox',
  revolutPublicKey: () => 'pk_test',
}))

const { default: RaceCheckoutPage, backPathFromHash, endState } = await import('./RaceCheckoutPage.jsx')
const { loadRevolutSdk } = await import('@/lib/revolut-embed')

const BASE = { id: 'gp1', status: 'pending', amount_cents: 1000, booking_fee_cents: 0, currency: 'EUR', provider: 'revolut',
  checkout: { token: 'tok', url: null, connected_account_id: null },
  race: { id: 'e2', name: 'Hatch Oct 25', slug: 'hatch-oct25-1100' },
  registration: { id: 'r1', status: 'confirmed', team_name: 'The Crushers', team_size: 2 } }
const serve = (data) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })))

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('RaceCheckoutPage — price difference', () => {
  it('a move_gap payment says "Price difference" and lists no team or headcount', async () => {
    serve({ ...BASE, kind: 'move_gap' })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await screen.findByText('Hatch Oct 25')
    expect(screen.getByText('Price difference')).toBeTruthy()
    expect(screen.queryByText(/The Crushers/)).toBeNull()
    expect(screen.queryByText(/2 people/)).toBeNull()
    expect(screen.getByText('€10.00')).toBeTruthy()
  })
  it('an entry payment keeps its team and headcount, and no "Price difference"', async () => {
    serve({ ...BASE, kind: 'entry', amount_cents: 6400 })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('Hatch Oct 25')
    expect(screen.getByText('The Crushers')).toBeTruthy()
    expect(screen.getByText('2 people')).toBeTruthy()
    expect(screen.queryByText('Price difference')).toBeNull()
  })
})

describe('RaceCheckoutPage — a difference link that cannot be paid', () => {
  it('an expired link says so and mounts no payment widget', async () => {
    serve({ ...BASE, kind: 'move_gap', status: 'abandoned', expired: true, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await screen.findByText('This payment link has expired. Ask the event team for a new one.')
    expect(loadRevolutSdk).not.toHaveBeenCalled()
    expect(screen.queryByText(/Secure payment by/)).toBeNull()
  })
  it('a difference settled by hand says there is nothing to pay and mounts nothing, even while the row is pending', async () => {
    serve({ ...BASE, kind: 'move_gap', status: 'pending', expired: false, settled: true, settled_how: 'waived' })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await screen.findByText('This difference is already settled, nothing to pay.')
    expect(loadRevolutSdk).not.toHaveBeenCalled()
  })
  it('a live difference link mounts the widget', async () => {
    serve({ ...BASE, kind: 'move_gap', status: 'pending', expired: false, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await screen.findByText('Price difference')
    await vi.waitFor(() => expect(loadRevolutSdk).toHaveBeenCalled())
  })
})

// EVENT-MOVE.6 — a customer's own date change goes back to their entry page:
// the pay link carries #back=<entry token>, read only in the token's shape.
describe('RaceCheckoutPage — #back (customer date change)', () => {
  const TOKEN = 'PAYLOAD.SIG'
  const RETURN = `/event/entry/${TOKEN}`
  const withHash = (hash) => { window.location.hash = hash }
  afterEach(() => { window.location.hash = '' })
  const mountRevolut = () => {
    const box = { opts: null }
    loadRevolutSdk.mockResolvedValueOnce({ embeddedCheckout: (o) => { box.opts = o; return { destroy() {} } } })
    return box
  }

  it('backPathFromHash accepts only the token shape', () => {
    expect(backPathFromHash('#back=PAYLOAD.SIG')).toBe(RETURN)
    expect(backPathFromHash('#x=1&back=a_b-c.d_e-f')).toBe('/event/entry/a_b-c.d_e-f')
    for (const bad of ['', '#back=', '#back=javascript:alert(1)', '#back=//evil.example/x.y', '#back=a.b.c', '#back=../x.y', '#back=%E0%A4%A', '#other=a.b']) {
      expect(backPathFromHash(bad), bad).toBeNull()
    }
  })
  it('an already-paid change goes straight back to the entry page', async () => {
    withHash(`#back=${TOKEN}`)
    serve({ ...BASE, kind: 'move_gap', status: 'completed' })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith(RETURN))
  })
  it('a successful payment goes to the entry page, not the confirmed page', async () => {
    withHash(`#back=${TOKEN}`)
    const box = mountRevolut()
    serve({ ...BASE, kind: 'move_gap', status: 'pending', expired: false, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await vi.waitFor(() => expect(box.opts).toBeTruthy())
    box.opts.onSuccess()
    expect(router.push).toHaveBeenCalledWith(RETURN)
  })
  it('a malformed #back is ignored: the confirmed page stands (no open redirect)', async () => {
    withHash('#back=https://evil.example/phish')
    const box = mountRevolut()
    serve({ ...BASE, kind: 'move_gap', status: 'pending', expired: false, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await vi.waitFor(() => expect(box.opts).toBeTruthy())
    box.opts.onSuccess()
    expect(router.push).toHaveBeenCalledWith('/event/hatch-oct25-1100/confirmed?registration=r1')
  })
  it('an entry payment ignores #back', async () => {
    withHash(`#back=${TOKEN}`)
    serve({ ...BASE, kind: 'entry', status: 'completed' })
    render(<RaceCheckoutPage paymentId="p1" />)
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('/event/hatch-oct25-1100/confirmed?registration=r1'))
  })
  it('an expired date-change link sends the customer back to their entry to choose again', async () => {
    withHash(`#back=${TOKEN}`)
    serve({ ...BASE, kind: 'move_gap', status: 'abandoned', expired: true, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await screen.findByText('This payment link has expired. Go back to your entry to choose your date again.')
    expect(screen.getByRole('link', { name: 'Back to your entry' }).getAttribute('href')).toBe(RETURN)
    expect(loadRevolutSdk).not.toHaveBeenCalled()
  })
  it('without #back the confirmed page stands (staff difference links)', async () => {
    const box = mountRevolut()
    serve({ ...BASE, kind: 'move_gap', status: 'pending', expired: false, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await vi.waitFor(() => expect(box.opts).toBeTruthy())
    box.opts.onSuccess()
    expect(router.push).toHaveBeenCalledWith('/event/hatch-oct25-1100/confirmed?registration=r1')
  })
})

// The payment page never dead-ends: every status but `pending` says what
// happened and where to go, and an error from the embedded checkout is a
// plain sentence, never the provider's own message.
describe('RaceCheckoutPage — end states of an entry payment', () => {
  const ENTRY = { ...BASE, kind: 'entry', registration: { ...BASE.registration, status: 'pending_payment' } }
  const EVENT = '/event/hatch-oct25-1100'
  const CONFIRMED = '/event/hatch-oct25-1100/confirmed?registration=r1'
  const noWidget = () => {
    expect(loadRevolutSdk).not.toHaveBeenCalled()
    expect(screen.queryByText(/Secure payment by/)).toBeNull()
  }

  it('completed: "This is paid", with a link to the entry\'s confirmation (and the redirect still fires)', async () => {
    serve({ ...ENTRY, status: 'completed', registration: { ...ENTRY.registration, status: 'confirmed' } })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('This is paid')
    expect(screen.getByRole('link', { name: 'View your confirmation' }).getAttribute('href')).toBe(CONFIRMED)
    expect(router.replace).toHaveBeenCalledWith(CONFIRMED)
    noWidget()
  })

  it.each(['revolut', 'stripe_connect'])('failed on %s: the checkout is closed, register again on the event page', async (provider) => {
    serve({ ...ENTRY, provider, status: 'failed' })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('Payment did not go through')
    expect(screen.getByText(/this checkout is now closed, so your place is not booked/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Register again' }).getAttribute('href')).toBe(EVENT)
    noWidget()
  })

  it.each(['revolut', 'stripe_connect'])('abandoned on %s: the checkout expired, register again on the event page', async (provider) => {
    serve({ ...ENTRY, provider, status: 'abandoned' })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('Checkout expired')
    expect(screen.getByText(/expired before it was paid, so your place is not booked/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Register again' }).getAttribute('href')).toBe(EVENT)
    noWidget()
  })

  it.each(['failed', 'abandoned'])('a %s checkout whose entry is confirmed anyway never says "register again"', async (status) => {
    serve({ ...ENTRY, status, registration: { ...ENTRY.registration, status: 'confirmed' } })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('This checkout is closed')
    expect(screen.getByText(/your entry stands/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Register again' })).toBeNull()
    expect(screen.getByRole('link', { name: 'View your confirmation' }).getAttribute('href')).toBe(CONFIRMED)
  })

  it('refunded: says so, with the event page', async () => {
    serve({ ...ENTRY, status: 'refunded' })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('Payment refunded')
    expect(screen.getByRole('link', { name: 'Back to the event page' }).getAttribute('href')).toBe(EVENT)
    expect(router.replace).not.toHaveBeenCalled()
    noWidget()
  })

  it('a status the page does not know is closed, never an empty panel', async () => {
    serve({ ...ENTRY, status: 'something_new' })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('There is nothing to pay here.')
    noWidget()
  })

  it('endState: pending is null, and a failed or expired price difference keeps its own messages', () => {
    expect(endState({ ...ENTRY, status: 'pending' }, null)).toBeNull()
    expect(endState({ ...BASE, kind: 'move_gap', status: 'abandoned' }, null)).toBeNull()
    expect(endState({ ...BASE, kind: 'move_gap', status: 'failed' }, '/event/entry/a.b')).toBeNull()
    expect(endState({ ...BASE, kind: 'move_gap', status: 'completed' }, '/event/entry/a.b')).toEqual(expect.objectContaining({ key: 'paid', href: '/event/entry/a.b', action: 'Back to your entry' }))
    expect(endState({ ...BASE, kind: 'move_gap', status: 'refunded' }, null)).toEqual(expect.objectContaining({ key: 'refunded', href: EVENT }))
    // No slug, no link: the words still stand.
    expect(endState({ ...ENTRY, status: 'abandoned', race: { name: 'X' } }, null)).toEqual(expect.objectContaining({ key: 'expired', href: null, action: null }))
  })
})

describe('RaceCheckoutPage — errors are plain sentences', () => {
  const RAW = 'card_declined: do_not_honor (req_abc123)'
  it('a declined attempt keeps the Revolut checkout mounted under a plain sentence, with a reload', async () => {
    const box = { opts: null }
    loadRevolutSdk.mockResolvedValueOnce({ embeddedCheckout: (o) => { box.opts = o; return { destroy() {} } } })
    serve({ ...BASE, kind: 'entry' })
    render(<RaceCheckoutPage paymentId="p1" />)
    await vi.waitFor(() => expect(box.opts).toBeTruthy())
    act(() => { box.opts.onError({ error: { message: RAW } }) })
    expect((await screen.findByRole('alert')).textContent).toBe('That payment did not go through. Check your details and try again, or reload the checkout.')
    expect(document.body.textContent).not.toContain('card_declined')
    expect(screen.getByRole('button', { name: 'Reload checkout' }).getAttribute('type')).toBe('button')
    expect(screen.getByText(/Secure payment by Revolut/)).toBeTruthy()
  })

  it('a payment form that cannot load says so plainly, never the loader\'s message or a setting\'s name', async () => {
    loadRevolutSdk.mockRejectedValueOnce(new Error('Failed to load script https://merchant.example.test/embed.js'))
    serve({ ...BASE, kind: 'entry' })
    render(<RaceCheckoutPage paymentId="p1" />)
    expect((await screen.findByRole('alert')).textContent).toBe('We could not load the payment form. Reload the checkout to try again.')
    expect(document.body.textContent).not.toMatch(/Failed to load script|NEXT_PUBLIC/)
  })

  it('a Stripe payment with no session to mount says the same plain sentence', async () => {
    serve({ ...BASE, kind: 'entry', provider: 'stripe_connect', checkout: { token: null, url: null, connected_account_id: 'acct_x' } })
    render(<RaceCheckoutPage paymentId="p1" />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('We could not load the payment form. Reload the checkout to try again.')
    expect(document.body.textContent).not.toMatch(/NEXT_PUBLIC|session is missing/)
  })

  it('a payment that does not exist says where to go, with nothing to retry', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ success: false, error: 'Payment not found' }) })))
    render(<RaceCheckoutPage paymentId="nope" />)
    await screen.findByText('We could not find this payment. Check the link, or go back to the event page to register.')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('a dropped connection is a plain sentence with "Try again", which loads the payment', async () => {
    let fail = true
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (fail) throw new TypeError('Failed to fetch')
      return { ok: true, status: 200, json: async () => ({ success: true, data: { ...BASE, kind: 'entry', status: 'abandoned', registration: { ...BASE.registration, status: 'pending_payment' } } }) }
    }))
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('We could not load this payment. Wait a moment and try again.')
    expect(document.body.textContent).not.toContain('Failed to fetch')
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Checkout expired')
  })

  it('a refusal that is not "not found" (a rate limit) can be retried', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, json: async () => ({ success: false, error: 'Too many requests' }) })))
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('We could not load this payment. Wait a moment and try again.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

// Review follow-ups: an old pay link claims nothing it cannot know, and a
// pending payment whose entry is gone or lapsed is never payable.
describe('RaceCheckoutPage — a checkout whose entry has moved on', () => {
  const ENTRY = { ...BASE, kind: 'entry', registration: { ...BASE.registration, status: 'pending_payment' } }
  const EVENT = '/event/hatch-oct25-1100'
  const neutral = () => {
    expect(screen.getByText('This checkout is closed')).toBeTruthy()
    expect(screen.getByText('There is nothing to pay here.')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/not booked|Register again/)
    expect(screen.getByRole('link', { name: 'Back to the event page' }).getAttribute('href')).toBe(EVENT)
    expect(loadRevolutSdk).not.toHaveBeenCalled()
    expect(screen.queryByText(/Secure payment by/)).toBeNull()
  }
  it.each(['failed', 'abandoned'])('a %s link whose entry was cleared says only that it is closed', async (status) => {
    serve({ ...ENTRY, status, registration: null })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('This checkout is closed')
    neutral()
  })
  it('a failed link whose entry was cancelled says only that it is closed', async () => {
    serve({ ...ENTRY, status: 'failed', registration: { ...ENTRY.registration, status: 'cancelled' } })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('This checkout is closed')
    neutral()
  })
  it('a placed entry stands, like a confirmed one', async () => {
    serve({ ...ENTRY, status: 'abandoned', registration: { ...ENTRY.registration, status: 'placed' } })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText(/your entry stands/)
    expect(screen.queryByRole('link', { name: 'Register again' })).toBeNull()
  })
  it('a PENDING payment whose entry is gone mounts no checkout', async () => {
    serve({ ...ENTRY, status: 'pending', registration: null })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('This checkout is closed')
    neutral()
  })
  it('a PENDING payment whose entry has lapsed mounts no checkout and offers "Register again"', async () => {
    serve({ ...ENTRY, status: 'pending', entry_lapsed: true })
    render(<RaceCheckoutPage paymentId="p1" />)
    await screen.findByText('Checkout expired')
    expect(screen.getByRole('link', { name: 'Register again' }).getAttribute('href')).toBe(EVENT)
    expect(loadRevolutSdk).not.toHaveBeenCalled()
    expect(screen.queryByText(/Secure payment by/)).toBeNull()
  })
  it('a pending price difference is untouched by either rule', async () => {
    serve({ ...BASE, kind: 'move_gap', status: 'pending', registration: null, entry_lapsed: false, expired: false, settled: false })
    render(<RaceCheckoutPage paymentId="gp1" />)
    await screen.findByText('Price difference')
    await vi.waitFor(() => expect(loadRevolutSdk).toHaveBeenCalled())
  })
})
