'use client'

// LOOK.1: puts the look on the staff shell. The wrapper carries it in the
// server's HTML, so the first paint is already right; the effect copies it to
// <html> for what is drawn outside the wrapper (portals, the lock screen).
// StaffShell renders this only for a signed-in person on a staff page, and the
// cleanup takes it off again on a soft navigation to a customer page.
import { useLayoutEffect } from 'react'
import { DEFAULT_LOOK } from '@/lib/staff-look'

export default function LookScope({ look = DEFAULT_LOOK, children }) {
  const active = look === DEFAULT_LOOK ? undefined : look
  useLayoutEffect(() => {
    if (!active) return undefined
    const root = document.documentElement
    root.setAttribute('data-look', active)
    return () => root.removeAttribute('data-look')
  }, [active])
  return <div data-look={active} className="contents">{children}</div>
}
