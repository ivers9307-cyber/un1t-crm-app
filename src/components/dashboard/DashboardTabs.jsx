'use client'

// The strip at the top of /dashboard/*. The current segment comes from the
// URL, not local state: sub-routes are real Next pages, so a refresh or a
// shared link works.
import { usePathname } from 'next/navigation'
import { Tabs } from '@/components/ui'

export default function DashboardTabs({ segments }) {
  // The classic strip is a box whose tabs share its width, so it is capped.
  const cap = segments.length > 3 ? 'max-w-2xl' : 'max-w-md'
  return <Tabs tabs={segments} pathname={usePathname()} label="Dashboard pages" className={`${cap} green:max-w-none`} />
}
