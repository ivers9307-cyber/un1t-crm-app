// /settings/marketing-import — bulk import of marketing preferences
// from external platforms (Mailchimp / Klaviyo / ActiveCampaign /
// any CSV export with email + per-channel boolean columns).
//
// ADMIN.2h Task 1 — moved out of /admin (was /admin/marketing-import).
// Gate is standalone below (preferences_import permission) — no
// dependency on the old /admin/layout.js relaxation.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import SettingsPage from '@/components/settings/SettingsPage'
import MarketingPreferencesImportPanel from '@/components/MarketingPreferencesImportPanel'

export const dynamic = 'force-dynamic'

export default async function MarketingImportPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // STUDIO-GROUP.1 — was master-only via isMaster flag; now uses
  // the `preferences_import` permission. Default still master-only
  // via role defaults; operators can grant per user from StaffForm.
  if (!hasPermission(user, 'preferences_import')) redirect('/')

  return (
    <SettingsPage
      title="Marketing preferences import"
      context={(
        <p className="max-w-prose">
          Migrate consent state from another platform (Mailchimp, Klaviyo, ActiveCampaign,
          anything that exports a CSV). Preview the change plan before committing: only
          contacts whose preferences actually need to change will be touched, and ClassPass
          contacts are skipped automatically per the deliverability rule.
        </p>
      )}
    >
      <MarketingPreferencesImportPanel />
    </SettingsPage>
  )
}
