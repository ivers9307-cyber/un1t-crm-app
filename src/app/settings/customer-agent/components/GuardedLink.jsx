'use client'

// MIASETTINGS.2d — a link that leaves the Mia settings page. While the page
// holds unsaved changes it hands the press to `onAsk(go)`: the page asks, and
// calls `go` on a yes, which presses the link again, unasked. A "No" keeps the
// person here. A press that opens a new tab leaves nothing behind, so it is
// never asked about.

import { useRef } from 'react'
import Link from 'next/link'

export default function GuardedLink({ href, dirty = false, onAsk, onClick, children, ...rest }) {
  const link = useRef(null)
  const agreed = useRef(false)
  return (
    <Link ref={link} href={href} {...rest}
      onClick={(e) => {
        const plain = !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0 || e.defaultPrevented)
        if (plain && dirty && !agreed.current) {
          e.preventDefault()
          onAsk?.(() => { agreed.current = true; link.current?.click(); agreed.current = false })
          return
        }
        onClick?.(e)
      }}>
      {children}
    </Link>
  )
}
