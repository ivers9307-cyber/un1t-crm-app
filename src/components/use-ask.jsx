'use client'
// A yes or no question before something that cannot be undone, in place of the
// browser's own pop-up:
//
//   const [ask, askDialog] = useAsk()
//   if (!(await ask({ title: 'Delete this?', confirmLabel: 'Delete it', danger: true }))) return
//   …and draw {askDialog} once in the component.
//
// `ask` resolves true only for the confirm button; Cancel, Escape and a press
// outside all resolve false.
import { useCallback, useState } from 'react'
import { ConfirmDialog } from '@/components/ui'

export function useAsk() {
  const [question, setQuestion] = useState(null)
  const ask = useCallback((q) => new Promise((resolve) => setQuestion({ ...q, resolve })), [])
  const answer = (yes) => {
    question.resolve(yes)
    setQuestion(null)
  }
  const dialog = question ? (
    <ConfirmDialog
      open
      title={question.title}
      confirmLabel={question.confirmLabel}
      cancelLabel={question.cancelLabel}
      danger={question.danger}
      onConfirm={() => answer(true)}
      onClose={() => answer(false)}
    >
      {question.body}
    </ConfirmDialog>
  ) : null
  return [ask, dialog]
}
