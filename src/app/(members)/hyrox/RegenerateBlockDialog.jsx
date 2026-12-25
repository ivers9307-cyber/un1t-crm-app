'use client'

import { RotateCcw } from 'lucide-react'
import { Button, Modal } from '@/components/ui'

export default function RegenerateBlockDialog({ busy, onConfirm, onClose }) {
  return (
    <Modal
      open
      onClose={() => { if (!busy) onClose() }}
      size="md"
      title="Regenerate this block?"
      footer={
        <>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant="danger" icon={RotateCcw} loading={busy} onClick={onConfirm}>
            Regenerate block
          </Button>
        </>
      }
    >
      <p className="text-sm text-un1t-text">
        This designs a brand new 12-week plan and deletes every draft and approved session in this block.
        Published sessions that may be live on a TV are kept. This cannot be undone.
      </p>
      <p className="text-sm text-un1t-subtle mt-2">
        When it finishes, use &quot;Generate remaining weeks&quot; to write the new sessions.
      </p>
    </Modal>
  )
}
