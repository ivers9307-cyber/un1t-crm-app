'use client'

// STUDIO-PIN.3 — /studio-login client component.
//
// Renders the full-screen PIN entry surface that paired studio
// devices land on. A device-pairing token (one-time string set by a
// master at /admin/studio-devices) is pasted in once, persisted to
// localStorage, then auto-used on every subsequent visit so the
// staffer only sees the PIN pad.
//
// The cleartext token is stored ONLY in localStorage on the device.
// Server-side never sees it again after the initial /api/auth/pin-
// login round-trip. localStorage on a Mac shell / paired iPad is the
// app's own storage scope — it doesn't leak across browser profiles
// or cross-origin.

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button, ConfirmDialog, Field } from '@/components/ui'
import PinPad from '@/components/signin/PinPad'
import SignInFrame, { SignInBrand, SignInHeading, SignInNotice, SIGN_IN_BUTTON, SIGN_IN_INPUT } from '@/components/signin/SignInFrame'

const TOKEN_KEY = 'studio_device_token'
const LABEL_KEY = 'studio_device_label'

export default function StudioLogin({ brandName, logoUrl }) {
  const router = useRouter()
  const [token, setToken] = useState(null)
  const [label, setLabel] = useState('')
  const [pin, setPin] = useState('')
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [showPairing, setShowPairing] = useState(false)
  const [pairingInput, setPairingInput] = useState('')
  const [pairingLabel, setPairingLabel] = useState('')
  const [confirmUnpair, setConfirmUnpair] = useState(false)

  useEffect(() => {
    try {
      const t = window.localStorage.getItem(TOKEN_KEY)
      const l = window.localStorage.getItem(LABEL_KEY)
      if (t) {
        setToken(t)
        setLabel(l || '')
      } else {
        setShowPairing(true)
      }
    } catch {
      // localStorage blocked — force pairing UI.
      setShowPairing(true)
    }
  }, [])

  const submitPin = useCallback(async (pinValue) => {
    if (submitting) return
    setError(null)
    setSubmitting(true)
    try {
      const res = await fetch('/api/auth/pin-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ device_token: token, pin: pinValue }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setError(json.error || 'PIN not accepted')
        setPin('')
        return
      }
      const dest = json.profile?.home_screen_path || '/dashboard'
      router.replace(dest)
    } catch (e) {
      setError(e.message || 'Network error')
      setPin('')
    } finally {
      setSubmitting(false)
    }
  }, [token, submitting, router])

  // Auto-submit when the PIN reaches 4 digits.
  useEffect(() => {
    if (pin.length === 4 && token) {
      submitPin(pin)
    }
  }, [pin, token, submitPin])

  const appendDigit = (d) => {
    if (submitting || pin.length >= 4) return
    setError(null)
    setPin((p) => p + d)
  }

  const backspace = () => {
    if (submitting) return
    setError(null)
    setPin((p) => p.slice(0, -1))
  }

  const savePairing = (e) => {
    e.preventDefault()
    const t = pairingInput.trim()
    if (t.length < 16) {
      setError('That setup code doesn\'t look right. Paste the full pairing token from Studio devices.')
      return
    }
    try {
      window.localStorage.setItem(TOKEN_KEY, t)
      window.localStorage.setItem(LABEL_KEY, pairingLabel.trim())
      setToken(t)
      setLabel(pairingLabel.trim())
      setShowPairing(false)
      setPairingInput('')
      setPairingLabel('')
      setError(null)
    } catch {
      setError('This browser would not save the setup. Allow it to store site data, then try again.')
    }
  }

  const unpair = () => {
    setConfirmUnpair(false)
    try {
      window.localStorage.removeItem(TOKEN_KEY)
      window.localStorage.removeItem(LABEL_KEY)
    } catch {/* swallow */}
    setToken(null)
    setLabel('')
    setShowPairing(true)
  }

  if (showPairing) {
    return (
      <SignInFrame brandName={brandName} logoUrl={logoUrl}>
        <form onSubmit={savePairing}>
          <SignInHeading lead="Then the team can sign in here with a PIN.">Set up this device</SignInHeading>
          <Field
            id="pairing-token"
            label="Setup code"
            hint="A platform admin makes this under Studio devices, where it is called a pairing token."
            className="mb-[18px]"
          >
            {(props) => (
              <input
                {...props}
                autoFocus
                autoComplete="off"
                value={pairingInput}
                onChange={(e) => setPairingInput(e.target.value)}
                className={SIGN_IN_INPUT}
                placeholder="Paste the code"
              />
            )}
          </Field>
          <Field id="pairing-label" label="Name for this device" hint="Optional" className="mb-6">
            {(props) => (
              <input
                {...props}
                value={pairingLabel}
                onChange={(e) => setPairingLabel(e.target.value)}
                className={SIGN_IN_INPUT}
                placeholder="Reception Mac"
              />
            )}
          </Field>
          {error && <SignInNotice className="mb-[18px]">{error}</SignInNotice>}
          <Button type="submit" size="lg" className={SIGN_IN_BUTTON}>Set up device</Button>
        </form>
      </SignInFrame>
    )
  }

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-un1t-menu px-4 pb-6 pt-[88px] text-un1t-text md:py-10 green:text-un1t-bg">
      <SignInBrand name={brandName} logoUrl={logoUrl} />
      <PinPad
        value={pin}
        error={error}
        status={submitting ? 'Signing you in' : label}
        disabled={submitting}
        onDigit={appendDigit}
        onErase={backspace}
      />
      <Button
        variant="ghost"
        className="mt-5 !min-h-[44px] !text-[15px] hover:!bg-un1t-border/40 green:!text-un1t-bg/80 green:hover:!bg-un1t-bg/[.12] green:focus-visible:!outline-un1t-bg"
        onClick={() => setConfirmUnpair(true)}
      >
        Stop using PINs on this device
      </Button>
      <ConfirmDialog
        open={confirmUnpair}
        title="Stop using PINs on this device?"
        confirmLabel="Stop using PINs"
        onConfirm={unpair}
        onClose={() => setConfirmUnpair(false)}
      >
        You’ll need a fresh setup code before anyone can sign in here with a PIN again.
      </ConfirmDialog>
    </div>
  )
}
