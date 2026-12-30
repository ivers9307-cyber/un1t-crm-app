'use client'

import { useState, useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { Activity, Store, Search } from 'lucide-react'
import LocationSwitcher from './LocationSwitcher'
import AccountMenu from './menu/AccountMenu'
import MenuFrame, { MenuLink, MenuSection } from './menu/MenuFrame'
import { hasPermission } from '@/lib/permissions'
import { usePolledCount } from './use-polled-count'
import { NAV_SECTIONS, activeHrefFor } from '@/lib/nav-items'
import { visibleNav } from '@/lib/nav-visibility'
import { withTitleBadge, stripTitleBadge } from '@/lib/tab-title-badge'
import { PLATFORM_NAME } from '@/lib/brand-name'

// SIDEBAR-IA.1 — the nav structure (items, sections, the Dashboard
// link's permission keys) lives in src/lib/nav-items.js as a tested
// policy contract, and who sees which entry in src/lib/nav-visibility.js.
// This component only renders the result. How a row looks is in
// menu/MenuFrame.jsx, shared with the account and platform menus.

// The polled-count hook lives in use-polled-count.js (extracted so the
// Communications tab strip shares the exact same poller for its Inbox
// badge). Polls every 60s and refreshes on tab refocus. HOME.3 retired
// the sidebar's own per-item red-circle badges (8 pollers, one per
// nav item) — the needs-attention queue on /dashboard/today is the
// per-source breakdown now. MAIL-BADGE.1 and NAV-BADGE.1 since restored
// exactly two of those rows (Messages, Approvals) on narrow terms — see
// navBadges below. The tab title prefix sums whatever pills are visible.

export default function Sidebar({ user, isLinkedHost = false, mobileOpen = false, onNavigate }) {
  const pathname = usePathname()
  const [branding, setBranding] = useState(null)

  // Load branding (logo) for current location
  useEffect(() => {
    if (!user?.activeLocation?.id) return
    fetch(`/api/settings/branding?location_id=${user.activeLocation.id}`)
      .then(r => r.json())
      .then(data => {
        if (data.success && data.data) {
          setBranding(data.data)
          // Also set favicon if available
          if (data.data.favicon_url) {
            let link = document.querySelector("link[rel~='icon']")
            if (!link) {
              link = document.createElement('link')
              link.rel = 'icon'
              document.head.appendChild(link)
            }
            link.href = data.data.favicon_url
          }
        }
      })
      .catch(() => {})
  }, [user?.activeLocation?.id])

  // Permission resolver — same three-tier check as the server uses
  // (src/lib/permissions.js#hasPermission):
  //   1. master bypass         (mig 033)
  //   2. location feature gate (mig 032)
  //   3. user override → role default
  // Calling the shared helper instead of a local copy keeps the
  // sidebar honest about location-disabled features (e.g. CCF Autos
  // hides everything except Car Processing for non-master users).
  const hasPerm = (key) => hasPermission(user, key)

  // HOME.3 retired eight per-item nav badges (invoices, approvals, churn
  // radar, lead radar, issues, WhatsApp, email tickets, host events)
  // because each was a separate poller duplicating a count
  // /dashboard/today already computed. MAIL-BADGE.1
  // restored Messages on narrow terms; NAV-BADGE.1 restores Approvals on the
  // same ones. Net polled URLs are unchanged at three — this one replaces the
  // /api/home-queue/count poller rather than joining it.
  //
  // `enabled: !!user && hasPerm('approvals_inbox')` — the SAME key the
  // /approvals row itself gates on (src/lib/nav-items.js). This used to be
  // a bare `!!user`, reasoned as: a client-side hasPermission would check
  // approvals_inbox (the nav row's key) — a different question from what
  // any given provider actually gates on (of the eleven registered
  // providers in src/lib/approvals/registry.js, eight carry their own
  // distinct approvals_* permissionKey; the other three — invoices_queue,
  // issues, host_events — have none and gate via their own isVisible()
  // instead), so a client-side gate here could hide a badge for work the
  // caller really has.
  //
  // That stopped being true once titleCount started reducing over `nav`
  // (the permission-filtered list) instead of summing the raw poll counts:
  // nothing can render a pill OR contribute to the title without the
  // /approvals row surviving that filter, and the row's own gate is
  // exactly hasPerm('approvals_inbox') — the SAME call this poller now
  // makes. So the client gate and the row gate are the same question, not
  // two different ones, and gating here cannot hide anything the row
  // itself would show. This also stops a request every 60s for every
  // staff/non-approver session, and it makes the file internally
  // consistent — the WhatsApp poller a few lines below already gates on
  // its own key.
  //
  // The endpoint still self-gates independently underneath and answers 0
  // cheaply either way: isProviderVisible runs before any query, so a
  // staff session makes zero APPROVALS database calls (withAuth still
  // resolves the session itself first — that part isn't free, just not an
  // approvals query). That makes this client gate an OPTIMISATION, not the
  // security boundary — the boundary is, and remains, the endpoint's own
  // gate.
  const approvalsBadge = usePolledCount({
    enabled: !!user && hasPerm('approvals_inbox'),
    url: '/api/approvals/count',
  })

  // MAIL-BADGE.1 (Richard, 2 Sep) — the Messages row gets its badge back,
  // deliberately narrower than the HOME.3 apparatus this replaces a corner
  // of: ONE row, TWO pollers, and the numbers are exactly the hub's own
  // (WhatsApp unread + Mail needs-reply) so the sidebar and the tabs it
  // opens can never disagree. Mail counts the ESTATE (?scope=all — the
  // multi-location surface), not just the active studio: a Hatch
  // needs-reply must badge while the session sits on Stillorgan. The mail
  // poller is enabled whenever a user exists because the estate-wide
  // eligibility cannot be resolved client-side (hasPermission reads the
  // ACTIVE location only) — the endpoint self-gates and answers 0 cheaply.
  const waBadgeCount = usePolledCount({
    enabled: !!user && hasPermission(user, 'whatsapp'),
    url: '/api/whatsapp/unread-count',
  })
  const mailBadgeCount = usePolledCount({
    enabled: !!user,
    url: '/api/email/mail/count?scope=all',
  })
  const messagesBadge = (waBadgeCount || 0) + (mailBadgeCount || 0)

  // NOTIFCENTRE.1 — the person's own unread notifications.
  const notificationsBadge = usePolledCount({ enabled: !!user, url: '/api/me/notifications/count' })

  // NAV-BADGE.1 — which rows carry a number. A row absent from this map gets
  // no pill. Keep it a map, not a chain of ternaries at the render site.
  const navBadges = {
    '/communications': messagesBadge,
    '/approvals': approvalsBadge,
    '/notifications': notificationsBadge,
  }

  const nav = visibleNav(user)

  // NAV-BADGE.1 — the title sums the badges on the rows the user can
  // actually see: it reduces over `nav`, the SAME permission-filtered list
  // the render below walks, rather than re-deriving a parallel total from
  // the raw poll counts. That is what makes "title = sum of the visible
  // pills" an invariant rather than an aspiration — a row absent from `nav`
  // (a bookkeeper without approvals_inbox, or any approver at a location
  // where the Approvals feature card is off) contributes nothing to the
  // title either, because navBadges is only ever read back through this
  // same filtered list.
  //
  // /api/home-queue/count (the count route this replaced) has no callers
  // left in the app: /dashboard/today calls assembleHomeQueue(db, user)
  // directly (src/app/dashboard/today/page.js) and never fetches this
  // route. It stays published anyway — it's a registered OpenAPI endpoint.
  // NOTIFCENTRE.1 — not Notifications: a waiting chat or approval also leaves a
  // notification, and the title would count it twice.
  const titleCount = nav.reduce((sum, item) => sum + (item.href === '/notifications' ? 0 : navBadges[item.href] ?? 0), 0)

  // Browser tab title prefix — surfaces the pending count even when the
  // operator is on a different tab. Format: "(3) UN1T Stillorgan". Strips
  // the prefix on cleanup so a stale "(3)" doesn't survive a navigation
  // that triggers a Sidebar unmount.
  //
  // TABTITLE.1 — the prefix has to survive Next re-writing <title>. This
  // effect used to run on [titleCount] alone, so it applied the prefix once
  // and then lost it the moment the title changed underneath it: a client
  // navigation between pages with different titles (/schedule and anything
  // else), or a studio switch, which is a cookie + router.refresh() and
  // re-renders the metadata with the NEW studio's name. Both now happen on
  // every staff page, because the tab names the active studio. Re-running on
  // pathname would not be enough: metadata streams, so the new title can land
  // AFTER this effect has run. So watch <head> and re-apply whenever the
  // title stops being what it should be. The title is re-derived from the
  // document each time, never captured, so a stale studio name cannot be
  // replayed. Converges in one extra callback: our own write produces a
  // title that already equals `wanted`, which is a no-op.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const apply = () => {
      const wanted = withTitleBadge(document.title, titleCount)
      if (document.title !== wanted) document.title = wanted
    }
    apply()
    let observer = null
    // Nothing to re-apply at zero, so nothing to watch: apply() above has
    // already stripped any prefix left behind, and the cleanup of the n > 0
    // run disconnected its observer before this run started.
    if (titleCount > 0 && typeof MutationObserver !== 'undefined' && document.head) {
      observer = new MutationObserver(apply)
      // childList: Next/React may swap the <title> element outright.
      // subtree + characterData: or re-write the text inside the same one.
      observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    }
    return () => {
      observer?.disconnect()
      if (typeof document !== 'undefined') {
        document.title = stripTitleBadge(document.title)
      }
    }
  }, [titleCount])

  // HUBS.2e Task 4 — ONE winner, longest match (activeHrefFor in
  // nav-items.js), against the entries this person sees: a hidden one
  // shouldn't claim the light.
  const active = activeHrefFor(pathname, nav)

  const renderNavItem = (item) => (
    <MenuLink
      key={item.href}
      href={item.href}
      label={item.label}
      active={active?.itemHref === item.href}
      badge={navBadges[item.href] ?? 0}
      newTab={!!item.openInNewTab}
    />
  )

  // Account home, Dashboard, Approvals, Notifications and Briefs have no section and come first.
  const pinned = nav.filter((item) => !item.section)

  const accountLinks = [
    // HOST-PORTAL.5 — for a login that also holds a host_users row (resolved
    // server-side in AppShellServer as isLinkedHost). Not a permission.
    isLinkedHost && { href: '/host', label: 'Event Host Portal', icon: Store },
    // FU-PLATFORM-LINK — masters only. Role-only, no feature gate or
    // permission key.
    user?.role === 'master' && { href: '/admin/tenants', label: 'Platform console', icon: Activity },
  ].filter(Boolean)

  return (
    <MenuFrame
      mobileOpen={mobileOpen}
      onNavigate={onNavigate}
      heading={
        <LocationSwitcher
          locations={user?.locations}
          activeLocationId={user?.activeLocation?.id}
          title={branding?.company_name || PLATFORM_NAME}
          logoUrl={branding?.logo_url}
          place={user?.activeLocation?.name || (user?.locations?.length > 1 ? user.locations[0].name : 'Lead Management')}
        />
      }
      foot={
        // View as user shows for a real master, and while viewing as someone
        // (so the master can move to another person without stopping first).
        <AccountMenu
          user={user}
          canViewAs={user?.role === 'master' || !!user?.impersonatingFrom}
          links={accountLinks}
        />
      }
    >
      {/* FEAT-LAUNCH.1 — the ⌘K palette is mounted in StaffShell and listens for
          this event, so people who don't know the shortcut can still open it.
          On a phone, Search is on the bar. */}
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('open-command-palette'))}
        className="mb-2 hidden min-h-[38px] w-full items-center gap-2 rounded-md border border-un1t-border bg-un1t-bg px-3 text-sm text-un1t-subtle transition-colors hover:border-un1t-muted hover:text-un1t-text md:flex green:rounded-[10px] green:border-transparent green:bg-white/10 green:text-[15px] green:text-white/90 green:hover:bg-white/[.16] green:hover:text-white green:focus-visible:outline-white"
      >
        <Search size={16} aria-hidden="true" className="shrink-0" />
        <span className="flex-1 text-left">Search</span>
        <kbd className="font-sans text-xs">⌘K</kbd>
      </button>
      <MenuSection count={pinned.length}>{pinned.map(renderNavItem)}</MenuSection>
      {NAV_SECTIONS.map((section) => {
        const items = nav.filter((item) => item.section === section.id)
        return (
          <MenuSection key={section.id} label={section.label} count={items.length}>
            {items.map(renderNavItem)}
          </MenuSection>
        )
      })}
    </MenuFrame>
  )
}
