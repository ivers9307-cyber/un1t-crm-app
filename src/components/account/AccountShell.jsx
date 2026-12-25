'use client'

// REPSET-ACCOUNT.2 — the ACCOUNT-tier left shell.
//
// At the account tier the studio operational sidebar (Communications,
// Bookings, Approvals, Accounting, Pipeline, Contacts, …) is the wrong
// altitude — it belongs to one studio's CRM. AppShell renders THIS in
// its place on account-tier paths (isAccountTierPath); the studio shell
// is left completely untouched for every other path. It is the same
// menu as Sidebar.jsx (menu/MenuFrame.jsx) with other rows in it.
//
// Nav model + live/deferred item decisions live in src/lib/account-nav.js
// (tested). This component only renders it.

import { usePathname } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import MenuFrame, { MenuChevron, MenuHeading, MenuLink, MenuSection, menuRowClass } from '../menu/MenuFrame'
import AccountMenu from '../menu/AccountMenu'
import { resolveAccountNav } from '@/lib/account-nav'
import { useOpenStudio } from './use-open-studio'

export default function AccountShell({ user, mobileOpen = false, onNavigate }) {
  const pathname = usePathname()
  const openStudio = useOpenStudio()
  const nav = resolveAccountNav(user)

  return (
    <MenuFrame
      mobileOpen={mobileOpen}
      onNavigate={onNavigate}
      // The full org header (name + "N studios · portfolio overview") stays on
      // the page body (AccountHome), per #1004; this is the menu's label.
      heading={
        <div className="flex min-h-[54px] items-center px-2 md:px-3">
          <MenuHeading title={user?.activeOrganization?.name || 'Account'} place="Account" />
        </div>
      }
      foot={
        <>
          {/* The way back into the studio CRM: the active studio, or the
              first one. Disabled when there is no studio to open. */}
          <button
            type="button"
            onClick={() => openStudio(nav.enterStudioId)}
            disabled={!nav.enterStudioId}
            className={`${menuRowClass({ disabled: !nav.enterStudioId })} max-md:px-2`}
          >
            <ArrowRight size={18} aria-hidden="true" className="shrink-0" />
            Enter studio
          </button>
          <AccountMenu user={user} />
        </>
      }
    >
      <MenuSection count={1}>
        <MenuLink href={nav.overview.href} label={nav.overview.label} active={pathname === nav.overview.href} />
      </MenuSection>

      {/* Studios: each row opens that studio (set-active-location +
          /dashboard). Only the caller's accessible studios in the
          active org are listed (account-nav.js), which is exactly what
          the shared cookie path can validly activate. */}
      {nav.studios.length === 0 && (
        <p className="py-3 text-sm text-un1t-subtle md:px-3 md:green:text-white/80">No studios in this account.</p>
      )}
      <MenuSection label="Studios" count={nav.studios.length}>
        {nav.studios.map((s) => (
          <button key={s.id} type="button" onClick={() => openStudio(s.id)} className={menuRowClass()} title={`Open ${s.name}`}>
            <span className="truncate">{s.name}</span>
            {s.isActive ? <span className="ml-auto shrink-0 text-sm font-medium opacity-80">Active</span> : <MenuChevron />}
          </button>
        ))}
      </MenuSection>

      {/* Manage: org-level admin surfaces. Live items link out to the
          existing (org-scoped) pages; deferred items render a disabled
          "Soon" row so the tier's shape stays legible. */}
      <MenuSection label="Manage" count={nav.manage.length}>
        {nav.manage.map((item) => (!item.live || !item.href ? (
          <div key={item.key} className={menuRowClass({ disabled: true })} title="Coming soon">
            {item.label}
            <span className="ml-auto text-sm font-medium">Soon</span>
          </div>
        ) : (
          <MenuLink
            key={item.key}
            href={item.href}
            label={item.label}
            active={pathname === item.href || pathname.startsWith(item.href + '/')}
          />
        )))}
      </MenuSection>
    </MenuFrame>
  )
}
