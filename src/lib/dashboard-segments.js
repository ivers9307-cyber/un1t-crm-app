// The dashboard's tab strip. Most tabs show for a permission; "My plan" (INCPLAN.1) shows for anyone
// with at least one incentive plan they may see (`show`, computed server-side by the layout).
import { hasPermission } from '@/lib/permissions'

export const SEGMENTS = [
  { id: 'today',    label: 'Today',    href: '/dashboard/today',    perm: 'dashboard_personal' },
  { id: 'studio',   label: 'Studio',   href: '/dashboard/studio',   perm: 'dashboard_studio'   },
  { id: 'business', label: 'Business', href: '/dashboard/business', perm: 'dashboard_business' },
  // SIDEBAR-IA.1 — the radars relocated from standalone sidebar entries to dashboard tabs
  // ("how's the business" lives in one place). The pages keep their own permission gates, this
  // strip is display-only.
  { id: 'churn',    label: 'Churn',    href: '/dashboard/churn-radar', perm: 'churn_radar' },
  // P2-7 — engagement→churn analytics (friend-count vs retention + app adoption).
  { id: 'engagement', label: 'Engagement', href: '/dashboard/engagement', perm: 'engagement_analytics' },
  // ADS-REPORT — paid-ad performance joins the dashboard tab family (moved out of the sidebar).
  { id: 'ads',        label: 'Ads',        href: '/dashboard/ads',        perm: 'dashboard_ads' },
  // INCPLAN.1 — a staff member's own incentive plan; admins and owners see the plans they may.
  { id: 'plan',       label: 'My plan',    href: '/dashboard/plan',       show: 'hasVisiblePlan' },
]

/**
 * @param {object} user
 * @param {{ hasVisiblePlan?: boolean, canSee?: (user: object, perm: string) => boolean }} [ctx]
 */
export function visibleSegments(user, { hasVisiblePlan = false, canSee = hasPermission } = {}) {
  const flags = { hasVisiblePlan }
  return SEGMENTS.filter((s) => (s.show ? Boolean(flags[s.show]) : canSee(user, s.perm)))
}
