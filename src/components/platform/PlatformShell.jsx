'use client'

// REPSET-PLATFORM.1 — the PLATFORM-tier (master console) left shell.
//
// At the platform tier both the studio operational sidebar
// (Communications, Bookings, Approvals, Accounting, …) and the account
// org menu are the wrong altitude — this is the platform operator's
// cross-tenant cockpit. AppShell renders THIS in their place on the eight
// console paths (isPlatformTierPath) FOR A MASTER only; every other path
// (and every non-master) is left completely untouched. It is the same
// menu as Sidebar.jsx (menu/MenuFrame.jsx) with other rows in it.
//
// Nav model + live/omitted item decisions live in src/lib/platform-nav.js
// (tested). This component only renders it.

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowUpRight } from 'lucide-react'
import MenuFrame, { MenuHeading, MenuLink, MenuSection, menuRowClass } from '../menu/MenuFrame'
import AccountMenu from '../menu/AccountMenu'
import { resolvePlatformNav } from '@/lib/platform-nav'

export default function PlatformShell({ user, mobileOpen = false, onNavigate }) {
  const pathname = usePathname()
  const nav = resolvePlatformNav(user)
  const isOn = (href) => pathname === href || pathname.startsWith(href + '/')

  return (
    <MenuFrame
      mobileOpen={mobileOpen}
      onNavigate={onNavigate}
      heading={
        <div className="flex min-h-[54px] items-center gap-2.5 px-2 md:px-3">
          {/* Repset tally mark: static platform brand asset, not a
              tenant logo (tenant branding stays on company_settings). */}
          <img src="/repset-mark.svg" alt="" className="h-9 w-9 shrink-0" />
          <MenuHeading title={nav.brand.title} place={nav.brand.eyebrow} />
        </div>
      }
      foot={
        <>
          {/* The way out of the console, back to the studio or account.
              Lands on /dashboard (loop-safe: not a console path, not `/`). */}
          <Link href={nav.exitHref} className={`${menuRowClass()} max-md:px-2`}>
            <ArrowUpRight size={18} aria-hidden="true" className="shrink-0" />
            Exit to app
          </Link>
          <AccountMenu user={user} />
        </>
      }
    >
      {/* Console: the platform pages. Tenants is the home. */}
      <MenuSection label="Console" count={nav.primary.length}>
        {nav.primary.map((item) => (
          <MenuLink key={item.key} href={item.href} label={item.label} active={isOn(item.href)} />
        ))}
      </MenuSection>

      {/* Actions: cross-links. `insideShell` items (Provision tenant)
          stay in the console; others (Audit log) link OUT to their
          current studio-shelled page (Phase-2 rule: nothing else in
          /admin moved), flagged with an out-link glyph. */}
      <MenuSection label="Actions" count={nav.actions.length}>
        {nav.actions.map((item) => (
          <MenuLink
            key={item.key}
            href={item.href}
            label={item.label}
            active={item.insideShell && isOn(item.href)}
            trailing={item.insideShell ? undefined : <ArrowUpRight size={14} aria-hidden="true" className="ml-auto shrink-0 opacity-60" />}
          />
        ))}
      </MenuSection>
    </MenuFrame>
  )
}
