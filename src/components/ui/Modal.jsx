'use client'
// UI-FOUND.2 — Modal primitive.
//
// Accessible dialog: Esc to close, click-backdrop to close, focus moved
// to the panel on open, body scroll locked while open, role="dialog" +
// aria-modal + aria-labelledby. Replaces the bespoke *Modal.jsx
// components (PasswordOverrideModal, ContactBulkDeleteModal, …) which
// each re-implemented overlay + close handling.
//
// 'use client' because it uses effects (key listener, scroll lock,
// focus management; they live in useDialog.js, shared with SidePanel). Panel width logic is unit-tested in styles.js.
// Title id comes from useId() — SSR-safe and never read during render
// from a ref (React 19 / react-hooks/refs).
import { useId } from 'react'
import { X } from 'lucide-react'
import { modalPanelClasses, MODAL_OVERLAY, MODAL_FOOTER, DIALOG_TITLE, DIALOG_CLOSE } from './styles.js'
import { useDialog } from './useDialog.js'

/**
 * @param {object} props
 * @param {boolean} props.open
 * @param {()=>void} props.onClose
 * @param {React.ReactNode} [props.title]
 * @param {React.ReactNode} [props.footer]  right-aligned action row
 * @param {'sm'|'md'|'lg'|'xl'} [props.size]
 * @param {boolean} [props.dismissable]  when false, Esc / backdrop /
 *   close-button are disabled — for flows that require an explicit
 *   acknowledgement before closing (e.g. a one-time secret reveal).
 *   Defaults to true.
 * @param {boolean} [props.dismissOnBackdrop]  when false, only Esc and the
 *   close button dismiss — a stray click on the backdrop does nothing.
 *   ROSTER-FIX.6b: for modals holding a half-filled form. Deliberately NOT
 *   `dismissable={false}`, which would also take the close button and Esc
 *   away and leave the operator with no exit at all. Defaults to true.
 * @param {React.RefObject<HTMLElement>} [props.restoreFocusRef]  where focus
 *   should land on close when the control that OPENED the dialog is gone from
 *   the DOM by then. ROSTER-FIX.6b-7: two schedule flows unmount their own
 *   trigger (Add-coach closes the block-detail dialog it was clicked in; the
 *   swap icon does the same), so the captured element is disconnected and
 *   focusing it is a no-op that leaves the operator on document.body.
 * @param {React.RefObject<HTMLElement>} [props.initialFocusRef]  INCPLAN.3 — the control focus lands on
 *   when the dialog opens, instead of the panel: the safe action (Cancel) of a confirmation. Unset, the
 *   panel takes focus as before.
 * @param {boolean} [props.showClose]  when false, the corner close button is
 *   left out; Escape still works. Only for a dialog whose footer has its own
 *   way out (ConfirmDialog).
 */
export default function Modal({ open, onClose, title, footer, size = 'md', dismissable = true, dismissOnBackdrop = true, restoreFocusRef, initialFocusRef, showClose = true, className, children }) {
  const panelRef = useDialog({ open, onClose, dismissable, restoreFocusRef, initialFocusRef, yieldToNested: true })
  const titleId = useId()

  if (!open) return null

  return (
    <div
      className={MODAL_OVERLAY}
      onMouseDown={(e) => { if (dismissable && dismissOnBackdrop && e.target === e.currentTarget) onClose?.() }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title != null ? titleId : undefined}
        tabIndex={-1}
        className={modalPanelClasses({ size, className }) + ' outline-none'}
      >
        {(title != null) && (
          <div className="flex items-center justify-between border-b border-un1t-border px-5 py-3 shrink-0 green:gap-2.5 green:border-b-0 green:px-6 green:pb-0 green:pt-6 green:max-md:px-4">
            <h2 id={titleId} className={DIALOG_TITLE}>{title}</h2>
            {dismissable && showClose && (
              <button
                type="button"
                onClick={() => onClose?.()}
                aria-label="Close"
                className={DIALOG_CLOSE}
              >
                <X className="h-4 w-4 green:h-5 green:w-5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <div className={`px-5 py-4 flex-1 min-h-0 overflow-y-auto green:px-6 green:pb-6 green:max-md:px-4 ${title != null ? 'green:pt-3' : 'green:pt-6'}`}>{children}</div>
        {footer != null && (
          <div className={MODAL_FOOTER}>
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}
