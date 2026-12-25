'use client'

import { usePathname } from 'next/navigation'
import { Tabs } from '@/components/ui'

// Three-tab layout: Active (new + pending), Completed (archived),
// Reports (cash/perf/operational metrics across the fleet).
// The merged Active view shows a status badge per row so the
// new/pending distinction is still visible at a glance.
const TABS = [
  { id: 'active',    label: 'Active',    href: '/cars/active'    },
  { id: 'completed', label: 'Completed', href: '/cars/completed' },
  { id: 'reports',   label: 'Reports',   href: '/cars/reports'   },
]

export default function CarTabs() {
  const pathname = usePathname()
  // Exact match: a car's own page (/cars/<id>) sits under none of the three.
  const current = TABS.find((t) => t.href === pathname)?.id ?? ''
  return <Tabs tabs={TABS} activeId={current} label="Car processing pages" className="max-w-xl green:max-w-none" />
}
