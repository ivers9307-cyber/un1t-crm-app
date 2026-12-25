'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ui'

// A yes/no question asked in the middle of a save: `await ask({...})` answers
// true or false, so what is sent, and in what order, never depends on the
// dialog. Closing the dialog, Escape and Cancel all answer false.
export function useConfirm() {
  const [question, setQuestion] = useState(null)
  const pending = useRef(null)

  const settle = useCallback((answer) => {
    const resolve = pending.current
    pending.current = null
    setQuestion(null)
    resolve?.(answer)
  }, [])

  const ask = useCallback((next) => new Promise((resolve) => {
    pending.current?.(false)
    pending.current = resolve
    setQuestion(next)
  }), [])

  // A question nobody can see any more is a "no".
  useEffect(() => () => { pending.current?.(false); pending.current = null }, [])

  const dialog = (
    <ConfirmDialog
      open={question != null}
      title={question?.title}
      confirmLabel={question?.confirmLabel || 'Continue'}
      cancelLabel={question?.cancelLabel}
      danger={question?.danger}
      restoreFocusRef={question?.restoreFocusRef}
      onConfirm={() => settle(true)}
      onClose={() => settle(false)}
    >
      <div data-testid="rota-question" className="space-y-2 whitespace-pre-line">
        {(question?.text || '').split('\n\n').filter(Boolean).map((p) => <p key={p}>{p}</p>)}
      </div>
    </ConfirmDialog>
  )
  return { ask, dialog }
}

/** "Why it was held.\n\nAssign anyway?" as a dialog: the last line is its title. */
export function anywayQuestion(message, verb) {
  const at = message.lastIndexOf('\n\n')
  return { title: message.slice(at + 2), text: message.slice(0, at), confirmLabel: `${verb} anyway` }
}
