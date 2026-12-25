'use client'

// CloneSequenceButton — small icon button on each sequence row
// in /automations. Posts to /api/sequences/[id]/clone
// and routes the operator into the freshly-created draft so they
// can rename and tweak. Pairs with the Automation recipes gallery:
// templates seed new sequences from canned recipes; this clones
// the operator's already-customised sequences for dup-and-tweak.
//
// UI-FOUND.3 — migrated onto the shared <Button> primitive
// (variant="ghost" size="icon"). A failure is said in a message, not only
// in the button's colour.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Copy } from 'lucide-react'
import { Button, useToast } from '@/components/ui'

export default function CloneSequenceButton({ sequenceId, sequenceName }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  async function clone(e) {
    // Stop propagation so the surrounding row's Link doesn't also
    // fire and navigate the operator into the SOURCE editor while
    // the clone is in flight.
    e?.stopPropagation?.()
    e?.preventDefault?.()
    setBusy(true)
    try {
      const r = await fetch(`/api/sequences/${sequenceId}/clone`, { method: 'POST' })
      const j = await r.json()
      if (!r.ok || j.success === false) throw new Error(j.error || `Clone failed (${r.status})`)
      router.push(`/automations/${j.data.sequence_id}`)
    } catch (err) {
      toast.error(err.message || 'Clone failed')
      setBusy(false)
    }
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      icon={Copy}
      loading={busy}
      onClick={clone}
      title={`Clone "${sequenceName}"`}
      aria-label={`Clone ${sequenceName}`}
      className="hover:text-un1t-text max-md:h-11 max-md:w-11"
    />
  )
}
