// CRM login. Passwordless-first (MAGIC-LINK.1): the primary path emails a
// one-time login link (supabase.auth.signInWithOtp -> /auth/confirm verifies
// the token_hash). Password sign-in is retained as a break-glass fallback so a
// mail/Postmark outage can never lock staff out, and password reset stays for
// break-glass users. Auth emails send via Postmark (custom SMTP).
//
// Branding: per-location logo + company name loaded from /api/public/branding.

'use client'

import { Suspense, useState, useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Mail } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import SignInFrame, { SignInHeading, SignInNotice, SIGN_IN_BUTTON, SIGN_IN_INPUT, SIGN_IN_LINK } from '@/components/signin/SignInFrame'
import { createBrowserClient } from '@/lib/supabase'
import { safeInternalPath } from '@/lib/urlish'
import { EMAIL_OTP_LENGTH, OTP_PLACEHOLDER, isCompleteOtp, normalizeOtpInput } from 'shared/otp'
import { DEACTIVATED_MESSAGE, isBannedSignInError, fetchAccountState } from '@/lib/login-account-state'

// useSearchParams wants dynamic rendering; the Suspense boundary lets Next.js
// skip prerender at build time (permanent React 19 / Next 16 pattern).
export default function LoginPageWrapper() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-un1t-bg" />}>
      <LoginInner />
    </Suspense>
  )
}

const CONFIRM_ERRORS = {
  link_expired: 'That login link has expired or was already used. Request a fresh one below.',
  link_invalid: 'That login link was not valid. Request a fresh one below.',
}

// Which messages mean "wait or try again" (the rest are refusals), and the one
// that gets a line of help. The words themselves come from the handlers below.
const WAIT_OR_RETRY = /^(That login link|Too many requests)/
const WRONG_DETAILS = /^Invalid login credentials/i

function LoginInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  // Sanitise the post-login redirect: /login?redirect=//evil.com (or
  // javascript:/backslash variants) is otherwise handed to router.push().
  // ONBOARD.3 — from the welcome email. It carries no secret and no address.
  const welcome = searchParams.get('welcome') === '1'
  const redirect = safeInternalPath(searchParams.get('redirect'), welcome ? '/setup' : '/')

  const [mode, setMode] = useState('magic') // 'magic' | 'password' | 'forgot'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // Seed the error from a failed /auth/confirm bounce (?error=link_expired).
  const [error, setError] = useState(() => CONFIRM_ERRORS[searchParams.get('error')] || null)
  const [success, setSuccess] = useState(null)
  const [codeSent, setCodeSent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [branding, setBranding] = useState(null)
  // ACTIVEUSER.1 — its own state, not `error`: switchMode() clears errors, and
  // this must still be on screen when they try the other sign-in method.
  const [accountNotice, setAccountNotice] = useState(
    () => (searchParams.get('error') === 'account_deactivated' ? DEACTIVATED_MESSAGE : null)
  )
  // Set the moment this page asks Supabase for ANY emailed link — the login
  // link (signInWithOtp) and the password reset (resetPasswordForEmail) both
  // store a PKCE code verifier. signOut() deletes it (CLAUDE.md), which would
  // turn the link they are about to click into "link expired" — so the landing
  // check below must never sign out after either.
  const linkRequestedRef = useRef(false)

  useEffect(() => {
    fetch('/api/public/branding')
      .then((r) => r.json())
      .then((data) => { if (data.success && data.data) setBranding(data.data) })
      .catch(() => {})
  }, [])

  // ACTIVEUSER.1 — a DEACTIVATED person arrives here with a Supabase session
  // that is still VALID: getCurrentUser() answers null for them, so every gated
  // page (and AppShell's client gate) redirects to /login. There is no
  // server-side loop — /login is public and never bounces a signed-in visitor —
  // but the page used to say nothing, and the live session stayed behind. If
  // there IS a session, ask the server why it is not good enough; only on
  // `deactivated` say so and clear the LOCAL session ({ scope: 'local' }: the
  // default global scope would sign their member app out on every device).
  // Any failure along the way changes nothing — this page must always still
  // let people sign in.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const supa = createBrowserClient()
        const { data } = await supa.auth.getSession()
        // The answer below is about THIS user. No readable id → nothing to pin
        // it to, so nothing is said and nobody is signed out.
        const checkedUserId = data?.session?.user?.id
        if (cancelled || !checkedUserId) return
        const state = await fetchAccountState()
        if (cancelled || state !== 'deactivated') return
        // The round trip took time, and someone may have signed in on this
        // page meanwhile. Only act if the session is STILL the one the answer
        // was about: never tell, or sign out, a different person.
        const { data: now } = await supa.auth.getSession()
        if (cancelled || now?.session?.user?.id !== checkedUserId) return
        setAccountNotice(DEACTIVATED_MESSAGE)
        if (!linkRequestedRef.current) await supa.auth.signOut({ scope: 'local' })
      } catch { /* the form below still works */ }
    })()
    return () => { cancelled = true }
  }, [])

  // Fire-and-forget audit logger (the Supabase auth calls bypass our Node
  // server, so the client reports the attempt). Never blocks/breaks sign-in.
  function logAuthEvent(payload) {
    try {
      fetch('/api/auth/log-event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(() => {})
    } catch { /* ignore */ }
  }

  async function handleMagicLink(e) {
    e.preventDefault()
    setBusy(true); setError(null); setSuccess(null)
    linkRequestedRef.current = true
    try {
      const supa = createBrowserClient()
      // emailRedirectTo -> /auth/callback (PKCE code exchange). shouldCreateUser
      // is defence-in-depth (project signups are disabled server-side); a magic
      // link never provisions a new user. Uses the shared Supabase Magic Link
      // template unchanged — same one the Pulse app uses.
      const { error } = await supa.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: false,
          // MCP.1 — carry the redirect through the emailed link ONLY for the
          // OAuth consent flow (/auth/callback honours ?next=, itself
          // sanitised), or the consent page would be lost on the way back
          // from the inbox. Every other sign-in keeps the bare callback URL:
          // GoTrue glob-matches the whole emailRedirectTo, query included,
          // against the dashboard redirect allowlist and falls back to the
          // Site URL on a miss, so a query must not reach ordinary logins.
          emailRedirectTo: `${window.location.origin}/auth/callback${
            redirect.startsWith('/oauth/consent') ? `?next=${encodeURIComponent(redirect)}` : ''
          }`,
        },
      })
      logAuthEvent({ action: 'auth.magic_link_requested', email })
      // ACTIVEUSER.1 (review S1) — same as handlePassword: a banned login is a
      // deactivated account, and "a link is on its way" would be a promise
      // nothing keeps. (GoTrue already tells a password attempt the same, so
      // this reveals nothing the form did not.)
      if (isBannedSignInError(error)) { setAccountNotice(DEACTIVATED_MESSAGE); return }
      if (error && (error.status === 429 || /rate/i.test(error.message || ''))) {
        setError('Too many requests. Please wait a minute and try again.')
      } else if (error && !/signups? not allowed|not found|otp_disabled/i.test(error.message || '')) {
        // A genuine send failure (network / provider) — surface it instead of a
        // false "link sent" that would strand the user. An unknown email falls
        // through to the generic success below (anti-enumeration).
        setError("Couldn't send the link. Try again, or use a password below.")
      } else {
        // Success, or an unknown email: identical message so a login attempt
        // can't confirm whether an email is a staff account.
        setSuccess(`If ${email} is a staff account, a sign-in email is on its way.`)
        setCodeSent(true)
      }
    } catch {
      setError("Couldn't send the link. Try again, or use a password below.")
    } finally {
      setBusy(false)
    }
  }

  async function handlePassword(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const supa = createBrowserClient()
      const { error } = await supa.auth.signInWithPassword({ email, password })
      if (error) {
        logAuthEvent({ action: 'auth.sign_in', ok: false, email, reason: error.message })
        // ACTIVEUSER.1 — deactivation bans the login; GoTrue's raw "User is
        // banned" is neither calm nor actionable.
        if (isBannedSignInError(error)) { setAccountNotice(DEACTIVATED_MESSAGE); return }
        throw error
      }
      // ACTIVEUSER.1 — the sign-in can SUCCEED for a deactivated person (a
      // login that is also a member's is never banned, and a ban can fail).
      // Navigating would bounce them straight back here in silence, so ask
      // first. 'unknown' (incl. any failure to ask) proceeds exactly as before.
      if ((await fetchAccountState()) === 'deactivated') {
        logAuthEvent({ action: 'auth.sign_in', ok: false, email, reason: 'account deactivated' })
        setAccountNotice(DEACTIVATED_MESSAGE)
        await supa.auth.signOut({ scope: 'local' })
        return
      }
      logAuthEvent({ action: 'auth.sign_in', ok: true, email })
      router.push(redirect)
      router.refresh()
    } catch (err) {
      setError(err.message || 'Sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  // ONBOARD.3 — the code in the same email as the link. The link only works in
  // the browser that asked for it, and an email app often opens another one.
  // Returns the words for a refusal, or null.
  async function handleCode(token) {
    try {
      const supa = createBrowserClient()
      const { error } = await supa.auth.verifyOtp({ email, token, type: 'email' })
      if (error) {
        logAuthEvent({ action: 'auth.sign_in', ok: false, email, reason: error.message })
        if (isBannedSignInError(error)) { setSuccess(null); setAccountNotice(DEACTIVATED_MESSAGE); return null }
        return error.status === 429 ? 'Too many tries. Wait a minute, then try again.' : 'That code did not work. Check it, or ask for a new one.'
      }
      if ((await fetchAccountState()) === 'deactivated') {
        logAuthEvent({ action: 'auth.sign_in', ok: false, email, reason: 'account deactivated' })
        setSuccess(null); setAccountNotice(DEACTIVATED_MESSAGE)
        await supa.auth.signOut({ scope: 'local' })
        return null
      }
      logAuthEvent({ action: 'auth.sign_in', ok: true, email })
      router.push(redirect)
      router.refresh()
      return null
    } catch {
      return 'No answer came back. Check your connection and try again.'
    }
  }

  async function handleForgot(e) {
    e.preventDefault()
    setBusy(true); setError(null); setSuccess(null)
    try {
      if (!email) throw new Error('Please enter your email address')
      linkRequestedRef.current = true
      const supa = createBrowserClient()
      const { error } = await supa.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      })
      if (error) throw error
      logAuthEvent({ action: 'auth.password_reset_requested', email })
      setSuccess(`If ${email} is a staff account, a password reset link is on its way.`)
    } catch (err) {
      setError(err.message || 'Could not send the link.')
    } finally {
      setBusy(false)
    }
  }

  function switchMode(next) {
    setMode(next)
    setError(null)
    setSuccess(null)
  }

  const alerts = error && (
    <SignInNotice tone={WAIT_OR_RETRY.test(error) ? 'apricot' : 'rose'} className="mb-[18px]">
      {error}
      {WRONG_DETAILS.test(error) && <span className="mt-0.5 block font-normal">Check both, or use an email link instead.</span>}
    </SignInNotice>
  )
  const emailField = (
    <Field id="login-email" label="Email" className="mb-[18px]">
      {(props) => (
        <input {...props} type="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} autoComplete="email" className={SIGN_IN_INPUT} />
      )}
    </Field>
  )
  const modeLink = (next, words) => (
    <Button variant="ghost" className={SIGN_IN_LINK} onClick={() => switchMode(next)}>{words}</Button>
  )

  return (
    <SignInFrame
      brandName={branding?.company_name}
      logoUrl={branding?.logo_url}
      // CHROME.1: the PLATFORM footer, not the gym's. The gym's own identity
      // is the wordmark, which resolves from company_settings; this small
      // print names the product the operator is signing in to.
      footer={<p>Repset</p>}
    >
      {accountNotice && (
        <SignInNotice role="status" className="mb-6">{accountNotice}</SignInNotice>
      )}

      {success ? (
        <LinkSent message={success} onCode={codeSent ? handleCode : null} onBack={() => { setSuccess(null); setCodeSent(false) }} />
      ) : (
        <>
          {mode === 'magic' && (
            <form onSubmit={handleMagicLink}>
              {welcome
                ? <SignInHeading lead="Type the address your welcome email came to. We’ll send you a code to sign in.">Welcome to the team</SignInHeading>
                : <SignInHeading lead="We’ll email you a link and a code to sign in.">Sign in</SignInHeading>}
              {emailField}
              {alerts}
              <Button type="submit" size="lg" loading={busy} disabled={!email} className={SIGN_IN_BUTTON}>
                {busy ? 'Sending…' : welcome ? 'Send me a code' : 'Email me a login link'}
              </Button>
              <div className="mt-3">{modeLink('password', 'Sign in with a password instead')}</div>
            </form>
          )}

          {mode === 'password' && (
            <form onSubmit={handlePassword}>
              <SignInHeading lead="Use your work email and password.">Sign in</SignInHeading>
              {emailField}
              <Field id="login-password" label="Password" className="mb-[18px]">
                {(props) => (
                  <input {...props} type="password" required value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} autoComplete="current-password" className={SIGN_IN_INPUT} />
                )}
              </Field>
              {alerts}
              <Button type="submit" size="lg" loading={busy} disabled={!email || !password} className={SIGN_IN_BUTTON}>
                {busy ? 'Signing in…' : 'Sign in'}
              </Button>
              <div className="mt-3 flex flex-wrap justify-between gap-x-4">
                {modeLink('magic', 'Use a login link')}
                {modeLink('forgot', 'Reset password')}
              </div>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgot}>
              <SignInHeading lead="We’ll email you a link to choose a new one.">Reset your password</SignInHeading>
              {emailField}
              {alerts}
              <Button type="submit" size="lg" loading={busy} disabled={!email} className={SIGN_IN_BUTTON}>
                {busy ? 'Sending…' : 'Send reset link'}
              </Button>
              <div className="mt-3">{modeLink('magic', 'Back to sign in')}</div>
            </form>
          )}
        </>
      )}
    </SignInFrame>
  )
}

// What the next step is after asking for a link. It replaces the form, so
// focus moves to its heading and a screen reader reads on from there.
function LinkSent({ message, onCode, onBack }) {
  const headingRef = useRef(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setError(null)
    setError(await onCode(normalizeOtpInput(code)))
    setBusy(false)
  }
  useEffect(() => { headingRef.current?.focus() }, [])
  return (
    <>
      <div aria-hidden="true" className="mb-5 grid h-[60px] w-[60px] place-items-center rounded-lg bg-tone-mint text-un1t-accent green:rounded-[16px]">
        <Mail size={28} strokeWidth={1.75} />
      </div>
      <SignInHeading headingRef={headingRef} lead={message}>Check your email</SignInHeading>
      {onCode && (
        <form onSubmit={submit} className="mb-3">
          <Field id="login-code" label={`Code, ${EMAIL_OTP_LENGTH} digits`} error={error} className="mb-[18px]">
            {(props) => (
              <input {...props} type="text" inputMode="numeric" autoComplete="one-time-code" value={code} placeholder={OTP_PLACEHOLDER} disabled={busy} onChange={(e) => setCode(normalizeOtpInput(e.target.value))} className={SIGN_IN_INPUT} />
            )}
          </Field>
          <Button type="submit" size="lg" loading={busy} disabled={!isCompleteOtp(code)} className={SIGN_IN_BUTTON}>Continue</Button>
        </form>
      )}
      <Button variant="ghost" className={SIGN_IN_LINK} onClick={onBack}>Use a different email</Button>
    </>
  )
}
