// /admin/plans — "Plans & pricing": master-only editor for the SaaS
// plan catalogue (INTEG-C1, mig 413).
//
// Every number (tier prices, metered allowances, overage rates,
// add-on prices) is DB-backed and edited here — code keeps only the
// feature keys / structure (shared/plans.js). Numbers are never
// edited in place: changing pricing creates a NEW plan version with
// an effective_from date; locations pin to a specific version, so
// existing pins keep their grandfathered numbers.
//
// Permissions: master-only page gate (profileRole), exactly like
// /settings/service-credentials — no WEB_PERMISSIONS key, so no mobile-parity
// entry is needed (the parity linter only walks WEB_PERMISSIONS).

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { logError } from '@/lib/log'
import NoteStrip from '@/components/NoteStrip'
import SettingsPage from '@/components/settings/SettingsPage'
import PlansAdmin from '@/components/PlansAdmin'

export const dynamic = 'force-dynamic'

export default async function AdminPlansPage() {
  // Page-level master gate (the /admin layout is relaxed — STUDIO-GROUP.1).
  const user = await getCurrentUser()
  if (!user || user.profileRole !== 'master') redirect('/')

  const db = createServerClient()
  const { data, error } = await db
    .from('plans')
    .select('*, versions:plan_versions!plan_id(*)')
    .order('sort', { ascending: true })

  if (error) logError('admin-plans', 'plans read failed', { err: error })

  const plans = (data || []).map((p) => ({
    ...p,
    versions: (p.versions || []).sort((a, b) =>
      b.effective_from.localeCompare(a.effective_from)
    ),
  }))

  return (
    <SettingsPage
      wide
      title="Plans and pricing"
      context="What a location can be put on, and what it costs in euro. A price is never edited: make a new version with a start date, and locations on an older version keep the price they have. Nothing here charges anyone yet."
    >
      {error
        ? <NoteStrip>The plans could not be loaded. Reload the page to try again.</NoteStrip>
        : <PlansAdmin initial={plans} />}
    </SettingsPage>
  )
}
