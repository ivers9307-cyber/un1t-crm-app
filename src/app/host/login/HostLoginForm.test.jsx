// @vitest-environment jsdom
// HOSTTHEME.1 — the host login fields carry a visible label, not only a placeholder.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/supabase', () => ({ createBrowserClient: vi.fn() }))

const { default: HostLoginForm } = await import('./HostLoginForm.jsx')

afterEach(cleanup)

describe('HostLoginForm labels', () => {
  it('each field has a visible label and keeps its placeholder, type and autocomplete', () => {
    render(<HostLoginForm brand={{ name: 'Test Org', shortName: 'TEST' }} />)
    const email = screen.getByLabelText('Email')
    expect(email.tagName).toBe('INPUT')
    expect(email.getAttribute('type')).toBe('email')
    expect(email.getAttribute('placeholder')).toBe('Email')
    expect(email.getAttribute('autocomplete')).toBe('email')
    const password = screen.getByLabelText('Password')
    expect(password.getAttribute('type')).toBe('password')
    expect(password.getAttribute('placeholder')).toBe('Password')
    expect(password.getAttribute('autocomplete')).toBe('current-password')
    for (const text of ['Email', 'Password']) {
      const label = screen.getByText(text, { selector: 'label' })
      expect(label.className).not.toMatch(/sr-only/)
    }
  })
})

// HOSTSETUP.1 — "Forgot password?" asks our own route and shows its one answer.
describe('HostLoginForm forgot password', () => {
  const brand = { name: 'Test Org', shortName: 'TEST' }
  const respond = (status, body) => vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }))
  const openForgot = () => {
    render(<HostLoginForm brand={brand} />)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' host@example.test ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
  }
  afterEach(() => { vi.unstubAllGlobals() })

  it('the link is a plain button, so it never submits the sign-in form', () => {
    render(<HostLoginForm brand={brand} />)
    expect(screen.getByRole('button', { name: 'Forgot password?' }).getAttribute('type')).toBe('button')
  })

  it('keeps the typed email, posts it to the reset route and shows the answer it gives', async () => {
    const fetchMock = respond(200, { success: true, data: { message: 'If that email has a host login, we have sent it a link to set a new password.' } })
    vi.stubGlobal('fetch', fetchMock)
    openForgot()
    expect(screen.queryByLabelText('Password')).toBeNull()
    expect(screen.getByLabelText('Email').value).toBe('host@example.test')
    fireEvent.click(screen.getByRole('button', { name: 'Send the link' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/If that email has a host login/))
    expect(fetchMock).toHaveBeenCalledWith('/api/public/host-password-reset', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ email: 'host@example.test' }),
    }))
  })

  it('says to wait when the budget is spent, and nothing about the address', async () => {
    vi.stubGlobal('fetch', respond(429, { success: false, error: 'Too many requests. Please try again shortly.' }))
    openForgot()
    fireEvent.click(screen.getByRole('button', { name: 'Send the link' }))
    await waitFor(() => expect(screen.getByText('Too many tries. Wait a few minutes and try again.')).toBeTruthy())
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('"Back to sign in" returns to the password form', () => {
    openForgot()
    const back = screen.getByRole('button', { name: 'Back to sign in' })
    expect(back.getAttribute('type')).toBe('button')
    fireEvent.click(back)
    expect(screen.getByLabelText('Password')).toBeTruthy()
  })
})
