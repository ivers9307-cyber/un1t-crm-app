'use client'
// LOOK.1: SidePanel, someone's details without losing your place. Slides in
// from the right; on a phone it is a full-width sheet at the bottom.
//
// Same keyboard and screen-reader contract as Modal, through useDialog. One
// difference: a dialog opened on top of the panel (a confirm) gets the keys,
// so Escape closes that first and the panel stays.
import { useId } from 'react'
import { X } from 'lucide-react'
import { DIALOG_CLOSE, DIALOG_TITLE, SIDE_PANEL_OVERLAY, sidePanelClasses } from './styles.js'
import { useDialog } from './useDialog.js'

/**
 * @param {object} props
 * @param {boolean} props.open
 * @param {()=>void} props.onClose
 * @param {React.ReactNode} props.title     also names the panel for screen readers
 * @param {React.ReactNode} [props.footer]  actions, stacked full width, main one first
 * @param {'sm'|'md'|'lg'} [props.size]     width from `md` up
 * @param {boolean} [props.dismissable]        as Modal
 * @param {boolean} [props.dismissOnBackdrop]  as Modal; false for a half-filled form
 * @param {React.RefObject<HTMLElement>} [props.restoreFocusRef]  as Modal
 */
export default function SidePanel({ open, onClose, title, footer, size = 'md', dismissable = true, dismissOnBackdrop = true, restoreFocusRef, className, children }) {
  const panelRef = useDialog({ open, onClose, dismissable, restoreFocusRef, yieldToNested: true })
  const titleId = useId()

  if (!open) return null

  return (
    <div
      className={SIDE_PANEL_OVERLAY}
      onMouseDown={(e) => { if (dismissable && dismissOnBackdrop && e.target === e.currentTarget) onClose?.() }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={sidePanelClasses({ size, className })}
      >
        <div className="flex shrink-0 items-center justify-between gap-2.5 px-4 pb-3 pt-[22px] md:px-6 md:pt-6">
          <h2 id={titleId} className={DIALOG_TITLE}>{title}</h2>
          {dismissable && (
            <button type="button" onClick={() => onClose?.()} aria-label="Close" className={DIALOG_CLOSE}>
              <X className="h-4 w-4 green:h-5 green:w-5" aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 md:px-6">{children}</div>
        {footer != null && (
          <div className="flex shrink-0 flex-col gap-2 px-4 pb-6 md:px-6">{footer}</div>
        )}
      </div>
    </div>
  )
}
