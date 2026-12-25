// USAGE.1 — /admin/app-usage: who uses the phone app and web CRM, when,
// which features, for how long and how many times a day. Platform console
// (PlatformShell), master only. Design:
// docs/superpowers/specs/2026-10-26-app-usage-design.md.
//
// A thin server gate around AppUsageReport, which reads everything through
// /api/admin/app-usage* (the same master gate, enforced again there).

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { isUsageReportViewer } from '@/lib/app-usage/queries'
import SettingsPage from '@/components/settings/SettingsPage'
import AppUsageReport from '@/components/admin/AppUsageReport'

export const dynamic = 'force-dynamic'

export default async function AppUsagePage() {
  const user = await getCurrentUser()
  if (!isUsageReportViewer(user)) redirect('/')

  return (
    <SettingsPage
      wide
      title="App usage"
      context="Which staff use the phone app and this website, when, and for how long. Masters and anyone viewing as someone else are never recorded. Detail is kept for 90 days, daily totals for 12 months."
    >
      <AppUsageReport />
    </SettingsPage>
  )
}
