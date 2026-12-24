'use client'

// CalendlyTabs — top-of-page tab strip rendered inside the
// /bookings hub. The hub has two views: the operational view
// (Bookings — what's reserved) and the configuration view
// (Booking types — what's bookable, formerly /events templates).
//
// Note: the configuration view URL relocated from /events to
// /bookings/event-types in E2 of the events expansion. The /events
// URL space is now reserved for the multi-kind events feature
// (race + workshop + seminar + open_day + masterclass). Old
// operator bookmarks against /events get a forever-rewrite in
// next.config.js.
//
// Server-component-friendly: pulls the active tab from
// usePathname so each tab page gets its own active state for
// free with no prop plumbing.

import { usePathname } from 'next/navigation'
import { Tabs } from '@/components/ui'

const TABS = [
  { id: 'bookings', href: '/bookings', label: 'Bookings' },
  { id: 'types', href: '/bookings/event-types', label: 'Booking types' },
]

// The two addresses overlap (/bookings/event-types sits under /bookings);
// Tabs lights only the longest match.
export default function CalendlyTabs() {
  return <Tabs tabs={TABS} pathname={usePathname()} label="Bookings pages" className="mb-5 max-w-md green:max-w-none" />
}
