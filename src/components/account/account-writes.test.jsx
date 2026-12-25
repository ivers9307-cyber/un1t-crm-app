// @vitest-environment jsdom
//
// LOOK.7: what each part of My account sends, and how often. Written against
// the screens as they were before the redesign, so the new layout has to send
// exactly the same. Passwords, PINs and numbers here are made up as the test
// runs, and an assertion about one never prints it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

const refresh = vi.fn()
const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push, replace: vi.fn() }) }))
const setActiveLocation = vi.fn()
vi.mock('@/lib/active-location', () => ({ setActiveLocation: (...a) => setActiveLocation(...a) }))

const authCalls = []
let answers
vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    auth: {
      signInWithPassword: async (body) => { authCalls.push(['signIn', body]); return answers.signIn() },
      updateUser: async (body) => { authCalls.push(['update', body]); return answers.update() },
      oauth: {
        listGrants: async () => answers.grants(),
        revokeGrant: async (body) => { authCalls.push(['revoke', body]); return answers.revoke() },
      },
    },
  }),
}))
vi.mock('@/lib/use-viewer-zone', () => ({ useViewerZone: () => null }))

import AccountForm from '@/components/AccountForm'
import EmailSignatureForm from '@/components/EmailSignatureForm'
import PasswordChangeForm from '@/components/PasswordChangeForm'
import StudioPinSettings from '@/components/StudioPinSettings'
import CalendarFeedCard from '@/components/CalendarFeedCard'
import ConnectedAppsCard from '@/components/ConnectedAppsCard'
import WhatsAppTestNumberCard from '@/components/WhatsAppTestNumberCard'
import AccountHome from '@/components/account/AccountHome'

const digits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('')
const madeUpPassword = () => `Aa!${digits(9)}z`
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const reply = (body, status = 200) => ({
  ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body,
})
const good = (data = {}) => reply({ success: true, data })
let calls
let reads
let serve
beforeEach(() => {
  calls = []; reads = []; authCalls.length = 0
  vi.clearAllMocks()
  answers = {
    signIn: () => ({ data: {}, error: null }), update: () => ({ data: {}, error: null }),
    grants: () => ({ data: [], error: null }), revoke: () => ({ data: {}, error: null }),
  }
  serve = () => good()
  global.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    if (method === 'GET') reads.push(String(url))
    else calls.push([method, String(url), init.body ? JSON.parse(init.body) : null])
    return serve(method, String(url))
  })
  vi.spyOn(window, 'confirm').mockImplementation(() => { throw new Error('a browser pop-up was used') })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete global.fetch })

const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve() })
const press = async (name, scope = screen) => { fireEvent.click(scope.getByRole('button', { name })); await settle() }
const type = (el, value) => fireEvent.change(el, { target: { value } })
const boxes = (container) => [...container.querySelectorAll('input')]
/** Presses the button that asks, then answers the question. */
async function ask(name, yes) {
  await press(name)
  const dialog = within(screen.getByRole('dialog'))
  const [cancel, confirm] = dialog.getAllByRole('button')
  fireEvent.click(yes ? confirm : cancel)
  await settle()
}

describe('opening the page', () => {
  it('sends nothing but reads', async () => {
    serve = (m, url) => (url.includes('calendar') ? good({ active: true }) : url.includes('whatsapp') ? good({ number: null }) : good({ clients: [], signature_contexts: [] }))
    render(
      <>
        <AccountForm initialPreference="auto" allowed={{ auto: true }} />
        <EmailSignatureForm initialSignature={'Coach\nRiverside'} initialRich={{ enabled: true, name: 'Coach', note: 'old', links: [] }} />
        <PasswordChangeForm email="coach@example.test" />
        <StudioPinSettings hasPinSet pinSetAt="2026-09-01T10:00:00Z" homeScreenPath="/schedule" />
        <CalendarFeedCard />
        <ConnectedAppsCard connectorUrl="https://crm.example.test/api/mcp" />
        <WhatsAppTestNumberCard />
      </>,
    )
    await settle()
    expect(calls).toEqual([])
    expect(authCalls).toEqual([])
    expect([...reads].sort()).toEqual(['/api/account/connected-apps', '/api/account/whatsapp-test-number', '/api/me/calendar-feed', '/api/me/preferences'])
    // Neither signature can be saved until something is changed.
    expect(screen.getByRole('button', { name: 'Save rich signature' }).disabled).toBe(true)
  })
})

describe('preferences and signature', () => {
  it('landing page', async () => {
    render(<AccountForm initialPreference="auto" allowed={{ auto: true, personal: true, studio: false, business: false }} />)
    expect(screen.getByRole('button', { name: 'Save' }).disabled).toBe(true)
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => [r.value, r.checked, r.disabled])).toEqual([
      ['auto', true, false], ['personal', false, false], ['studio', false, true], ['business', false, true],
    ])
    fireEvent.click(radios[1])
    await press('Save')
    expect(calls).toEqual([['PATCH', '/api/me/preferences', { landing_preference: 'personal' }]])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('the plain signature, exactly as typed', async () => {
    render(<EmailSignatureForm initialSignature="" initialRich={null} />)
    await settle()
    type(screen.getByLabelText('Email signature'), 'Coach  <b>One</b>\n& Co "Riverside"')
    await press('Save')
    expect(calls).toEqual([['PATCH', '/api/me/preferences', { email_signature: 'Coach  <b>One</b>\n& Co "Riverside"' }]])
  })

  it('the rich signature, only the keys it always sent', async () => {
    render(<EmailSignatureForm initialSignature="" initialRich={{ enabled: true, name: 'Coach', title: '', phone: '', note: 'old', photo_url: null, links: [{ label: 'Site', url: 'https://riverside.example.test/?a=1&b=2' }] }} />)
    await settle()
    type(screen.getByLabelText('Title'), ' Head Coach ')
    await press('Save rich signature')
    expect(calls).toEqual([['PATCH', '/api/me/preferences', {
      email_signature_rich: { enabled: true, name: 'Coach', title: 'Head Coach', phone: '', note: '', photo_url: null, links: [{ label: 'Site', url: 'https://riverside.example.test/?a=1&b=2' }] },
    }]])
  })
})

describe('password', () => {
  const fill = (container, now, next, again = next) => { const b = boxes(container); type(b[0], now); type(b[1], next); type(b[2], again) }

  it('checks the current one, sets the new one, then notes it, once each', async () => {
    const now = madeUpPassword(), next = madeUpPassword()
    const { container } = render(<PasswordChangeForm email="coach@example.test" />)
    expect(boxes(container).map((b) => [b.type, b.autocomplete])).toEqual([
      ['password', 'current-password'], ['password', 'new-password'], ['password', 'new-password'],
    ])
    fill(container, now, next)
    await press('Change password')
    expect(authCalls.map(([k]) => k)).toEqual(['signIn', 'update'])
    expect(same(authCalls[0][1], { email: 'coach@example.test', password: now })).toBe(true)
    expect(same(authCalls[1][1], { password: next })).toBe(true)
    expect(calls).toEqual([['POST', '/api/auth/log-event', { action: 'auth.password_changed', surface: 'account' }]])
    expect(boxes(container).every((b) => b.value === '')).toBe(true)
  })

  it('a weak new one, or two that differ, cannot be sent', async () => {
    const { container } = render(<PasswordChangeForm email="coach@example.test" />)
    fill(container, madeUpPassword(), 'short')
    expect(screen.getByRole('button', { name: 'Change password' }).disabled).toBe(true)
    fill(container, madeUpPassword(), madeUpPassword(), madeUpPassword())
    expect(screen.getByRole('button', { name: 'Change password' }).disabled).toBe(true)
    fireEvent.submit(container.querySelector('form'))
    await settle()
    expect(authCalls).toHaveLength(0)
  })

  it('a wrong current one stops there and keeps the boxes', async () => {
    answers.signIn = () => ({ data: null, error: { name: 'AuthApiError', message: 'Invalid login credentials' } })
    const { container } = render(<PasswordChangeForm email="coach@example.test" />)
    fill(container, madeUpPassword(), madeUpPassword())
    await press('Change password')
    expect(authCalls.map(([k]) => k)).toEqual(['signIn'])
    expect(calls).toEqual([])
    expect(screen.getByText('Current password is incorrect.')).toBeTruthy()
    expect(boxes(container).every((b) => b.value.length > 0)).toBe(true)
  })
})

describe('studio PIN and home screen', () => {
  const fill = (container, a, b = a) => { const x = boxes(container).filter((i) => i.type === 'password'); type(x[0], a); type(x[1], b); return x }

  it('set and change: one POST with the PIN alone', async () => {
    const pin = digits(4)
    const { container } = render(<StudioPinSettings hasPinSet={false} pinSetAt={null} homeScreenPath="/dashboard" />)
    expect(screen.queryByRole('button', { name: 'Clear PIN' })).toBeNull()
    await press('Set PIN')
    const x = fill(container, pin)
    expect(x.map((i) => [i.autocomplete, i.inputMode, i.maxLength, i.pattern, i.required])).toEqual(Array(2).fill(['new-password', 'numeric', 4, '\\d{4}', true]))
    await press('Save PIN')
    expect(calls.map(([m, u]) => [m, u])).toEqual([['POST', '/api/auth/set-pin']])
    expect(same(calls[0][2], { pin })).toBe(true)
    expect(screen.getByRole('button', { name: 'Change PIN' })).toBeTruthy()
    expect(boxes(container).some((i) => i.type === 'password')).toBe(false)
  })

  it('two that differ, or fewer than four digits, are never sent', async () => {
    const { container } = render(<StudioPinSettings hasPinSet pinSetAt={null} homeScreenPath="/dashboard" />)
    await press('Change PIN')
    fill(container, '12', '12'); fireEvent.submit(container.querySelector('form')); await settle()
    expect(screen.getByText('PIN must be exactly 4 digits.')).toBeTruthy()
    fill(container, '1a2b34', '4321'); fireEvent.submit(container.querySelector('form')); await settle()
    expect(screen.getByText("PINs don't match.")).toBeTruthy()
    expect(calls).toEqual([])
  })

  it('a refusal is shown in the server’s words and keeps the boxes', async () => {
    serve = () => reply({ success: false, error: 'That PIN cannot be used. Please pick another.' }, 400)
    const { container } = render(<StudioPinSettings hasPinSet={false} pinSetAt={null} homeScreenPath="/dashboard" />)
    await press('Set PIN')
    const x = fill(container, digits(4))
    await press('Save PIN')
    expect(calls).toHaveLength(1)
    expect(screen.getByText('That PIN cannot be used. Please pick another.')).toBeTruthy()
    expect(x.every((i) => i.value.length === 4)).toBe(true)
  })

  it('clear asks first: no sends nothing, yes sends one DELETE', async () => {
    render(<StudioPinSettings hasPinSet pinSetAt={null} homeScreenPath="/dashboard" />)
    await ask('Clear PIN', false)
    expect(calls).toEqual([])
    await ask('Clear PIN', true)
    expect(calls).toEqual([['DELETE', '/api/auth/set-pin', null]])
    expect(screen.getByRole('button', { name: 'Set PIN' })).toBeTruthy()
  })

  it('home screen: a preset fills the box, Save sends it', async () => {
    const { container } = render(<StudioPinSettings hasPinSet={false} pinSetAt={null} homeScreenPath="/dashboard" />)
    await press('Schedule')
    expect(calls).toEqual([])
    await press('Save')
    expect(calls).toEqual([['PATCH', '/api/auth/set-pin', { home_screen_path: '/schedule' }]])
    type(container.querySelector('input[type=text]'), 'https://elsewhere.example.test')
    await press('Save')
    expect(calls).toHaveLength(1)
  })
})

describe('calendar link, connected apps and test number', () => {
  it('a new link asks first and replaces; turning off asks first and deletes', async () => {
    serve = () => good({ active: true, last_fetched_at: null })
    render(<CalendarFeedCard />)
    await settle()
    await ask('Make a new link', false)
    await ask('Turn off', false)
    expect(calls).toEqual([])
    await ask('Make a new link', true)
    await ask('Turn off', true)
    expect(calls).toEqual([['POST', '/api/me/calendar-feed', { replace: true }], ['DELETE', '/api/me/calendar-feed', null]])
  })

  it('a first link does not ask', async () => {
    serve = () => good({ active: false })
    render(<CalendarFeedCard />)
    await settle()
    await press('Get my calendar link')
    expect(calls).toEqual([['POST', '/api/me/calendar-feed', { replace: false }]])
  })

  it('disconnecting an app asks first, then revokes that one', async () => {
    answers.grants = () => ({ data: [{ client: { id: 'app-1', name: 'Claude' } }, { client: { id: 'app-2', name: 'Other' } }], error: null })
    serve = () => good({ clients: [] })
    render(<ConnectedAppsCard connectorUrl={null} />)
    await settle()
    const second = () => fireEvent.click(screen.getAllByRole('button', { name: /revoke/i })[1])
    for (const yes of [false, true]) {
      second(); await settle()
      fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button')[yes ? 1 : 0]); await settle()
      expect(authCalls).toEqual(yes ? [['revoke', { clientId: 'app-2' }]] : [])
    }
    expect(calls).toEqual([])
  })

  it('test number: save as typed, then remove', async () => {
    const number = `+35385${digits(7)}`
    let stored = null
    serve = (m) => { if (m === 'PUT') stored = number.slice(1); if (m === 'DELETE') stored = null; return good({ number: stored }) }
    render(<WhatsAppTestNumberCard />)
    await settle()
    type(screen.getByLabelText('Your WhatsApp number'), number)
    await press('Save')
    await press('Remove')
    expect(calls).toEqual([
      ['PUT', '/api/account/whatsapp-test-number', { phone: number }],
      ['DELETE', '/api/account/whatsapp-test-number', null],
    ])
  })
})

describe('Account home', () => {
  it('opens a studio by setting it active, going to the dashboard and refreshing', async () => {
    const studio = (id, name) => ({ id, name, members: 5, bookings7d: 2, atRiskHigh: 0, attention: { tone: 'teal', label: 'All clear' }, membershipSource: { source: 'glofox', state: 'configured' } })
    render(<AccountHome activeLocationId="s1" data={{ organization: { name: 'Example Gyms' }, kpis: { studioCount: 2, members: 10, bookings7d: 4, atRiskHigh: 0 }, studios: [studio('s1', 'Riverside'), studio('s2', 'Harbour')] }} />)
    fireEvent.click(screen.getAllByRole('button', { name: /open/i })[1])
    expect(setActiveLocation.mock.calls).toEqual([['s2']])
    expect(push.mock.calls).toEqual([['/dashboard']])
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
