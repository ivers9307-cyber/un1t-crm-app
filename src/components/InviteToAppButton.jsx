'use client'

// "Invite to App" — sends a magic-link invite for the customer-facing
// member app.
//
// Two visual states:
//   - Not yet linked    → "Invite to App"
//   - Already linked    → "Send sign-in email" (subtle secondary): emails a
//     link to the app's sign-in page (APPINVITE.1; a server-minted magic link
//     cannot complete the app's PKCE sign-in)
//
// We don't expose any of the auth complexity (existing-user fallback,
// link expiry, etc.) — the route handler does the right thing.

import { useState } from 'react'
import { Smartphone, Check } from 'lucide-react'
import { Button } from '@/components/ui'
import { TOUCH, resultClasses } from '@/components/contact/profile-ui'

// REPSET-P6.S2 — the tooltip names the member-app host. Derived from the
// SAME env var the invite route builds the magic link with (NEXT_PUBLIC_*
// vars are inlined into the client bundle at build time), so the copy can
// never drift from where the invite actually lands; code default = the
// canonical repset member host.
const MEMBER_APP_HOST = (process.env.NEXT_PUBLIC_CHAMP_APP_URL || 'https://api.repset.ie')
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '')

export default function InviteToAppButton({ contactId, hasUserAccount }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null) // { ok, message }

  async function send() {
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch(`/api/contacts/${contactId}/invite-app`, {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setResult({ ok: false, message: data.error || 'Failed to send invite' })
      } else {
        setResult({ ok: true, message: data.message || 'Invite sent' })
      }
    } catch (e) {
      setResult({ ok: false, message: e.message || 'Network error' })
    } finally {
      setBusy(false)
    }
  }

  const label = hasUserAccount ? 'Send sign-in email' : 'Invite to App'
  const Icon = result?.ok ? Check : Smartphone

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        icon={Icon}
        onClick={send}
        disabled={busy}
        className={TOUCH}
        title={hasUserAccount
          ? `Emails the member a link to sign in at ${MEMBER_APP_HOST}.`
          : `Sends a magic-link invite by email so the member can sign in to ${MEMBER_APP_HOST}.`}
      >
        {busy ? 'Sending…' : label}
      </Button>
      {result && (
        <span
          className={resultClasses(result.ok)}
          role="status"
        >
          {result.message}
        </span>
      )}
    </div>
  )
}
