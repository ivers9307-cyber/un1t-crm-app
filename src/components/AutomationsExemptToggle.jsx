'use client'

// HOST-MASTER.6 — "No auto-enrol" badge + Manager+ toggle for
// contacts.automations_exempt (mig 464). The flag blocks AUTOMATIC
// sequence/automation enrolment only (manual staff enrolment ignores it) and
// is set on host-sourced contact creation. Everyone sees the chip while the
// flag is on; only Manager+ callers get the toggle (the PUT route's cookie
// path is Manager+-gated anyway — canToggle just hides a button that would
// 401 for staff). After unblocking, the button stays for one render until
// router.refresh() re-renders the server page (which only mounts this
// component while the flag is set) — acceptable.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Tag } from '@/components/ui'

export default function AutomationsExemptToggle({ contactId, initial, canToggle = false }) {
  const router = useRouter()
  const [value, setValue] = useState(!!initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function toggle() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/contacts/${contactId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ automations_exempt: !value }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || 'Update failed')
      }
      setValue(!value)
      router.refresh()
    } catch (e) {
      setError(e.message || 'Update failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {value && (
        <Tag
          tone="apricot"
          title="Host-sourced contact — automatic sequence/automation enrolment is blocked. Manual enrolment still works."
        >
          No auto-enrol
        </Tag>
      )}
      {canToggle && (
        <button
          type="button"
          onClick={toggle}
          disabled={busy}
          className="text-sm text-un1t-subtle underline underline-offset-2 hover:text-un1t-text disabled:opacity-50 max-md:min-h-[44px] max-md:px-1"
        >
          {busy ? 'Saving…' : value ? 'Allow auto-enrol' : 'Block auto-enrol'}
        </button>
      )}
      {error && <span className="text-sm text-un1t-danger">{error}</span>}
    </span>
  )
}
