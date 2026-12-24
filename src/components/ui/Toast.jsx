'use client'
// LOOK.1: short messages after an action.
//
//   const toast = useToast()
//   toast.success('Time off approved', { action: { label: 'Undo', onClick: undo } })
//   toast.error('Message not sent', { action: { label: 'Try again', onClick: send } })
//
// Good news leaves after 6 seconds. A problem stays until it is dismissed.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { Check, TriangleAlert, X } from 'lucide-react'
import { toastClasses } from './styles.js'

export const TOAST_MS = 6000

const ToastContext = createContext(null)
let lastId = 0

/**
 * @returns {{
 *   success:(message:React.ReactNode, opts?:{action?:{label:string,onClick:()=>void}})=>number,
 *   error:(message:React.ReactNode, opts?:{action?:{label:string,onClick:()=>void}})=>number,
 *   dismiss:(id:number)=>void,
 * }}
 */
export function useToast() {
  const api = useContext(ToastContext)
  // A silent no-op would lose an error message, so this is loud instead.
  if (!api) throw new Error('useToast needs a <ToastProvider> above it.')
  return api
}

const TOAST_BUTTON =
  'min-h-[44px] shrink-0 rounded-[10px] text-white focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white'

function ToastItem({ toast, onDismiss }) {
  const { id, kind, message, action } = toast
  // Paused under the pointer or the keyboard, so Undo cannot vanish mid-reach.
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const running = kind === 'success' && !hovered && !focused

  useEffect(() => {
    if (!running) return undefined
    const timer = setTimeout(() => onDismiss(id), TOAST_MS)
    return () => clearTimeout(timer)
  }, [running, id, onDismiss])

  const Icon = kind === 'error' ? TriangleAlert : Check
  return (
    <div
      className={toastClasses({ kind })}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 font-semibold">{message}</span>
      {action && (
        <button
          type="button"
          onClick={() => { onDismiss(id); action.onClick?.() }}
          className={`${TOAST_BUTTON} px-3 font-bold underline`}
        >
          {action.label}
        </button>
      )}
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label="Dismiss message"
        className={`${TOAST_BUTTON} grid w-11 place-items-center`}
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  )
}

/**
 * Holds the messages and draws them above the page, dialogs included.
 * @param {{children:React.ReactNode}} props
 */
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])

  const dismiss = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), [])
  const api = useMemo(() => {
    const show = (kind) => (message, { action } = {}) => {
      lastId += 1
      const id = lastId
      // The same message again replaces the old one: three failed retries are
      // one problem, not three.
      setToasts((list) => [...list.filter((t) => t.kind !== kind || t.message !== message), { id, kind, message, action }])
      return id
    }
    return { success: show('success'), error: show('error'), dismiss }
  }, [dismiss])

  const draw = (kind) => toasts.filter((t) => t.kind === kind).map((t) => (
    <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
  ))

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Both regions are always in the page: a live region added together with
          its message is often not read out. The phone gap clears the bottom menu. */}
      <div className="pointer-events-none fixed inset-x-3 bottom-[calc(84px+env(safe-area-inset-bottom))] z-[60] mx-auto max-w-[440px] print:hidden md:bottom-6">
        <div role="alert" aria-live="assertive" aria-atomic="false">{draw('error')}</div>
        <div role="status" aria-live="polite" aria-atomic="false">{draw('success')}</div>
      </div>
    </ToastContext.Provider>
  )
}
