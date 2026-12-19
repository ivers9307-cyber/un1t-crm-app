// PHASE2 stage C — merged push routing for the one-app world. Two pure
// decisions, both consumed by the root layout:
//
//   resolveNotificationTap(data)      — which SHELL owns this tap, and
//                                       where inside it to deep-link.
//   presentationForNotification(data) — how a FOREGROUND push presents
//                                       (staff keeps today's sound+badge
//                                       banner; member keeps champ's
//                                       silent banner).
//
// PUSH-HISTORY.1 — and the one act built on the first of them:
//
//   openNotification(data, deps)      — go where the push's data says. The
//                                       tap on a real push (app/_layout.jsx)
//                                       and a row of the Notifications screen
//                                       both call it, so a push from the
//                                       history opens exactly the screen its
//                                       tap would have. Never a second copy
//                                       of the routing.
//
// Staff notification-nav is consulted FIRST, the member map second — the
// two type sets are disjoint today, and staff-first means any future
// collision resolves in favour of the pre-merge behaviour. Contract
// mirrors both nav modules: {side, path} to navigate, null for a known
// type with deliberately no navigation, undefined for an unknown type
// (the caller logs the gap).

import { routeForNotification } from './notification-nav'
import { routeForMemberNotification, isMemberNotificationType } from './member/notification-nav'

export function resolveNotificationTap(data) {
  const staffRoute = routeForNotification(data)
  if (typeof staffRoute === 'string') return { side: 'staff', path: staffRoute }
  if (staffRoute === null && !isMemberNotificationType(data?.type)) {
    // Known-staff-no-nav (e.g. admin_test_push) — and routeForNotification's
    // missing-type null, which the member map can't claim either.
    return null
  }
  const memberRoute = routeForMemberNotification(data)
  if (typeof memberRoute === 'string') return { side: 'member', path: memberRoute }
  if (memberRoute === null) return null // known member type, deliberately no nav
  return undefined
}

/**
 * Whether a push's data leads to a screen. The Notifications screen draws a
 * row as something to press only when it does.
 *
 * @param {object | null | undefined} data
 * @returns {boolean}
 */
export function notificationOpens(data) {
  if (!data || typeof data !== 'object') return false
  return typeof resolveNotificationTap(data)?.path === 'string'
}

/**
 * Go where a push's data says: persist the owning side, then navigate, staff
 * by push and member by replace. The ONE tap handler: the root layout calls it
 * for a tapped push, the Notifications screen for a tapped row.
 *
 * `router` and `writeLastSide` are passed in so this module stays free of
 * React Native imports (it is unit-tested under plain Node).
 *
 * @param {object | null | undefined} data  the push's own data object
 * @param {object} deps
 * @param {{ push: (path: string) => void, replace: (path: string) => void }} deps.router
 * @param {(side: 'staff' | 'member') => unknown} deps.writeLastSide
 * @returns {Promise<'opened' | 'no_route' | 'unknown'>}
 *   'opened' it navigated; 'no_route' no data, or a known type that
 *   deliberately goes nowhere; 'unknown' a type this build does not know (the
 *   caller decides whether that is worth a log line).
 */
export async function openNotification(data, { router, writeLastSide }) {
  if (!data || typeof data !== 'object') return 'no_route'
  const resolved = resolveNotificationTap(data)
  if (resolved === null) return 'no_route'
  if (resolved === undefined) return 'unknown'
  // Persist the owning side BEFORE navigating so a crash-after-nav
  // still boots into the right shell.
  try { await writeLastSide(resolved.side) } catch { /* best-effort */ }
  if (resolved.side === 'member') router.replace(resolved.path)
  else router.push(resolved.path)
  return 'opened'
}

// Champ presented foreground member pushes silently (banner, no sound, no
// badge); the staff app presents with sound + badge. Unknown types present
// staff-style — that is today's behaviour, since the staff handler applied
// to every push.
export function presentationForNotification(data) {
  const member = isMemberNotificationType(data?.type)
  return {
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: !member,
    shouldSetBadge: !member,
  }
}
