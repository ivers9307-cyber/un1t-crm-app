'use client'
// LOOK.1: ConfirmDialog, asked only before something that cannot be undone.
// Anything that can be undone should just happen and offer Undo (useToast).
import { useEffect } from 'react'
import Button from './Button.jsx'
import Modal from './Modal.jsx'
import { confirmLabelProblem } from './styles.js'

/**
 * @param {object} props
 * @param {boolean} props.open
 * @param {React.ReactNode} props.title        the question ("Delete this event?")
 * @param {React.ReactNode} [props.children]   what happens, in plain words
 * @param {string} props.confirmLabel          required; says what the button does
 *   ("Delete event"), never "OK"
 * @param {string} [props.cancelLabel]         e.g. "Keep it"
 * @param {boolean} [props.danger]             red confirm button
 * @param {boolean} [props.busy]               in progress: no second press, no closing
 * @param {React.ReactNode} [props.error]      why it did not work; the dialog stays open
 * @param {()=>void} props.onConfirm           the caller closes the dialog when done
 * @param {()=>void} props.onClose
 * @param {React.RefObject<HTMLElement>} [props.restoreFocusRef]  as Modal
 */
export default function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel = 'Cancel', danger = false, busy = false, error, onConfirm, onClose, restoreFocusRef }) {
  const problem = confirmLabelProblem(confirmLabel)
  useEffect(() => {
    if (problem && process.env.NODE_ENV !== 'production') console.error(problem)
  }, [problem])

  return (
    <Modal
      open={open}
      onClose={() => { if (!busy) onClose?.() }}
      title={title}
      size="sm"
      showClose={false}
      restoreFocusRef={restoreFocusRef}
      className="green:max-w-[420px]"
      footer={(
        <>
          <Button variant="secondary" disabled={busy} onClick={() => onClose?.()}>{cancelLabel}</Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={() => onConfirm?.()}>{confirmLabel}</Button>
        </>
      )}
    >
      {children != null && <div className="text-sm text-un1t-text green:text-base">{children}</div>}
      {error != null && error !== '' && (
        <p role="alert" className="mt-3 text-sm font-semibold text-un1t-danger">{error}</p>
      )}
    </Modal>
  )
}
