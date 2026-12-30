'use client'

// PERF.6 — the signed-in half of AppShell: everything a staff page renders
// around its content. AppShell decides who gets it and loads it with
// next/dynamic, so nothing imported here reaches a public page. Do not import
// this file statically from anything a public page renders.

import { Fragment, useState, useEffect } from 'react'
import Sidebar from './Sidebar'
import AccountShell from './account/AccountShell'
import PlatformShell from './platform/PlatformShell'
import StudioPhoneBar, { AccountPhoneBar, PlatformPhoneBar } from './PhoneBar'
import ImpersonationBanner from './ImpersonationBanner'
import SupportBanner from './SupportBanner'
import PendingContractsAlert from './PendingContractsAlert'
import SetupReminder from './SetupReminder'
import CommandPalette from './CommandPalette'
import { isAccountTierPath } from '@/lib/account-nav'
import { isPlatformTierPath } from '@/lib/platform-nav'
// PERF.3 — Vercel SpeedInsights + Analytics mount in this signed-in
// shell (NOT the root layout) so /login and the public booking/
// payment surfaces don't pay for the two analytics bundles pre-auth.
// The root layout's PERF.3 comment points here — keep them in sync.
import { SpeedInsights } from '@vercel/speed-insights/next'
import { Analytics } from '@vercel/analytics/next'
import UsageTracker from './UsageTracker'
import LookScope from './LookScope'
import { ToastProvider } from './ui/Toast'

export default function StaffShell({ user, isLinkedHost, pathname, look, children }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  // On a phone the menu covers the page, so arriving somewhere closes it.
  useEffect(() => { setMobileOpen(false) }, [pathname])
  useEffect(() => {
    if (!mobileOpen) return undefined
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      setMobileOpen(false)
      document.querySelector('[data-phone-more]')?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [mobileOpen])

  // Repset three-tier shell selection — a page is PLATFORM-tier,
  // ACCOUNT-tier, or STUDIO (default), and the three are MUTUALLY
  // EXCLUSIVE. Both non-studio branches are pure additions: on a studio
  // path both flags are false and the chrome renders byte-for-byte as
  // before, so the studio CRM is completely untouched.
  //
  // REPSET-PLATFORM.1 — platform-tier (the eight /admin console pages,
  // ADMIN.2h Task 2) gets the master console shell. Gated on BOTH the path AND
  // `user.isMaster`: a non-master who somehow hits a console path falls
  // through to the normal shell (and the page's own master guard then
  // redirects them), so this branch only ever engages for masters.
  // REPSET-ACCOUNT.2 — account-tier (/portfolio) gets the org shell.
  // `!isPlatformTier` on the account line makes the exclusion explicit
  // (the path sets are already disjoint, so it's defensive, not load-
  // bearing). The ⌘K palette is a studio-context tool, so it doesn't
  // mount at either tier.
  const isPlatformTier = !!user.isMaster && isPlatformTierPath(pathname)
  const isAccountTier = !isPlatformTier && isAccountTierPath(pathname)

  const closeMenu = () => setMobileOpen(false)
  const phoneBar = {
    menuOpen: mobileOpen,
    onMore: () => setMobileOpen((open) => !open),
    onNavigate: closeMenu,
  }

  return (
    <LookScope look={look}>
    <ToastProvider>
    {/* --phone-bar is the bar's height, 0 from 768px. The dynamic height keeps
        the bar above a phone browser's own toolbar. */}
    <div className="flex h-screen flex-col overflow-hidden bg-un1t-bg [--phone-bar:calc(65px+env(safe-area-inset-bottom))] max-md:supports-[height:100dvh]:h-[100dvh] md:flex-row md:[--phone-bar:0px]">
      {/* USAGE.1 — staff app usage recording (renders nothing; skips
          masters, view-as and support sessions). */}
      <UsageTracker user={user} />
      {/* A11Y (WCAG 2.4.1 Bypass Blocks) — keyboard/screen-reader users can
          jump past the sidebar straight to <main>. Visually hidden until
          focused, then pinned top-left. Targets the #main-content id below. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-un1t-text focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-un1t-bg focus:shadow-lg"
      >
        Skip to content
      </a>
      {isPlatformTier ? (
        /* Platform tier — master cross-tenant console shell. */
        <PlatformShell user={user} mobileOpen={mobileOpen} onNavigate={closeMenu} />
      ) : isAccountTier ? (
        /* Account tier — org-level nav shell. */
        <AccountShell user={user} mobileOpen={mobileOpen} onNavigate={closeMenu} />
      ) : (
        <>
          {/* Global ⌘K command palette — search/jump/create from anywhere. */}
          <CommandPalette user={user} />

          {/* Sidebar */}
          <Sidebar user={user} isLinkedHost={isLinkedHost} mobileOpen={mobileOpen} onNavigate={closeMenu} />
        </>
      )}

      {/* Main content */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden max-md:pt-[env(safe-area-inset-top)]">
        {/* SUPPORT-ACCESS — a tenant support session takes precedence over
            the plain impersonation banner (a read-only support session
            impersonates the tenant owner, so `impersonatingFrom` is also
            set; we show the mode-aware SupportBanner instead of the
            generic "Viewing as" bar). Falls back to the impersonation
            banner for ordinary "view as user" sessions.
            `impersonatingFrom` is null for a normal session (incl. a master
            on their own profile) — auth.js only sets it for a genuine
            cross-user impersonation backed by an open audit row. */}
        {user?.supportSession
          ? <SupportBanner user={user} />
          : user?.impersonatingFrom && <ImpersonationBanner user={user} />}
        {/* CONTRACTS-SIGN.1 — global unsigned-contract alert (first-load
            modal, then a persistent top banner). Re-mounted here after it
            was dropped as collateral in the null-user redirect refactor
            (commit d1842096), which is why recipients stopped being
            prompted to sign. It fetches the caller's OWN pending contracts
            and hides itself on /account/contracts. */}
        <PendingContractsAlert />
        <SetupReminder />
        {/* Keying the page subtree on the active location remounts it
            when the location switches. The Sidebar already updates from
            the refreshed `user` prop, but client components inside a
            page fetch their data once on mount and won't re-run on a
            plain router.refresh() — so the main view stayed on the old
            location until a manual reload. The key changes only on a
            location switch (not on normal navigation), so it forces the
            re-fetch exactly when it's needed. Fragment = no extra DOM,
            zero layout impact. */}
        <main id="main-content" className="flex-1 overflow-y-auto">
          <Fragment key={user?.activeLocation?.id ?? 'no-location'}>
            {children}
          </Fragment>
        </main>
      </div>

      {isPlatformTier
        ? <PlatformPhoneBar {...phoneBar} />
        : isAccountTier
          ? <AccountPhoneBar user={user} {...phoneBar} />
          : <StudioPhoneBar user={user} {...phoneBar} />}

      {/* PERF.3 — Speed Insights + Analytics only on authenticated
          pages. AppShell never loads this shell for a public surface. */}
      <SpeedInsights />
      <Analytics />
    </div>
    </ToastProvider>
    </LookScope>
  )
}
