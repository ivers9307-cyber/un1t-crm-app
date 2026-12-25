// @vitest-environment jsdom
//
// LOOK.7.7: what the host list, the old review queue, the wallet and the usage
// caps send, and how often. Written against the screens as they were before
// the redesign.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => nav }))

import HostsManager from './HostsManager'
import HostEventReviewQueue from './HostEventReviewQueue'
import AutoTopupForm from './AutoTopupForm'
import WalletTopupButtons from './WalletTopupButtons'
import UsageCapsForm from './UsageCapsForm'

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
const ok = (data) => reply({ success: true, data })
const no = (error, status = 400) => reply({ success: false, error }, status)
const never = () => new Promise(() => {})
let calls, read, answer
beforeEach(() => {
  calls = []
  read = () => ok([])
  answer = () => ok({})
  nav.push.mockClear()
  nav.refresh.mockClear()
  vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
    if (!init.method) return read(String(url))
    calls.push([init.method, String(url), init.body ? JSON.parse(init.body) : null])
    return answer()
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const show = async (el) => { await act(async () => { render(el) }) }
const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const submit = async (el) => { await act(async () => { fireEvent.submit(el.closest('form')) }) }
const type = (el, value) => fireEvent.change(el, { target: { value } })
const button = (name) => screen.getByRole('button', { name })
const text = () => document.body.textContent.replace(/\s+/g, ' ')

describe('the host list', () => {
  const HOSTS = [
    { id: 'h1', name: 'Harbour Runs', payment_provider: 'stripe_connect', stripe_connected_account_id: 'a', charges_enabled: true, payouts_enabled: true, details_submitted: true },
    { id: 'h2', name: 'Pier Club', payment_provider: 'stripe_connect', stripe_connected_account_id: 'b' },
    { id: 'h3', name: 'New Host', payment_provider: 'stripe_connect' },
    { id: 'h4', name: 'House', payment_provider: 'revolut' },
  ]

  it('shows each host with its payout and state, and a row opens the host', async () => {
    read = () => ok(HOSTS)
    await show(<HostsManager />)
    for (const t of ['Harbour Runs', 'Ready to take payments', 'Onboarding incomplete', 'Not connected', 'Stripe Connect', 'Revolut']) expect(text()).toContain(t)
    expect(screen.getByText('Pier Club').closest('a').getAttribute('href')).toBe('/settings/hosts/h2')
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(HOSTS.map((h) => `/settings/hosts/${h.id}`))
  })

  it('a list that could not be read says so, never "No hosts yet"', async () => {
    read = () => no('Could not load the hosts.', 500)
    await show(<HostsManager />)
    expect(text()).toContain('Could not load the hosts.')
    expect(text()).not.toContain('No hosts yet')
    read = () => ok(HOSTS)
    await press(button(/Retry|Try again/))
    expect(text()).toContain('Harbour Runs')
  })

  it('creates one host, paid through Stripe, with the fee in cents, and opens it', async () => {
    await show(<HostsManager />)
    expect(text()).toContain('No hosts yet')
    type(screen.getByLabelText(/^Name/), ' Dublin Run Club ')
    type(screen.getByLabelText('Email'), 'club@example.test')
    type(screen.getByLabelText(/Booking fee per ticket/), '2.35')
    answer = () => ok({ id: 'new' })
    await submit(screen.getByLabelText(/^Name/))
    expect(calls).toEqual([['POST', '/api/hosts', { name: 'Dublin Run Club', email: 'club@example.test', platform_fee_cents: 235, payment_provider: 'stripe_connect' }]])
    expect(nav.push).toHaveBeenCalledWith('/settings/hosts/new')
  })

  it('no email is left out and no fee is 0; nothing goes twice or without a name', async () => {
    await show(<HostsManager />)
    await submit(screen.getByLabelText(/^Name/))
    expect(calls).toEqual([])
    type(screen.getByLabelText(/^Name/), 'Club')
    answer = never
    await submit(screen.getByLabelText(/^Name/))
    await submit(screen.getByLabelText(/^Name/))
    expect(calls).toEqual([['POST', '/api/hosts', { name: 'Club', platform_fee_cents: 0, payment_provider: 'stripe_connect' }]])
  })

  it('a refused create says why and keeps what was typed', async () => {
    await show(<HostsManager />)
    type(screen.getByLabelText(/^Name/), 'Club')
    type(screen.getByLabelText(/Booking fee per ticket/), '3')
    answer = () => no('That host is already there.', 409)
    await submit(screen.getByLabelText(/^Name/))
    expect(text()).toContain('That host is already there.')
    expect(screen.getByLabelText(/^Name/).value).toBe('Club')
    expect(screen.getByLabelText(/Booking fee per ticket/).value).toBe('3')
  })
})

describe('events left waiting for review', () => {
  const EVENTS = [
    { id: 'e1', name: 'Pier 5k', host_name: 'Harbour Runs', race_date: '2027-02-01', venue_name: 'The pier', non_member_fee_cents: 2500, race_waves: [{ start_time: '10:00:00', capacity: 40 }, { start_time: '09:00:00', capacity: 20 }] },
    { id: 'e2', name: 'Night swim', host_name: 'Pier Club' },
  ]

  it('nothing waiting draws nothing', async () => {
    await show(<HostEventReviewQueue />)
    expect(text()).toBe('')
  })

  it('a failed read says so', async () => {
    read = () => no('Could not load the events.', 500)
    await show(<HostEventReviewQueue />)
    expect(text()).toContain('Could not load the events.')
  })

  it('shows what is waiting, the first wave and the price; approves the one pressed, once', async () => {
    read = () => ok(EVENTS)
    await show(<HostEventReviewQueue />)
    for (const t of ['Pending review (2)', '09:00', '20', '€25.00', 'Not one of our studios', 'No venue']) expect(text()).toContain(t)
    expect(screen.getAllByRole('link', { name: /Edit event/ })[0].getAttribute('href')).toBe('/events/e1/edit')
    await press(screen.getAllByRole('button', { name: /Approve & publish/ })[0])
    expect(calls).toEqual([['POST', '/api/events/e1/review', { action: 'approve' }]])
    expect(text()).not.toContain('Pier 5k')
    expect(text()).toContain('Pending review (1)')
  })

  it('a reject needs a reason, sends it trimmed, and keeps it when refused', async () => {
    read = () => ok([EVENTS[0]])
    await show(<HostEventReviewQueue />)
    await press(button('Reject'))
    expect(button('Confirm reject').disabled).toBe(true)
    type(screen.getByRole('textbox'), ' No insurance ')
    answer = () => no('It has bookings.', 409)
    await press(button('Confirm reject'))
    expect(text()).toContain('It has bookings.')
    expect(screen.getByRole('textbox').value).toBe(' No insurance ')
    answer = () => ok({})
    await press(button('Confirm reject'))
    expect(calls).toEqual(Array(2).fill(['POST', '/api/events/e1/review', { action: 'reject', reason: 'No insurance' }]))
  })
})

describe('the wallet', () => {
  it('offers the four amounts and sends the one pressed to Stripe\'s page, once', async () => {
    vi.stubGlobal('location', { assign: vi.fn() })
    await show(<WalletTopupButtons locationId="L1" />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['+€25', '+€50', '+€100', '+€250'])
    expect(text()).toContain('VAT (23%) is added at checkout')
    answer = () => ok({ checkout_url: 'https://pay.example.test/s' })
    await press(button('+€50'))
    for (const b of screen.getAllByRole('button')) expect(b.disabled).toBe(true)
    await press(screen.getAllByRole('button')[3])
    expect(calls).toEqual([['POST', '/api/settings/billing/topup', { location_id: 'L1', amount_cents: 5000 }]])
    expect(window.location.assign).toHaveBeenCalledWith('https://pay.example.test/s')
  })

  it('a refused top up says why and lets you choose again', async () => {
    await show(<WalletTopupButtons locationId="L1" />)
    answer = () => no('Stripe is not set up.')
    await press(button('+€25'))
    expect(text()).toContain('Stripe is not set up.')
    expect(button('+€25').disabled).toBe(false)
  })

  const auto = { locationId: 'L1', initialEnabled: false, initialAmountCents: 5000, initialThresholdCents: null }
  it('auto top-up saves whole cents, blank as null', async () => {
    await show(<AutoTopupForm {...auto} />)
    await press(screen.getByLabelText('Enable auto top-up'))
    type(screen.getByLabelText('When balance falls below (€)'), '12.5')
    await submit(screen.getByLabelText('Enable auto top-up'))
    expect(calls).toEqual([['PATCH', '/api/settings/billing/auto-topup', { location_id: 'L1', enabled: true, amount_cents: 5000, threshold_cents: 1250 }]])
    expect(text()).toContain('Auto top-up settings saved.')
    expect(nav.refresh).toHaveBeenCalledTimes(1)
    type(screen.getByLabelText('Top-up amount (€)'), '')
    await submit(screen.getByLabelText('Enable auto top-up'))
    expect(calls[1][2].amount_cents).toBeNull()
  })

  it.each([
    ['Top-up amount (€)', '4', 'Top-up amount must be between €5 and €500, or blank.'],
    ['Top-up amount (€)', '501', 'Top-up amount must be between €5 and €500, or blank.'],
    ['When balance falls below (€)', '201', 'Threshold must be between €0 and €200, or blank.'],
  ])('%s of %s is refused before anything is sent', async (label, value, message) => {
    await show(<AutoTopupForm {...auto} />)
    type(screen.getByLabelText(label), value)
    await submit(screen.getByLabelText(label))
    expect(calls).toEqual([])
    expect(text()).toContain(message)
    expect(screen.getByLabelText(label).value).toBe(value)
  })
})

describe('the hard caps', () => {
  const caps = {
    organizationId: 'org-1', canEdit: true, initialAiCapCents: 5000, initialEmailCapSends: 2000, initialOpsEmails: ['ops@example.test'],
    initialVoice: { enabled: true, capMinutes: 30, usedMinutes: 4 }, initialVoiceReplies: { mode: 'off', testPhones: [], cap: null, usedThisMonth: 0 },
  }
  const BODY = {
    organization_id: 'org-1', ai_hard_cap_cents: 5000, email_hard_cap_sends: 2000, ops_alert_emails: 'ops@example.test',
    voice_transcription_enabled: true, voice_transcription_monthly_cap_minutes: 30, voice_reply_mode: 'off', voice_reply_test_phones: [], voice_reply_monthly_cap: null,
  }

  it('saved untouched sends exactly what was there', async () => {
    await show(<UsageCapsForm {...caps} />)
    await press(button('Save caps'))
    expect(calls).toEqual([['PUT', '/api/settings/org-usage', BODY]])
    expect(text()).toContain('Caps saved.')
    expect(nav.refresh).toHaveBeenCalledTimes(1)
  })

  it('a changed cap goes in cents, a blank one as no cap', async () => {
    await show(<UsageCapsForm {...caps} />)
    type(screen.getByLabelText(/AI hard cap/), '12.34')
    type(screen.getByLabelText(/Email hard cap/), '')
    type(screen.getByLabelText(/Ops alert emails/), ' ')
    await submit(button('Save caps'))
    expect(calls[0][2]).toEqual({ ...BODY, ai_hard_cap_cents: 1234, email_hard_cap_sends: null, ops_alert_emails: null })
  })

  it('refuses a cap of nothing, and a refused save keeps what was typed', async () => {
    await show(<UsageCapsForm {...caps} />)
    type(screen.getByLabelText(/AI hard cap/), '0')
    await submit(button('Save caps'))
    expect(calls).toEqual([])
    expect(text()).toContain('AI cap must be a positive amount, or blank for no cap.')
    type(screen.getByLabelText(/AI hard cap/), '7')
    answer = () => no('Not allowed', 403)
    await submit(button('Save caps'))
    expect(text()).toContain('Not allowed')
    expect(screen.getByLabelText(/AI hard cap/).value).toBe('7')
  })
})

describe('an answer that never came', () => {
  const lost = () => { throw new TypeError('Failed to fetch') }

  it('is "not known" for a new host, and keeps what was typed', async () => {
    await show(<HostsManager />)
    type(screen.getByLabelText(/^Name/), 'Club')
    answer = lost
    await submit(screen.getByLabelText(/^Name/))
    expect(text()).toContain('not known whether this went through')
    expect(screen.getByLabelText(/^Name/).value).toBe('Club')
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('a top up says nothing is charged until paid at Stripe', async () => {
    await show(<WalletTopupButtons locationId="L1" />)
    answer = lost
    await press(button('+€25'))
    expect(text()).toContain('Nothing is charged until you pay there.')
  })
})
