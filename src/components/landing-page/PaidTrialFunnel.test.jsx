// @vitest-environment jsdom
//
// TRIALSTUDIO.10 / CLASSFIRST.1 — the /trial card: choose a studio, pick a
// class, then the form; a refused Stillorgan buyer gets the message and the
// help button (which files the card); a Hatch Street buyer ticks un1t.online's
// terms and is sent to un1t.online's own checkout; a cancelled Hatch checkout
// comes back to the class step; an unsellable studio cannot be chosen; the
// chosen class rides the POST and the done screen names it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react'

vi.mock('@/lib/funnel-track', () => ({ trackFunnelStep: vi.fn() }))
vi.mock('@/lib/meta-pixel-lead', () => ({
  newLeadEventId: () => 'lead-id-123',
  pixelUserData: () => ({}),
  fireBrowserLead: vi.fn(),
  fireBrowserInitiateCheckout: vi.fn(),
  checkoutEventIdFor: (id) => `trialcheckout-${id}`,
}))
vi.mock('@/lib/meta-pixel-paths', () => ({ metaPixelIdsForPath: () => [], pageLocationIdFromDocument: () => null }))
vi.mock('@/lib/visit-origin', async (importOriginal) => ({ ...(await importOriginal()), readVisitOrigin: () => null }))
// TRIALLEAK.1 — the checkout is a stub that keeps the props it was mounted with.
const checkout = vi.hoisted(() => ({ props: null }))
vi.mock('@/components/landing-page/ClassFunnelCheckout', () => ({ default: (props) => { checkout.props = props; return <div data-testid="checkout" /> } }))

import PaidTrialFunnel from './PaidTrialFunnel'
import { fireBrowserLead, fireBrowserInitiateCheckout } from '@/lib/meta-pixel-lead'
import { trackFunnelStep } from '@/lib/funnel-track'
import { parseFunnelEvent } from '@/lib/funnel-events'

const STILLORGAN = {
  key: 'stillorgan', label: 'Stillorgan Village', sellable: true,
  block: { heading: 'The 14 Day Reset', ticks: ['Unlimited classes for 14 days'], cta_label: 'Start my 14 Day Reset', consent_label: 'Keep me posted.' },
  priceCents: 3900, currency: 'EUR', durationDays: 14, productName: 'The 14 Day Reset',
}
const HATCH = {
  key: 'hatch', label: 'Hatch Street', sellable: true,
  block: { heading: 'The UN1T Trial', ticks: [], cta_label: 'Start my trial', consent_label: 'Keep me posted.' },
  priceCents: 3900, currency: 'EUR', durationDays: 14, productName: 'The UN1T Trial',
}
const HATCH_TERMS = {
  required: true,
  label: "I accept Hatch Street's {terms} and {waiver}",
  terms_link_label: 'terms and conditions',
  waiver_link_label: 'liability waiver',
  required_message: 'Please tick to accept the terms and waiver.',
  terms_url: '/legal/un1t/hatch-street/terms',
  waiver_url: '/legal/un1t/hatch-street/waiver',
}
const CLASSES = [
  { event_id: 'a', name: 'S&C', starts_at: '2099-01-05T11:00:00.000Z', day: '2099-01-05', day_label: 'Mon, 5 Jan', time: '11:00' },
  { event_id: 'b', name: 'RALLY', starts_at: '2099-01-07T18:00:00.000Z', day: '2099-01-07', day_label: 'Wed, 7 Jan', time: '18:00' },
]

let posts
let answers
let pollState
let pollClass
let classList
let fetchMock
let pollData
// TRIALSTEPS.1 — what the card posts to the CRM's step endpoint, kept apart
// from the purchase POSTs, and any step the route's own validator would drop.
let steps
let stepsDropped
beforeEach(() => {
  steps = []
  stepsDropped = []
  pollData = {}
  checkout.props = null
  window.sessionStorage.clear()
  window.history.replaceState(null, '', '/trial')
  posts = []
  answers = {}
  pollState = 'pending'
  pollClass = null
  classList = { success: true, data: { classes: CLASSES, terms: { required: false }, campaign: { configured: true, timetable_unavailable: false } } }
  vi.mocked(fireBrowserLead).mockClear()
  vi.mocked(fireBrowserInitiateCheckout).mockClear()
  fetchMock = vi.fn(async (url, init) => {
    const u = String(url)
    if (u === '/api/public/funnel-event') {
      const body = JSON.parse(init.body)
      steps.push(body)
      if (!parseFunnelEvent(body)) stepsDropped.push(body.step)
      return { ok: true, status: 200, json: async () => ({ success: true }) }
    }
    if (init?.method === 'POST') {
      posts.push({ url: u, body: JSON.parse(init.body) })
      const queued = answers[u]
      const a = (Array.isArray(queued) ? queued.shift() : queued) || { status: 500, body: { success: false, error: 'unexpected' } }
      return { ok: a.status < 400, status: a.status, json: async () => a.body }
    }
    if (u.startsWith('/api/public/classes')) return { ok: true, status: 200, json: async () => classList }
    return { ok: true, status: 200, json: async () => ({ success: true, data: { state: pollState, amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial', class: pollClass, ...pollData } }) }
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals()
  // TRIALSTEPS.1 — in every test: a step the card sends is one the route keeps.
  expect(stepsDropped).toEqual([])
})

const PURCHASE_ID = '11111111-1111-1111-1111-111111111111'
// The fake clock moves inside act() (CLAUDE.md): React renders on the act queue.
const advance = async (ms) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }
const pollCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/public/trial-purchases/'))
const listCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).startsWith('/api/public/classes')).map((c) => String(c[0]))

// CLASSFIRST.1 — the class step: the first tile, then its continue button.
async function pickClass(which = 0) {
  const tile = await screen.findByRole('button', { name: new RegExp(CLASSES[which].day_label) })
  fireEvent.click(tile)
  fireEvent.click(screen.getByRole('button', { name: /^Choose / }))
}
function fillDetails() {
  fireEvent.change(screen.getByPlaceholderText('First name'), { target: { value: 'Sam' } })
  fireEvent.change(screen.getByPlaceholderText('Last name'), { target: { value: 'Byrne' } })
  fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'sam@example.com' } })
  fireEvent.change(screen.getByPlaceholderText('Phone'), { target: { value: '0871234567' } })
}
const submitButton = () => screen.getByRole('button', { name: /Start my/ })

describe('TRIALSTUDIO.10 / CLASSFIRST.1 — PaidTrialFunnel', () => {
  it('shows the two studios, then the class step, then the form', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} />)
    const still = screen.getByRole('button', { name: /Stillorgan Village/ })
    const hatch = screen.getByRole('button', { name: /Hatch Street/ })
    expect(still.getAttribute('type')).toBe('button')
    expect(hatch.getAttribute('type')).toBe('button')
    expect(still.textContent).toContain('€39')
    expect(still.textContent).toContain('14 days')
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
    expect(listCalls()).toEqual([]) // nothing fetched before a studio is chosen

    fireEvent.click(still)
    expect(screen.getByRole('heading', { name: 'Pick your first class' })).toBeTruthy()
    expect(screen.getByText('Step 2 of 3')).toBeTruthy()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
    const change = screen.getByRole('button', { name: 'Change studio' })
    expect(change.getAttribute('type')).toBe('button')
    const next = await screen.findByRole('button', { name: 'Choose' })
    expect(next.disabled).toBe(true)
    expect(listCalls()).toEqual(['/api/public/classes?path=stillorgan'])
    expect(screen.getAllByText('S&C')).toHaveLength(1) // the class name is on the tile

    await pickClass(1)
    expect(screen.getByPlaceholderText('First name')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'The 14 Day Reset' })).toBeTruthy()
    expect(screen.getByText('Step 3 of 3')).toBeTruthy()
    expect(screen.getByText('Wed, 7 Jan · RALLY', { exact: false })).toBeTruthy()
    // Change goes back to the tiles with no second fetch; Change studio to the studios.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByRole('button', { pressed: true }).getAttribute('data-tile')).toBe('b')
    expect(listCalls()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Change studio' }))
    expect(screen.getByRole('button', { name: /Hatch Street/ })).toBeTruthy()
  })

  it('MOBILEFUNNEL.1: day-first, tapping a time goes straight to the form with that class, and the POST carries it', async () => {
    const BUSY = [
      { event_id: 'm6', name: 'FORCE.', starts_at: '2099-01-05T06:00:00.000Z', day: '2099-01-05', day_label: 'Mon, 5 Jan', time: '06:00' },
      { event_id: 'm7', name: 'RECLA1M', starts_at: '2099-01-05T07:00:00.000Z', day: '2099-01-05', day_label: 'Mon, 5 Jan', time: '07:00' },
      { event_id: 't6', name: 'CONVOY', starts_at: '2099-01-06T06:00:00.000Z', day: '2099-01-06', day_label: 'Tue, 6 Jan', time: '06:00' },
    ]
    classList = { success: true, data: { classes: BUSY, terms: { required: false }, campaign: { configured: true, timetable_unavailable: false } } }
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'trial_used', error: 'Already had one.' } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" />)
    await screen.findByRole('group', { name: 'Day' })
    expect(screen.queryByRole('button', { name: /^Choose/ })).toBeNull()
    fireEvent.click(document.querySelector('[data-day="2099-01-06"]'))
    fireEvent.click(document.querySelector('[data-tile="t6"]'))
    expect(screen.getByPlaceholderText('First name')).toBeTruthy()
    expect(screen.getByText('Tue, 6 Jan · CONVOY', { exact: false })).toBeTruthy()
    expect(trackFunnelStep).toHaveBeenCalledWith('trial_class_chosen', { studio: 'stillorgan' })
    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByText('Already had one.')).toBeTruthy()
    expect(posts[0].body.event_id).toBe('t6')
  })

  it('Stillorgan trial_used answer shows the message and the help button; pressing it posts to /help and shows help_sent_text', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'trial_used', error: "It looks like you've already had a trial with us at Stillorgan.", help: { cta_label: 'I need help' } } }
    answers['/api/public/trial-purchases/help'] = { status: 200, body: { success: true, data: { message: 'Thanks. The team at UN1T Stillorgan will be in touch shortly.', purchaseId: 'p-help' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())

    expect(await screen.findByText("It looks like you've already had a trial with us at Stillorgan.")).toBeTruthy()
    expect(posts[0].body).toMatchObject({ studio: 'stillorgan', first_name: 'Sam', email: 'sam@example.com', consent: true, lead_event_id: 'lead-id-123', event_id: 'a' })
    expect(posts[0].body).not.toHaveProperty('terms_accepted')
    expect(posts[0].body).not.toHaveProperty('path')
    // The server sent its Lead; the browser shares its id. No checkout opened.
    expect(fireBrowserLead).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'lead-id-123' }))
    expect(fireBrowserInitiateCheckout).not.toHaveBeenCalled()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()

    const help = screen.getByRole('button', { name: 'I need help' })
    expect(help.getAttribute('type')).toBe('button')
    fireEvent.click(help)
    expect(await screen.findByText('Thanks. The team at UN1T Stillorgan will be in touch shortly.')).toBeTruthy()
    expect(posts[1]).toEqual({
      url: '/api/public/trial-purchases/help',
      body: { studio: 'stillorgan', first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567' },
    })
    expect(screen.queryByRole('button', { name: 'I need help' })).toBeNull()
  })

  it('Hatch success redirects the browser to redirect_url', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, search: '', pathname: '/trial', assign })
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: 'p-1', redirect_url: 'https://checkout.un1t.online/c/abc', amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    fillDetails()
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept Hatch Street's/ }))
    fireEvent.click(submitButton())

    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://checkout.un1t.online/c/abc'))
    expect(posts[0].body.studio).toBe('hatch')
    expect(posts[0].body.event_id).toBe('a')
    expect(listCalls()).toEqual(['/api/public/classes?path=hatch-street'])
    expect(fireBrowserLead).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'lead-id-123' }))
    expect(fireBrowserInitiateCheckout).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'trialcheckout-lead-id-123', value: 39, currency: 'EUR' }))
  })

  it('Hatch posts terms_accepted and shows the terms tick', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'active_member', error: 'You already have an active membership.', help: { cta_label: 'I need help' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    const tick = screen.getByRole('checkbox', { name: /I accept Hatch Street's/ })
    expect(tick.checked).toBe(false)
    expect(screen.getByRole('link', { name: 'terms and conditions' }).getAttribute('href')).toBe('/legal/un1t/hatch-street/terms')
    expect(screen.getByRole('link', { name: 'liability waiver' }).getAttribute('href')).toBe('/legal/un1t/hatch-street/waiver')

    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByText('Please tick to accept the terms and waiver.')).toBeTruthy()
    expect(posts).toHaveLength(0)

    fireEvent.click(tick)
    fireEvent.click(submitButton())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].body).toMatchObject({ studio: 'hatch', terms_accepted: true })
    expect(await screen.findByText('You already have an active membership.')).toBeTruthy()

    // Stillorgan never shows or sends the un1t.online tick.
    cleanup()
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    expect(screen.queryByRole('checkbox', { name: /I accept/ })).toBeNull()
  })

  it('cancelled Hatch return (a fresh tab, no details kept) says nothing was charged and offers one step back to payment (HATCHTRACK.1)', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    expect(screen.getByText('Hatch Street')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/Your checkout wasn't completed\. Nothing was charged\./)
    expect(screen.getByRole('button', { name: /Continue to payment · €39/ }).getAttribute('type')).toBe('button')
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
    expect(screen.queryByText(/Confirming/)).toBeNull()
    // The row is looked at once (is it still unpaid?), never polled.
    await advance(60_000)
    expect(pollCalls()).toHaveLength(1)
    expect(screen.getByRole('button', { name: /Continue to payment/ })).toBeTruthy()
  })

  it('a cancelled STILLORGAN return is unchanged: the class step and the message, never the retry step', async () => {
    vi.useFakeTimers()
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    expect(screen.getByRole('heading', { name: 'Pick your first class' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    await advance(5000)
    expect(pollCalls()).toHaveLength(0)
    expect(screen.getByRole('alert').textContent).toMatch(/Your checkout wasn't completed\. Nothing was charged\./)
  })

  it('an unsellable studio tile is disabled', () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, { ...HATCH, sellable: false }]} initialStudio="hatch" />)
    const hatch = screen.getByRole('button', { name: /Hatch Street/ })
    expect(hatch.disabled).toBe(true)
    expect(hatch.textContent).toContain('Not available online')
    // ?studio=hatch cannot preselect it: the buyer still chooses.
    expect(screen.queryByRole('heading', { name: 'Pick your first class' })).toBeNull()
    fireEvent.click(hatch)
    expect(screen.queryByRole('heading', { name: 'Pick your first class' })).toBeNull()
    expect(screen.getByRole('button', { name: /Stillorgan Village/ }).disabled).toBe(false)
  })

  it('Hatch return: pending through the poll budget shows pending_body, then a granted poll shows done_title, the class line and fires one Purchase', async () => {
    vi.useFakeTimers()
    const fbq = vi.fn()
    vi.stubGlobal('fbq', fbq)
    pollClass = { name: 'RALLY', day_label: 'Wed, 7 Jan', time: '18:00' }
    const hatch = { ...HATCH, block: { ...HATCH.block, done_title: 'Welcome to Hatch', pending_body: 'Hang tight, un1t.online will email your receipt.' } }
    render(<PaidTrialFunnel studios={[STILLORGAN, hatch]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} />)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    // HATCHWAIT.1 — nothing about a payment until the status route has answered.
    expect(screen.getByText('One moment please.')).toBeTruthy()
    expect(screen.queryByText('Hang tight, un1t.online will email your receipt.')).toBeNull()

    // 40 polls: the first at 300ms, then every 3s. A resume never asks for the class list.
    await advance(300 + 39 * 3000)
    expect(pollCalls()).toHaveLength(40)
    expect(listCalls()).toEqual([])
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/public/trial-purchases/${PURCHASE_ID}`, { cache: 'no-store' })
    expect(screen.getByText('Almost there')).toBeTruthy()
    expect(screen.getByText('Hang tight, un1t.online will email your receipt.')).toBeTruthy()
    expect(screen.queryByText('Loading your booking')).toBeNull()
    expect(screen.queryByText(/Your first class/)).toBeNull() // not before the trial is theirs
    expect(fbq).not.toHaveBeenCalled()

    // The done screen keeps listening; the cron settles the row.
    pollState = 'granted'
    await advance(3000)
    expect(screen.getByText('Welcome to Hatch')).toBeTruthy()
    expect(screen.getByText('Your first class: RALLY, Wed, 7 Jan at 18:00. We will confirm it shortly.')).toBeTruthy()
    await advance(30000)
    expect(fbq).toHaveBeenCalledTimes(1)
    expect(fbq).toHaveBeenCalledWith('track', 'Purchase', { value: 39, currency: 'EUR', content_name: 'The UN1T Trial' }, { eventID: `trialpurchase-${PURCHASE_ID}` })
  })

  it('Stillorgan paid poll in confirming fires the Purchase once, and a later granted poll does not fire it again', async () => {
    vi.useFakeTimers()
    const fbq = vi.fn()
    vi.stubGlobal('fbq', fbq)
    pollState = 'paid'
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} resumePurchaseId={PURCHASE_ID} />)
    expect(screen.getByText('One moment please.')).toBeTruthy()
    await advance(300)
    expect(screen.getByText('Payment received')).toBeTruthy()
    await advance(3000) // still paid on the done screen
    pollState = 'granted'
    await advance(3000)
    expect(screen.getByText("You're in")).toBeTruthy()
    await advance(9000)
    expect(fbq).toHaveBeenCalledTimes(1)
    expect(fbq).toHaveBeenCalledWith('track', 'Purchase', expect.objectContaining({ value: 39 }), { eventID: `trialpurchase-${PURCHASE_ID}` })
  })

  it('a poll answering expired goes back to the class step with the reason', async () => {
    vi.useFakeTimers()
    pollState = 'expired'
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    await advance(300)
    expect(screen.getByRole('heading', { name: 'Pick your first class' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('That checkout expired. Nothing was charged; please start again.')
    await advance(9000)
    expect(pollCalls()).toHaveLength(1)
  })

  it('help_filed goes straight to the thanks with the Lead alone', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'help_filed', error: 'Thanks, the team at UN1T Hatch Street will be in touch to set up your trial.' } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    fillDetails()
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept Hatch Street's/ }))
    fireEvent.click(submitButton())
    expect(await screen.findByText('Thanks, the team at UN1T Hatch Street will be in touch to set up your trial.')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
    expect(fireBrowserLead).toHaveBeenCalledTimes(1)
    expect(fireBrowserLead).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'lead-id-123' }))
    expect(fireBrowserInitiateCheckout).not.toHaveBeenCalled()
    expect(posts).toHaveLength(1)
  })

  it('a terms_required answer with no page terms shows the tick from the answer and the resubmit sends terms_accepted', async () => {
    answers['/api/public/trial-purchases'] = [
      { status: 400, body: { success: false, code: 'terms_required', error: 'Please tick to accept the terms and waiver.', terms: HATCH_TERMS } },
      { status: 200, body: { success: false, code: 'active_member', error: 'You already have an active membership.', help: { cta_label: 'I need help' } } },
    ]
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={null} />)
    await pickClass()
    expect(screen.queryByRole('checkbox', { name: /I accept/ })).toBeNull()
    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByText('Please tick to accept the terms and waiver.')).toBeTruthy()
    expect(posts[0].body).not.toHaveProperty('terms_accepted')
    expect(screen.getByRole('link', { name: 'liability waiver' }).getAttribute('href')).toBe('/legal/un1t/hatch-street/waiver')
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept Hatch Street's/ }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1].body).toMatchObject({ studio: 'hatch', terms_accepted: true })
    expect(await screen.findByText('You already have an active membership.')).toBeTruthy()
  })

  it('a refusal without its message falls back to the block\'s words', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'trial_used', help: {} } }
    const still = { ...STILLORGAN, block: { ...STILLORGAN.block, trial_used_text: 'You have had a trial here.', help_cta_label: 'Talk to us' } }
    render(<PaidTrialFunnel studios={[still, HATCH]} initialStudio="stillorgan" />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByText('You have had a trial here.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Talk to us' })).toBeTruthy()
  })

  it('coming Back from un1t.online (a back-forward cache restore) gives the button back', async () => {
    vi.stubGlobal('location', { ...window.location, search: '', pathname: '/trial', assign: vi.fn() })
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: 'p-1', redirect_url: 'https://checkout.un1t.online/c/abc', amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    fillDetails()
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept Hatch Street's/ }))
    fireEvent.click(submitButton())
    expect(await screen.findByRole('button', { name: 'One moment…' })).toBeTruthy()
    const ev = new Event('pageshow')
    Object.defineProperty(ev, 'persisted', { value: true })
    act(() => { window.dispatchEvent(ev) })
    expect(screen.getByRole('button', { name: 'Start my trial · €39' }).disabled).toBe(false)
  })
})

// TRIALHAND.1 — the money is in but the plan could not be put on the account
// (Glofox refused it, say): the screen says a person will finish it, promises
// no class and no "under a minute", and keeps listening for the grant. A
// purchase closed as refunded says that instead.
describe('TRIALHAND.1 — paid, and a person has to finish it', () => {
  const PAY = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, checkout: { provider: 'revolut', token: 'tok' }, amount_cents: 3900, currency: 'EUR', product_name: 'The 14 Day Reset' } } }
  const REVIEW_DEFAULT = 'Thanks, your payment is in. We could not add the trial to your account automatically, so one of the team will finish it by hand and be in touch shortly. No class is booked until then.'
  const withWords = (words) => ({ ...STILLORGAN, block: { ...STILLORGAN.block, ...words } })

  it('a return to a purchase that needs a person says so in the page\'s own words, names no class, and still counts the sale once', async () => {
    vi.useFakeTimers()
    const fbq = vi.fn()
    vi.stubGlobal('fbq', fbq)
    pollState = 'review'
    pollClass = { name: 'RALLY', day_label: 'Wed, 7 Jan', time: '18:00' }
    render(<PaidTrialFunnel studios={[withWords({ review_body: 'One of us will ring you today.' })]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    expect(screen.getByText('Payment received')).toBeTruthy()
    expect(screen.getByText('One of us will ring you today.')).toBeTruthy()
    expect(screen.queryByText(/under a minute/)).toBeNull()
    expect(screen.queryByText(/confirmation email/)).toBeNull()
    expect(screen.queryByText(/Your first class/)).toBeNull()
    await advance(9000)
    expect(fbq).toHaveBeenCalledTimes(1)
    expect(fbq).toHaveBeenCalledWith('track', 'Purchase', expect.objectContaining({ value: 39 }), { eventID: `trialpurchase-${PURCHASE_ID}` })
  })

  it('a block with no words of its own for it is served the default', async () => {
    vi.useFakeTimers()
    pollState = 'review'
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    expect(screen.getByText(REVIEW_DEFAULT)).toBeTruthy()
  })

  it('it keeps listening: when the team gets the plan on, the screen says "You\'re in" and names the class', async () => {
    vi.useFakeTimers()
    pollState = 'review'
    pollClass = { name: 'RALLY', day_label: 'Wed, 7 Jan', time: '18:00' }
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    await advance(6000)
    expect(pollCalls().length).toBe(3)
    expect(screen.getByText(REVIEW_DEFAULT)).toBeTruthy()
    pollState = 'granted'
    await advance(3000)
    expect(screen.getByText("You're in")).toBeTruthy()
    expect(screen.getByText('Your first class: RALLY, Wed, 7 Jan at 18:00. We will confirm it shortly.')).toBeTruthy()
    expect(screen.queryByText(REVIEW_DEFAULT)).toBeNull()
  })

  it('after paying on the page, "setting it up now" gives way to the truth as soon as the plan is refused', async () => {
    answers['/api/public/trial-purchases'] = [PAY]
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    await pickClass(0)
    fillDetails()
    fireEvent.click(submitButton())
    await screen.findByTestId('checkout')
    vi.useFakeTimers()
    act(() => { checkout.props.onPaid() })
    expect(screen.getByText(/We are setting the trial up on your account now/)).toBeTruthy()
    expect(screen.getByText(/Your first class: S&C/)).toBeTruthy()
    pollState = 'review'
    await advance(3000)
    expect(screen.getByText('Payment received')).toBeTruthy()
    expect(screen.getByText(REVIEW_DEFAULT)).toBeTruthy()
    expect(screen.queryByText(/setting the trial up/)).toBeNull()
    expect(screen.queryByText(/Your first class/)).toBeNull()
    // Still listening for the grant.
    await advance(3000)
    expect(pollCalls().length).toBe(2)
  })

  it('a purchase closed as refunded says so, counts no sale and stops asking', async () => {
    vi.useFakeTimers()
    const fbq = vi.fn()
    vi.stubGlobal('fbq', fbq)
    pollState = 'refunded'
    render(<PaidTrialFunnel studios={[withWords({ refunded_body: 'We refunded this one.' })]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    expect(screen.getByRole('status').textContent).toBe('We refunded this one.')
    expect(screen.queryByText('Payment received')).toBeNull()
    await advance(9000)
    expect(pollCalls()).toHaveLength(1)
    expect(fbq).not.toHaveBeenCalled()
  })

  it('a refund that lands while the "finish it by hand" screen is open replaces it', async () => {
    vi.useFakeTimers()
    pollState = 'review'
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    expect(screen.getByText(REVIEW_DEFAULT)).toBeTruthy()
    pollState = 'refunded'
    await advance(3000)
    expect(screen.getByRole('status').textContent).toBe('This payment was refunded, so the trial was not added to your account. If that is not what you expected, get in touch and the team will help.')
    expect(screen.queryByText(REVIEW_DEFAULT)).toBeNull()
  })
})

describe('CLASSFIRST.1 — the class step', () => {
  it('an empty timetable offers to continue without a class; the POST then carries no event_id and the done screen no class line', async () => {
    classList = { success: true, data: { classes: [], campaign: { configured: true, timetable_unavailable: false } } }
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'trial_used', error: 'Had one.', help: { cta_label: 'I need help' } } }
    const still = { ...STILLORGAN, block: { ...STILLORGAN.block, no_classes_text: 'Nothing open this fortnight.', skip_class_label: 'Carry on anyway' } }
    render(<PaidTrialFunnel studios={[still]} initialStudio="stillorgan" />)
    expect((await screen.findByRole('status')).textContent).toBe('Nothing open this fortnight.')
    const skip = screen.getByRole('button', { name: 'Carry on anyway' })
    expect(skip.getAttribute('type')).toBe('button')
    fireEvent.click(skip)
    expect(screen.getByText('Pick one after you pay')).toBeTruthy()
    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByText('Had one.')).toBeTruthy()
    expect(posts[0].body).not.toHaveProperty('event_id')
  })

  it('an unreadable timetable says so in the operator words and still lets them continue', async () => {
    classList = { success: true, data: { classes: [], campaign: { configured: true, timetable_unavailable: true } } }
    const still = { ...STILLORGAN, block: { ...STILLORGAN.block, timetable_unavailable_text: 'Timetable is down, buy anyway.' } }
    render(<PaidTrialFunnel studios={[still]} initialStudio="stillorgan" />)
    expect((await screen.findByRole('status')).textContent).toBe('Timetable is down, buy anyway.')
    fireEvent.click(screen.getByRole('button', { name: 'Continue without picking a class' }))
    expect(screen.getByPlaceholderText('First name')).toBeTruthy()
  })

  it('class_unavailable sends them back to the tiles with the details kept and the list reloaded', async () => {
    answers['/api/public/trial-purchases'] = [
      { status: 400, body: { success: false, code: 'class_unavailable', error: 'That class is no longer available.' } },
      { status: 200, body: { success: false, code: 'trial_used', error: 'Had one.', help: { cta_label: 'I need help' } } },
    ]
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    await pickClass(0)
    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByRole('heading', { name: 'Pick your first class' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('That class is no longer available.')
    await waitFor(() => expect(listCalls()).toHaveLength(2))
    expect(screen.queryByRole('button', { pressed: true })).toBeNull()
    await pickClass(1)
    expect(screen.getByPlaceholderText('First name').value).toBe('Sam')
    fireEvent.click(submitButton())
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1].body.event_id).toBe('b')
  })

  it('the continue button names the chosen slot from the block\'s own words', async () => {
    const still = { ...STILLORGAN, block: { ...STILLORGAN.block, pick_cta_label: 'Take {day} at {time}' } }
    render(<PaidTrialFunnel studios={[still]} initialStudio="stillorgan" />)
    fireEvent.click(await screen.findByRole('button', { name: /Mon, 5 Jan/ }))
    expect(screen.getByRole('button', { name: 'Take Mon at 11:00' })).toBeTruthy()
  })
})

describe('single studio (TRIALFIRST.1)', () => {
  it('opens on the class step with no studio picker and no Change studio, then the form', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    expect(screen.queryByText('Choose your studio')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Change studio' })).toBeNull()
    expect(screen.getByText('Step 1 of 2')).toBeTruthy()
    await pickClass()
    expect(screen.getByText('Step 2 of 2')).toBeTruthy()
    expect(screen.getByPlaceholderText('First name')).toBeTruthy()
  })
  it('one studio that is not sellable shows the not-available line and no form', () => {
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, sellable: false }]} initialStudio="stillorgan" />)
    expect(screen.getByText(/not available online right now/)).toBeTruthy()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
  })
  it('posts return_path with the details', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, checkout: {}, amount_cents: 3900, currency: 'EUR', product_name: 'The 14 Day Reset' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" returnPath="/stillorgan" />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].body.return_path).toBe('/stillorgan')
  })
  it('sends return_path /trial by default', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, checkout: {}, amount_cents: 3900, currency: 'EUR', product_name: 'The 14 Day Reset' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].body.return_path).toBe('/trial')
  })
  it('preview lists the classes, renders a disabled form and never posts or tracks', async () => {
    vi.mocked(trackFunnelStep).mockClear()
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" preview />)
    await pickClass()
    expect(screen.getByPlaceholderText('First name').disabled).toBe(true)
    expect(submitButton().disabled).toBe(true)
    fireEvent.click(submitButton())
    expect(posts).toHaveLength(0)
    expect(trackFunnelStep).not.toHaveBeenCalled()
  })
})

describe('PAGES.1 — page prop', () => {
  it('names the page and the chosen studio\'s public path on the list, the purchase and the help request, never the studio key', async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'trial_used', error: 'Had one.', help: { cta_label: 'I need help' } } }
    answers['/api/public/trial-purchases/help'] = { status: 200, body: { success: true, data: { message: 'We will call.', purchaseId: 'p-help' } } }
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, publicPath: 'stillorgan' }, { ...HATCH, publicPath: 'hatch-street' }]} initialStudio="stillorgan" page="trial" returnPath="/trial" />)
    await pickClass()
    expect(listCalls()).toEqual(['/api/public/classes?page=trial&studio=stillorgan'])
    fillDetails()
    fireEvent.click(submitButton())
    expect(await screen.findByText('Had one.')).toBeTruthy()
    expect(posts[0].body).toMatchObject({ page: 'trial', studio: 'stillorgan', first_name: 'Sam', event_id: 'a' })
    fireEvent.click(screen.getByRole('button', { name: 'I need help' }))
    expect(await screen.findByText('We will call.')).toBeTruthy()
    expect(posts[1].body).toEqual({ page: 'trial', studio: 'stillorgan', first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567' })
  })

  it('a studio page\'s own card (one studio, page = its slug) lists by that page', async () => {
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, publicPath: 'stillorgan' }]} initialStudio="stillorgan" page="stillorgan" returnPath="/stillorgan" />)
    await screen.findByRole('button', { name: /Mon, 5 Jan/ })
    expect(listCalls()).toEqual(['/api/public/classes?page=stillorgan&studio=stillorgan'])
  })

  it('a Hatch studio is named by its public path', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, search: '', pathname: '/trial', assign })
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: 'p-1', redirect_url: 'https://checkout.un1t.online/c/abc', amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial' } } }
    render(<PaidTrialFunnel studios={[{ ...HATCH, publicPath: 'hatch-street' }]} initialStudio="hatch" hatchTerms={HATCH_TERMS} page="trial" />)
    await pickClass()
    fillDetails()
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept Hatch Street's/ }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(posts[0].body).toMatchObject({ page: 'trial', studio: 'hatch-street', terms_accepted: true, event_id: 'a' })
  })
})

// TRIALLEAK.1 — a checkout survives the browser: the purchase rides the URL, a
// reload gets the checkout back, a dead order hands the buyer back with their
// details, and the in-app browser gets a link to finish elsewhere.
describe('TRIALLEAK.1 — persist, resume, fail back', () => {
  const PAY = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, checkout: { provider: 'revolut', token: 'tok' }, amount_cents: 3900, currency: 'EUR', product_name: 'The 14 Day Reset' } } }
  const stubUserAgent = (ua) => vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
  const FB_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]'
  afterEach(() => { vi.restoreAllMocks() })

  async function toPayment() {
    answers['/api/public/trial-purchases'] = [PAY, PAY]
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    await pickClass(0)
    fillDetails()
    fireEvent.click(submitButton())
    await screen.findByTestId('checkout')
  }

  it('entering the payment step puts ?purchase= in the URL and keeps the other params', async () => {
    window.history.replaceState(null, '', '/trial?utm_source=ig&utm_medium=paid&utm_campaign=reset&fbclid=abc#trial')
    await toPayment()
    const u = new URL(window.location.href)
    expect(u.searchParams.get('purchase')).toBe(PURCHASE_ID)
    expect(u.searchParams.get('utm_source')).toBe('ig')
    expect(u.searchParams.get('utm_campaign')).toBe('reset')
    expect(u.searchParams.get('fbclid')).toBe('abc')
    expect(u.hash).toBe('#trial')
    // …and the POST carried the source and medium.
    expect(posts[0].body.attribution).toMatchObject({ utm_source: 'ig', utm_medium: 'paid', utm_campaign: 'reset', fbclid: 'abc' })
  })

  it('an unfilled Meta macro in the URL is not sent as attribution', async () => {
    window.history.replaceState(null, '', '/trial?utm_campaign={{campaign.name}}&utm_term=%7B%7Badset.id%7D%7D&ad_id={{ad.id}}&utm_medium=paid')
    await toPayment()
    expect(posts[0].body.attribution).toEqual({ utm_medium: 'paid' })
  })

  it('a dead order (the checkout poll) returns to the form with every detail kept, says so plainly, and the next press pays again', async () => {
    await toPayment()
    expect(checkout.props).toMatchObject({ paymentId: PURCHASE_ID, checkout: { provider: 'revolut', token: 'tok' } })
    act(() => { checkout.props.onFailed({ state: 'failed', payment_status: 'expired' }) })
    expect(screen.queryByTestId('checkout')).toBeNull()
    expect(screen.getByRole('alert').textContent).toMatch(/Your checkout wasn't completed\. Nothing was charged\./)
    expect(screen.getByPlaceholderText('First name').value).toBe('Sam')
    expect(screen.getByPlaceholderText('Last name').value).toBe('Byrne')
    expect(screen.getByPlaceholderText('Email').value).toBe('sam@example.com')
    expect(screen.getByPlaceholderText('Phone').value).toBe('0871234567')
    expect(screen.getByRole('checkbox').checked).toBe(true)
    expect(screen.getByText(/Mon, 5 Jan/)).toBeTruthy() // the chosen class
    expect(new URL(window.location.href).searchParams.get('purchase')).toBeNull()
    fireEvent.click(submitButton())
    await screen.findByTestId('checkout')
    expect(posts).toHaveLength(2)
    expect(posts[1].body).toMatchObject({ first_name: 'Sam', email: 'sam@example.com', event_id: 'a' })
    // The first press held no purchase; the second names the one this browser was given.
    expect('resume_purchase_id' in posts[0].body).toBe(false)
    expect(posts[1].body.resume_purchase_id).toBe(PURCHASE_ID)
  })

  it('a refused payment says the payment did not go through', async () => {
    await toPayment()
    act(() => { checkout.props.onFailed({ state: 'failed', payment_status: 'failed' }) })
    expect(screen.getByRole('alert').textContent).toBe('That payment did not go through. Nothing was charged; please try again.')
    expect(screen.getByPlaceholderText('First name').value).toBe('Sam')
  })

  it('Back from the checkout keeps the details and takes the purchase out of the URL', async () => {
    await toPayment()
    act(() => { checkout.props.onCancel() })
    expect(screen.getByPlaceholderText('Email').value).toBe('sam@example.com')
    expect(new URL(window.location.href).searchParams.get('purchase')).toBeNull()
  })

  it('a reload with ?purchase= for a still-unpaid, still-payable Stillorgan row gets the checkout back (after two polls), with that token', async () => {
    vi.useFakeTimers()
    pollData = { resumable: true, checkout: { provider: 'revolut', token: 'tok-resume', url: null }, product_name: 'The 14 Day Reset' }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} resumePurchaseId={PURCHASE_ID} />)
    expect(screen.getByText('One moment please.')).toBeTruthy()
    await advance(300) // the first poll: the money may be on its way
    expect(screen.queryByTestId('checkout')).toBeNull()
    await advance(3000) // the second: still unpaid
    expect(screen.getByTestId('checkout')).toBeTruthy()
    expect(checkout.props).toMatchObject({ paymentId: PURCHASE_ID, checkout: { provider: 'revolut', token: 'tok-resume' } })
    expect(vi.mocked(trackFunnelStep)).toHaveBeenCalledWith('trial_checkout_resumed', { studio: 'stillorgan' })
    // The confirming poll has handed over to the checkout's own.
    const polled = pollCalls().length
    await advance(9000)
    expect(pollCalls()).toHaveLength(polled)
  })

  it('a payment that lands during those two polls is never shown a checkout', async () => {
    vi.useFakeTimers()
    pollData = { resumable: true, checkout: { provider: 'revolut', token: 'tok-resume', url: null } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    pollState = 'paid'
    pollData = { resumable: false }
    await advance(3000)
    expect(screen.getByText('Payment received')).toBeTruthy()
    expect(screen.queryByTestId('checkout')).toBeNull()
  })

  it('a reload restores the details typed in this tab, so a failed resume lands on a filled form', async () => {
    vi.useFakeTimers()
    window.sessionStorage.setItem('trial_checkout_draft', JSON.stringify({ studioKey: 'stillorgan', form: { first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567', consent: true }, chosen: CLASSES[1] }))
    pollState = 'failed'
    pollData = { payment_status: 'expired' }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    expect(screen.getByRole('alert').textContent).toMatch(/Your checkout wasn't completed\. Nothing was charged\./)
    expect(screen.getByPlaceholderText('First name').value).toBe('Sam')
    expect(screen.getByPlaceholderText('Phone').value).toBe('0871234567')
    expect(screen.getByText(/Wed, 7 Jan/)).toBeTruthy()
  })

  it('a pending Stillorgan return that cannot be resumed never spins for ever: after the poll budget it says so and hands them back', async () => {
    vi.useFakeTimers()
    pollData = { resumable: false, checkout: { provider: 'revolut', token: 'tok', url: null } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} resumePurchaseId={PURCHASE_ID} />)
    await advance(300 + 3000 * 38)
    expect(screen.getByText('One moment please.')).toBeTruthy()
    await advance(3000)
    expect(screen.queryByText('One moment please.')).toBeNull()
    expect(screen.getByRole('alert').textContent).toBe('We have not received a payment for that checkout. If you did pay, your confirmation email is on its way; otherwise please try again.')
    expect(screen.getByRole('heading', { name: 'Pick your first class' })).toBeTruthy()
    const polled = pollCalls().length
    expect(polled).toBe(40)
    await advance(9000)
    expect(pollCalls()).toHaveLength(polled)
  })

  it('a Hatch return is never given a CRM checkout, whatever the status route says', async () => {
    vi.useFakeTimers()
    pollData = { resumable: true, checkout: { provider: 'revolut', token: 'x', url: null } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    await advance(300 + 3000 * 3)
    expect(screen.queryByTestId('checkout')).toBeNull()
    expect(screen.getByText('Loading your booking')).toBeTruthy()
  })

  it('a cancelled Hatch checkout comes back to one step from payment, the class it kept shown; "different details" opens the filled form (HATCHTRACK.1)', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    window.sessionStorage.setItem('trial_checkout_draft', JSON.stringify({ studioKey: 'hatch', form: { first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567', consent: true }, chosen: CLASSES[0] }))
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    expect(screen.getByRole('status').textContent).toMatch(/Your checkout wasn't completed\. Nothing was charged\./)
    expect(screen.getByRole('button', { name: /Continue to payment/ })).toBeTruthy()
    expect(screen.getByText(/Mon, 5 Jan/)).toBeTruthy()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
    await advance(5000)
    expect(pollCalls()).toHaveLength(1)
    // The way back to the form keeps what they typed.
    fireEvent.click(screen.getByRole('button', { name: 'Start again with different details' }))
    expect(screen.getByPlaceholderText('First name').value).toBe('Sam')
    expect(screen.getByPlaceholderText('Email').value).toBe('sam@example.com')
  })

  it("another studio's kept details are not restored", async () => {
    vi.useFakeTimers()
    window.sessionStorage.setItem('trial_checkout_draft', JSON.stringify({ studioKey: 'stillorgan', form: { first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567', consent: true }, chosen: null }))
    pollData = { retryable: true }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    // HATCHTRACK.1 — the retry step; starting again finds no details of this studio's.
    fireEvent.click(screen.getByRole('button', { name: 'Start again with different details' }))
    expect(screen.getByRole('heading', { name: 'Pick your first class' })).toBeTruthy()
  })

  it('paying clears the kept details', async () => {
    await toPayment()
    expect(window.sessionStorage.getItem('trial_checkout_draft')).toContain('sam@example.com')
    act(() => { checkout.props.onPaid() })
    expect(screen.getByText('Payment received')).toBeTruthy()
    expect(window.sessionStorage.getItem('trial_checkout_draft')).toBeNull()
  })

  it('inside Facebook the payment step says a wallet may not show and copies a link that carries the purchase', async () => {
    stubUserAgent(FB_UA)
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { clipboard: { writeText } }))
    window.history.replaceState(null, '', '/trial?utm_source=fb')
    await toPayment()
    expect(screen.getByText(/Apple Pay and Google Pay may not show inside Facebook/)).toBeTruthy()
    const btn = screen.getByRole('button', { name: 'Copy link to open in your browser' })
    expect(btn.getAttribute('type')).toBe('button')
    fireEvent.click(btn)
    await screen.findByRole('button', { name: /Link copied/ })
    const copied = new URL(writeText.mock.calls[0][0])
    expect(copied.pathname).toBe('/trial')
    expect(copied.searchParams.get('purchase')).toBe(PURCHASE_ID)
    expect(copied.searchParams.get('utm_source')).toBe('fb')
  })

  it('with no clipboard the link is shown to copy by hand', async () => {
    stubUserAgent('Mozilla/5.0 (iPhone) Instagram 350.0.0.0')
    await toPayment()
    expect(screen.getByText(/may not show inside Instagram/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Copy link to open in your browser' }))
    const field = await screen.findByLabelText('Link to this checkout')
    expect(field.value).toContain(`purchase=${PURCHASE_ID}`)
  })

  it('an ordinary browser sees no hint', async () => {
    await toPayment()
    expect(screen.queryByText(/may not show inside/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Copy link/ })).toBeNull()
  })
})

// HATCHTRACK.1 — Hatch Street's checkout recovery and tracking, within what
// un1t.online's hosted checkout allows.
describe('HATCHTRACK.1 — Hatch retry, first touch, pixel', () => {
  const CHECKOUT_URL = `/api/public/trial-purchases/${PURCHASE_ID}/checkout`
  const stubAssign = () => {
    const assign = vi.fn()
    vi.stubGlobal('location', Object.assign(new URL(window.location.href), { assign }))
    return assign
  }
  const FB_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]'
  afterEach(() => { vi.restoreAllMocks() })

  it('"Continue to payment" posts the purchase id and the return path alone, and goes to the checkout it is given', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    window.history.replaceState(null, '', `/hatch-street?purchase=${PURCHASE_ID}&studio=hatch&cancelled=1`)
    const assign = stubAssign()
    answers[CHECKOUT_URL] = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, redirect_url: 'https://checkout.stripe.com/c/pay/again', reused: true } } }
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled returnPath="/hatch-street" hatchTerms={HATCH_TERMS} />)
    await advance(0)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue to payment/ })) })
    await advance(0)
    expect(posts).toHaveLength(1)
    expect(posts[0].url).toBe(CHECKOUT_URL)
    // Nothing about the buyer travels: the id is in the path, the body is the page to come back to.
    expect(posts[0].body).toEqual({ return_path: '/hatch-street' })
    expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/again')
    expect(vi.mocked(trackFunnelStep)).toHaveBeenCalledWith('trial_hatch_retry', { studio: 'hatch' })
    // No second purchase was started.
    expect(posts.some((x) => x.url === '/api/public/trial-purchases')).toBe(false)
  })

  it('a Hatch ?purchase= load with no paid=1 (the follow-up email, a copied link) lands on the retry step after one look, told both possibilities', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    window.history.replaceState(null, '', `/trial?studio=hatch&purchase=${PURCHASE_ID}&utm_source=crm&utm_medium=email&utm_campaign=trial-abandoned`)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    // HATCHWAIT.1 — they may not have paid: nothing here says they did.
    expect(screen.getByText('One moment please.')).toBeTruthy()
    expect(screen.queryByText(/your payment is being confirmed/)).toBeNull()
    await advance(400)
    expect(screen.getByRole('button', { name: /Continue to payment · €39/ })).toBeTruthy()
    const note = screen.getByRole('status').textContent
    expect(note).toMatch(/haven't received a payment/)
    expect(note).toMatch(/If you have already paid, there is nothing more to do/)
    // No form, no details asked for: the server holds them on the row.
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
    expect(vi.mocked(trackFunnelStep)).toHaveBeenCalledWith('trial_hatch_retry_view', { studio: 'hatch' })
  })

  it("un1t.online's success return (paid=1) waits for the mirror as before: never the retry step", async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    window.history.replaceState(null, '', `/trial?purchase=${PURCHASE_ID}&studio=hatch&paid=1`)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    // HATCHWAIT.1 — back from paying: told so at once.
    expect(screen.getByText(/your payment is being confirmed/)).toBeTruthy()
    await advance(10_000)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    await advance(41 * 3000)
    expect(screen.getByText('Almost there')).toBeTruthy()
  })

  it('the pending screen keeps listening (slowly) and fires the browser Purchase, with the server event id, when the grant lands', async () => {
    vi.useFakeTimers()
    const fbq = vi.fn()
    vi.stubGlobal('fbq', fbq)
    window.fbq = fbq
    pollData = { retryable: true }
    window.history.replaceState(null, '', `/trial?purchase=${PURCHASE_ID}&studio=hatch&paid=1`)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    await advance(41 * 3000)
    expect(screen.getByText('Almost there')).toBeTruthy()
    const before = pollCalls().length
    // Ten minutes on: still listening, one look every 15 seconds.
    await advance(10 * 60_000)
    const during = pollCalls().length - before
    expect(during).toBeGreaterThanOrEqual(35)
    expect(during).toBeLessThanOrEqual(41)
    expect(fbq).not.toHaveBeenCalled()
    pollState = 'granted'
    await advance(16_000)
    expect(screen.getByText("You're in")).toBeTruthy()
    expect(fbq).toHaveBeenCalledTimes(1)
    expect(fbq).toHaveBeenCalledWith('track', 'Purchase', { value: 39, currency: 'EUR', content_name: 'The UN1T Trial' }, { eventID: `trialpurchase-${PURCHASE_ID}` })
    delete window.fbq
  })

  it('a purchase that was paid after all goes to the confirming screen, not behind the button', async () => {
    vi.useFakeTimers()
    pollState = 'granted'
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    await advance(400)
    await advance(0)
    expect(screen.getByText("You're in")).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
  })

  it('an expired row says so and starts again; a row the server will not resume starts again with the details kept', async () => {
    vi.useFakeTimers()
    pollState = 'expired'
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    expect(screen.getByRole('alert').textContent).toMatch(/That checkout expired\. Nothing was charged/)
    expect(screen.getByRole('heading', { name: 'Pick your first class' })).toBeTruthy()

    cleanup()
    pollState = 'pending'
    pollData = { retryable: true }
    window.sessionStorage.setItem('trial_checkout_draft', JSON.stringify({ studioKey: 'hatch', form: { first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567', consent: true }, chosen: null }))
    answers[CHECKOUT_URL] = { status: 200, body: { success: false, code: 'not_resumable', state: 'refused' } }
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue to payment/ })) })
    await advance(0)
    expect(screen.getByPlaceholderText('First name').value).toBe('Sam')
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing was charged/)
  })

  it('the server says already paid: the being-confirmed screen, and no pay button left on the page', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    const assign = stubAssign()
    answers[CHECKOUT_URL] = { status: 200, body: { success: false, code: 'already_paid' } }
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue to payment/ })) })
    await advance(0)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    expect(assign).not.toHaveBeenCalled()
    // Still retryable by the status route's cheaper look: it must not bounce back to the button.
    await advance(10_000)
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
  })

  it('the payment could not be checked: the being-confirmed screen with "try again in a minute", never a pay button', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    const assign = stubAssign()
    answers[CHECKOUT_URL] = { status: 200, body: { success: false, code: 'confirming', retry_later: true, error: 'We could not check your payment just now. Nothing has been charged twice. Please try again in a minute.' } }
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue to payment/ })) })
    await advance(0)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toMatch(/could not check your payment just now.*try again in a minute/)
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    expect(assign).not.toHaveBeenCalled()
  })

  it('a ?purchase= load for a row the status route will not retry (a checkout from before paid=1, or a payment in the mirror) keeps the old being-confirmed screen', async () => {
    vi.useFakeTimers()
    pollData = { retryable: false }
    window.history.replaceState(null, '', `/trial?purchase=${PURCHASE_ID}&studio=hatch`)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    await advance(10_000)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    await advance(41 * 3000)
    expect(screen.getByText('Almost there')).toBeTruthy()
    expect(posts).toHaveLength(0)
  })

  it('a cancelled return for such a row is being confirmed too: no pay button and no form to pay again on', async () => {
    vi.useFakeTimers()
    pollData = { retryable: false }
    window.sessionStorage.setItem('trial_checkout_draft', JSON.stringify({ studioKey: 'hatch', form: { first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567', consent: true }, chosen: null }))
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    expect(screen.getByText('Loading your booking')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Continue to payment/ })).toBeNull()
    expect(screen.queryByPlaceholderText('First name')).toBeNull()
  })

  it('the retry step says plainly not to pay again if they already have', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    expect(screen.getByText(/Already paid\? Please do not pay again/)).toBeTruthy()
  })

  it('un1t.online busy (503) keeps the buyer on the step with a message and the button live', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    answers[CHECKOUT_URL] = { status: 503, body: { success: false, code: 'unavailable', error: 'We could not open the payment page just now. Please try again in a moment.' } }
    render(<PaidTrialFunnel studios={[HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue to payment/ })) })
    await advance(0)
    expect(screen.getByRole('alert').textContent).toMatch(/could not open the payment page/)
    expect(screen.getByRole('button', { name: /Continue to payment/ }).disabled).toBe(false)
  })

  it('inside Facebook the Hatch form says so BEFORE the redirect and copies a link that names the studio; nothing is blocked', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(FB_UA)
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { clipboard: { writeText } }))
    window.history.replaceState(null, '', '/trial?utm_source=fb')
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    expect(screen.getByText(/You will pay on our secure payment page\. Apple Pay and Google Pay may not show inside Facebook/)).toBeTruthy()
    expect(submitButton().disabled).toBe(false)
    const btn = screen.getByRole('button', { name: 'Copy link to open in your browser' })
    expect(btn.getAttribute('type')).toBe('button')
    fireEvent.click(btn)
    await screen.findByRole('button', { name: /Link copied/ })
    const copied = new URL(writeText.mock.calls[0][0])
    expect(copied.searchParams.get('studio')).toBe('hatch')
    expect(copied.searchParams.get('utm_source')).toBe('fb')
    expect(copied.searchParams.get('purchase')).toBeNull()
  })

  it('the retry step carries the hint too, and its link names the purchase without the return markers', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone) Instagram 350.0.0.0')
    window.history.replaceState(null, '', `/trial?purchase=${PURCHASE_ID}&studio=hatch&cancelled=1`)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} cancelled hatchTerms={HATCH_TERMS} />)
    await advance(0)
    expect(screen.getByText(/may not show inside Instagram/)).toBeTruthy()
    // No clipboard here: the link is shown to copy by hand.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy link to open in your browser' })) })
    await advance(0)
    const link = new URL(screen.getByLabelText('Link to this page').value)
    expect(link.searchParams.get('purchase')).toBe(PURCHASE_ID)
    expect(link.searchParams.get('studio')).toBe('hatch')
    expect(link.searchParams.get('cancelled')).toBeNull()
    expect(link.searchParams.get('paid')).toBeNull()
  })

  it('an ordinary browser, and the Stillorgan form, see no Hatch hint', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    expect(screen.queryByText(/secure payment page\. Apple Pay/)).toBeNull()
    cleanup()
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(FB_UA)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" hatchTerms={HATCH_TERMS} />)
    await pickClass()
    expect(screen.queryByText(/secure payment page\. Apple Pay/)).toBeNull()
  })

  it("first touch: the visit's click id and UTMs ride a later attempt whose URL has none", async () => {
    // The ad click's landing page, earlier in this tab.
    window.history.replaceState(null, '', '/trial?utm_source=ig&utm_campaign=reset&fbclid=CLICK123')
    const first = render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    first.unmount()
    // Back from a cancelled checkout: the URL carries nothing.
    window.history.replaceState(null, '', `/trial?purchase=${PURCHASE_ID}&studio=stillorgan&cancelled=1`)
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, checkout: { provider: 'revolut', token: 't' }, amount_cents: 3900, currency: 'EUR', product_name: 'The 14 Day Reset' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} cancelled />)
    await pickClass(0)
    fillDetails()
    fireEvent.click(submitButton())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].body.attribution).toMatchObject({ utm_source: 'ig', utm_campaign: 'reset', fbclid: 'CLICK123', ad_provider: 'meta' })
  })

  it('first touch is first: a later page load with other values does not replace them, and the preview stores nothing', async () => {
    window.history.replaceState(null, '', '/trial?utm_campaign=first&fbclid=ONE')
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />).unmount()
    window.history.replaceState(null, '', '/trial?utm_campaign=second&fbclid=TWO&utm_term=late')
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />).unmount()
    expect(JSON.parse(window.sessionStorage.getItem('un1t_visit_attribution'))).toEqual({ utm_campaign: 'first', fbclid: 'ONE', utm_term: 'late' })

    window.sessionStorage.clear()
    window.history.replaceState(null, '', '/trial?utm_campaign=editor&fbclid=X')
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" preview />).unmount()
    expect(window.sessionStorage.getItem('un1t_visit_attribution')).toBeNull()
  })

  it("the browser Lead is also sent to the chosen studio's own pixel", async () => {
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'active_member', error: 'Already a member.', help: { cta_label: 'I need help' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN, { ...HATCH, metaPixelId: '39174085025538525' }]} initialStudio="hatch" />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    await screen.findByText('Already a member.')
    expect(fireBrowserLead).toHaveBeenCalledWith(expect.objectContaining({ pixelIds: ['39174085025538525'] }))
  })
})

// TRIALSTEPS.1 — every step the card reports to the Pixel is also saved by the
// CRM (POST /api/public/funnel-event, funnel 'trial'), under the studio the
// card is on, with the ad tags the visit arrived with and nothing that says
// who the visitor is. The Pixel and Vercel are told what they always were.
describe('TRIALSTEPS.1 — the steps are saved by the CRM', () => {
  const PAY = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, checkout: { provider: 'revolut', token: 'tok' }, amount_cents: 3900, currency: 'EUR', product_name: 'The 14 Day Reset' } } }
  const AD_QUERY = 'utm_campaign=reset&utm_content=reset-video-1&utm_term=broad&utm_source=ig&utm_medium=paid&meta_ad_id=120000000000000001&fbclid=CLICK1'
  const FB_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]'
  const names = () => steps.map((s) => s.step)
  const stepCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]) === '/api/public/funnel-event')
  afterEach(() => { vi.restoreAllMocks() })

  async function toStillorganCheckout(props = {}) {
    answers['/api/public/trial-purchases'] = PAY
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" {...props} />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    await screen.findByTestId('checkout')
  }

  it('a buyer from an ad leaves one row per step, each under the studio with the ad tags and one session id', async () => {
    window.history.replaceState(null, '', `/trial?studio=stillorgan&${AD_QUERY}`)
    await toStillorganCheckout()
    act(() => { checkout.props.onPaid() })
    expect(names()).toEqual(['view', 'class_chosen', 'form_start', 'checkout_view', 'paid'])
    const sid = steps[0].session_id
    expect(sid).toMatch(/^[a-z0-9]+-[a-z0-9]+$/)
    for (const s of steps) {
      expect(s).toEqual({
        location_path: 'stillorgan', funnel: 'trial', step: s.step, session_id: sid,
        ad_provider: 'meta', ad_external_id: '120000000000000001',
        utm_campaign: 'reset', utm_content: 'reset-video-1', utm_term: 'broad',
        meta: { studio: 'stillorgan', device: 'computer', utm_source: 'ig', utm_medium: 'paid' },
      })
    }
  })

  it('a visitor with no ad tags leaves rows that name the studio and the session, and no ad', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" />)
    await pickClass()
    expect(names()).toEqual(['view', 'class_chosen'])
    for (const s of steps) {
      expect(s).toEqual({ location_path: 'stillorgan', funnel: 'trial', step: s.step, session_id: steps[0].session_id, meta: { studio: 'stillorgan', device: 'computer' } })
    }
  })

  it('no step says who the visitor is: not a name, an email, a phone number, a click id or a purchase', async () => {
    window.history.replaceState(null, '', `/trial?studio=stillorgan&${AD_QUERY}`)
    await toStillorganCheckout()
    act(() => { checkout.props.onPaid() })
    expect(posts[0].body).toMatchObject({ first_name: 'Sam', last_name: 'Byrne', email: 'sam@example.com', phone: '0871234567' })
    expect(steps).toHaveLength(5)
    const sent = JSON.stringify(steps)
    for (const secret of ['Sam', 'Byrne', 'sam@example.com', '0871234567', 'CLICK1', PURCHASE_ID, 'lead-id-123']) expect(sent).not.toContain(secret)
    const allowed = ['location_path', 'page', 'studio', 'funnel', 'step', 'session_id', 'ad_provider', 'ad_external_id', 'utm_campaign', 'utm_content', 'utm_term', 'meta']
    for (const s of steps) {
      expect(Object.keys(s).filter((k) => !allowed.includes(k))).toEqual([])
      expect(Object.keys(s.meta).filter((k) => !['studio', 'device', 'code', 'utm_source', 'utm_medium'].includes(k))).toEqual([])
    }
  })

  it('on a page, a Hatch Street buyer is saved by the page and the studio\'s public path, up to the hand-over to the hosted checkout', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, search: '', pathname: '/trial', assign })
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: true, data: { purchaseId: 'p-1', redirect_url: 'https://checkout.example.test/c/abc', amount_cents: 3900, currency: 'EUR', product_name: 'The UN1T Trial' } } }
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, publicPath: 'stillorgan' }, { ...HATCH, publicPath: 'hatch-street' }]} initialStudio="hatch" hatchTerms={HATCH_TERMS} page="trial" />)
    await pickClass()
    fillDetails()
    fireEvent.click(screen.getByRole('checkbox', { name: /I accept Hatch Street's/ }))
    fireEvent.click(submitButton())
    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(names()).toEqual(['view', 'class_chosen', 'form_start', 'checkout_view', 'hatch_redirect'])
    for (const s of steps) {
      expect(s).toMatchObject({ page: 'trial', studio: 'hatch-street', funnel: 'trial', meta: { studio: 'hatch', device: 'computer' } })
      expect(s).not.toHaveProperty('location_path')
    }
  })

  it('a studio page\'s own card is saved by that page', async () => {
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, publicPath: 'stillorgan' }]} initialStudio="stillorgan" page="stillorgan" returnPath="/stillorgan" />)
    await screen.findByRole('button', { name: /Mon, 5 Jan/ })
    expect(steps).toEqual([{ page: 'stillorgan', studio: 'stillorgan', funnel: 'trial', step: 'view', session_id: steps[0].session_id, meta: { studio: 'stillorgan', device: 'computer' } }])
  })

  // The page opened on the studio choice (no `?studio=`, as the ads always
  // carry). No studio is chosen yet and a row has to belong to one, so the
  // landing is saved once under each studio the choice offers.
  it('a page that opens on the studio choice is saved as picker_view under each studio it offers, before anything is chosen', async () => {
    window.history.replaceState(null, '', `/trial?${AD_QUERY}`)
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} />)
    const sid = steps[0]?.session_id
    expect(sid).toMatch(/^[a-z0-9]+-[a-z0-9]+$/)
    const ad = { ad_provider: 'meta', ad_external_id: '120000000000000001', utm_campaign: 'reset', utm_content: 'reset-video-1', utm_term: 'broad' }
    expect(steps).toEqual([
      { location_path: 'stillorgan', funnel: 'trial', step: 'picker_view', session_id: sid, ...ad, meta: { studio: 'stillorgan', device: 'computer', utm_source: 'ig', utm_medium: 'paid' } },
      { location_path: 'hatch-street', funnel: 'trial', step: 'picker_view', session_id: sid, ...ad, meta: { studio: 'hatch', device: 'computer', utm_source: 'ig', utm_medium: 'paid' } },
    ])
  })

  it('on a page, the studio choice is saved by the page and each studio\'s public path', async () => {
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, publicPath: 'stillorgan' }, { ...HATCH, publicPath: 'hatch-street' }]} page="trial" />)
    const sid = steps[0]?.session_id
    expect(steps).toEqual([
      { page: 'trial', studio: 'stillorgan', funnel: 'trial', step: 'picker_view', session_id: sid, meta: { studio: 'stillorgan', device: 'computer' } },
      { page: 'trial', studio: 'hatch-street', funnel: 'trial', step: 'picker_view', session_id: sid, meta: { studio: 'hatch', device: 'computer' } },
    ])
  })

  it('a studio that is not for sale is not on the choice, so it gets no picker_view; a page that sells nowhere saves nothing', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, { ...HATCH, sellable: false }]} />).unmount()
    expect(steps.map((s) => [s.step, s.location_path])).toEqual([['picker_view', 'stillorgan']])
    steps.length = 0
    render(<PaidTrialFunnel studios={[{ ...STILLORGAN, sellable: false }, { ...HATCH, sellable: false }]} />)
    expect(steps).toEqual([])
  })

  it('choosing on the studio choice saves that studio\'s view and the choice; going back to the choice is not a second landing', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} />)
    expect(names()).toEqual(['picker_view', 'picker_view'])
    steps.length = 0
    fireEvent.click(screen.getByRole('button', { name: /Hatch Street/ }))
    expect(names()).toEqual(['view', 'studio_chosen'])
    for (const s of steps) expect(s).toMatchObject({ location_path: 'hatch-street', meta: { studio: 'hatch', device: 'computer' } })
    // Changing studio: the other studio's view and choice are its own rows.
    fireEvent.click(screen.getByRole('button', { name: 'Change studio' }))
    fireEvent.click(screen.getByRole('button', { name: /Stillorgan Village/ }))
    expect(names()).toEqual(['view', 'studio_chosen', 'view', 'studio_chosen'])
    for (const s of steps.slice(2)) expect(s).toMatchObject({ location_path: 'stillorgan', meta: { studio: 'stillorgan', device: 'computer' } })
    // Back again: the choice is saved, the view is not counted twice.
    fireEvent.click(screen.getByRole('button', { name: 'Change studio' }))
    fireEvent.click(screen.getByRole('button', { name: /Hatch Street/ }))
    expect(names()).toEqual(['view', 'studio_chosen', 'view', 'studio_chosen', 'studio_chosen'])
    expect(steps[4]).toMatchObject({ location_path: 'hatch-street', meta: { studio: 'hatch', device: 'computer' } })
    expect(new Set(steps.map((s) => s.session_id)).size).toBe(1)
  })

  it('a page that opens with the studio already chosen, as the ads send people, has no picker_view', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" hatchTerms={HATCH_TERMS} />)
    await screen.findByRole('button', { name: /Mon, 5 Jan/ })
    expect(steps.map((s) => [s.step, s.location_path])).toEqual([['view', 'hatch-street']])
  })

  it('a visitor who arrived on one studio and changes to the other is seen at both', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" />)
    fireEvent.click(screen.getByRole('button', { name: 'Change studio' }))
    fireEvent.click(screen.getByRole('button', { name: /Hatch Street/ }))
    expect(steps.map((s) => [s.step, s.location_path])).toEqual([['view', 'stillorgan'], ['view', 'hatch-street'], ['studio_chosen', 'hatch-street']])
  })

  it('carrying on without a class is its own step', async () => {
    classList = { success: true, data: { classes: [], campaign: { configured: true, timetable_unavailable: false } } }
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Continue without picking a class' }))
    expect(names()).toEqual(['view', 'class_skipped'])
  })

  it('a refusal is saved with its reason, and the request for help after it', async () => {
    vi.mocked(trackFunnelStep).mockClear()
    answers['/api/public/trial-purchases'] = { status: 200, body: { success: false, code: 'trial_used', error: 'Had one.', help: { cta_label: 'I need help' } } }
    answers['/api/public/trial-purchases/help'] = { status: 200, body: { success: true, data: { message: 'We will call.', purchaseId: 'p-help' } } }
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />)
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    await screen.findByText('Had one.')
    fireEvent.click(screen.getByRole('button', { name: 'I need help' }))
    await screen.findByText('We will call.')
    expect(names()).toEqual(['view', 'class_chosen', 'form_start', 'refused', 'help_sent'])
    expect(steps[3].meta).toEqual({ studio: 'stillorgan', device: 'computer', code: 'trial_used' })
    expect(steps[4].meta).toEqual({ studio: 'stillorgan', device: 'computer' })
    expect(vi.mocked(trackFunnelStep).mock.calls).toEqual([
      ['trial_view'],
      ['trial_class_chosen', { studio: 'stillorgan' }],
      ['trial_refused', { studio: 'stillorgan', code: 'trial_used' }],
      ['trial_help_sent', { studio: 'stillorgan' }],
    ])
  })

  it('a checkout put back in front of a returning Stillorgan buyer is a step', async () => {
    vi.useFakeTimers()
    pollData = { resumable: true, checkout: { provider: 'revolut', token: 'tok-resume', url: null }, product_name: 'The 14 Day Reset' }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} resumePurchaseId={PURCHASE_ID} />)
    await advance(300)
    await advance(3000)
    expect(screen.getByTestId('checkout')).toBeTruthy()
    expect(steps.map((s) => [s.step, s.location_path])).toEqual([['view', 'stillorgan'], ['checkout_resumed', 'stillorgan']])
  })

  it('a Hatch buyer back without paying: the "continue to payment" screen and the way back to the checkout are steps', async () => {
    vi.useFakeTimers()
    pollData = { retryable: true }
    window.history.replaceState(null, '', `/trial?studio=hatch&purchase=${PURCHASE_ID}`)
    const assign = vi.fn()
    vi.stubGlobal('location', Object.assign(new URL(window.location.href), { assign }))
    answers[`/api/public/trial-purchases/${PURCHASE_ID}/checkout`] = { status: 200, body: { success: true, data: { purchaseId: PURCHASE_ID, redirect_url: 'https://checkout.example.test/c/again', reused: true } } }
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="hatch" resumePurchaseId={PURCHASE_ID} hatchTerms={HATCH_TERMS} />)
    await advance(400)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Continue to payment/ })) })
    await advance(0)
    expect(assign).toHaveBeenCalledWith('https://checkout.example.test/c/again')
    expect(steps.map((s) => [s.step, s.location_path])).toEqual([['view', 'hatch-street'], ['hatch_retry_view', 'hatch-street'], ['hatch_retry', 'hatch-street']])
  })

  it('copying the link inside Facebook is a step', async () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(FB_UA)
    vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { clipboard: { writeText: vi.fn(async () => {}) } }))
    await toStillorganCheckout()
    fireEvent.click(screen.getByRole('button', { name: 'Copy link to open in your browser' }))
    await screen.findByRole('button', { name: /Link copied/ })
    expect(names()).toEqual(['view', 'class_chosen', 'form_start', 'checkout_view', 'copy_link'])
  })

  it('the session id is kept for the tab, so a reload or a return from a checkout is the same visit', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" />).unmount()
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" resumePurchaseId={PURCHASE_ID} cancelled />)
    expect(names()).toEqual(['view', 'view'])
    expect(steps[1].session_id).toBe(steps[0].session_id)
  })

  it('with no session storage the steps are still saved, under one id for the page load', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('denied') })
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" />)
    await pickClass()
    expect(names()).toEqual(['view', 'class_chosen'])
    expect(steps[0].session_id).toMatch(/^[a-z0-9]+-[a-z0-9]+$/)
    expect(steps[1].session_id).toBe(steps[0].session_id)
  })

  // The step endpoint here is a plain function, not a spy: a spy handles the
  // rejection of a promise it returns, which would hide a missing handler.
  it.each([
    ['fails', () => Promise.reject(new Error('offline'))],
    ['cannot be called at all', () => { throw new TypeError('no fetch here') }],
  ])('a step endpoint that %s never gets in the way of buying, and nothing is left unhandled', async (_how, down) => {
    const tried = []
    const unhandled = []
    const onUnhandled = (e) => unhandled.push(e)
    process.on('unhandledRejection', onUnhandled)
    vi.stubGlobal('fetch', (url, init) => {
      if (String(url) !== '/api/public/funnel-event') return fetchMock(url, init)
      tried.push(JSON.parse(init.body).step)
      return down()
    })
    try {
      await toStillorganCheckout()
      act(() => { checkout.props.onPaid() })
      expect(screen.getByText('Payment received')).toBeTruthy()
      await new Promise((r) => setTimeout(r, 0)) // the moment Node reports a rejection nobody handled
    } finally { process.off('unhandledRejection', onUnhandled) }
    expect(tried).toEqual(['view', 'class_chosen', 'form_start', 'checkout_view', 'paid']) // each tried once, none retried
    expect(unhandled).toEqual([])
  })

  it("the editor's preview saves nothing, reports nothing and keeps no session id", async () => {
    vi.mocked(trackFunnelStep).mockClear()
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} preview />)
    fireEvent.click(screen.getByRole('button', { name: /Stillorgan Village/ }))
    await pickClass()
    expect(screen.getByPlaceholderText('First name').disabled).toBe(true)
    expect(stepCalls()).toHaveLength(0)
    expect(trackFunnelStep).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem('campaign_sid')).toBeNull()
  })

  it('the Pixel and Vercel are told exactly what they were told before', async () => {
    vi.mocked(trackFunnelStep).mockClear()
    answers['/api/public/trial-purchases'] = PAY
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} />)
    fireEvent.click(screen.getByRole('button', { name: /Stillorgan Village/ }))
    await pickClass()
    fillDetails()
    fireEvent.click(submitButton())
    await screen.findByTestId('checkout')
    act(() => { checkout.props.onPaid() })
    expect(vi.mocked(trackFunnelStep).mock.calls).toEqual([
      ['trial_view'],
      ['trial_studio_chosen', { studio: 'stillorgan' }],
      ['trial_class_chosen', { studio: 'stillorgan' }],
      ['trial_checkout_view', { studio: 'stillorgan' }],
      ['trial_paid', { studio: 'stillorgan' }],
    ])
  })
})

describe('TRIALTOP.1 — an ad link that names the studio', () => {
  it('opens on step 1 of 2 with the price before the classes; Change studio makes it 3 steps', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" />)
    expect(screen.getByText('Step 1 of 2')).toBeTruthy()
    const price = screen.getByText('€39')
    const title = screen.getByRole('heading', { name: 'Pick your first class' })
    expect(price.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Change studio' }))
    fireEvent.click(screen.getByRole('button', { name: /Hatch Street/ }))
    expect(screen.getByText('Step 2 of 3')).toBeTruthy()
  })
})

describe('TRIALPHONE.1 — the compact card', () => {
  const compactProps = { compact: true, priceInHero: true, phoneNote: 'If you join after, the €39 comes off your first month.' }
  const setWidth = (w) => { Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: w }) }
  afterEach(() => { setWidth(1024); delete Element.prototype.scrollIntoView })

  it('numbers the class step for a phone and leaves the price to the hero there', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" {...compactProps} />)
    await screen.findByRole('button', { name: /Mon, 5 Jan/ })
    expect(screen.getByText('1.', { exact: false, selector: 'span.sm\\:hidden' })).toBeTruthy()
    expect(screen.getByText('€39').parentElement.className).toContain('hidden sm:block')
    expect(screen.getByRole('button', { name: 'Change studio' })).toBeTruthy()
  })
  it('keeps the price on the card when the hero has none', async () => {
    render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" compact />)
    expect(screen.getByText('€39').parentElement.className).not.toContain('hidden')
  })
  it('the details step has the phone heading, the studio and the hero sub-copy under the button', async () => {
    const { container } = render(<PaidTrialFunnel studios={[STILLORGAN, HATCH]} initialStudio="stillorgan" {...compactProps} />)
    await pickClass()
    expect(container.querySelector('[data-phone-details]').textContent).toContain('2. Your details')
    expect(container.querySelector('[data-phone-note]').textContent).toBe(compactProps.phoneNote)
    expect(screen.getByText('Unlimited classes for 14 days').closest('div').className).toContain('hidden sm:block')
  })
  it('without `compact` none of it is there', async () => {
    const { container } = render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" phoneNote="x" />)
    await pickClass()
    expect(container.querySelector('[data-phone-details]')).toBeNull()
    expect(container.querySelector('[data-phone-note]')).toBeNull()
  })
  it.each([[390, 1], [1280, 0]])('at %ipx wide, picking a class moves the page to the form %i time(s)', async (width, times) => {
    setWidth(width)
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    render(<PaidTrialFunnel studios={[STILLORGAN]} initialStudio="stillorgan" {...compactProps} />)
    await pickClass()
    expect(scroll).toHaveBeenCalledTimes(times)
  })
})
