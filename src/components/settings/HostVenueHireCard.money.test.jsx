// @vitest-environment jsdom
//
// LOOK.7.7: what moves money on the Venue hire card. How much, for which fee,
// under which request id, and how often. Written against the card as it was
// before the redesign.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'

import HostVenueHireCard from './HostVenueHireCard'

const API = '/api/hosts/h1/hire-fees'
const HOST = { id: 'h1', hire_card_brand: 'visa', hire_card_last4: '4242' }
const DUE = { id: 'f1', event_name: 'Winter Throwdown', amount_cents: 15050, currency: 'EUR', status: 'outstanding', state_label: 'Could not be taken', refunded_amount_cents: 0, can_waive: true, can_retry: true, refundable_cents: 0 }
const DUE2 = { ...DUE, id: 'f3', event_name: 'Spring Open', amount_cents: 20000, currency: 'GBP' }
const PAID = { ...DUE, id: 'f2', event_name: 'Autumn Open', status: 'charged', state_label: 'Paid 26 Nov', can_waive: false, can_retry: false, refundable_cents: 15050 }

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
const ok = (data) => reply({ success: true, data })
let calls, lists, answer
beforeEach(() => {
  calls = []
  lists = 0
  answer = async () => ok({})
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (!init.method) { lists += 1; return ok({ fees: [DUE, DUE2, PAID] }) }
    calls.push([init.method, String(url), init.body ? JSON.parse(init.body) : null])
    return answer()
  }))
  let n = 0
  vi.stubGlobal('crypto', { randomUUID: () => `id-${++n}` })
  vi.stubGlobal('confirm', () => { throw new Error('the browser pop-up was used') })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const submit = async (el) => { await act(async () => { fireEvent.submit(el.closest('form')) }) }
const type = (el, value) => fireEvent.change(el, { target: { value } })
const text = () => document.body.textContent.replace(/\s+/g, ' ')
const inRow = (name, action) => within(screen.getByText(new RegExp(name)).closest('li')).getByRole('button', { name: action })
async function open(props = {}) {
  await act(async () => { render(<HostVenueHireCard hostId="h1" host={HOST} canRefund {...props} />) })
}
/** Presses, then answers the question that press asks; returns the question. */
async function pressAndAnswer(el, yes) {
  let asked = null
  vi.stubGlobal('confirm', (q) => { asked = q; return yes })
  await press(el)
  const dialog = screen.queryByRole('dialog')
  if (!dialog) return asked
  asked = dialog.textContent
  const buttons = within(dialog).getAllByRole('button')
  await press(yes ? buttons.at(-1) : buttons.at(-2))
  return asked
}

describe('charging the card now', () => {
  it('asks with the amount, who pays and what for; no sends nothing', async () => {
    await open()
    const asked = await pressAndAnswer(inRow('Winter Throwdown', /Retry now/), false)
    expect(asked).toMatch(/Charge the host's card €150\.50 now for Winter Throwdown\?/)
    expect(calls).toEqual([])
    expect(lists).toBe(1)
  })

  it('yes sends one charge for that fee, no amount of its own, and reads the list again', async () => {
    await open()
    answer = async () => ok({ result: 'charged', message: 'The card was charged.' })
    const asked = await pressAndAnswer(inRow('Spring Open', /Retry now/), true)
    expect(asked).toContain('£200.00')
    expect(calls).toEqual([['POST', `${API}/f3/retry`, null]])
    expect(lists).toBe(2)
    expect(text()).toContain('The card was charged.')
  })

  it('while one charge is out, no second one can start', async () => {
    await open()
    answer = () => new Promise(() => {})
    await pressAndAnswer(inRow('Winter Throwdown', /Retry now/), true)
    for (const b of screen.getAllByRole('button', { name: /Retry now|Waive|Refund/ })) expect(b.disabled).toBe(true)
    await press(inRow('Spring Open', /Retry now/))
    expect(calls).toHaveLength(1)
  })

  it.each([
    ['in_doubt', 'The charge could not be confirmed; it will be checked automatically.'],
    ['no_card', 'The host has no usable card on file.'],
    ['not_live', 'The event is not live, so nothing was charged.'],
  ])('%s: the server\'s own words are shown as a warning, never as done', async (result, message) => {
    await open()
    answer = async () => ok({ result, message })
    await pressAndAnswer(inRow('Winter Throwdown', /Retry now/), true)
    expect(screen.getByText(message).closest('[role=alert],[role=status]').getAttribute('role')).toBe('alert')
  })

  it('a refusal shows its reason', async () => {
    await open()
    answer = async () => reply({ success: false, error: 'This fee is not waiting for a retry.' }, 409)
    await pressAndAnswer(inRow('Winter Throwdown', /Retry now/), true)
    expect(text()).toContain('This fee is not waiting for a retry.')
    expect(lists).toBe(2)
  })
})

describe('refunding', () => {
  const amount = () => screen.getByLabelText(/Amount/)
  const reason = () => screen.getByLabelText(/Reason/)
  const refund = async () => press(inRow('Autumn Open', /Refund/))

  it('starts at everything that can be refunded, in the fee\'s own words, and needs a reason', async () => {
    await open()
    await refund()
    expect(amount().value).toBe('150.50')
    expect(screen.getByRole('dialog').textContent).toMatch(/Autumn Open: up to €150\.50 can be refunded to the host's card/)
    await submit(reason())
    type(reason(), '   ')
    await submit(reason())
    expect(calls).toEqual([])
  })

  it.each([['50', 5000], ['0.29', 29], ['150.50', 15050]])('sends %s as %i cents, once', async (typed, cents) => {
    await open()
    await refund()
    type(amount(), typed)
    type(reason(), ' Event moved ')
    await submit(reason())
    expect(calls).toHaveLength(1)
    expect(calls[0].slice(0, 2)).toEqual(['POST', `${API}/f2/refund`])
    expect(calls[0][2]).toEqual({ amount_cents: cents, reason: 'Event moved', request_id: expect.stringMatching(/^id-\d+$/) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(text()).toContain(`Refunded €${(cents / 100).toFixed(2)}.`)
    expect(lists).toBe(2)
  })

  it.each(['150.51', '0', '-5', ''])('refuses %s before anything is sent', async (typed) => {
    await open()
    await refund()
    type(amount(), typed)
    type(reason(), 'x')
    await submit(reason())
    expect(calls).toEqual([])
    expect(text()).toContain('Enter an amount up to €150.50.')
  })

  it('pressed again after a failure with nothing changed is the same request; a change is a new one', async () => {
    await open()
    await refund()
    type(reason(), 'Event moved')
    answer = async () => reply({ success: false, error: 'Stripe did not answer.' }, 502)
    await submit(reason())
    expect(screen.getByRole('dialog').textContent).toContain('Stripe did not answer.')
    expect(reason().value).toBe('Event moved')
    await submit(reason())
    expect(calls[1][2]).toEqual(calls[0][2])
    type(amount(), '20')
    await submit(reason())
    expect(calls[2][2].request_id).not.toBe(calls[0][2].request_id)
    expect(calls[2][2].amount_cents).toBe(2000)
  })

  it('pressed twice sends one, and the window cannot be closed while it waits', async () => {
    await open()
    await refund()
    type(reason(), 'Event moved')
    answer = () => new Promise(() => {})
    await submit(reason())
    await submit(reason())
    expect(calls).toHaveLength(1)
    await press(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('sent but not recorded is a warning in the server\'s words', async () => {
    await open()
    await refund()
    type(reason(), 'x')
    answer = async () => ok({ recorded: false })
    await submit(reason())
    expect(text()).toContain('Refund sent. Press Refund on this fee again to update the record; no second refund will be made.')
  })

  it('a browser that cannot make a request id sends nothing', async () => {
    vi.stubGlobal('crypto', {})
    await open()
    await refund()
    type(reason(), 'x')
    await submit(reason())
    expect(calls).toEqual([])
    expect(text()).toContain('cannot make a refund request id')
  })
})

describe('waiving, and the card', () => {
  it('a waive names the fee and the amount, is sent once, and keeps the reason when refused', async () => {
    await open()
    await press(inRow('Winter Throwdown', /Waive/))
    expect(screen.getByRole('dialog').textContent).toMatch(/Winter Throwdown: €150\.50\. The host will not be charged/)
    const reason = screen.getByLabelText(/Reason/)
    await submit(reason)
    expect(calls).toEqual([])
    type(reason, ' Agreed by phone ')
    answer = async () => reply({ success: false, error: 'It is being charged.' }, 409)
    await submit(reason)
    expect(screen.getByRole('dialog').textContent).toContain('It is being charged.')
    expect(screen.getByLabelText(/Reason/).value).toBe(' Agreed by phone ')
    answer = async () => ok({})
    await submit(screen.getByLabelText(/Reason/))
    expect(calls).toEqual(Array(2).fill(['POST', `${API}/f1/waive`, { reason: 'Agreed by phone' }]))
    expect(text()).toContain('Fee waived.')
  })

  it('removing the card asks first, is sent once and tells the page', async () => {
    const changed = vi.fn()
    await open({ onHostChanged: changed })
    const asked = await pressAndAnswer(screen.getByRole('button', { name: /Remove card/ }), false)
    expect(asked).toMatch(/Remove this host's saved card\?/)
    expect(asked).toMatch(/Nothing more is charged until the host adds a card and agrees again/)
    expect(calls).toEqual([])
    await pressAndAnswer(screen.getByRole('button', { name: /Remove card/ }), true)
    expect(calls).toEqual([['DELETE', '/api/hosts/h1/hire-card', null]])
    expect(changed).toHaveBeenCalledTimes(1)
    expect(text()).toContain('Card removed.')
  })
})

// A dropped connection, an unreadable answer and the server's fixed crash
// sentence all leave the money unknown.
describe('an answer that never came', () => {
  const LOST = [
    ['the connection dropped', async () => { throw new TypeError('Failed to fetch') }],
    ['the answer was not readable', async () => ({ ok: false, status: 504, json: async () => { throw new SyntaxError('<') } })],
    ['the server crashed', async () => reply({ success: false, error: 'Something went wrong. Try again.' }, 500)],
  ]

  it.each(LOST)('%s: a charge is "not known", and says where to look', async (_, lost) => {
    await open()
    answer = lost
    await pressAndAnswer(inRow('Winter Throwdown', /Retry now/), true)
    expect(screen.getByRole('alert').textContent).toMatch(/not known whether the host's card was charged.*in Stripe, before trying again/)
    expect(calls).toHaveLength(1)
    expect(lists).toBe(2)
  })

  it.each(LOST)('%s: a refund is "not known", keeps the window and the same request', async (_, lost) => {
    await open()
    await press(inRow('Autumn Open', /Refund/))
    type(screen.getByLabelText(/Amount/), '20')
    type(screen.getByLabelText(/Reason/), 'Event moved')
    answer = lost
    await submit(screen.getByLabelText(/Reason/))
    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toMatch(/not known whether the refund was made/)
    expect(screen.getByLabelText(/Amount/).value).toBe('20')
    expect(screen.getByLabelText(/Reason/).value).toBe('Event moved')
    await submit(screen.getByLabelText(/Reason/))
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0])
  })

  it('a waive and a card removal are "not known" too', async () => {
    await open()
    answer = LOST[0][1]
    await pressAndAnswer(screen.getByRole('button', { name: /Remove card/ }), true)
    expect(text()).toContain('not known whether the card was removed')
    await press(inRow('Winter Throwdown', /Waive/))
    type(screen.getByLabelText(/Reason/), 'Agreed')
    await submit(screen.getByLabelText(/Reason/))
    expect(text()).toContain('not known whether the fee was waived')
    expect(screen.getByLabelText(/Reason/).value).toBe('Agreed')
  })
})
