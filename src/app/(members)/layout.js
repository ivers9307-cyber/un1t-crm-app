// (members) — Members hub chrome. Same pattern as (sales)/layout.js: the
// group shares one tab strip WITHOUT changing member URLs. Live class and the
// class timer are tabs but their routes stay OUTSIDE the group — they are
// full-screen surfaces and must not inherit the strip. The event check-in
// subtree (/events/[id]/checkin + /checkin/scan) and the race-day control
// console (/events/[id]/control) live outside the group for the same
// reason — a phone scan surface and a tablet race console, chrome-free by
// design. Tab visibility mirrors each PAGE's own gate (not the old nav
// entries' looser gates); /live has no page gate today (tracked
// separately) — its tab uses the nav-documented studio_management key,
// or class_roster (UN1TBOOK.11: the who's-coming list without door unlock).
//
// FU-COSMETICS — /achievements (the master-only achievements-catalogue
// editor) is ANOTHER chrome-free exception, moved out to
// src/app/achievements (2026-08-16). It used to sit inside this group with
// no tab of its own; a master editing the catalogue still saw this strip
// lit for whichever OTHER tabs they held perms for, with nothing to click
// back to this page. Same principle as the check-in/control surfaces above
// — an admin table the hub chrome does nothing for.

import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import HubTabs from '@/components/HubTabs'
import { MEMBERS_TABS } from '@/lib/hub-tabs'
import { staffTabMetadata } from '@/lib/staff-tab-title'

export const dynamic = 'force-dynamic'

// PALETTE.1 — the tab list lives in src/lib/hub-tabs.js (unchanged), shared
// with the ⌘K palette so every tab is a jump target there too.
const TABS = MEMBERS_TABS

// TABTITLE.1 — the tab names the ACTIVE studio for every page under this
// layout (see src/lib/staff-tab-title.js). This is the OUTERMOST staff layout
// of its subtree: a layout nested under it must NOT export this again, or the
// tab reads "Studio · Studio".
export async function generateMetadata() {
  return staffTabMetadata()
}

export default async function MembersHubLayout({ children }) {
  const user = await getCurrentUser()
  if (!user) return children
  const tabs = TABS
    .filter(t => (!t.roles || t.roles.includes(user.role)) && t.perms.some(p => hasPermission(user, p)))
    .map(({ perms: _p, roles: _r, ...t }) => t)
  return (
    <>
      {tabs.length > 1 && (
        <div className="px-4 pt-4 print:hidden md:px-8 md:pt-6">
          <HubTabs tabs={tabs} />
        </div>
      )}
      {children}
    </>
  )
}
