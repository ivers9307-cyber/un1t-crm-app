'use client'

// A group of its own so a delete can't be fat-fingered next to Save. Deleting
// only drops our payee record: events assigned to the host fall back to the
// platform rail (Revolut) via ON DELETE SET NULL, and the host keeps their own
// Stripe account.
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { TOUCH } from '@/components/staff-form/parts'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { send, problem } from './requests'
import { Note } from './parts'

export default function DeleteHostCard({ hostId, name }) {
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)
  const [ask, askDialog] = useAsk()

  async function handleDelete() {
    if (deleting) return
    if (!(await ask({
      title: `Delete ${name || 'this host'}?`,
      body: `Any events currently assigned to them will switch back to ${PLATFORM_NAME} (settled via Revolut). Their Stripe account is not affected: this only removes the payee record here.`,
      confirmLabel: 'Delete host',
      danger: true,
    }))) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await send(`/api/hosts/${hostId}`, { method: 'DELETE' })
      window.location.href = '/settings/hosts'
    } catch (e) {
      setDeleting(false)
      setDeleteError(problem(e, 'Open Event hosts to see whether they are still listed.'))
    }
  }

  return (
    <FormSection title="Danger zone">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-[1_1_260px]">
          <p className="text-sm font-medium text-un1t-text">Delete this host</p>
          <Note>
            Removes the payee record here. Any events assigned to this host
            switch back to {PLATFORM_NAME} (settled via Revolut). Their Stripe account
            isn&apos;t affected.
          </Note>
        </div>
        <Button type="button" variant="danger" icon={Trash2} loading={deleting} onClick={handleDelete} className={TOUCH}>
          Delete host
        </Button>
      </div>
      {deleteError && <NoteStrip>{deleteError}</NoteStrip>}
      {askDialog}
    </FormSection>
  )
}
