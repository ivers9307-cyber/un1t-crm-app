'use client'

// AUTH.1 — admin password-override modal.
//
// Two-stage flow:
//   1. Form — admin chooses to enter a password or generate one,
//      adds an optional reason, clicks Override.
//   2. Result — the new password is shown ONCE with a copy button
//      and a 'this won't be shown again' warning. Admin closes,
//      and the password is gone from the UI forever.
//
// Audit + session invalidation happen server-side
// (/api/admin/password-override) — this component only renders.
//
// UI-FOUND: built on the shared ui/Modal + ui/Button primitives. The
// result screen passes dismissable={false} so Esc / backdrop / the
// close-X are all disabled until the admin explicitly acknowledges they
// captured the password (preserving the original behaviour).

import { useState, useEffect } from 'react'
import { Copy, Check, KeyRound, AlertTriangle, RefreshCw } from 'lucide-react'
import { Modal, Button } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'

export default function PasswordOverrideModal({
  open,
  onClose,
  targetType,        // 'staff' | 'member'
  targetId,          // profile.id (staff) or contact.id (member)
  targetLabel,       // human name shown in the modal header
}) {
  const [mode, setMode] = useState('random')   // 'random' | 'manual'
  const [manualPassword, setManualPassword] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [newPassword, setNewPassword] = useState(null)
  const [copied, setCopied] = useState(false)

  // Reset transient state when closed.
  useEffect(() => {
    if (!open) {
      setMode('random')
      setManualPassword('')
      setReason('')
      setError(null)
      setNewPassword(null)
      setCopied(false)
      setBusy(false)
    }
  }, [open])

  async function submit() {
    setError(null)
    if (mode === 'manual' && manualPassword.length < 12) {
      setError('Password must be at least 12 characters, or pick "Generate random".')
      return
    }
    setBusy(true)
    try {
      const res = await fetch('/api/admin/password-override', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetType,
          targetId,
          generateRandom: mode === 'random',
          newPassword: mode === 'manual' ? manualPassword : undefined,
          reason: reason.trim() || null,
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j.success) {
        setError(j.error === 'no_auth_account'
          ? 'This contact has no linked CRM login. Send them a sign-up link instead.'
          : (j.detail || j.error || `HTTP ${res.status}`))
        setBusy(false)
        return
      }
      setNewPassword(j.password)
    } catch (err) {
      setError(err?.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  function copyPassword() {
    if (!newPassword) return
    navigator.clipboard?.writeText(newPassword)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const tooShort = mode === 'manual' && manualPassword.length < 12

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissable={!newPassword}
      size="md"
      title={<span className="inline-flex items-center gap-2"><KeyRound size={16} /> Override password</span>}
    >
      <p className="mb-4 text-sm text-un1t-subtle">
        Setting a new password for <strong className="text-un1t-text">{targetLabel}</strong>.
        All their existing sessions will be signed out immediately.
      </p>

      {!newPassword ? (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            {[
              { key: 'random', label: 'Generate random', Icon: RefreshCw },
              { key: 'manual', label: 'Type a password', Icon: KeyRound },
            ].map(({ key, label, Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => setMode(key)}
                aria-pressed={mode === key}
                className={chipClasses(mode === key)}
              >
                <Icon size={14} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>

          {mode === 'manual' && (
            <div className="mb-3">
              <label htmlFor="override-password" className="mb-1 block text-sm font-medium text-un1t-text">New password</label>
              <input
                id="override-password"
                type="text"
                autoFocus
                value={manualPassword}
                onChange={(e) => setManualPassword(e.target.value)}
                placeholder="Type or paste the new password"
                className={`${FIELD} font-mono`}
              />
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-un1t-subtle">
                  Text input (not password-masked) so you can verify what you&apos;re sending.
                </p>
                <p className={`text-xs font-mono ${
                  manualPassword.length >= 12 ? 'text-tone-mint-ink' : 'text-tone-apricot-ink'
                }`}>
                  {manualPassword.length} / 12 chars
                  {manualPassword.length < 12 && manualPassword.length > 0 && (
                    <> · need {12 - manualPassword.length} more</>
                  )}
                </p>
              </div>
            </div>
          )}

          <label htmlFor="override-reason" className="mb-1 block text-sm font-medium text-un1t-text">Reason (optional)</label>
          <input
            id="override-reason"
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. forgot password, locked out, member at front desk"
            className={`mb-2 ${FIELD}`}
          />
          <p className="mb-3 text-xs text-un1t-subtle">
            Saved to the audit log alongside who you are and when. Helps explain later if anyone asks why this account&apos;s password changed.
          </p>

          {error && (
            <Notice className="mb-3" role="alert">{error}</Notice>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" className={TOUCH} onClick={onClose}>Cancel</Button>
            <Button
              variant="primary"
              size="sm"
              className={TOUCH}
              loading={busy}
              disabled={tooShort}
              onClick={submit}
              title={tooShort
                ? `Password must be at least 12 characters (currently ${manualPassword.length}). Or switch to 'Generate random'.`
                : undefined}
            >
              {busy ? 'Overriding…' : 'Override password'}
            </Button>
          </div>
        </>
      ) : (
        <>
          <Notice tone="apricot" className="mb-3">
            <p className="flex items-start gap-1.5">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                Copy this now. Once you close the modal, the password is gone — only you and the user should know it. We never store it.
              </span>
            </p>
          </Notice>

          <div className="mb-4 rounded-lg bg-un1t-surface p-3 flex items-center gap-2">
            <code className="text-base font-mono text-un1t-text flex-1 break-all select-all">
              {newPassword}
            </code>
            <Button variant="secondary" size="sm" className={TOUCH} icon={copied ? Check : Copy} onClick={copyPassword}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>

          <p className="mb-1 text-sm text-un1t-subtle">
            <strong className="text-un1t-text">{targetLabel}&apos;s</strong> existing sessions have been signed out.
            They&apos;ll need to log in with the new password.
          </p>
          <p className="mb-4 text-xs text-un1t-subtle">
            Tell them to change it themselves after their first login (Account → Change password).
          </p>

          <div className="flex justify-end">
            <Button variant="primary" size="sm" className={TOUCH} onClick={onClose}>I&apos;ve copied it — close</Button>
          </div>
        </>
      )}
    </Modal>
  )
}
