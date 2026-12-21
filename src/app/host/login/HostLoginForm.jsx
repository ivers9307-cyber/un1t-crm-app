'use client'

// Host-portal login (HOST-PORTAL.1). Lives OUTSIDE the gated (portal) route
// group so it isn't caught by the getCurrentHost redirect. Same Supabase
// signInWithPassword as staff — but a host auth user resolves (via host_users)
// to a host, not a staff profile, so the portal only ever shows their data.
//
// HOSTSETUP.1: "Forgot password?" asks our own route for the set-password
// email (POST /api/public/host-password-reset), which answers one sentence
// whether or not the address is a host login. Nothing here calls Supabase for
// it, so no PKCE verifier is stored and there is nothing a sign-out could
// delete: the emailed link carries its own tokens to /host/set-password.
//
// W1.S1c: page.js (server) resolves the request host's organisation brand and
// passes it in; this client body only renders it.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createBrowserClient } from '@/lib/supabase'
import { HOST_BTN_GHOST, HOST_BTN_PRIMARY, HOST_EYEBROW, HOST_HINT, HOST_INPUT, HOST_LABEL, HOST_META, HOST_NOTICE, HOST_NOTICE_TONE } from '@/components/host/host-ui'

export default function HostLoginForm({ brand }) {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [mode, setMode] = useState('signin') // 'signin' | 'forgot'
  const [notice, setNotice] = useState(null)

  function switchMode(next) {
    setMode(next)
    setError(null)
    setNotice(null)
  }

  async function sendReset(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/public/host-password-reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      })
      const json = await res.json().catch(() => null)
      if (res.status === 429) throw new Error('Too many tries. Wait a few minutes and try again.')
      if (res.status === 400) throw new Error('Enter a valid email address.')
      if (!res.ok || !json?.success) throw new Error('Something went wrong. Try again.')
      setNotice(json.data?.message || 'If that email has a host login, we have sent it a link to set a new password.')
    } catch (err) {
      setError(err.message || 'Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const supa = createBrowserClient()
      const { error: err } = await supa.auth.signInWithPassword({ email: email.trim(), password })
      if (err) throw new Error(err.message)
      router.push('/host')
      router.refresh()
    } catch (err) {
      setError(err.message || 'Could not sign in')
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="font-bold tracking-[0.3em] text-2xl">{brand.shortName}</div>
          <p className={`${HOST_EYEBROW} mt-2`}>Host portal</p>
        </div>
        {mode === 'signin' ? (
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor="host-login-email" className={`${HOST_LABEL} mb-1.5`}>Email</label>
            <input
              id="host-login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              autoComplete="email"
              required
              className={HOST_INPUT}
            />
          </div>
          <div>
            <label htmlFor="host-login-password" className={`${HOST_LABEL} mb-1.5`}>Password</label>
            <input
              id="host-login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              autoComplete="current-password"
              required
              className={HOST_INPUT}
            />
          </div>
          {error && <p className="text-sm text-host-bad">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className={`${HOST_BTN_PRIMARY} w-full`}
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
          <div className="text-center">
            <button type="button" onClick={() => switchMode('forgot')} className={HOST_BTN_GHOST}>Forgot password?</button>
          </div>
        </form>
        ) : (
        <form onSubmit={sendReset} className="space-y-3">
          <p className={HOST_HINT}>Enter your email and we will send you a link to set a new password.</p>
          <div>
            <label htmlFor="host-reset-email" className={`${HOST_LABEL} mb-1.5`}>Email</label>
            <input
              id="host-reset-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email"
              autoComplete="email"
              required
              className={HOST_INPUT}
            />
          </div>
          {error && <p className="text-sm text-host-bad">{error}</p>}
          {notice && <p role="status" className={`${HOST_NOTICE} ${HOST_NOTICE_TONE.neutral}`}>{notice}</p>}
          <button type="submit" disabled={busy || !email.trim()} className={`${HOST_BTN_PRIMARY} w-full`}>
            {busy ? 'Sending…' : 'Send the link'}
          </button>
          <div className="text-center">
            <button type="button" onClick={() => switchMode('signin')} className={HOST_BTN_GHOST}>Back to sign in</button>
          </div>
        </form>
        )}
        <p className={`text-center ${HOST_META} mt-6`}>
          Access is set up by {brand.name}. Contact them if you need a login.
        </p>
      </div>
    </div>
  )
}
