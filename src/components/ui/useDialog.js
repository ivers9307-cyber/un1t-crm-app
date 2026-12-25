'use client'
// LOOK.1: the dialog contract, moved out of Modal.jsx so SidePanel shares it.
// Nothing changed for Modal: focus in on open, Tab stays inside, Escape closes, focus
// goes back on close, page scroll locked while open. Locked by
// Modal.a11y.test.jsx and Modal.focus.test.jsx.
import { useEffect, useRef } from 'react'

// Everything the browser would normally stop on with Tab. `[tabindex]:not(
// [tabindex="-1"])` catches the roving-tabindex widgets; the panel itself is
// tabindex="-1" so it is never in the list.
const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])'

// ROSTER-FIX.6b-9 — a node the browser would never stop on has no business in
// the trap's ring. `offsetParent` is null for anything with `display:none` on
// it or on an ancestor, so a collapsed section's buttons used to sit at the end
// of the list and Tab from the last VISIBLE control wrapped to one of them —
// focus simply vanished, which looks exactly like the leak the trap exists to
// stop.
//
// 🔴 The offsetParent reading is only usable where something LAYS OUT. jsdom
// has no layout engine and reports `null` for every element on the page
// (memory `jsdom-cannot-see-layout`), so trusting it blindly would empty the
// list in every test and make the trap unprovable. `checkVisibility` is the
// capability marker: browsers have it, jsdom does not. It also rescues a
// `position:fixed` control, which is visible while reporting no offsetParent.
// Native controls that consume Escape themselves (ROSTER-FIX.6b-9).
const NATIVE_ESCAPE_INPUT_TYPES = new Set(['date', 'datetime-local', 'month', 'week', 'time'])

function isReachable(el) {
  if (el.hasAttribute('disabled')) return false
  if (el.getAttribute('aria-hidden') === 'true') return false
  if (el.hidden) return false
  if (typeof el.checkVisibility !== 'function') return true
  if (el.offsetParent !== null) return true
  return el.checkVisibility()
}

// ROSTER-FIX.6b-7 — focus a container that is not normally focusable, then take
// the tabindex back off once it loses focus so it never joins the Tab order
// permanently. Used only for the close-time fallbacks below.
function focusTransient(el) {
  if (!el || !el.isConnected || typeof el.focus !== 'function') return false
  if (el.hasAttribute('tabindex')) {
    el.focus()
    return true
  }
  el.setAttribute('tabindex', '-1')
  el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true })
  el.focus()
  return true
}

// The open dialogs are always later in the page than what they cover, or
// inside it, so document order says which one is on top.
function hasDialogAbove(panel) {
  if (!panel) return false
  const open = document.querySelectorAll('[role="dialog"][aria-modal="true"]')
  return open.length > 0 && open[open.length - 1] !== panel
}

/**
 * @param {object} opts
 * @param {boolean} opts.open
 * @param {()=>void} opts.onClose
 * @param {boolean} [opts.dismissable]
 * @param {React.RefObject<HTMLElement>} [opts.restoreFocusRef]
 * @param {React.RefObject<HTMLElement>} [opts.initialFocusRef]  focus lands here on open, not on the panel
 * @param {boolean} [opts.yieldToNested]  ignore keys while another dialog is on top
 * @returns {React.RefObject<HTMLElement>} ref for the dialog panel (tabIndex -1)
 */
export function useDialog({ open, onClose, dismissable = true, restoreFocusRef, initialFocusRef, yieldToNested = false }) {
  const panelRef = useRef(null)

  // UI-MODAL-FOCUS.1 — the open-effect must depend on `open` ALONE.
  //
  // It previously listed [open, onClose, dismissable]. Every call site passes
  // an inline arrow (onClose={() => setEditing(null)}), which is a fresh
  // function identity on every render — so typing one character into any input
  // inside a modal re-ran this effect, and its panelRef.focus() yanked focus
  // out of the field. The operator had to re-click after EVERY keystroke
  // (reported 2026-08-01 while entering equipment types).
  //
  // Keeping the callbacks in a ref lets the Escape listener always invoke the
  // LATEST props without putting their identity in the deps. Regression-locked
  // in Modal.focus.test.jsx.
  const handlers = useRef({ onClose, dismissable, restoreFocusRef, initialFocusRef, yieldToNested })
  useEffect(() => {
    handlers.current = { onClose, dismissable, restoreFocusRef, initialFocusRef, yieldToNested }
  }, [onClose, dismissable, restoreFocusRef, initialFocusRef, yieldToNested])

  useEffect(() => {
    if (!open) return undefined
    // See the Escape branch below — reset every time the dialog opens.
    let swallowedEscapeFor = null
    const onKey = (e) => {
      // LOOK.1: a panel with another dialog open on top of it leaves the keys
      // to that dialog; otherwise one Escape would close both.
      if (handlers.current.yieldToNested && hasDialogAbove(panelRef.current)) return
      if (e.key === 'Escape') {
        // ROSTER-FIX.6b-9 — a native <select> and a native date/time input
        // handle Escape THEMSELVES: it reverts the highlighted option or shuts
        // the picker. Closing the dialog on that same keystroke means the
        // operator who hit Escape to back out of a dropdown loses the whole
        // half-filled form instead — the exact loss `dismissOnBackdrop` was
        // added to prevent, arriving by another door.
        //
        // The control gets the FIRST Escape only. A second one on the same
        // element closes the dialog as usual, so this can never become a
        // dead-end where Escape stops working while a select holds focus.
        const t = e.target
        const tag = t?.tagName
        const type = (t?.getAttribute?.('type') || '').toLowerCase()
        const nativePicker = tag === 'SELECT'
          || (tag === 'INPUT' && NATIVE_ESCAPE_INPUT_TYPES.has(type))
        if (nativePicker && swallowedEscapeFor !== t) {
          swallowedEscapeFor = t
          return
        }
        swallowedEscapeFor = null
        if (handlers.current.dismissable) {
          handlers.current.onClose?.()
        }
        return
      }
      // ROSTER-FIX.6b — focus trap. Without it Tab walks straight out of the
      // dialog into the page behind it, which is still fully interactive: a
      // keyboard operator ends up editing the calendar underneath an open
      // modal with no visible cursor. aria-modal alone tells assistive tech
      // the background is inert; it does not make Tab obey.
      if (e.key !== 'Tab') return
      const panel = panelRef.current
      if (!panel) return
      const list = Array.from(panel.querySelectorAll(FOCUSABLE)).filter(isReachable)
      if (list.length === 0) {
        e.preventDefault()
        panel.focus()
        return
      }
      const first = list[0]
      const last = list[list.length - 1]
      const active = document.activeElement
      const outside = !panel.contains(active) || active === panel
      if (e.shiftKey) {
        if (active === first || outside) {
          e.preventDefault()
          last.focus()
        }
      } else if (active === last || outside) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // ROSTER-FIX.6b — remember where focus came from so it can go back there
    // on close. A keyboard operator who closed a modal was dumped on
    // document.body and had to Tab from the top of the page to get back to
    // the button they had just used.
    const restoreTo = document.activeElement
    // Captured here, not read from the ref in the cleanup: React detaches
    // refs before passive-effect cleanup runs, so panelRef.current is already
    // null by then (react-hooks/exhaustive-deps flags exactly this).
    const panelNode = panelRef.current
    // Move focus into the dialog for keyboard + screen-reader users. This runs
    // on OPEN only — re-running it on every render is the focus-steal bug.
    // INCPLAN.3: or onto the control the caller names (a confirmation's Cancel), when it is in the panel.
    const initial = handlers.current.initialFocusRef?.current
    if (initial && panelNode?.contains(initial)) initial.focus()
    else panelNode?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prevOverflow
      // Only reclaim focus if it is still parked inside the (now unmounting)
      // dialog. If the close handler moved focus somewhere deliberate, leave it.
      const stillInside = !document.activeElement || document.activeElement === document.body
        || !!panelNode?.contains(document.activeElement)
      if (!stillInside) return
      // `restoreTo === document.body` is NOT a trigger: it is what
      // activeElement already reads as when the control that opened this
      // dialog was removed in the very commit that opened it (the schedule's
      // stacked flows do exactly that). Focusing body is the no-op the
      // fallbacks below exist to replace.
      const hasTrigger = restoreTo && restoreTo !== document.body
        && typeof restoreTo.focus === 'function' && restoreTo.isConnected
      if (hasTrigger) {
        restoreTo.focus()
        return
      }
      // ROSTER-FIX.6b-7 — the trigger is GONE (it lived in the dialog this one
      // replaced). Falling through here used to leave focus on document.body,
      // which is the exact bug the restore was added to fix, just one flow
      // deeper. Land on the caller's container, or failing that on the page's
      // main landmark, so the next Tab starts somewhere the operator recognises.
      if (focusTransient(handlers.current.restoreFocusRef?.current)) return
      focusTransient(document.querySelector('[role="main"], main'))
    }
  }, [open])

  return panelRef
}
