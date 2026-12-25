'use client'

// CHANNELREAD.1 — shows what GET /api/xero/callback redirected back with
// (`?xero_error=<code>` / `?xero_connected=1[&xero_orgs=N]`), then removes
// those params from the URL so a reload does not show it again.
//
// Mounted on every page the callback can land on: the Integrations hub (the
// default, /settings/integrations-hub?manage=xero&location=<id>, with the
// location's Xero drawer open; the Xero tab is hosted in the hub's Manage
// drawer since INTEGONE.1, and Connect from it or the hub passes a hub
// return_to) and /settings (the fallback when the state was unusable).
//
// The copy comes from src/lib/xero/callback-notice.js by CODE; nothing from
// the URL is rendered. The notice is captured on first render, so cleaning
// the URL does not make it vanish; Dismiss does.

import { useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { Check, X } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import {
  xeroCallbackNotice,
  hasXeroCallbackParams,
  withoutXeroCallbackParams,
} from '@/lib/xero/callback-notice'

export default function XeroCallbackNotice({ className = '' }) {
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()
  const [notice, setNotice] = useState(() => xeroCallbackNotice(searchParams))

  const query = searchParams ? searchParams.toString() : ''
  useEffect(() => {
    const params = new URLSearchParams(query)
    if (!hasXeroCallbackParams(params)) return
    const rest = withoutXeroCallbackParams(params)
    router.replace(rest ? `${pathname}?${rest}` : pathname, { scroll: false })
  }, [query, pathname, router])

  if (!notice) return null
  if (notice.tone === 'error') return <NoteStrip onDismiss={() => setNotice(null)} className={className}>{notice.text}</NoteStrip>
  return (
    <div role="status" className={`flex items-start gap-2 rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink ${className}`}>
      <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">{notice.text}</p>
      <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="-my-3 -mr-3 grid h-11 w-11 shrink-0 place-items-center">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  )
}
