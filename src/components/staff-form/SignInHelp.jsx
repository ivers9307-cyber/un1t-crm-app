'use client'

import { useState } from 'react'
import { KeyRound, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui'
import PasswordOverrideModal from '../PasswordOverrideModal'
import { ON_CARD, TOUCH } from './parts'

// "Send password reset" — fires the standard Supabase recovery email
// via /api/staff/[id]/send-password-reset. Confirmation prompt is
// inline rather than a modal because this is low-risk (worst case the
// user gets an extra email they can ignore). Useful for: re-sending
// a missed invite, helping a user who forgot their password, or
// rotating credentials after suspected compromise.
export function SendPasswordResetButton({ staffId, email }) {
  const [state, setState] = useState('idle')   // 'idle' | 'confirming' | 'sending' | 'sent' | 'error'
  const [error, setError] = useState(null)

  async function send() {
    setState('sending')
    setError(null)
    try {
      const res = await fetch(`/api/staff/${staffId}/send-password-reset`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `Send failed (${res.status})`)
      }
      setState('sent')
    } catch (e) {
      setState('error')
      setError(e.message || 'Send failed')
    }
  }

  if (state === 'sent') {
    return (
      <p role="status" className="w-full rounded-lg bg-tone-mint px-3 py-2 text-sm text-tone-mint-ink">
        Password reset email sent to {email}.
      </p>
    )
  }

  if (state === 'confirming') {
    return (
      <div className="w-full space-y-3 rounded-lg bg-un1t-control p-3">
        <p className="text-sm text-un1t-text">
          Send a password reset email to <strong className="[overflow-wrap:anywhere] font-semibold">{email}</strong>?
          They&apos;ll receive a link to set a new password and any existing session won&apos;t change
          until they actually use it.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className={TOUCH} icon={KeyRound} onClick={send}>Send</Button>
          <Button size="sm" variant="secondary" className={ON_CARD} onClick={() => { setState('idle'); setError(null) }}>Cancel</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-1.5">
      <Button size="sm" variant="secondary" className={ON_CARD} icon={KeyRound} loading={state === 'sending'} onClick={() => setState('confirming')}>
        {state === 'sending' ? 'Sending…' : 'Send password reset email'}
      </Button>
      {error && state === 'error' && <p role="alert" className="text-sm font-medium text-un1t-danger">{error}</p>}
    </div>
  )
}

// AUTH.1 — "Override password" — direct admin reset. Master-only
// in the UI (the API allows master+owner; UI is the stricter of the
// two). Sits next to "Send password reset" as a more direct action
// for cases where the user is in front of you and can't access their
// email, or you need to lock them out immediately.
export function OverridePasswordButton({ targetType, targetId, targetLabel }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" variant="secondary" className={ON_CARD} icon={ShieldAlert} onClick={() => setOpen(true)}>
        Override password
      </Button>
      <PasswordOverrideModal
        open={open}
        onClose={() => setOpen(false)}
        targetType={targetType}
        targetId={targetId}
        targetLabel={targetLabel}
      />
    </>
  )
}
