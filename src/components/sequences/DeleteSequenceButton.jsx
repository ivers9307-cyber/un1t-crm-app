'use client'

// Delete a sequence from the list. Calls DELETE /api/sequences/[id] (which
// removes its steps then the row), confirms first, and refreshes the list.
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { Button, useToast } from '@/components/ui'
import { useAsk } from '@/components/use-ask'

export default function DeleteSequenceButton({ sequenceId, sequenceName }) {
  const router = useRouter()
  const toast = useToast()
  const [ask, askDialog] = useAsk()
  const [busy, setBusy] = useState(false)

  const onDelete = async () => {
    if (!(await ask({
      title: `Delete “${sequenceName || 'this automation'}”?`,
      body: 'This can’t be undone.',
      confirmLabel: 'Delete automation',
      danger: true,
    }))) return
    setBusy(true)
    try {
      const r = await fetch(`/api/sequences/${sequenceId}`, { method: 'DELETE' })
      const j = await r.json()
      if (j.success) { router.refresh() } else { setBusy(false); toast.error(j.error || 'Could not delete the automation.') }
    } catch { setBusy(false); toast.error('Network error deleting the automation.') }
  }

  return (
    <>
      <Button variant="ghost" size="icon" icon={Trash2} onClick={onDelete} disabled={busy} title="Delete automation"
        aria-label={sequenceName ? `Delete ${sequenceName}` : 'Delete automation'} className="hover:text-un1t-danger max-md:h-11 max-md:w-11" />
      {askDialog}
    </>
  )
}
