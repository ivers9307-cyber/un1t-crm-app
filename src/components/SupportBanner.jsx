'use client'

// SUPPORT-ACCESS (Repset Phase 3) — persistent, unmissable banner shown
// across the whole app while a master is in a tenant support session.
// Distinct from ImpersonationBanner: it names the MODE (read-only vs
// acting-on-behalf) and the TENANT, offers a one-click mode switch, and
// an Exit that ends the session and returns to the Platform Console.
//
// The read-only ENFORCEMENT is server-side in src/proxy.js — this banner
// is purely the operator's situational awareness + controls.

import { useState } from 'react'
import clsx from 'clsx'
import { Eye, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui'

export default function SupportBanner({ user }) {
  const [busy, setBusy] = useState(false)
  const support = user?.supportSession
  if (!support) return null

  const readOnly = support.mode !== 'act_on_behalf'
  const tenant = support.organizationName || 'tenant'

  async function exit() {
    setBusy(true)
    try {
      await fetch('/api/support-session/exit', { method: 'POST' })
      // Hard navigation back to the Platform Console so every server
      // component re-resolves getCurrentUser() without the cookies.
      window.location.assign('/admin/tenants')
    } catch {
      setBusy(false)
    }
  }

  async function switchMode() {
    setBusy(true)
    try {
      await fetch('/api/support-session/switch', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: readOnly ? 'act_on_behalf' : 'read_only' }),
      })
      window.location.reload()
    } catch {
      setBusy(false)
    }
  }

  // Read-only = calm plum (safe); act-on-behalf = apricot caution
  // (writes are LIVE against a tenant). The words say which, not the colour alone.
  const Icon = readOnly ? Eye : ShieldAlert

  return (
    <div
      role="status"
      className={clsx(
        'flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-un1t-border px-4 py-2 text-sm sm:px-7 green:border-b-0 green:text-[15px] print:hidden',
        readOnly ? 'bg-tone-plum text-tone-plum-ink' : 'bg-tone-apricot text-tone-apricot-ink',
      )}
    >
      <Icon size={18} aria-hidden="true" className="shrink-0" />
      <p className="min-w-0 flex-[1_1_200px]">
        {readOnly ? (
          <><strong className="font-bold">Support mode, read-only: {tenant}.</strong> Changes are switched off.</>
        ) : (
          <><strong className="font-bold">Acting on behalf of {tenant}.</strong> Changes are live.</>
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={switchMode} disabled={busy}>
          {readOnly ? 'Act on behalf' : 'Back to read-only'}
        </Button>
        <Button variant="secondary" onClick={exit} disabled={busy}>
          {busy ? 'Exiting…' : 'Exit'}
        </Button>
      </div>
    </div>
  )
}
