// Dashboard layout — shared chrome for /dashboard/today,
// /dashboard/studio, /dashboard/business. Provides the page header
// + the top-of-page segmented control. Does NOT render AppShell —
// that's already done by the root app/layout.js, and double-wrapping
// produces a duplicate sidebar.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { visiblePlansQuery } from '@/lib/incentive-access'
import { visibleSegments } from '@/lib/dashboard-segments'
import { logError } from '@/lib/log'
import DashboardTabs from '@/components/dashboard/DashboardTabs'
import { staffTabMetadata } from '@/lib/staff-tab-title'

// TABTITLE.1 — the tab names the ACTIVE studio for every page under this
// layout (see src/lib/staff-tab-title.js). This is the OUTERMOST staff layout
// of its subtree: a layout nested under it must NOT export this again, or the
// tab reads "Studio · Studio".
export async function generateMetadata() {
  return staffTabMetadata()
}

export default async function DashboardLayout({ children }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // INCPLAN.1 — "My plan" shows only for someone with a plan they may see. A failed read hides the
  // tab (the page itself still answers 404 for a plan the caller may not see).
  let hasVisiblePlan = false
  try {
    hasVisiblePlan = (await visiblePlansQuery(createServerClient(), user)).length > 0
  } catch (err) {
    logError('dashboard-layout', 'incentive plan tab read failed', { err })
  }
  const visible = visibleSegments(user, { hasVisiblePlan })

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold text-un1t-text mb-1">Dashboard</h1>
      <p className="text-sm text-un1t-subtle mb-5">
        {user.activeLocation?.name || 'All locations'}
      </p>
      {visible.length > 1 ? (
        <DashboardTabs segments={visible} />
      ) : null}
      {children}
    </div>
  )
}
