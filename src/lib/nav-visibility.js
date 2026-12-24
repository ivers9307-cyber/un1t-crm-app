// Which menu entries a person sees. Taken out of Sidebar.jsx so the menu and
// the phone bar ask the same question and cannot disagree. WHAT is in the menu
// stays in nav-items.js. This hides links only: every page and route still
// checks permission for itself.
import { hasPermission } from './permissions'
import { isActiveOrgAdmin } from './org-admin'
import { ALL_NAV, DASHBOARD_LINK_PERM_KEYS } from './nav-items'

/**
 * May this person see this entry?
 *   - openToAll: anyone signed in
 *   - dashboardGroup: any dashboard or radar key
 *   - anyPermission: any of the listed keys
 *   - orgAdminOnly: an admin of the active organisation (C141 ORGROLE.2)
 *   - masterOnly: masters
 *   - permission: that one key
 */
export function canSeeNavItem(user, item) {
  const has = (key) => hasPermission(user, key)
  if (item.openToAll) return !!user
  if (item.dashboardGroup) return DASHBOARD_LINK_PERM_KEYS.some(has)
  if (item.anyPermission) return item.anyPermission.some(has)
  if (item.orgAdminOnly) return isActiveOrgAdmin(user)
  if (item.masterOnly) return user?.profileRole === 'master' || user?.role === 'master'
  return has(item.permission)
}

/** The menu entries this person sees, in menu order. */
export function visibleNav(user) {
  return ALL_NAV.filter((item) => canSeeNavItem(user, item))
}

/**
 * The phone bar's links, before Search and More. Today asks for the key the
 * /dashboard/today page itself asks for; the others follow their menu entry.
 */
export function phoneBarLinks(user) {
  const nav = visibleNav(user)
  const inMenu = (href) => nav.some((item) => item.href === href)
  return [
    hasPermission(user, 'dashboard_personal') && { id: 'today', label: 'Today', href: '/dashboard/today' },
    inMenu('/communications') && { id: 'messages', label: 'Messages', href: '/communications' },
    inMenu('/members') && { id: 'members', label: 'Members', href: '/members' },
  ].filter(Boolean)
}
