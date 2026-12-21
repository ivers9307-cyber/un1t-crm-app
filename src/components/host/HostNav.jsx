'use client'

// Host-portal header navigation (HOST-GROWTH.A). Persistent on every (portal)
// page: eight places (Overview / Events / Contacts / Emails / Earnings / Reports /
// Billing / Your page) with an active state. It sits on its own full-width row under the
// brand row at every width and scrolls inside itself; the active link is
// scrolled into view so a place on the right is never off-screen on a phone.
// Client component only for usePathname and the scroll: no data fetching.

import { useEffect, useRef } from 'react'
import GuardedLink from './GuardedLink'
import { usePathname } from 'next/navigation'
import { HOST_TAB, HOST_TAB_ACTIVE } from './host-ui'

export const LINKS = [
  { href: '/host', label: 'Overview', exact: true },
  { href: '/host/events', label: 'Events', exact: false },
  { href: '/host/contacts', label: 'Contacts', exact: false },
  { href: '/host/emails', label: 'Emails', exact: false },
  { href: '/host/earnings', label: 'Earnings', exact: false },
  { href: '/host/reports', label: 'Reports', exact: false },
  { href: '/host/billing', label: 'Billing', exact: false },
  { href: '/host/page', label: 'Your page', exact: false },
]

// Exact match for /host (otherwise it would light up on every page);
// prefix match for the sections so detail pages keep them active.
export function isNavActive(pathname, { href, exact }) {
  if (exact) return pathname === href
  return pathname === href || pathname.startsWith(`${href}/`)
}

export default function HostNav() {
  const pathname = usePathname() || ''
  const activeRef = useRef(null)
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [pathname])
  return (
    <nav aria-label="Host portal" className="order-last flex w-full items-center gap-1 overflow-x-auto whitespace-nowrap">
      {LINKS.map((l) => {
        const active = isNavActive(pathname, l)
        return (
          <GuardedLink
            key={l.href}
            ref={active ? activeRef : undefined}
            href={l.href}
            aria-current={active ? 'page' : undefined}
            className={`shrink-0 ${active ? HOST_TAB_ACTIVE : HOST_TAB}`}
          >
            {l.label}
          </GuardedLink>
        )
      })}
    </nav>
  )
}
