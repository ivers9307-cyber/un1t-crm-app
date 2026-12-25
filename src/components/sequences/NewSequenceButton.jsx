'use client'

// FLOW-GRAPH Phase 2 (PR3c-3) — "New sequence" creates a blank draft via
// POST /api/sequences (location derives from the session) and opens it in the
// new visual builder, replacing the old link to /email/sequences/new (classic).
// Creating on an explicit click (not on GET navigation) avoids littering
// orphan drafts.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { Button, useToast } from '@/components/ui'

export default function NewSequenceButton({ label = 'New automation' }) {
  const router = useRouter()
  const toast = useToast()
  const [busy, setBusy] = useState(false)

  const create = async () => {
    setBusy(true)
    try {
      const r = await fetch('/api/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Untitled Sequence' }),
      })
      const j = await r.json()
      if (j.success && j.sequence?.id) {
        router.push(`/automations/${j.sequence.id}`)
      } else {
        setBusy(false)
        toast.error(j.error || 'Could not create the automation.')
      }
    } catch {
      setBusy(false)
      toast.error('Network error creating the automation.')
    }
  }

  return (
    <Button icon={Plus} onClick={create} disabled={busy} className="max-md:h-11">
      {busy ? 'Creating…' : label}
    </Button>
  )
}
