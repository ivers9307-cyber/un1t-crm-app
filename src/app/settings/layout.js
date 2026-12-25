// SETTINGS.2g Task 2 — shared /settings layout. Chrome ONLY: the settings
// groups down the left (LOOK.7.1, for people who can open /settings) and a slim
// breadcrumb header rendered above every settings page (the single
// back-link style, replacing ~10 hand-rolled copies — see Task 2 step 3
// commit notes for the per-page keep/remove list). Auth-gated (signed-in
// only), deliberately NOT permission-gated — see the comment below.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { settingsNavGroups, settingsPathGroups } from '@/lib/settings-nav'
import SettingsBreadcrumb from '@/components/settings/SettingsBreadcrumb'
import SettingsNav from '@/components/settings/SettingsNav'
import { staffTabMetadata } from '@/lib/staff-tab-title'

export const dynamic = 'force-dynamic'

// TABTITLE.1 — the tab names the ACTIVE studio for every page under this
// layout (see src/lib/staff-tab-title.js). This is the OUTERMOST staff layout
// of its subtree: a layout nested under it must NOT export this again, or the
// tab reads "Studio · Studio".
export async function generateMetadata() {
  return staffTabMetadata()
}

export default async function SettingsLayout({ children }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // NO permission gate at this level. VERIFIED before shipping this file
  // by reading the server-side gate of every /settings/* sub-page (Task 2
  // step 2) — the family is genuinely heterogeneous, with no common floor
  // beyond "signed in":
  //   - hasPermission(user, 'settings'): staff, notifications,
  //     status-page, and this index page itself.
  //   - MANAGER_ROLES (master/owner/manager/head_coach): class-categories,
  //     holidays, shifts, customer-agent (+ analytics/requests), scoring.
  //   - ADMIN_ROLES (master/owner/manager): usage (view tier), hosts
  //     (+ hosts/[id]).
  //   - hardcoded owner/master (narrower than MANAGER_ROLES, no
  //     `settings` key involved): email-domain, api-keys, billing,
  //     integrations-hub (which since INTEGONE.3 also holds integration
  //     health, the organisation's WhatsApp numbers and the Zoom phone
  //     directory as views/drawers; /settings/integration-health,
  //     /settings/whatsapp-numbers and /settings/integrations/zoom-contacts
  //     only redirect there after the signed-in check).
  //   - hardcoded master/owner (excludes manager + head_coach, so
  //     narrower again): locations/[id], staff/new, staff/[id].
  //   - master only: locations/new; impersonate (the real underlying
  //     master, even mid-impersonation).
  //   - a single permission key narrower than 'settings': landing-page
  //     ('landing_page').
  // A layout-level `settings` gate would 403 every MANAGER_ROLES /
  // ADMIN_ROLES / hardcoded-role page for a legitimate holder of one of
  // those narrower grants who doesn't happen to also hold `settings` (a
  // head_coach with no `settings` permission still needs
  // class-categories, for example) — locking out real users to save one
  // check. Each sub-page already enforces its own real gate; this layout
  // supplies chrome only, and relies on those per-page gates for
  // enforcement, same as before this layout existed.
  //
  // The groups all lead to /settings, which only a `settings` holder can open,
  // so nobody else is shown them.
  const groups = hasPermission(user, 'settings')
    ? settingsNavGroups(user, (key) => hasPermission(user, key))
    : null
  const paths = groups ? settingsPathGroups() : {}
  return (
    <div className="min-h-full xl:flex">
      {groups && <SettingsNav groups={groups} paths={paths} />}
      <div className="min-w-0 flex-1">
        <SettingsBreadcrumb groups={groups} paths={paths} />
        {children}
      </div>
    </div>
  )
}
