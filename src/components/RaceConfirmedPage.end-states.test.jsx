// @vitest-environment jsdom
//
// The confirmed page ends. "Almost there…" is only for an unpaid entry while
// the poll is still running; after it gives up, and for a cancelled, lapsed,
// placed or any other entry, the page says what is true and offers the way
// forward the flow really has.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import RaceConfirmedPage, { pageState } from './RaceConfirmedPage'

const P1 = '90000000-0000-4000-8000-000000000001'
const ENTRY = {
  id: 'reg-1', status: 'pending_payment', lapsed: false, lapsed_message: null, payment_id: P1,
  race: { id: 'ev-1', name: 'Hatch 10K', slug: 'gym-a-nov1-1000', kind: 'race', race_date: '2026-11-01', location_id: 'loc-a', where: 'Unit 4, Somewhere', locations: { name: 'Gym A', address: 'Unit 4, Somewhere' } },
  wave: { id: 'w1', start_time: '10:00:00', label: null },
  team: { id: 't1', name: 'Team A', size: 2, team_members: [{ id: 'm1', name: 'Pat', role: 'captain', is_member: false }] },
  calendar: null,
}
const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
// `answer(n)` is what the n-th read returns (a response, or a rejection).
function serve(answer) {
  const fetchMock = vi.fn(async () => answer(fetchMock.mock.calls.length))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
const page = () => render(<RaceConfirmedPage slug="gym-a-nov1-1000" registrationId="reg-1" />)
// Let the pending read settle, then move the fake clock, both inside act().
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0) })
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('pageState', () => {
  it('names each state', () => {
    expect(pageState({ status: 'confirmed' }, false)).toBe('confirmed')
    expect(pageState({ status: 'pending_payment' }, true)).toBe('finalising')
    expect(pageState({ status: 'pending_payment' }, false)).toBe('unconfirmed')
    expect(pageState({ status: 'pending_payment', lapsed: true }, true)).toBe('lapsed')
    expect(pageState({ status: 'cancelled' }, false)).toBe('cancelled')
    expect(pageState({ status: 'placed' }, false)).toBe('placed')
    expect(pageState({ status: 'no_show' }, false)).toBe('other')
  })
})

describe('RaceConfirmedPage — an unpaid entry', () => {
  it('says "Almost there…" while the poll runs, then confirms when the payment lands', async () => {
    vi.useFakeTimers()
    serve((n) => ok(n < 3 ? ENTRY : { ...ENTRY, status: 'confirmed', payment_id: null }))
    page()
    await settle()
    expect(screen.getByText('Almost there…')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Complete payment/ })).toBeNull()
    await advance(4000)
    expect(screen.getByText('You\'re in')).toBeTruthy()
    expect(screen.queryByText('Almost there…')).toBeNull()
  })

  it('after the poll gives up: payment not confirmed, a pay link to its checkout, and "Check again"', async () => {
    vi.useFakeTimers()
    const fetchMock = serve(() => ok(ENTRY))
    page()
    await settle()
    await advance(22_000)
    expect(screen.queryByText('Almost there…')).toBeNull()
    expect(screen.getByText('Payment not confirmed')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/have not had confirmation of your payment/)
    expect(screen.getByRole('link', { name: /Complete payment/ }).getAttribute('href')).toBe(`/event-pay/${P1}`)
    // The poll has stopped: no more reads until the customer asks.
    const reads = fetchMock.mock.calls.length
    await advance(10_000)
    expect(fetchMock.mock.calls.length).toBe(reads)
    // "Check again" reads again, and a payment that has landed confirms.
    fetchMock.mockImplementation(async () => ok({ ...ENTRY, status: 'confirmed', payment_id: null }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check again' })) })
    await settle()
    expect(fetchMock.mock.calls.length).toBe(reads + 1)
    expect(screen.getByText('You\'re in')).toBeTruthy()
  })

  it('with no open checkout to offer: "Check again" and the event page, no pay link', async () => {
    vi.useFakeTimers()
    serve(() => ok({ ...ENTRY, payment_id: null }))
    page()
    await settle()
    await advance(22_000)
    expect(screen.getByText('Payment not confirmed')).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Complete payment/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy()
    // Its checkout failed or expired inside the hold, or it is paid and still
    // settling: the sentence covers both, and registering again is offered.
    expect(screen.getByRole('status').textContent).toMatch(/If you have paid.*If your checkout expired or did not go through, register again/)
    expect(screen.getByRole('link', { name: /Register again/ }).getAttribute('href')).toBe('/event/gym-a-nov1-1000')
  })

  it('with an open checkout there is no "Register again"', async () => {
    vi.useFakeTimers()
    serve(() => ok(ENTRY))
    page()
    await settle()
    await advance(22_000)
    expect(screen.queryByRole('link', { name: /Register again/ })).toBeNull()
  })

  it('"Check again" is ONE read, not a fresh poll', async () => {
    vi.useFakeTimers()
    const fetchMock = serve(() => ok(ENTRY))
    page()
    await settle()
    await advance(22_000)
    const reads = fetchMock.mock.calls.length
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check again' })) })
    await settle()
    await advance(10_000)
    expect(fetchMock.mock.calls.length).toBe(reads + 1)
    expect(screen.getByText('Payment not confirmed')).toBeTruthy()
    expect(screen.queryByText('Almost there…')).toBeNull()
  })

  it.each([
    ['a 429', () => ({ ok: false, status: 429, json: async () => ({ success: false, error: 'Too many requests. Please try again shortly.' }) })],
    ['a dropped connection', () => { throw new TypeError('Failed to fetch') }],
  ])('%s on "Check again" says "Try again in a moment" and keeps the entry on screen', async (_n, bad) => {
    vi.useFakeTimers()
    const fetchMock = serve(() => ok(ENTRY))
    page()
    await settle()
    await advance(22_000)
    expect(screen.queryByText('We could not check just now. Try again in a moment.')).toBeNull()
    fetchMock.mockImplementation(async () => bad())
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Check again' })) })
    await settle()
    expect(screen.getByText('We could not check just now. Try again in a moment.')).toBeTruthy()
    expect(screen.getByText('Payment not confirmed')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Check again' }).disabled).toBe(false)
    expect(document.body.textContent).not.toMatch(/Failed to fetch|Too many requests/)
  })

  it('a connection that drops mid-poll keeps the entry on screen and stops at "not confirmed", never a raw error', async () => {
    vi.useFakeTimers()
    serve((n) => { if (n === 1) return ok(ENTRY); throw new TypeError('Failed to fetch') })
    page()
    await settle()
    await advance(2500)
    expect(screen.getByText('Payment not confirmed')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Failed to fetch')
  })
})

describe('RaceConfirmedPage — ended entries', () => {
  it('a lapsed entry says so in the operator\'s words, offers "Register again", and is not polled', async () => {
    vi.useFakeTimers()
    const fetchMock = serve(() => ok({ ...ENTRY, lapsed: true, lapsed_message: 'Your hold on Hatch 10K ended after 24 hours.', payment_id: null }))
    page()
    await settle()
    expect(screen.getByText('Entry lapsed')).toBeTruthy()
    expect(screen.getByText('Your hold on Hatch 10K ended after 24 hours.')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Register again/ }).getAttribute('href')).toBe('/event/gym-a-nov1-1000')
    expect(screen.queryByText('Almost there…')).toBeNull()
    expect(screen.queryByRole('link', { name: /Complete payment/ })).toBeNull()
    await advance(10_000)
    expect(fetchMock.mock.calls.length).toBe(1)
  })

  it('a lapsed entry with no operator sentence uses the default one', async () => {
    serve(() => ok({ ...ENTRY, lapsed: true, payment_id: null }))
    page()
    expect(await screen.findByText('This entry was not paid for in time, so its place was released.')).toBeTruthy()
  })

  it.each([
    ['cancelled', 'Entry cancelled', 'This entry has been cancelled.'],
    ['placed', 'Placed in a team', 'This entry has been placed in a team.'],
    ['no_show', 'Your entry', 'There is nothing to pay for this entry. Contact the event team if you have a question about it.'],
  ])('a %s entry says so, with no pass, no pay link and no "What\'s next"', async (status, title, body) => {
    serve(() => ok({ ...ENTRY, status, payment_id: null }))
    page()
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.getByText(body)).toBeTruthy()
    expect(screen.queryByText('Almost there…')).toBeNull()
    expect(screen.queryByText(/Finalising your payment/)).toBeNull()
    expect(screen.queryByText(/check-in code appears once payment is confirmed/i)).toBeNull()
    expect(screen.queryByText(/What's next/)).toBeNull()
    expect(screen.queryByRole('link', { name: /Complete payment/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull()
    expect(screen.getByRole('link', { name: /Back to Hatch 10K signup/ })).toBeTruthy()
  })
})

describe('RaceConfirmedPage — a first read that fails', () => {
  it('a dropped connection is a plain sentence with "Try again", which loads the entry', async () => {
    let fail = true
    serve(() => { if (fail) throw new TypeError('Failed to fetch'); return ok({ ...ENTRY, status: 'confirmed' }) })
    page()
    expect(await screen.findByText('We could not load your entry. Check your connection and try again.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Failed to fetch')
    fail = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('You\'re in')).toBeTruthy()
  })

  it('an entry that does not exist says so, with nothing to retry', async () => {
    serve(() => ({ ok: false, status: 404, json: async () => ({ success: false, error: 'Registration not found' }) }))
    page()
    expect(await screen.findByText('Registration not found')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })
})
