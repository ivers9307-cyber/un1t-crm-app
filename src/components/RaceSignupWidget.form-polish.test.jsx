// @vitest-environment jsdom
//
// EVENTFORM.1 — the event signup form's buyer fields, the phone that an event
// may make optional, the promo code's Apply button, and where the bot check
// sits (in the form, not in the corner the mobile sticky bar covers).

import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, act } from '@testing-library/react'
import RaceSignupWidget from './RaceSignupWidget.jsx'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

// The bot check's token, as the form's hook hands it out: one per call.
let tokenN = 0
vi.mock('./useTurnstile.jsx', () => ({
  useTurnstile: () => ({ headers: async () => ({ 'cf-turnstile-response': `tok-${++tokenN}` }), attachSlot: () => {} }),
}))

const BASE = {
  id: 'ev-1', name: 'Run club social', slug: 'run-social', kind: 'workshop', race_date: '2026-12-28',
  allowed_team_sizes: [1, 2, 3], waves: [{ id: 'w1', start_time: '10:00:00', label: null, is_full: false }],
  registration_state: 'open', payment_currency: 'EUR', members_only: false, organization_name: 'Example Studios',
  host_name: 'Example Run Club', member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 1800,
  booking_fee_cents_per_ticket: 200, phone_required: false,
}
const RACE = { ...BASE, kind: 'race', allowed_team_sizes: [2, 4], host_name: null, booking_fee_cents_per_ticket: null }

const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => body,
})

let calls
/** Render with the event read answered; `answers` maps a URL ending to a response (or a function of the request body). */
async function renderWith(race = {}, answers = {}) {
  calls = []
  vi.stubGlobal('fetch', vi.fn((url, init) => {
    const u = String(url)
    const body = init?.body ? JSON.parse(init.body) : null
    calls.push({ url: u, body, headers: init?.headers || {} })
    for (const [ending, answer] of Object.entries(answers)) {
      if (u.endsWith(ending)) return Promise.resolve(typeof answer === 'function' ? answer(body) : answer)
    }
    if (u.endsWith('/view')) return Promise.resolve(jsonRes({ success: true }))
    return Promise.resolve(jsonRes({ success: true, data: { ...BASE, ...race } }))
  }))
  const view = render(<RaceSignupWidget slug="run-social" />)
  await screen.findByLabelText('Your email')
  return view
}
const submitLabels = () => [...document.querySelectorAll('button[type="submit"]')].map((b) => b.textContent)
const sent = (ending) => calls.filter((c) => c.url.endsWith(ending))
const type = (el, value) => fireEvent.change(el, { target: { value } })
const fillBuyer = ({ phone } = {}) => {
  type(screen.getByLabelText('Your name'), 'Runner One')
  type(screen.getByLabelText('Your email'), 'runner1@example.test')
  if (phone != null) type(screen.getByLabelText(/^Your phone/), phone)
}
const submit = async () => { await act(async () => { fireEvent.submit(document.querySelector('form')) }) }

afterEach(() => { cleanup(); vi.unstubAllGlobals(); tokenN = 0; push.mockClear() })

describe('event signup — the buyer fields', () => {
  it('each has a label, a type and the autofill name for the buyer', async () => {
    await renderWith()
    const name = screen.getByLabelText('Your name')
    expect(name.getAttribute('autocomplete')).toBe('name')
    expect(name.getAttribute('enterkeyhint')).toBe('next')

    const email = screen.getByLabelText('Your email')
    expect(email.type).toBe('email')
    expect(email.getAttribute('inputmode')).toBe('email')
    expect(email.getAttribute('autocomplete')).toBe('email')
    expect(email.getAttribute('autocapitalize')).toBe('none')
    expect(email.getAttribute('spellcheck')).toBe('false')

    const phone = screen.getByLabelText(/^Your phone/)
    expect(phone.type).toBe('tel')
    expect(phone.getAttribute('inputmode')).toBe('tel')
    expect(phone.getAttribute('autocomplete')).toBe('tel')
    // The look is unchanged: the placeholder is still the visible prompt.
    expect(name.placeholder).toBe('Your name *')
    expect(email.placeholder).toBe('Your email *')
  })

  it("other people's rows are labelled and never autofilled with the buyer's details", async () => {
    await renderWith(RACE)
    fireEvent.click(screen.getByRole('button', { name: /^4-/ }))
    for (const n of ['2nd', '3rd', '4th']) {
      const name = screen.getByLabelText(`${n} name`)
      const email = screen.getByLabelText(`${n} email`)
      expect(name.getAttribute('autocomplete')).toBe('off')
      expect(email.getAttribute('autocomplete')).toBe('off')
      expect(email.type).toBe('email')
      expect(email.getAttribute('autocapitalize')).toBe('none')
      expect(email.getAttribute('spellcheck')).toBe('false')
      // Nothing in the field's name invites the browser to fill "name"/"email".
      expect(name.getAttribute('name')).not.toMatch(/name|email/)
      expect(email.getAttribute('name')).not.toMatch(/name|email/)
    }
    expect(screen.getByLabelText(/^Team name/).getAttribute('autocomplete')).toBe('off')
  })

  it('an error is tied to its field', async () => {
    await renderWith({ phone_required: true })
    await submit()
    for (const label of ['Your name', 'Your email', 'Your phone']) {
      const field = screen.getByLabelText(label)
      expect(field.getAttribute('aria-invalid')).toBe('true')
      const described = document.getElementById(field.getAttribute('aria-describedby'))
      expect(described).toBeTruthy()
      expect(described.textContent.length).toBeGreaterThan(0)
    }
    expect(document.getElementById(screen.getByLabelText('Your phone').getAttribute('aria-describedby')).textContent).toBe('Phone number is required')
    expect(sent('/register')).toHaveLength(0)
  })

  it('a field with no error carries no error attributes', async () => {
    await renderWith()
    const name = screen.getByLabelText('Your name')
    expect(name.hasAttribute('aria-invalid')).toBe(false)
    expect(name.hasAttribute('aria-describedby')).toBe(false)
  })

  it('every button in the form that is not the submit says so', async () => {
    await renderWith(RACE)
    const form = document.querySelector('form')
    const types = [...form.querySelectorAll('button')].map((b) => b.getAttribute('type'))
    expect(types.filter((t) => t === 'submit')).toHaveLength(1)
    expect(types.every((t) => t === 'submit' || t === 'button')).toBe(true)
  })
})

describe('event signup — the phone, by the event', () => {
  it('optional: marked so, not required, and a booking goes without one', async () => {
    await renderWith({ phone_required: false }, { '/register': jsonRes({ success: true, data: { registration_id: 'r1', payment: { id: 'p1', free: false } } }) })
    const phone = screen.getByLabelText('Your phone (optional)')
    expect(phone.placeholder).toBe('Your phone (optional)')
    expect(phone.required).toBe(false)
    fillBuyer()
    await submit()
    await waitFor(() => expect(sent('/register')).toHaveLength(1))
    expect(sent('/register')[0].body).not.toHaveProperty('captain_phone')
  })

  it('optional: a number that is typed is still checked, and sent when it is one', async () => {
    await renderWith({ phone_required: false }, { '/register': jsonRes({ success: true, data: { registration_id: 'r1', payment: { id: 'p1', free: false } } }) })
    fillBuyer({ phone: '123' })
    await submit()
    expect(document.body.textContent).toContain('Enter a valid phone number')
    expect(sent('/register')).toHaveLength(0)
    type(screen.getByLabelText(/^Your phone/), ' 087 000 0000 ')
    await submit()
    await waitFor(() => expect(sent('/register')).toHaveLength(1))
    expect(sent('/register')[0].body.captain_phone).toBe('087 000 0000')
  })

  for (const [label, setting] of [['required', { phone_required: true }], ['an event read without the setting', { phone_required: undefined }]]) {
    it(`${label}: the field is required and an empty one stops the booking`, async () => {
      await renderWith(setting)
      const phone = screen.getByLabelText('Your phone')
      expect(phone.placeholder).toBe('Your phone *')
      expect(phone.required).toBe(true)
      fillBuyer()
      await submit()
      expect(document.body.textContent).toContain('Phone number is required')
      expect(sent('/register')).toHaveLength(0)
    })
  }

  it("the server's refusal of a phone lands on the phone field", async () => {
    await renderWith({ phone_required: false }, {
      '/register': jsonRes({ success: false, code: 'invalid_phone', error: 'Phone number is required', issues: [{ path: 'captain_phone', message: 'Phone number is required' }] }, 400),
    })
    fillBuyer()
    await submit()
    await waitFor(() => expect(screen.getByLabelText(/^Your phone/).getAttribute('aria-invalid')).toBe('true'))
    expect(document.body.textContent).toContain('Phone number is required')
  })
})

describe('event signup — the promo code Apply button', () => {
  const APPLIES = { success: true, data: { applies: true, currency: 'EUR', entry_cents: 1800, discount_cents: 450, total_cents: 1350, booking_fee_cents: 200, payable_cents: 1550 } }
  const code = () => screen.getByLabelText('Promo code')
  const apply = () => screen.getByRole('button', { name: 'Apply' })
  const clickApply = async () => { await act(async () => { fireEvent.click(apply()) }) }

  it('is a plain button beside the code field, off until a code is typed', async () => {
    await renderWith()
    expect(apply().getAttribute('type')).toBe('button')
    expect(apply().disabled).toBe(true)
    type(code(), 'save')
    expect(apply().disabled).toBe(false)
  })

  it('asks the promo-check route about this booking and submits nothing', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
    fireEvent.click(screen.getByRole('button', { name: /^2/ }))
    type(screen.getByLabelText('Your email'), 'runner1@example.test')
    type(code(), ' save ')
    await clickApply()
    expect(sent('/promo-check')).toHaveLength(1)
    expect(sent('/promo-check')[0].body).toEqual({ promo_code: 'save', team_size: 2, emails: ['runner1@example.test', null] })
    expect(sent('/register')).toHaveLength(0)
  })

  it('shows the discount line and the new all-in total, on both submit buttons', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
    expect(submitLabels()).toEqual(['Book and pay €20.00→', 'Book and pay €20.00→'])
    type(code(), 'SAVE')
    await clickApply()
    const text = document.body.textContent
    expect(text).toContain('Code applied: €4.50 off. New total €15.50.')
    expect(text).toContain('Entry€18.00')
    expect(text).toContain('Promo code−€4.50')
    expect(text).toContain('Booking fee€2.00')
    expect(text).toContain('Total€15.50')
    expect(submitLabels()).toHaveLength(2)
    for (const l of submitLabels()) expect(l).toContain('Book and pay €15.50')
  })

  it('a code that brings the total to zero shows no fee and a free booking', async () => {
    await renderWith({}, { '/promo-check': jsonRes({ success: true, data: { applies: true, currency: 'EUR', entry_cents: 1800, discount_cents: 1800, total_cents: 0, booking_fee_cents: 0, payable_cents: 0 } }) })
    type(code(), 'FREE')
    await clickApply()
    const text = document.body.textContent
    expect(text).toContain('Code applied: €18.00 off. Nothing to pay.')
    expect(text).toContain('TotalFree')
    expect(text).not.toContain('Booking fee€')
    for (const l of submitLabels()) expect(l).toContain('Book spot')
  })

  it("a refusal shows the server's one sentence and changes no total", async () => {
    await renderWith({}, { '/promo-check': jsonRes({ success: true, data: { applies: false, message: "This code can't be used for this booking" } }) })
    type(code(), 'NOPE')
    await clickApply()
    expect(screen.getByRole('alert').textContent).toBe("This code can't be used for this booking")
    expect(code().getAttribute('aria-invalid')).toBe('true')
    expect(document.body.textContent).not.toContain('Code applied')
    for (const l of submitLabels()) expect(l).toContain('Book and pay €20.00')
  })

  it('a spent budget and a failed request each say so, and the booking can go on', async () => {
    await renderWith({}, { '/promo-check': jsonRes({ success: false, error: 'Too many attempts. Please wait a few minutes and try again.' }, 429) })
    type(code(), 'SAVE')
    await clickApply()
    expect(screen.getByRole('alert').textContent).toBe('Too many attempts. Please wait a few minutes and try again.')
    cleanup()
    await renderWith({}, { '/promo-check': () => Promise.reject(new Error('offline')) })
    type(code(), 'SAVE')
    await clickApply()
    expect(screen.getByRole('alert').textContent).toMatch(/could not check that code/i)
    expect(apply().disabled).toBe(false)
  })

  it('the applied state goes when the code changes', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
    type(code(), 'SAVE')
    await clickApply()
    expect(document.body.textContent).toContain('Code applied')
    type(code(), 'SAVE2')
    expect(document.body.textContent).not.toContain('Code applied')
    expect(document.body.textContent).not.toContain('Promo code−')
    for (const l of submitLabels()) expect(l).toContain('Book and pay €20.00')
  })

  it('the applied state goes when the seats change', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
    type(code(), 'SAVE')
    await clickApply()
    expect(document.body.textContent).toContain('Code applied')
    fireEvent.click(screen.getByRole('button', { name: /^2/ }))
    expect(document.body.textContent).not.toContain('Code applied')
    for (const l of submitLabels()) expect(l).toContain('Book and pay €40.00')
  })

  it('the applied state goes when an email on the booking changes', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
    type(code(), 'SAVE')
    await clickApply()
    type(screen.getByLabelText('Your email'), 'someone.else@example.test')
    expect(document.body.textContent).not.toContain('Code applied')
  })

  it('Enter in the code field applies the code instead of submitting the form', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
    type(code(), 'SAVE')
    let notPrevented
    await act(async () => { notPrevented = fireEvent.keyDown(code(), { key: 'Enter' }) })
    expect(notPrevented).toBe(false)
    expect(sent('/promo-check')).toHaveLength(1)
    expect(sent('/register')).toHaveLength(0)
  })

  it('the code is still sent on submit, and a refusal there shows beside the field', async () => {
    await renderWith({}, {
      '/promo-check': jsonRes(APPLIES),
      '/register': jsonRes({ success: false, code: 'invalid_promo_code', error: 'That code has reached its limit.' }, 400),
    })
    fillBuyer()
    type(code(), 'SAVE')
    await clickApply()
    await submit()
    await waitFor(() => expect(sent('/register')).toHaveLength(1))
    expect(sent('/register')[0].body.promo_code).toBe('SAVE')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('That code has reached its limit.'))
    expect(document.body.textContent).not.toContain('Code applied')
    // Review 1 — the discount is gone everywhere, not only its status line.
    expect(document.body.textContent).not.toContain('Promo code−')
    expect(document.body.textContent).toContain('Total€20.00')
    expect(submitLabels()).toHaveLength(2)
    for (const l of submitLabels()) expect(l).toContain('Book and pay €20.00')
    // Typing the code's error away does not bring the old answer back.
    type(code(), 'SAVE ')
    for (const l of submitLabels()) expect(l).toContain('Book and pay €20.00')
  })

  // Review 3 — a bot-check token is single use: Apply and Submit each send their own.
  it('Apply and Submit each send their own bot-check token', async () => {
    await renderWith({}, {
      '/promo-check': jsonRes(APPLIES),
      '/register': jsonRes({ success: true, data: { registration_id: 'r1', payment: { id: 'p1', free: false } } }),
    })
    fillBuyer()
    type(code(), 'SAVE')
    await clickApply()
    await submit()
    await waitFor(() => expect(sent('/register')).toHaveLength(1))
    const a = sent('/promo-check')[0].headers['cf-turnstile-response']
    const b = sent('/register')[0].headers['cf-turnstile-response']
    expect(a).toBe('tok-1')
    expect(b).toBe('tok-2')
  })

  // Review 4 — Enter obeys the Apply button's own guard, and never submits.
  describe('Enter in the code field', () => {
    const CHOOSE = { charity_enabled: true, charity: { name: 'Example Charity', entry_amount: { enabled: true, min_cents: 500, max_cents: 100000, suggested_cents: 1800 } } }
    const pressEnter = async () => { let r; await act(async () => { r = fireEvent.keyDown(code(), { key: 'Enter' }) }); return r }

    it('does nothing while Apply is off for a missing amount, and does not submit', async () => {
      await renderWith(CHOOSE, { '/promo-check': jsonRes(APPLIES) })
      type(screen.getByLabelText(/entry amount/i), '')
      type(code(), 'SAVE')
      expect(apply().disabled).toBe(true)
      expect(await pressEnter()).toBe(false)
      expect(sent('/promo-check')).toHaveLength(0)
      expect(sent('/register')).toHaveLength(0)
    })

    it('does nothing with an empty code, and does not submit', async () => {
      await renderWith({}, { '/promo-check': jsonRes(APPLIES) })
      expect(await pressEnter()).toBe(false)
      expect(sent('/promo-check')).toHaveLength(0)
      expect(sent('/register')).toHaveLength(0)
    })
  })
})

// Review 2 — the register route resumes a live unpaid booking before it prices
// anything, so a code typed now is not on that payment. The form says so.
describe('event signup — a resumed booking and a promo code', () => {
  const RESUMED = jsonRes({ success: true, data: { registration_id: 'r1', payment: { id: 'p-old', free: false, status: 'pending', resumed: true } }, message: 'You have already started booking.' })
  const APPLIES = { success: true, data: { applies: true, currency: 'EUR', entry_cents: 1800, discount_cents: 450, total_cents: 1350, booking_fee_cents: 200, payable_cents: 1550 } }
  const went = () => push.mock.calls.map(([u]) => u)

  it('with a code applied: no silent move to the old payment, a notice and a button', async () => {
    await renderWith({}, { '/promo-check': jsonRes(APPLIES), '/register': RESUMED })
    fillBuyer()
    type(screen.getByLabelText('Promo code'), 'SAVE')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Apply' })) })
    await submit()
    await waitFor(() => expect(sent('/register')).toHaveLength(1))
    const notice = await screen.findByTestId('resumed-notice')
    expect(went()).toEqual([])
    expect(notice.textContent).toMatch(/unpaid booking/i)
    expect(notice.textContent).toMatch(/original price/i)
    expect(notice.textContent).toMatch(/code was not applied/i)
    // The discount is no longer shown as if it were on the payment.
    expect(document.body.textContent).not.toContain('Code applied')
    for (const l of submitLabels()) expect(l).toContain('Book and pay €20.00')
    const go = screen.getByRole('button', { name: 'Continue to payment' })
    expect(go.getAttribute('type')).toBe('button')
    fireEvent.click(go)
    expect(went()).toEqual(['/event-pay/p-old'])
  })

  it('with a code typed but not applied: the same notice', async () => {
    await renderWith({}, { '/register': RESUMED })
    fillBuyer()
    type(screen.getByLabelText('Promo code'), 'SAVE')
    await submit()
    await screen.findByTestId('resumed-notice')
    expect(went()).toEqual([])
  })

  it('with no code: straight to the resumed payment, as before', async () => {
    await renderWith({}, { '/register': RESUMED })
    fillBuyer()
    await submit()
    await waitFor(() => expect(went()).toEqual(['/event-pay/p-old']))
    expect(screen.queryByTestId('resumed-notice')).toBeNull()
  })
})

describe('event signup — the bot check and the mobile sticky bar', () => {
  it('the check has a place in the form, in the flow, above the submit button', async () => {
    await renderWith()
    const form = document.querySelector('form')
    const slot = form.querySelector('[data-turnstile-slot]')
    expect(slot).toBeTruthy()
    const submitBtn = form.querySelector('button[type="submit"]')
    // The slot comes before the form's own submit button in the document.
    expect(slot.compareDocumentPosition(submitBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Nothing takes it out of the flow.
    expect(slot.className).not.toMatch(/\b(fixed|absolute|sticky)\b/)
    expect(slot.getAttribute('style') || '').not.toMatch(/position/)
  })

  // Review 5 — an empty slot adds no gap: it is not an item of a spaced stack.
  it('the empty slot is not a child of a spaced stack', async () => {
    await renderWith()
    const slot = document.querySelector('form [data-turnstile-slot]')
    expect(slot.parentElement.className).not.toMatch(/\bspace-y-/)
    expect(slot.className).not.toMatch(/\b(m[tby]?|p[tby]?|h|min-h)-\d/)
  })

  it('the page leaves room under the form for the bar, home-indicator inset included', async () => {
    await renderWith()
    const bar = [...document.querySelectorAll('div')].find((d) => /\bfixed\b/.test(d.className) && /\bbottom-0\b/.test(d.className))
    expect(bar).toBeTruthy()
    expect(bar.style.paddingBottom).toContain('env(safe-area-inset-bottom)')
    const page = document.querySelector('form').closest('[class*="max-w-6xl"]')
    expect(page.className).toContain('pb-[calc(7rem+env(safe-area-inset-bottom))]')
    // The bar is outside the form's scroll container, not over a part of it.
    expect(page.contains(bar)).toBe(false)
  })
})
