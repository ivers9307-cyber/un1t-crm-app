'use client'

import { useEffect } from 'react'

// Closes a small panel on a press outside `ref` or on Escape, and puts focus
// back on the button that opened it. Escape is caught first and stopped, so it
// closes the panel and not the phone menu behind it.
export function useDismiss(ref, open, onClose) {
  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose()
    }
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onClose()
      ref.current?.querySelector('[aria-expanded]')?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [ref, open, onClose])
}
