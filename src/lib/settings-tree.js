// SETTINGS.2g Task 3 — the settings tree: the seven-group structure that
// replaces the flat card grid on /settings (src/app/settings/page.js).
// Data-only module (mirrors src/lib/nav-items.js's split of "what's in the
// nav" from "how it renders") so the structure is a testable policy
// contract (settings-tree.test.js) instead of markup baked into the page.
//
// Gate vocabulary reuses the sidebar's (src/components/Sidebar.jsx
// `matches()`), extended with `roles` for the settings family's
// hardcoded-role pages (ADMIN_ROLES/MANAGER_ROLES/bespoke role lists —
// the sidebar itself has never needed an arbitrary role array, only the
// two legacy `masterOnly`/`masterOrOwnerOnly` booleans):
//   - { permission: 'key' }        — hasPermission(user, 'key')
//   - { anyPermission: ['a','b'] } — any one of the listed keys
//   - { roles: ['owner','master'] } — user.role is one of these (the
//     ACTIVE-LOCATION role, same field every gated sub-page itself reads)
//   - { orgAdmin: true }           — C18 ORGROLE.1: an organisation admin of
//     the ACTIVE organisation (master or an org_admin grant;
//     isActiveOrgAdmin in src/lib/org-admin.js), the rule of the
//     organisation-level pages and routes. A studio owner is not one.
//   - { masterOnly: true }         — user.profileRole === 'master' ||
//     user.role === 'master' (identical formula to Sidebar.jsx's
//     `masterOnly`, so a user impersonating a non-master will not see a
//     masterOnly row — same as they don't see masterOnly sidebar entries)
//   - { openToAll: true }          — visible to anyone who reached
//     /settings at all (the page itself already gates on the `settings`
//     permission, so this is not truly public — it's "no additional
//     narrowing")
// settingsRowVisible() below is the shared evaluator; the sidebar's own
// matches() is not reused directly because it's a closure over
// component-local `user`/`hasPerm` inside Sidebar.jsx, not exported.
//
// Row gates document PRODUCT-INTENDED visibility, not always the
// strictest technical requirement the destination page enforces — several
// rows are deliberately NARROWER than their page's own gate (see the
// per-row comments below for which, and why). A row never being LOOSER
// than its destination is what settings-tree.test.js's page-existence +
// gate-presence checks are for; product narrowing is a judgement call
// each row's comment states explicitly.
//
// Locations is NOT a row here. There is no /settings/locations index
// page — the destinations are /settings/locations/[id] (edit, one per
// location) and /settings/locations/new (master-only create). A single
// href can't represent "the list of every location", so — per the
// SETTINGS.2g Task 3 spec — the interactive location list + Add Location
// CTA stays inline inside the Workspace group's render in page.js,
// exactly as it worked before this tree existed, rather than being
// forced into a row shape that doesn't fit it.

import { MANAGER_ROLES, ADMIN_ROLES } from '@/lib/schemas'
import { isActiveOrgAdmin } from '@/lib/org-admin'
import {
  CalendarDays, Tag, Store, Trophy, Cable, KanbanSquare, Gift, Wallet,
  Users, UserPlus, UserCog,
  AtSign, Bell, Bot,
  Plug, Globe,
  CreditCard, Gauge,
  Download, KeyRound,
  ShieldCheck, Eye, Fingerprint, Lock,
  AlertTriangle,
} from 'lucide-react'

export const SETTINGS_TREE = [
  {
    id: 'workspace',
    label: 'Workspace',
    rows: [
      {
        id: 'holidays',
        label: 'Bank holidays',
        href: '/settings/holidays',
        description: 'Public holidays for this location, highlighted on the schedule — plus any custom closures.',
        icon: CalendarDays,
        // Mirrors the page's own gate exactly (MANAGER_ROLES).
        gate: { roles: MANAGER_ROLES },
      },
      {
        id: 'class-categories',
        label: 'Class categories',
        href: '/settings/class-categories',
        description: 'Tag each class cardio / strength / conditioning — powers the post-class report comparisons.',
        icon: Tag,
        // Mirrors the page's own gate exactly (MANAGER_ROLES).
        gate: { roles: MANAGER_ROLES },
      },
      {
        id: 'pipelines',
        label: 'Pipelines',
        href: '/settings/pipelines',
        description: 'Build offer boards and their follow-ups',
        icon: KanbanSquare,
        // Mirrors the page's own gate exactly (MANAGER_ROLES).
        gate: { roles: MANAGER_ROLES },
      },
      {
        id: 'offers',
        label: 'Offers',
        href: '/settings/offers',
        description: 'Packs, memberships and gift cards on the offers page: price, dates and stock.',
        icon: Gift,
        // Mirrors the page's own gate: whoever sees Offer sales reads; owners and masters edit.
        gate: { permission: 'approvals_offer_purchases' },
      },
      {
        id: 'promos',
        label: 'Promos',
        href: '/settings/promos',
        description: 'Corporate and partner promos: free classes with a claim link.',
        icon: Gift,
        // Mirrors the page's own gate exactly (MANAGER_ROLES).
        gate: { roles: MANAGER_ROLES },
      },
      {
        id: 'hosts',
        label: 'Event hosts',
        href: '/settings/hosts',
        description: 'Third-party organisers paid directly for their events via Stripe Connect — connect their account and set the per-ticket booking fee.',
        icon: Store,
        // Mirrors the page's own gate exactly (ADMIN_ROLES — money-handling,
        // matches the /api/hosts backend gate). Old grid placed this under
        // its own "Events" section; SETTINGS.2g Task 3 folds it into
        // Workspace (org-level operational config) rather than keeping a
        // one-row section.
        gate: { roles: ADMIN_ROLES },
      },
      {
        id: 'incentive-plans',
        label: 'Incentive plans',
        href: '/settings/incentive-plans',
        description: 'Staff incentive plans: give someone a plan, change its terms from a date, or end it.',
        icon: Wallet,
        // INCPLAN.1 — mirrors the page's own gate exactly (an organisation admin of the active
        // organisation); the plan routes answer 404 to anyone else.
        gate: { orgAdmin: true },
      },
      // Master tools. PLACEMENT DECISION: Workspace, not Security. These
      // two are general platform administration (achievements catalogue,
      // service credentials) rather than account-security surfaces — the
      // Security group here is scoped to audit/access/auth (audit log,
      // access history, 2FA, SSO), so bundling the credentials store in
      // there would blur that group's theme.
      //
      // ADMIN.2h Task 1 — the 'admin-hub' row (→ /admin) that used to sit
      // here is DELETED outright, not repointed: it was this tree's only
      // link to the /admin index, and that index itself dies in Task 3 of
      // the /admin dissolution. No replacement row is needed — every
      // remaining /admin resident now has its own persistent home
      // elsewhere: `tenants`/`plans`/`tenant-domains`/`health`/`matrix`/
      // `bridges`/`studio-devices`/`webhook-dead-letter` reach masters
      // via the 8-item platform console (src/lib/platform-nav.js,
      // ADMIN.2h Task 2); and `fleet` — deliberately NOT a
      // console page, since fleet_restart holders aren't master/owner —
      // reaches everyone via the Operations hub's `fleet` tab
      // ((operations)/layout.js, ADMIN.2h Task 2). "Everyone" here means
      // every fleet_restart/fleet_admin holder specifically — that
      // needed src/lib/nav-items.js's `/operations` sidebar entry to
      // also OR in `fleet_restart`/`fleet_admin` (review fix, same
      // task): without it, a fleet-only persona with every other
      // Operations permission revoked would never see the Operations
      // sidebar entry at all and the tab would be undiscoverable. This
      // is also why this pin originally read "the tree contains ZERO
      // /admin hrefs" in settings-tree.test.js.
      //
      // FU-DEADLETTER-OWNER-PATH amendment — that ZERO-/admin-hrefs pin
      // turned out to hide a real gap: `webhook-dead-letter`'s page gate
      // is master-OR-owner, but the platform console (the only nav path
      // above) is master-only chrome (AppShell engages it only for
      // `user.isMaster` — see platform-nav.js's header comment), and the
      // ONLY other pointer at the page was integration-health's
      // (since INTEGONE.3, the hub's Health view) remediation link, which renders solely when that integration's
      // status is warn/down — not a persistent path. An owner with
      // nothing currently broken had literally no way to discover the
      // page. The `webhook-dead-letter` row in the Integrations group
      // below is the fix: a persistent, owner-reachable door, gated
      // identically to the page (`{ roles: ['owner', 'master'] }`). The
      // /admin-hrefs pin test now allowlists this one href explicitly
      // rather than asserting zero.
      {
        id: 'admin-achievements',
        label: 'Achievements',
        href: '/achievements',
        description: 'Manage the achievements catalogue members unlock.',
        icon: Trophy,
        // ADMIN.2h Task 1 — moved out of /admin to /achievements
        // ((members) route group, no Members-hub tab). Destination still
        // hard-gates on `profileRole === 'master'` (no impersonatingFrom
        // carve-out), so masterOnly matches its real reachability exactly.
        gate: { masterOnly: true },
      },
      {
        id: 'admin-integrations',
        label: 'Service credentials',
        href: '/settings/service-credentials',
        description: 'Master-only credentials store for platform-level service integrations — Strava, Garmin, Apple Health.',
        icon: Cable,
        // ADMIN.2h Task 1 — moved out of /admin to
        // /settings/service-credentials (relabelled from "Platform
        // integrations" to disambiguate from the integrations-hub row
        // below, which is per-location Glofox/Xero/WhatsApp/etc.).
        // Destination still hard-gates on `profileRole === 'master'` (no
        // impersonatingFrom carve-out), so masterOnly matches its real
        // reachability exactly.
        gate: { masterOnly: true },
      },
    ],
  },
  {
    id: 'team',
    label: 'Team',
    rows: [
      {
        id: 'staff',
        label: 'Team members',
        href: '/settings/staff',
        description: 'Searchable list of every team member. Filter by status, role, location, or name.',
        icon: Users,
        // Mirrors the page's own gate exactly (hasPermission 'settings').
        gate: { permission: 'settings' },
      },
      {
        id: 'staff-new',
        label: 'Add staff',
        href: '/settings/staff/new',
        description: 'Create a new team member and set their location + permission access.',
        icon: UserPlus,
        // Mirrors the page's own gate exactly: master OR owner (NOT the
        // wider ADMIN_ROLES/MANAGER_ROLES — head_coach and manager are
        // excluded, matching StaffForm's location-grant restriction).
        gate: { roles: ['master', 'owner'] },
      },
      {
        id: 'impersonate',
        label: 'View as user',
        href: '/settings/impersonate',
        description: 'Sign in as another user to debug their experience. Every session is audited.',
        icon: UserCog,
        // The page itself stays reachable for a master mid-impersonation
        // (realMasterId falls back to impersonatingFrom.masterId) so they
        // can switch targets or stop. This row's masterOnly gate does NOT
        // carry that exception — same formula as every other masterOnly
        // row/sidebar entry — so it will not show while impersonating a
        // non-master. Accepted: a master mid-impersonation already has the
        // "Stop impersonating" banner as their way back; this row is the
        // discovery path for STARTING a session, not the escape hatch.
        gate: { masterOnly: true },
      },
    ],
  },
  {
    id: 'communications',
    label: 'Communications',
    rows: [
      {
        id: 'email-domain',
        label: 'Email domain',
        href: '/settings/email-domain',
        description: 'Send from your own verified domain on a dedicated mail server — your reputation, your analytics. Add-on.',
        icon: AtSign,
        // Mirrors the page's own gate exactly (C18 ORGROLE.1: org admins).
        gate: { orgAdmin: true },
      },
      {
        id: 'notifications',
        label: 'Notification registry',
        href: '/settings/notifications',
        description: 'Every notification the CRM sends — who fires it, who receives it, lead-time config per category.',
        icon: Bell,
        // Mirrors the page's own gate exactly (hasPermission 'settings').
        gate: { permission: 'settings' },
      },
      {
        id: 'customer-agent',
        label: 'Customer agent',
        href: '/settings/customer-agent',
        description: 'The customer-facing WhatsApp / Instagram AI agent — channel connections, behaviour, and the knowledge it answers from. Off by default.',
        icon: Bot,
        // Mirrors the page's own gate exactly (MANAGER_ROLES).
        gate: { roles: MANAGER_ROLES },
      },
      {
        id: 'scoring',
        label: 'Scoring',
        href: '/settings/scoring',
        description: 'How points are awarded — per-minute rate for each heart-rate zone, plus participation points for classes with no strap.',
        icon: Trophy,
        // Mirrors the page's own gate exactly (MANAGER_ROLES).
        gate: { roles: MANAGER_ROLES },
      },
    ],
  },
  {
    id: 'integrations',
    label: 'Integrations',
    rows: [
      {
        id: 'integrations-hub',
        label: 'Integrations hub',
        href: '/settings/integrations-hub',
        description: 'Every tool your gym connects to — Glofox, Xero, WhatsApp, Instagram, Meta Ads — with health at a glance across your locations. Connect, test, and disconnect from one place. Also holds integration health, the organisation\'s WhatsApp numbers and the Zoom phone directory.',
        icon: Plug,
        // Mirrors the page's own gate exactly (owner+/master).
        gate: { roles: ['owner', 'master'] },
      },
      {
        id: 'status-page',
        label: 'Public status page',
        href: '/settings/status-page',
        description: 'The member-facing status page — edit the wording for each service and state. Members see a plain-language operational / degraded status, never internal detail.',
        icon: Globe,
        // NARROWER than the page's own gate (hasPermission 'settings') —
        // the carried-forward product decision for the Integrations group
        // (integration health, now a hub view, was gated the same way).
        gate: { roles: ['owner', 'master'] },
      },
      {
        id: 'webhook-dead-letter',
        label: 'Webhook dead letters',
        href: '/admin/webhook-dead-letter',
        description: 'Failed webhook deliveries from Postmark and other providers — bounces, unroutable inbound email, and unfiled ticket replies that ran out of retries. Replay the ones that are safely replayable; mark the rest resolved by hand.',
        icon: AlertTriangle,
        // FU-DEADLETTER-OWNER-PATH — the ONE deliberate exception to this
        // tree's "zero /admin hrefs" rule (see the Workspace group's
        // ADMIN.2h Task 1 comment above for the full history). The page
        // stays at its /admin URL — it's a platform-tier page
        // (src/lib/platform-nav.js) that masters reach via the console —
        // but the console shell is master-only, and owners pass the
        // page's own master-or-owner gate with no persistent nav path to
        // it otherwise. Gate mirrors the page's own check EXACTLY
        // (`user.profileRole === 'master' || user.role === 'owner'` in
        // src/app/admin/webhook-dead-letter/page.js).
        gate: { roles: ['owner', 'master'] },
      },
    ],
  },
  {
    id: 'billing',
    label: 'Billing & usage',
    rows: [
      {
        id: 'billing',
        label: 'Billing & usage',
        href: '/settings/billing',
        description: 'Your platform plan, usage against allowances, the usage wallet, and invoices — per location.',
        icon: CreditCard,
        // Mirrors the page's own gate exactly (C18 ORGROLE.1: org admins).
        gate: { orgAdmin: true },
      },
      {
        id: 'usage',
        label: 'Usage & caps',
        href: '/settings/usage',
        description: 'Month-to-date AI, email, SMS and WhatsApp usage per location, plus optional hard caps that pause Mia or hold campaigns.',
        icon: Gauge,
        // Mirrors the page's own gate exactly (C18 ORGROLE.1: org admins,
        // for the view and the caps form alike).
        gate: { orgAdmin: true },
      },
    ],
  },
  {
    id: 'data',
    label: 'Data',
    rows: [
      {
        id: 'glofox-import',
        label: 'Glofox import',
        href: '/settings/glofox-import',
        description: 'Interactive Glofox member import + sync history.',
        icon: Download,
        // ADMIN.2h Task 1 — moved out of /admin. Mirrors the page's own
        // gate exactly.
        gate: { permission: 'glofox_import' },
      },
      {
        id: 'marketing-import',
        label: 'Preferences import',
        href: '/settings/marketing-import',
        description: 'Bulk import of marketing preferences (consent flags).',
        icon: Download,
        // ADMIN.2h Task 1 — moved out of /admin. Mirrors the page's own
        // gate exactly.
        gate: { permission: 'preferences_import' },
      },
      {
        id: 'api-keys',
        label: 'API keys',
        href: '/settings/api-keys',
        description: 'Create and revoke keys for programmatic access (integrations).',
        icon: KeyRound,
        // Mirrors the page's own gate exactly (C18 ORGROLE.1: org admins).
        gate: { orgAdmin: true },
      },
      {
        id: 'landing-page',
        label: 'Landing pages',
        href: '/settings/landing-page',
        description: 'The Pages list: the studio page and every campaign page, with a live preview editor.',
        icon: Globe,
        // Mirrors the page's own gate exactly.
        gate: { permission: 'landing_page' },
      },
    ],
  },
  {
    id: 'security',
    label: 'Security',
    rows: [
      {
        id: 'audit-log',
        label: 'Audit log',
        href: '/settings/audit-log',
        description: 'Unified record of authentication events, high-value business actions, and assignment / role changes across the platform.',
        icon: ShieldCheck,
        // ADMIN.2h Task 1 — moved out of /admin. Mirrors the page's own
        // gate exactly (page-level master-only).
        gate: { masterOnly: true },
      },
      {
        id: 'access-history',
        label: 'Account access history',
        href: '/account/access-history',
        description: 'See every time a master account has signed in as you.',
        icon: Eye,
        // Mirrors the page's own gate exactly — visible to every
        // authenticated user (trust-and-safety affordance: nobody can be
        // impersonated without being able to verify it later).
        gate: { openToAll: true },
      },
      // Static coming-soon rows. No destination page exists yet — href is
      // null and rendered inert (no Link, no hover affordance). Carried
      // forward verbatim from the old page.js grid's Security card.
      {
        id: 'two-factor-auth',
        label: 'Two-Factor Authentication',
        href: null,
        description: 'Require 2FA for all team members. Coming soon.',
        icon: Fingerprint,
        gate: { openToAll: true },
      },
      {
        id: 'sso',
        label: 'Single Sign-On (SSO)',
        href: null,
        description: 'Connect your identity provider via SAML. Coming soon.',
        icon: Lock,
        gate: { openToAll: true },
      },
    ],
  },
]

// settingsRowVisible(gate, user, hasPerm) — the shared evaluator every row
// is filtered through, both in settings-tree.test.js and in
// src/app/settings/page.js. `hasPerm` is a (key) => boolean predicate —
// callers pass `(key) => hasPermission(user, key)` so this module never
// has to import @/lib/permissions itself (keeps it a pure data + policy
// module, same split nav-items.js/command-palette.js use).
export function settingsRowVisible(gate, user, hasPerm) {
  if (!gate) return false
  if (gate.openToAll) return !!user
  if (gate.masterOnly) return user?.profileRole === 'master' || user?.role === 'master'
  if (gate.orgAdmin) return isActiveOrgAdmin(user)
  if (gate.roles) return gate.roles.includes(user?.role)
  if (gate.anyPermission) return gate.anyPermission.some((k) => hasPerm(k))
  if (gate.permission) return hasPerm(gate.permission)
  return false
}

// A group is worth rendering only if at least one of its rows is visible
// to the current user — an empty-header group (every row filtered out)
// would just be dead chrome.
export function visibleSettingsTree(user, hasPerm) {
  return SETTINGS_TREE
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) => settingsRowVisible(row.gate, user, hasPerm)),
    }))
    .filter((group) => group.rows.length > 0)
}
