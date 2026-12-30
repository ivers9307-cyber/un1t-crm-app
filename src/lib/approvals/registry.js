// APPROVALS.1 — registry of approval surfaces.
//
// Each provider plugs into the central /approvals dashboard. To
// add a new category later:
//   1. Drop a new provider file under src/lib/approvals/providers/.
//   2. Register it in PROVIDERS below.
//   3. (Optional) add a sidebar / mobile entry — the count is
//      already rolled up automatically.
//
// Provider contract:
//   {
//     key:           stable identifier, used in URLs + tab ids
//     label:         operator-facing tab title
//     reviewBase:    source page operators jump to for the actual
//                    review (clicked item appends `?focus=<id>`)
//     fetchPending(db, user) → Promise<{ count: number, items: ApprovalItem[] }>
//     // BOOKKEEPER-APPROVALS.1 — optional. Synchronous gate that
//     // runs BEFORE fetchPending. Return false to skip this
//     // provider entirely for this user (the tab won't render).
//     // Default = always visible. Use for permission-gated tabs
//     // where showing a permanently-empty tab to non-permitted
//     // users would just confuse them.
//     isVisible?(user) → boolean
//     // LEAVECANCEL.1 — optional. true = the phone has no surface for this
//     // category (mobile/lib/approvals.js neither renders nor counts its
//     // key), so phone-side COUNTS must leave it out too: see
//     // getPendingApprovalsCount's `phoneSurfaceOnly`.
//     noPhoneSurface?: boolean
//   }
//
// ApprovalItem shape (uniform across categories so the UI can
// render one component):
//   {
//     id:          row id
//     title:       primary label (e.g. submitter name)
//     subtitle:    secondary line (e.g. period / amount)
//     meta:        small badge string (e.g. location name)
//     submittedAt: ISO timestamp string
//     amount:      number | null  — when relevant (invoices, expenses)
//     currency:    string | null
//     reviewUrl:   absolute path to the source page with the row
//                  highlighted (e.g. /schedule/expenses?focus=<id>)
//   }
//
// Each fetchPending is role-scoped:
//   • master            → sees everything platform-wide
//   • owner-at-location → sees pending items at the owned locations
//   • manager / head_coach → sees schedule items (time-off + swaps)
//     at their locations, NOT invoices/expenses (which are finance
//     surfaces). Permission keys per-route still apply on the
//     source pages — this registry is best-effort filter, not auth.

import { contractorInvoicesProvider } from './providers/contractor-invoices'
import { fteExpensesProvider } from './providers/fte-expenses'
import { timeOffProvider } from './providers/time-off'
import { timeOffCancellationsProvider } from './providers/time-off-cancellations'
import { locationExcusesProvider } from './providers/location-excuses'
import { shiftSwapsProvider } from './providers/shift-swaps'
import { rostersProvider } from './providers/rosters'
import { invoicesQueueProvider } from './providers/invoices-queue'
import { issuesProvider } from './providers/issues'
import { agentRequestsProvider } from './providers/agent-requests'
import { hyroxSessionsProvider } from './providers/hyrox-sessions'
import { offerPurchasesProvider } from './providers/offer-purchases'
import { trialPurchasesProvider } from './providers/trial-purchases'
import { corpPromoClaimsProvider } from './providers/corp-promo-claims'
import { hasPermission } from '@/lib/permissions'
import { bundlesDenyCategory } from '@shared/permission-bundles'

export const APPROVALS_PROVIDERS = Object.freeze([
  // BOOKKEEPER-APPROVALS.1 — invoices_queue tab first so bookkeepers
  // see their work front-and-centre. fetchPending self-gates on the
  // bookkeeper permission; non-bookkeepers see a 0-count empty tab
  // (the inbox UI hides 0-count tabs by default in another change).
  invoicesQueueProvider,
  contractorInvoicesProvider,
  fteExpensesProvider,
  // REPORT-ISSUE.2 — staff-submitted issue reports. Sits next to
  // expenses (operational items needing handler action) ahead of
  // schedule-side items.
  issuesProvider,
  // AGENT-HANDS.1 — customer-agent requests (pause / cancel /
  // class-booking drafts). Time-sensitive, so they ride the badge.
  agentRequestsProvider,
  timeOffProvider,
  // LEAVECANCEL.1 — requests to cancel APPROVED leave. Owner/master only
  // (isVisible, role-based), and a separate key so the phone, which decides
  // `time_off` items through the status PUT, never renders one.
  timeOffCancellationsProvider,
  // ONBOARD.7 — asked to use the staff app without location.
  locationExcusesProvider,
  shiftSwapsProvider,
  rostersProvider,
  // HYROX-TC.2 — coach review of AI-generated Hyrox Training Club
  // sessions before they publish to the studio TV.
  hyroxSessionsProvider,
  // HOSTAUTOPUB.1 — host events (HOST-APPROVALS.1's org-scoped provider)
  // are gone from the queue: a host publishes with no approval. Rows left in
  // pending_review from before are decided on /settings/hosts.
  // OFFERS.6 — paid sale-offer purchases awaiting Glofox fulfilment.
  offerPurchasesProvider,
  // PAIDTRIAL.2 — paid trial purchases whose Glofox grant needs a hand
  // (retry or mark granted in place).
  trialPurchasesProvider,
  // CORPPROMO.1 — /corp promo claims whose free credits need a hand.
  corpPromoClaimsProvider,
])

// BUNDLES.5 Task 2 — is this provider visible to `user`, combining the
// existing per-user grant check with the bundle-layer check?
//
// The permissionKey / isVisible() check above is a pure per-user GRANT
// (hasPermission on an EXEMPT_KEYS permission — see
// shared/permission-bundles.js — never PER-KEY location-gated). That
// used to mean a bundle-off location had no effect here at all: the
// grant alone decided visibility (the parked HOME.3 decision).
// bundlesDenyCategory() is a SEPARATE, independent check against
// shared/permission-bundles.js's CATEGORY_BUNDLES map, applied on top
// — a category is hidden if EITHER the per-user grant is missing OR
// its owning bundle(s) are all explicitly off. A category with no
// bundle mapping (`issues` — mirrors the core `issues_inbox` key) is
// never denied by this check.
//
// BUNDLES.5 final-review fix 1 — for the 7 providers whose
// `permissionKey` is one of the 8 `approvals_*` keys, `hasPermission()`
// above now ALSO runs this exact same category-bundle check internally
// (shared/permissions.js isFeatureEnabledAtLocation, fixed to close a
// Money-hub chrome leak: nav/tabs/redirect-chain call sites weren't
// running through this registry and so weren't getting
// bundlesDenyCategory's protection at all). So for those providers the
// `bundlesDenyCategory()` line below is now a HARMLESS DOUBLE-APPLICATION
// of the same rule `granted` already encodes — kept rather than removed
// because (a) `invoicesQueueProvider`/`issuesProvider` have no
// permissionKey and rely on this line as their ONLY bundle check, and
// (b) a single shared gate here is simpler to reason about than
// special-casing which providers still need it.
//
// Single implementation shared by getPendingApprovals AND
// getPendingApprovalsCount so the two can't drift the way the
// pre-BUNDLES.5 duplicated filter blocks could have.
function isProviderVisible(p, user) {
  // APPROVALS-PERCAT.1 — category providers gate on their permissionKey;
  // providers without one keep their isVisible() gate (invoices_queue, issues).
  const granted = p.permissionKey
    ? hasPermission(user, p.permissionKey)
    : (typeof p.isVisible !== 'function' || p.isVisible(user))
  if (!granted) return false
  return !bundlesDenyCategory(user?.activeLocation?.features, p.key)
}

// ===========================================================
// TENANT.8 (item 4) — per-row bundle filter for providers whose rows can
// come from a location OTHER than the viewer's active one.
//
// isProviderVisible above only checks bundlesDenyCategory against the
// VIEWER'S active location — correct for every provider whose rows are
// themselves `eq('location_id', activeId)`-filtered (every provider in
// APPROVALS_PROVIDERS except host_events — see each provider file's own
// APPROVALS-LOCATION-SCOPE comment), because in that case "the viewer's
// active location" and "the row's location" are provably the same thing.
// host_events is org-scoped (hosts span every location in the org), so a
// row can legitimately belong to a DIFFERENT location than the one whose
// bundle state isProviderVisible just checked — an approver browsing from
// a bundle-ON location could see (and act on) a pending event that lives
// at a bundle-OFF location, which isProviderVisible's coarse check can
// never catch because it never looks at the row.
//
// Fix: fetch the involved locations' features in ONE query (the provider
// already knows every location_id its rows touch) and filter row-by-row
// against EACH row's own location. Cheap by construction — a Map lookup
// per row, not a query per row.
export async function filterRowsByLocationBundle(db, rows, category) {
  const list = rows || []
  const ids = [...new Set(list.map((r) => r.location_id).filter(Boolean))]
  if (ids.length === 0) return list
  const { data, error } = await db.from('locations').select('id, features').in('id', ids)
  // Fail OPEN on a lookup error — a locations read failing must never
  // hide a legitimate pending row from an approver (same posture as
  // isFeatureEnabledAtLocation's own "missing data never blocks" contract).
  if (error) return list
  const featuresById = new Map((data || []).map((l) => [l.id, l.features]))
  return list.filter((r) => !bundlesDenyCategory(featuresById.get(r.location_id), category))
}

/**
 * Fetch pending approvals across every registered provider in
 * parallel. Returns an object keyed by provider.key plus a `total`
 * convenience field for the sidebar badge.
 *
 * @param {object} db   — Supabase service-role client
 * @param {object} user — getCurrentUser() result
 * @returns {Promise<{ providers: Array<{key, label, count, items, reviewBase}>, total: number }>}
 */
export async function getPendingApprovals(db, user) {
  // BOOKKEEPER-APPROVALS.1 — apply the visibility filter first so
  // hidden providers don't even fire their query.
  const visible = APPROVALS_PROVIDERS.filter((p) => isProviderVisible(p, user))

  const settled = await Promise.allSettled(
    visible.map(async (p) => {
      // AGENT-RETRY.2 — failedItems is an optional second queue (decided
      // rows whose execution failed and can be retried). It rides count,
      // stays out of items (mobile renders items verbatim), and defaults
      // to [] for the providers that don't have the concept.
      const { count, items, failedItems } = await p.fetchPending(db, user)
      return {
        key: p.key,
        label: p.label,
        reviewBase: p.reviewBase,
        count,
        items,
        failedItems: failedItems || [],
      }
    })
  )

  const providers = settled.map((s, i) => {
    if (s.status === 'fulfilled') return s.value
    const p = visible[i]
    // One bad provider shouldn't blank the whole inbox. Log + return
    // an empty bucket so the UI still renders the other tabs.
    // APPROVALSUNAVAIL.1 (October audit A17) — marked `unavailable`, so the
    // inbox says it could not load this category instead of showing it as
    // empty (a failed leave read used to read as "All clear").
    console.warn(`[approvals] provider '${p.key}' failed: ${s.reason?.message || s.reason}`)
    return { key: p.key, label: p.label, reviewBase: p.reviewBase, count: 0, items: [], failedItems: [], unavailable: true }
  })

  const total = providers.reduce((sum, p) => sum + p.count, 0)
  const unavailable = providers.filter((p) => p.unavailable).map((p) => p.label)
  return { providers, total, unavailable }
}

/**
 * Fast count-only variant for the sidebar badge — same parallel
 * fan-out but without item materialisation. Each provider can
 * optimise via .countOnly() if defined; otherwise falls back to
 * fetchPending + read .count off the result.
 *
 * LEAVECANCEL.1 — `phoneSurfaceOnly`: the count for a PHONE-side reader (the
 * iOS "What Needs Me" widget, via getHomeQueueCounts). A provider that
 * declares `noPhoneSurface: true` has nothing on the phone to open, so
 * counting it there puts a number above an empty list: the
 * count-gate-vs-row-gate class. Such providers are skipped before they query.
 * The WEB callers (GET /api/approvals/count for the sidebar, the dashboard
 * queue) pass nothing and keep counting everything. When a provider gains a
 * phone surface, delete its `noPhoneSurface` flag; nothing here changes.
 */
export async function getPendingApprovalsCount(db, user, opts = {}) {
  return (await getPendingApprovalsCountDetail(db, user, opts)).count
}

/**
 * APPROVALSUNAVAIL.1 — the count plus whether it is complete. A provider whose
 * read failed adds nothing to `count` and sets `incomplete`, so a caller can
 * say "could not check everything" rather than show 0 as an all-clear.
 * @returns {Promise<{ count: number, incomplete: boolean }>}
 */
export async function getPendingApprovalsCountDetail(db, user, { phoneSurfaceOnly = false } = {}) {
  // Mirror the visibility filter from getPendingApprovals so the
  // sidebar badge matches what the inbox renders.
  const visible = APPROVALS_PROVIDERS
    .filter((p) => isProviderVisible(p, user))
    .filter((p) => !(phoneSurfaceOnly && p.noPhoneSurface))
  const settled = await Promise.allSettled(
    visible.map(async (p) => {
      if (typeof p.countPending === 'function') {
        return p.countPending(db, user)
      }
      const { count } = await p.fetchPending(db, user)
      return count
    })
  )
  const count = settled.reduce((sum, s) => sum + (s.status === 'fulfilled' ? (s.value || 0) : 0), 0)
  const incomplete = settled.some((s) => s.status !== 'fulfilled')
  return { count, incomplete }
}

// Permission helpers — exported so the API routes share the same
// scoping logic the providers use.

export function userIsMaster(user) {
  return user?.role === 'master' || user?.profileRole === 'master'
}

export function ownerLocationIds(user) {
  return Object.entries(user?.rolesByLocation || {})
    .filter(([, r]) => r === 'owner')
    .map(([loc]) => loc)
}

/**
 * Locations where the user holds a role that can approve schedule
 * items (time-off, swaps): manager, head_coach, owner. Master is
 * handled separately (sees all locations).
 *
 * KEPT FOR BACK-COMPAT — providers should prefer the
 * active-location-scoped helpers below (APPROVALS-LOCATION-SCOPE).
 */
export function scheduleApproverLocationIds(user) {
  return Object.entries(user?.rolesByLocation || {})
    .filter(([, r]) => r === 'manager' || r === 'head_coach' || r === 'owner')
    .map(([loc]) => loc)
}

// ===========================================================
// APPROVALS-LOCATION-SCOPE — active-location-only helpers.
//
// /approvals is now scoped to the user's CURRENT active location
// rather than aggregating across every location they have access
// to. Why: operators switch into a studio context ("I'm in
// Stillorgan today") and expect everything they see — including
// approvals — to be that studio's data only. Cross-studio
// aggregation invited mistakes (approving Naas requests while
// thinking you were in Stillorgan).
//
// To work across studios, switch active location (top-right
// switcher). No more implicit cross-location bleed-through.
// ===========================================================

/**
 * The single location the user is currently operating in. Returns
 * null if no active location is set (treated by callers as "no
 * scope, show nothing").
 */
export function viewerActiveLocationId(user) {
  return user?.activeLocation?.id || null
}

/**
 * Can the user act on approvals at their active location?
 *
 * @param {object} user
 * @param {Array<string>} allowedRoles — e.g. ['manager','head_coach','owner']
 *                                       for schedule items; ['owner']
 *                                       for finance items.
 *
 * Returns:
 *   - true if master (master can act anywhere)
 *   - true if non-master user holds one of allowedRoles at their
 *     active location.
 *   - false otherwise (e.g. staff member, or owner-at-other-studio
 *     who is just-visiting another studio as a manager).
 */
export function canApproveAtActiveLocation(user, allowedRoles) {
  if (!user) return false
  if (userIsMaster(user)) return true
  const activeId = viewerActiveLocationId(user)
  if (!activeId) return false
  const role = user.rolesByLocation?.[activeId]
  return !!role && allowedRoles.includes(role)
}
