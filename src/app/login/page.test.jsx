// @vitest-environment jsdom
//
// ACTIVEUSER.1 — a DEACTIVATED staff member on /login.
//
// Their Supabase session is still valid (deactivation bans the login, but a
// ban can fail, is skipped for a login that is also a member's or a host's,
// and an access token outlives it by up to an hour). getCurrentUser() answers
// null for them, so every gated page redirects here — and this page used to
// say nothing, and "Sign in" with a correct password just bounced them back.
// No server-side loop exists (/login is public and never bounces a signed-in
// visitor), but a silent bounce with a live session is the client-side one.

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'

const push = vi.fn()
const refresh = vi.fn()
let search = ''
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}))

const SESSION_A = { access_token: 't', user: { id: 'user-a' } }
const SESSION_B = { access_token: 't2', user: { id: 'user-b' } }
const auth = {
  getSession: vi.fn(),
  resetPasswordForEmail: vi.fn(async () => ({ error: null })),
  signOut: vi.fn(async () => ({ error: null })),
  signInWithPassword: vi.fn(),
  signInWithOtp: vi.fn(async () => ({ error: null })),
  verifyOtp: vi.fn(async () => ({ error: null })),
}
vi.mock('@/lib/supabase', () => ({ createBrowserClient: () => ({ auth }) }))

import LoginPage from './page.js'
import { DEACTIVATED_MESSAGE } from '@/lib/login-account-state'

let accountState = 'unknown'
let stateCalls = 0
beforeEach(() => {
  vi.clearAllMocks()
  search = ''
  accountState = 'unknown'
  stateCalls = 0
  auth.getSession.mockResolvedValue({ data: { session: null } })
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes('/api/auth/account-state')) {
      stateCalls += 1
      return { ok: true, json: async () => ({ success: true, data: { state: accountState } }) }
    }
    return { ok: true, json: async () => ({ success: false }) }
  })
})
afterEach(cleanup)

const usePassword = async () => {
  fireEvent.click(screen.getByText('Sign in with a password instead'))
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'pw' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('/login — landing with a live session', () => {
  it('no session: the account-state route is never asked, nobody is signed out', async () => {
    render(<LoginPage />)
    await waitFor(() => expect(auth.getSession).toHaveBeenCalled())
    expect(stateCalls).toBe(0)
    expect(auth.signOut).not.toHaveBeenCalled()
    expect(screen.queryByText(DEACTIVATED_MESSAGE)).toBeNull()
  })

  it('deactivated: says so calmly and clears the LOCAL session only', async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION_A } })
    accountState = 'deactivated'
    render(<LoginPage />)
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    // Repo rule: never the default (global) scope — that would sign the
    // person's member app out on every device too.
    expect(auth.signOut).toHaveBeenCalledTimes(1)
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it.each(['active', 'unknown', 'signed_out'])('%s: a live session is left alone, and nothing is shown', async (state) => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION_A } })
    accountState = state
    render(<LoginPage />)
    await waitFor(() => expect(stateCalls).toBe(1))
    expect(auth.signOut).not.toHaveBeenCalled()
    expect(screen.queryByText(DEACTIVATED_MESSAGE)).toBeNull()
  })

  it('a failing account-state call changes nothing (the page must still let people sign in)', async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION_A } })
    global.fetch = vi.fn(async () => { throw new Error('offline') })
    render(<LoginPage />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(auth.signOut).not.toHaveBeenCalled()
    expect(screen.getByText('Email me a login link')).toBeTruthy()
  })

  it('the notice survives switching sign-in mode (switchMode clears ordinary errors)', async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION_A } })
    accountState = 'deactivated'
    render(<LoginPage />)
    await screen.findByText(DEACTIVATED_MESSAGE)
    fireEvent.click(screen.getByText('Sign in with a password instead'))
    expect(screen.getByText(DEACTIVATED_MESSAGE)).toBeTruthy()
  })

  it('never signs out once a login link has been requested from this page — signOut() deletes the PKCE code verifier', async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION_A } })
    accountState = 'deactivated'
    let release
    global.fetch = vi.fn((url) => {
      if (String(url).includes('/api/auth/account-state')) {
        return new Promise((resolve) => { release = () => resolve({ ok: true, json: async () => ({ success: true, data: { state: 'deactivated' } }) }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: false }) })
    })
    render(<LoginPage />)
    await waitFor(() => expect(release).toBeTypeOf('function'))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    await waitFor(() => expect(auth.signInWithOtp).toHaveBeenCalled())
    release()
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  // A pending account-state answer, released by the test.
  const holdAccountState = () => {
    const held = {}
    global.fetch = vi.fn((url) => {
      if (String(url).includes('/api/auth/account-state')) {
        return new Promise((resolve) => { held.release = () => resolve({ ok: true, json: async () => ({ success: true, data: { state: 'deactivated' } }) }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: false }) })
    })
    return held
  }

  it('…nor once a PASSWORD RESET has been requested — resetPasswordForEmail stores a PKCE verifier too', async () => {
    auth.getSession.mockResolvedValue({ data: { session: SESSION_A } })
    const held = holdAccountState()
    render(<LoginPage />)
    await waitFor(() => expect(held.release).toBeTypeOf('function'))
    fireEvent.click(screen.getByText('Sign in with a password instead'))
    fireEvent.click(screen.getByText('Reset password'))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Send reset link'))
    await waitFor(() => expect(auth.resetPasswordForEmail).toHaveBeenCalled())
    held.release()
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('never signs out a session established AFTER the check started: the answer was about user A, the session is now user B', async () => {
    auth.getSession.mockResolvedValueOnce({ data: { session: SESSION_A } })
    auth.getSession.mockResolvedValue({ data: { session: SESSION_B } })
    const held = holdAccountState()
    render(<LoginPage />)
    await waitFor(() => expect(held.release).toBeTypeOf('function'))
    held.release()
    await waitFor(() => expect(auth.getSession).toHaveBeenCalledTimes(2))
    expect(auth.signOut).not.toHaveBeenCalled()
    // …and user B is not told THEIR account is deactivated.
    expect(screen.queryByText(DEACTIVATED_MESSAGE)).toBeNull()
  })

  it('a session with no readable user id is never signed out by the landing check', async () => {
    auth.getSession.mockResolvedValue({ data: { session: { access_token: 't' } } })
    accountState = 'deactivated'
    render(<LoginPage />)
    await waitFor(() => expect(auth.getSession).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 20))
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('?error=account_deactivated seeds the same notice', async () => {
    search = 'error=account_deactivated'
    render(<LoginPage />)
    expect(screen.getByText(DEACTIVATED_MESSAGE)).toBeTruthy()
  })
})

describe('/login — login-link request by a deactivated person (review S1)', () => {
  it('a BANNED answer from the OTP request shows the notice, not the generic "link is on its way"', async () => {
    auth.signInWithOtp.mockResolvedValueOnce({ error: { message: 'User is banned', code: 'user_banned', status: 400 } })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    expect(screen.queryByText(/a sign-in email is on its way/)).toBeNull()
    expect(screen.queryByText(/Couldn't send the link/)).toBeNull()
  })
  it('an unknown email still gets the identical generic success (anti-enumeration unchanged)', async () => {
    auth.signInWithOtp.mockResolvedValueOnce({ error: { message: 'Signups not allowed for otp' } })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'nobody@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    expect(await screen.findByText(/a sign-in email is on its way/)).toBeTruthy()
    expect(screen.queryByText(DEACTIVATED_MESSAGE)).toBeNull()
  })
})

describe('/login — password sign-in by a deactivated person', () => {
  it('BANNED login: GoTrue\'s raw "User is banned" becomes the calm message', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: 'User is banned', code: 'user_banned', status: 400 } })
    render(<LoginPage />)
    await usePassword()
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    expect(screen.queryByText('User is banned')).toBeNull()
    expect(push).not.toHaveBeenCalled()
  })

  it('UNBANNED login (a member\'s, or the ban failed): sign-in succeeds, so ask before navigating — no silent bounce', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null })
    accountState = 'deactivated'
    render(<LoginPage />)
    await usePassword()
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(push).not.toHaveBeenCalled()
  })

  it('an active account signs in exactly as before', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null })
    accountState = 'active'
    search = 'redirect=/contacts'
    render(<LoginPage />)
    await usePassword()
    await waitFor(() => expect(push).toHaveBeenCalledWith('/contacts'))
    expect(auth.signOut).not.toHaveBeenCalled()
  })

  it('an account-state failure never blocks a good sign-in', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null })
    global.fetch = vi.fn(async () => { throw new Error('offline') })
    render(<LoginPage />)
    await usePassword()
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'))
  })

  it('a wrong password still reads as a wrong password', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: 'Invalid login credentials', status: 400 } })
    render(<LoginPage />)
    await usePassword()
    expect(await screen.findByText('Invalid login credentials')).toBeTruthy()
  })
})

describe('/login — wordmark (W1.S2)', () => {
  it('says the platform name, never a gym, when no branding resolves', async () => {
    render(<LoginPage />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/public/branding'))
    expect(screen.getByRole('banner').textContent).toBe('Repset')
    expect(document.body.textContent).not.toContain('UN1T')
  })

  it('says the configured brand when one resolves', async () => {
    global.fetch = vi.fn(async (url) => {
      if (String(url).includes('/api/public/branding')) {
        return { ok: true, json: async () => ({ success: true, data: { company_name: 'Example Gym', logo_url: null } }) }
      }
      return { ok: true, json: async () => ({ success: false }) }
    })
    render(<LoginPage />)
    await waitFor(() => expect(screen.getByRole('banner').textContent).toBe('Example Gym'))
  })
})

describe('/login — after asking for a link', () => {
  const ask = async () => {
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    return screen.findByRole('heading', { level: 1, name: 'Check your email' })
  }

  it('says where the link went, moves focus there, and goes back with the email kept', async () => {
    render(<LoginPage />)
    const heading = await ask()
    // Focus moves in an effect, which React may run after the text is already on screen.
    await waitFor(() => expect(document.activeElement).toBe(heading))
    expect(screen.getByText('If coach@example.test is a staff account, a sign-in email is on its way.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
    expect(screen.getByLabelText('Email').value).toBe('coach@example.test')
  })

  it('reads the same whether or not the email is known, for a link and for a reset', async () => {
    const pageFor = async (mock, error, open) => {
      cleanup()
      mock.mockResolvedValueOnce({ error })
      render(<LoginPage />)
      await open()
      return document.body.textContent
    }
    expect(await pageFor(auth.signInWithOtp, null, ask)).toBe(await pageFor(auth.signInWithOtp, { message: 'Signups not allowed for otp' }, ask))
    const reset = async () => {
      fireEvent.click(screen.getByText('Sign in with a password instead'))
      fireEvent.click(screen.getByText('Reset password'))
      fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
      fireEvent.click(screen.getByText('Send reset link'))
      await screen.findByRole('heading', { level: 1, name: 'Check your email' })
    }
    expect(await pageFor(auth.resetPasswordForEmail, null, reset)).toContain('If coach@example.test is a staff account, a password reset link is on its way.')
  })

  it('a rate limit keeps the form and says to wait', async () => {
    auth.signInWithOtp.mockResolvedValueOnce({ error: { message: 'over_email_send_rate_limit', status: 429 } })
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    expect((await screen.findByRole('alert')).textContent).toBe('Too many requests. Please wait a minute and try again.')
    expect(screen.getByLabelText('Email')).toBeTruthy()
  })
})

describe('/login — an explicit ?redirect survives sign-in (MCP.1: /oauth/consent?authorization_id=…)', () => {
  const CONSENT = '/oauth/consent?authorization_id=abc-123'

  it('password sign-in pushes the full path, query string included', async () => {
    auth.signInWithPassword.mockResolvedValue({ error: null })
    accountState = 'active'
    search = `redirect=${encodeURIComponent(CONSENT)}`
    render(<LoginPage />)
    await usePassword()
    await waitFor(() => expect(push).toHaveBeenCalledWith(CONSENT))
  })

  it('the emailed login link carries the redirect as ?next=', async () => {
    search = `redirect=${encodeURIComponent(CONSENT)}`
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    await waitFor(() => expect(auth.signInWithOtp).toHaveBeenCalled())
    const { options } = auth.signInWithOtp.mock.calls[0][0]
    expect(options.emailRedirectTo).toBe(`${window.location.origin}/auth/callback?next=${encodeURIComponent(CONSENT)}`)
  })

  it('an ordinary redirect (/contacts) keeps the bare callback URL: no query reaches the allowlist match', async () => {
    search = `redirect=${encodeURIComponent('/contacts?tab=all')}`
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    await waitFor(() => expect(auth.signInWithOtp).toHaveBeenCalled())
    expect(auth.signInWithOtp.mock.calls[0][0].options.emailRedirectTo).toBe(`${window.location.origin}/auth/callback`)
  })

  it('with no redirect the emailed link keeps the bare callback URL', async () => {
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    await waitFor(() => expect(auth.signInWithOtp).toHaveBeenCalled())
    expect(auth.signInWithOtp.mock.calls[0][0].options.emailRedirectTo).toBe(`${window.location.origin}/auth/callback`)
  })

  it('an off-origin redirect is dropped before it reaches the emailed link', async () => {
    search = `redirect=${encodeURIComponent('//evil.com')}`
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'coach@example.test' } })
    fireEvent.click(screen.getByText('Email me a login link'))
    await waitFor(() => expect(auth.signInWithOtp).toHaveBeenCalled())
    expect(auth.signInWithOtp.mock.calls[0][0].options.emailRedirectTo).toBe(`${window.location.origin}/auth/callback`)
  })
})

describe('copy', () => {
  it('is calm, tells them what to do, and carries no em-dash', () => {
    expect(DEACTIVATED_MESSAGE).toBe('This account has been deactivated. Ask an owner to reactivate it.')
    expect(DEACTIVATED_MESSAGE).not.toMatch(/[—–]/)
  })
})

// ONBOARD.3 — the code in the sign-in email, and arriving from the welcome email.
describe('/login — the emailed code', () => {
  const ask = async (button) => {
    render(<LoginPage />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: button }))
    return screen.findByLabelText(/Code, 8 digits/)
  }
  it('from the welcome email: a code signs them in, and a spaced one is tidied', async () => {
    search = 'welcome=1'
    const box = await ask('Send me a code')
    expect(screen.getByRole('button', { name: 'Continue' }).disabled).toBe(true)
    fireEvent.change(box, { target: { value: '1234 5678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/setup'))
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'new@example.test', token: '12345678', type: 'email' })
  })
  it('a wrong code says so and stays on the page', async () => {
    auth.verifyOtp.mockResolvedValueOnce({ error: { status: 403, message: 'Token has expired or is invalid' } })
    fireEvent.change(await ask('Email me a login link'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(/That code did not work/)).toBeTruthy()
    expect(push).not.toHaveBeenCalled()
  })
  it('a deactivated person is told, and signed out here only', async () => {
    accountState = 'deactivated'
    fireEvent.change(await ask('Email me a login link'), { target: { value: '12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(DEACTIVATED_MESSAGE)).toBeTruthy()
    await waitFor(() => expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' }))
    expect(push).not.toHaveBeenCalled()
  })
  it('a password reset has no code box', async () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByText('Sign in with a password instead'))
    fireEvent.click(screen.getByText('Reset password'))
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send reset link' }))
    await screen.findByText('Check your email')
    expect(screen.queryByLabelText(/Code/)).toBeNull()
  })
})
