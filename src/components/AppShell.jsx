'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'
import dynamic from 'next/dynamic'
import { publicPageSegmentMatches } from '@/lib/page-slug'

// PERF.6 — the signed-in shell (sidebar, banners, analytics, the Supabase
// browser client) is its own chunk, so a public page does not download it.
// No `ssr: false`: the shell stays in the server HTML of a staff page.
const StaffShell = dynamic(() => import('./StaffShell'))

// NOTE: '/event-pay' must be listed SEPARATELY from '/event' — the matcher
// is `pathname === p || startsWith(p + '/')`, so '/event' does NOT cover
// '/event-pay/<id>' (the Revolut checkout page reached from "Book & pay").
// Without it, a public buyer with no session gets bounced to /login after
// clicking Pay Now. Mirrors the allowlist in proxy.js. Do not drop on refactor.
// PAGES.1 — '/stillorgan' + '/hatch-street' are NOT listed any more: a studio
// page is a `landing_pages` row (kind='studio') like any campaign page, public
// through `publicPageSlugs` / the proxy's x-public-page header (below), so a
// new studio's page needs no entry here or in src/lib/brands.js.
// '/h' — public host mailing-list signup pages (/h/[slug], HOST-EMAIL.2).
// '/unsubscribe' — the unsubscribe pages (global /unsubscribe/[token] AND the
// per-host /unsubscribe/host/[token]): anonymous email recipients arrive with
// no session, and without this entry the null-user redirect below bounced
// them to /login. Mirrors the proxy.js allowlist — add new paths in BOTH.
// '/preferences' — the preference centre (/preferences/[token]). LOCCOMMS.4
// found this MISSING while the proxy.js allowlist already had '/preferences/',
// so the server rendered the page and this client gate then bounced the visitor
// to /login: every "manage your preferences" link in every marketing email led
// to a login wall. Anonymous recipients have no session by definition. Same
// class as the '/unsubscribe' and '/privacy' entries above — the third
// allowlist is the one that keeps getting missed.
// '/privacy' — public legal pages (/privacy, /privacy/members,
// /privacy/authority-requests) and '/terms' — the Terms of Service. These
// are server-rendered public policy pages (App Store + Meta App Review link
// to them). They were missing here, so a logged-out visitor on the marketing
// host was bounced to /login → which that host rewrites to /welcome, i.e. the
// server-rendered policy flashed then vanished into the studio chooser.
// Mirrors the proxy.js + brands.js allowlists — add new paths in ALL FOUR.
//
// FOUR, not three (PUBPATH.1 corrected the count): (1) src/proxy.js
// publicPaths, (2) this list, (3) the un1t-marketing allowedPaths in
// src/lib/brands.js, and (4) DB_BRAND_DEFAULTS.allowedPaths in
// src/lib/tenant-domains-edge.js — the SAAS-8 tenant-domain tier, which is
// the easiest to miss because it lives in a different file and reads like
// config. docs/CHANGELOG.md's SAAS4-C4 entry already named all four.
//
// '/account-deletion' + '/embed' — PUBPATH.1, the same defect one more time.
// '/account-deletion' is the Play Console "Account Deletion URL" + the Apple
// 5.1.1(v) page, and it was missing from all FOUR lists; '/embed' (the
// paste-anywhere event-signup iframe, /embed/event/[slug]) was in proxy.js
// but not here, so a third-party iframe server-rendered the page and this
// gate then blanked it and redirected the visitor's frame to /login — dead
// for the entire audience the route exists for. Both are anonymous-by-
// definition surfaces: store reviewers and third-party site visitors have no
// session. Note the matcher is segment-aware (`=== p || startsWith(p + '/')`),
// so entries here carry NO trailing slash — '/embed' covers /embed/event/x.
// Regression guard: src/public-compliance-paths.test.jsx.
// AUDIT-13.B — '/race' + '/race-pay' are next.config.js's forever-aliases
// for '/event' + '/event-pay'. A rewrite changes the path the server
// renders, not the URL the browser holds, so usePathname() still reports
// the LEGACY path here and the shell blanked the page it had just
// rendered. Segment-aware matcher, so no trailing slash (see the proxy's
// list, which is raw startsWith and therefore keeps one).
// BOOKINGSELF.1 — '/book/manage': the customer's own booking page (cancel,
// reschedule); covered by '/book', listed so the flow survives a narrowing.
const PUBLIC_PATHS = ['/login', '/auth/callback', '/reset-password', '/welcome', '/offers', '/deposit', '/book', '/book/manage', '/event', '/event/entry', '/event-pay', '/race', '/race-pay', '/class-pay', '/tv', '/present', '/studio-login', '/bca', '/host-connect', '/host', '/h', '/unsubscribe', '/preferences', '/view-email', '/privacy', '/terms', '/legal', '/technical', '/account-deletion', '/embed', '/givers', '/use-the-app', '/cancel', '/pay-done', '/fee-appeal', '/pay-link', '/buy', '/oauth/consent']

// PAGES.1 — `isPublicPage` is the proxy's x-public-page header, read ONCE by
// the root layout, so it is stale after a soft navigation (a <Link> from an
// in-code public page to a database page). `publicPageSlugs` (the host
// organisation's page slugs, from AppShellServer) lets this gate admit a
// database page on its own: the first segment against the list, by the same
// pure rule the proxy uses (publicPageSegmentMatches; never a reserved
// segment). The root layout is not re-rendered on a soft navigation, so the
// header describes the visit's first page; the list is the same for every
// path, so it still answers after a client hop.
// ONBOARD.5 — a new person's own setup is drawn without the staff menu, and while
// `setupLocked` only these stay open: setup, their contract, their pay and
// leave, and the policies. A guide, not a security boundary (see my-setup.js).
const inSegment = (pathname, p) => pathname === p || pathname.startsWith(p + '/')
const SETUP_KEEPS_OPEN = ['/setup', '/account', '/policies', '/schedule/time-off', '/schedule/invoices', '/schedule/expenses']

export default function AppShell({ user, children, setupLocked = false, isLinkedHost = false, isPublicPage = false, publicPageSlugs = [], look }) {
  const pathname = usePathname()
  const router = useRouter()
  // '/' is the marketing site's front door: on un1tdublin.com the proxy
  // rewrites the bare root to /welcome (the split chooser) while the
  // browser URL — and therefore usePathname() — stays '/'. Without this
  // exact-match, the null-user redirect below bounced every logged-out
  // visitor of the bare domain to /login on hydration (latent since
  // d184209; surfaced during the 2026-06 redesign verification). The
  // CRM host is unaffected: src/app/page.js already server-redirects
  // '/' to /login or the dashboard before this client gate ever runs.
  const isPublic = pathname === '/' || isPublicPage || publicPageSegmentMatches(pathname, publicPageSlugs) || PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'))

  // Protected route but no resolved user (expired/unresolved session, or
  // a transient profile-fetch miss in getCurrentUser). Previously the
  // chrome rendered anyway with user=null, producing a dead shell —
  // default platform-name logo, "Lead Management" subtitle, "User" footer and
  // an EMPTY nav (every permission check fails on a null user). Send them
  // to login instead, preserving where they were headed.
  useEffect(() => {
    if (!isPublic && !user) {
      router.replace(`/login?redirect=${encodeURIComponent(pathname || '/')}`)
    }
  }, [isPublic, user, pathname, router])

  const toSetup = !!user && setupLocked && !isPublic && !SETUP_KEEPS_OPEN.some((p) => inSegment(pathname, p))
  useEffect(() => { if (toSetup) router.replace('/setup') }, [toSetup, router])

  // Public pages: render bare, no sidebar/chrome.
  if (isPublic) {
    return <>{children}</>
  }

  // Protected route without a user: render nothing while the redirect
  // above runs, rather than flashing the empty authenticated shell.
  if (!user || toSetup) {
    return null
  }
  if (inSegment(pathname, '/setup')) return <>{children}</>

  return (
    <StaffShell user={user} isLinkedHost={isLinkedHost} pathname={pathname} look={look}>
      {children}
    </StaffShell>
  )
}
