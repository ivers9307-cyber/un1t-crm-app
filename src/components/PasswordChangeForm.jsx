'use client'

// Self-service password change on /account.
//
// Two-step flow per submit:
//   1. signInWithPassword({ email, password: currentPassword }) —
//      re-authenticates to confirm the user actually knows their
//      current password. Supabase's updateUser() ALONE wouldn't
//      require this (a live session is enough auth at the API
//      layer), but UX-wise we ask for the current password so an
//      unattended logged-in machine can't be hijacked into a
//      silent password reset.
//   2. updateUser({ password: newPassword }) — sets the new
//      password. Session stays live; the user remains signed in
//      on this device.
//
// All requirements mirror the same `passwordRequirements` list used
// by the /reset-password landing page and the staff invite flow, so
// the validation surface is consistent everywhere a user picks a
// password.

import { useState, useMemo } from 'react'
import { Check, X, Eye, EyeOff } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import { Button } from '@/components/ui'
import { TextField } from '@/components/staff-form/parts'
import { HINT, Panel, SavedTag } from './account/parts'
import { createBrowserClient } from '@/lib/supabase'
import { passwordRequirements, validatePasswordComplexity } from '@/lib/schemas'

export default function PasswordChangeForm({ email }) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState(null)

  // Live requirement state for the green/red ticks under the new
  // password field.
  const reqState = useMemo(
    () => passwordRequirements.map((r) => ({ ...r, ok: r.test(newPassword) })),
    [newPassword],
  )
  const newPasswordValid = useMemo(
    () => validatePasswordComplexity(newPassword) === null,
    [newPassword],
  )
  const confirmMatches = newPassword.length > 0 && newPassword === confirmPassword
  const canSubmit = !busy && currentPassword.length > 0 && newPasswordValid && confirmMatches

  async function handleSubmit(e) {
    e.preventDefault()
    if (!canSubmit) return
    setError(null)
    setSuccess(false)
    setBusy(true)
    const supabase = createBrowserClient()
    try {
      // Step 1 — re-authenticate. Supabase silently returns the
      // existing session as the result, which is fine; what matters
      // here is whether it errors when the password is wrong.
      const { error: reauthErr } = await supabase.auth.signInWithPassword({
        email,
        password: currentPassword,
      })
      if (reauthErr) {
        setError('Current password is incorrect.')
        setBusy(false)
        return
      }
      // Step 2 — set the new password.
      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword,
      })
      if (updateErr) {
        setError(updateErr.message || 'Could not update password.')
        setBusy(false)
        return
      }
      // AUDIT-EXPAND.1 — record the change. Fire-and-forget; the
      // password update has already succeeded server-side, so if the
      // log endpoint fails we lose only the audit row, not the
      // change itself. Endpoint cross-checks getCurrentUser, so we
      // don't need to pass the actor email.
      try {
        fetch('/api/auth/log-event', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'auth.password_changed', surface: 'account' }),
          keepalive: true,
        }).catch(() => {})
      } catch { /* ignore */ }
      setSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err.message || 'Unexpected error.')
    } finally {
      setBusy(false)
    }
  }

  const type = show ? 'text' : 'password'
  return (
    <Panel title="Password">
      <form onSubmit={handleSubmit} className="max-w-md space-y-4">
        <TextField id="account-current-password" label="Current password" type={type} autoComplete="current-password"
          value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
        <TextField id="account-new-password" label="New password" type={type} autoComplete="new-password"
          value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />

        {/* The rules, ticked as each one passes. Only after the user starts
            typing a new password, to avoid a wall of misses on first sight. */}
        {newPassword.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {reqState.map((r) => (
              <li key={r.id} className={`inline-flex items-center gap-1.5 text-sm ${r.ok ? 'text-tone-mint-ink' : 'text-un1t-subtle'}`}>
                {r.ok ? <Check size={14} aria-label="Met:" /> : <X size={14} aria-label="Not yet:" />}
                {r.label}
              </li>
            ))}
          </ul>
        )}

        <TextField id="account-confirm-password" label="Confirm new password" type={type} autoComplete="new-password"
          value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
        {confirmPassword.length > 0 && !confirmMatches && (
          <p role="alert" className="text-sm text-un1t-danger">Passwords don&apos;t match.</p>
        )}
        {error && <NoteStrip>{error}</NoteStrip>}

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={busy} disabled={!canSubmit}>{busy ? 'Updating…' : 'Change password'}</Button>
          <Button type="button" variant="ghost" icon={show ? EyeOff : Eye} onClick={() => setShow((v) => !v)}
            title={show ? 'Hide passwords' : 'Show passwords'}>
            {show ? 'Hide' : 'Show'}
          </Button>
        </div>
        <SavedTag show={success}>Password updated. You stay signed in on this device.</SavedTag>

        <p className={HINT}>
          Forgot your current password? Sign out and use the &quot;Forgot password?&quot;
          link on the sign-in page to receive a reset email.
        </p>
      </form>
    </Panel>
  )
}
