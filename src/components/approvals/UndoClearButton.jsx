'use client'

// APPROVALSQ.5 — the "Undo" beside a quiet clear's result. Renders nothing once
// the window (counted from `startedAt`) has closed. `onClick` is the owner's
// undo; the owner guards against a double press, `disabled` is only the look.

import { Button } from '@/components/ui'
import { useUndoWindow } from '@/components/approvals/useUndoWindow'

export default function UndoClearButton({ startedAt, onClick, disabled = false }) {
  const open = useUndoWindow(startedAt)
  if (!open) return null
  return (
    <Button type="button" size="sm" variant="secondary" disabled={disabled} onClick={onClick} className="shrink-0 max-md:min-h-[44px]">
      Undo
    </Button>
  )
}
