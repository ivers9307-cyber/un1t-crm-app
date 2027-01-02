// @vitest-environment jsdom
//
// HUBS.2e Task 4 review fix (2026-08-15) — first render test for Sidebar.
// A group's parent row and its lit child row both used to satisfy
// aria-current, so a group-child page (e.g. /presentations/xyz)
// announced TWO "current pages" to a screen reader. Decision: keep the
// parent's visual active tint (section context is good UX), but
// aria-current="page" belongs ONLY on the element whose own href equals
// the winning matchedPath. This file pins "exactly one aria-current,
// always" so it can't silently regress again.
//
// HUBS.2e Task 5 update — the /presentations/xyz case below used to
// exercise the Studio Management GROUP (parent tint + child
// aria-current). Task 5 collapsed Studio Management into the single
// /operations leaf entry, so that same URL now resolves to one plain
// leaf item lighting both tint AND aria-current together (no group,
// no separate child row to split the two) — still exactly one
// aria-current, by construction rather than by the parent/child split.
//
// Mirrors HubTabs.test.jsx conventions (mockPathname + a mocked
// use-polled-count) plus the '@/lib/permissions' mock other component
// tests use to sidestep the real 3-tier resolver — this file is testing
// the sidebar's RENDER logic (active-state / aria-current), not the
// permission matrix, so hasPermission is stubbed open.

import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'

const mockPathname = vi.fn(() => '/dashboard')
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname(),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock('@/lib/permissions', () => ({ hasPermission: vi.fn(() => true) }))
vi.mock('./use-polled-count', () => ({ usePolledCount: vi.fn(() => 0) }))

import Sidebar from './Sidebar.jsx'
import { usePolledCount } from './use-polled-count'
import { hasPermission } from '@/lib/permissions'

// owner (not master) — the Account home entry is organisation-admin only
// (C141 ORGROLE.2), so this owner does not see it; and it avoids also rendering the master-only Platform link / the
// ImpersonatePicker, which would just be extra unrelated DOM. No
// `activeLocation` — Sidebar's branding effect no-ops without an id, so
// no fetch mock is needed either.
const USER = { role: 'owner', full_name: 'Test Owner' }
const ORG = 'org-a'

// TABTITLE.1 — a real base title, reset per test. These assertions used to be
// /^\(10\) / against an EMPTY jsdom title, and passed only because of the bug
// tab-title-badge.js now fixes: the getter trims "(7) " to "(7)", the old strip
// rule then missed it, so each test inherited the previous one's badge as its
// "title" ("(10) (7)"). Exact strings cannot pass by accident.
beforeEach(() => { document.title = 'Repset' })

afterEach(() => {
  cleanup()
  usePolledCount.mockReturnValue(0)
  usePolledCount.mockClear()
  hasPermission.mockImplementation(() => true)
})

describe('Sidebar — Account home is for organisation admins (C141 ORGROLE.2)', () => {
  it('hides Account home from an owner at a studio without an org_admin grant', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={{ ...USER, activeOrganization: { id: ORG }, orgAdminOrgIds: [] }} />)
    expect(screen.queryByText('Account home')).toBeNull()
  })

  it('shows Account home to an org admin of the active organisation', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={{ ...USER, activeOrganization: { id: ORG }, orgAdminOrgIds: [ORG] }} />)
    expect(screen.getByText('Account home')).toBeTruthy()
  })

  it('hides Account home from an org admin of a DIFFERENT organisation', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={{ ...USER, activeOrganization: { id: ORG }, orgAdminOrgIds: ['org-b'] }} />)
    expect(screen.queryByText('Account home')).toBeNull()
  })
})

describe('Sidebar — HOME.3 badge retirement, as amended', () => {
  // HOME.3 retired all eight per-item pills; MAIL-BADGE.1 restored Messages
  // and NAV-BADGE.1 restored Approvals. Everything else stays retired — in
  // particular the old RED pill and its "N pending" label are gone for good.
  // NOTIFCENTRE.1 added the person's own unread notifications.
  it('badges only Messages, Approvals and Notifications, even when every poller reports a count', () => {
    usePolledCount.mockReturnValue(7)
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={USER} />)
    const rows = screen.getAllByTestId('nav-badge').map(b => b.closest('a')?.textContent)
    expect(rows).toHaveLength(3)
    expect(rows.join(' ')).toContain('Approvals')
    expect(rows.join(' ')).toContain('Notifications')
    expect(rows.join(' ')).toContain('Messages')
    expect(screen.queryAllByLabelText(/pending$/)).toHaveLength(0)
    expect(document.querySelector('.bg-red-500')).toBeNull()
  })
})

describe('Sidebar — active state', () => {
  it('lights exactly one aria-current, on the Operations entry, for a former group-child page', () => {
    mockPathname.mockReturnValue('/presentations/xyz')
    render(<Sidebar user={USER} />)

    const current = screen.getAllByRole('link').filter(l => l.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(current[0].textContent).toContain('Operations')
    expect(current[0].className).toContain('bg-un1t-border/50')
  })

  it('lights exactly one aria-current, on the Sales entry, for a route reached via extraActivePaths', () => {
    mockPathname.mockReturnValue('/contacts/abc')
    render(<Sidebar user={USER} />)

    const current = screen.getAllByRole('link').filter(l => l.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(current[0].textContent).toContain('Sales')
  })
})

// FU-PLATFORM-LINK — the master-only "Platform console" link points at the
// in-app console (/admin/tenants). The old external "Legacy platform" link to
// the separately deployed un1t-platform app was removed in RETIRE.2.
describe('Sidebar — Platform links (FU-PLATFORM-LINK)', () => {
  const MASTER = { role: 'master', full_name: 'Test Master' }
  // The link lives in the panel the person's name opens.
  const openAccount = () => fireEvent.click(screen.getByRole('button', { name: /^Your account/ }))

  it('shows an internal "Platform console" link to /admin/tenants for a master', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={MASTER} />)
    openAccount()
    const link = screen.getByRole('link', { name: /Platform console/ })
    expect(link.getAttribute('href')).toBe('/admin/tenants')
    // Internal Link, not an external tab-opener.
    expect(link.getAttribute('target')).toBeNull()
  })

  it('no longer links to the old external platform app', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={MASTER} />)
    openAccount()
    expect(screen.queryByRole('link', { name: /Legacy platform/ })).toBeNull()
    expect(document.querySelector('a[href*="platform.un1tdublin.com"]')).toBeNull()
  })

  it('renders neither Platform link for a non-master (owner)', () => {
    mockPathname.mockReturnValue('/dashboard')
    render(<Sidebar user={USER} />)
    openAccount()
    expect(screen.getByRole('link', { name: 'My account' }).getAttribute('href')).toBe('/account')
    expect(screen.queryByRole('link', { name: /Platform console/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Legacy platform/ })).toBeNull()
  })
})

describe('Sidebar — what the account panel offers', () => {
  const offered = (user, props) => {
    render(<Sidebar user={user} {...props} />)
    fireEvent.click(screen.getByRole('button', { name: /^Your account/ }))
    const names = ['My account', 'View as user', 'Event Host Portal', 'Platform console', 'Sign out']
    return names.filter((n) => screen.queryByRole('link', { name: n }) || screen.queryByRole('button', { name: n }))
  }

  it('gives everyone their account and sign out, and nothing more', () => {
    for (const role of ['owner', 'manager', 'head_coach', 'staff']) {
      expect(offered({ role, full_name: 'Test Person' }), role).toEqual(['My account', 'Sign out'])
      cleanup()
    }
  })

  it('gives a master View as user and the Platform console', () => {
    expect(offered({ role: 'master', full_name: 'Test Master' })).toEqual(['My account', 'View as user', 'Platform console', 'Sign out'])
  })

  it('keeps View as user, but not the console, while viewing as someone', () => {
    const viewing = { role: 'staff', full_name: 'Test Person', impersonatingFrom: { masterName: 'Test Master' } }
    expect(offered(viewing)).toEqual(['My account', 'View as user', 'Sign out'])
  })

  it('gives a linked host the host portal, whatever their role', () => {
    expect(offered({ role: 'staff', full_name: 'Test Person' }, { isLinkedHost: true })).toEqual(['My account', 'Event Host Portal', 'Sign out'])
  })

  it('closes on Escape and puts focus back on the name', () => {
    offered({ role: 'staff', full_name: 'Test Person' })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Your account/ }))
  })
})

describe('Sidebar — one flat list', () => {
  it('has no heading over a single link: every section holds one today', () => {
    render(<Sidebar user={{ role: 'master', full_name: 'Test Master', isMaster: true }} />)
    const nav = screen.getByRole('navigation', { name: 'Main menu' })
    expect(nav.querySelectorAll('p')).toHaveLength(0)
    expect([...nav.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'Account home', 'Dashboard', 'Approvals', 'Notifications', 'Handover', 'Briefs', 'Messages', 'Sales', 'Members',
      'Money', 'Marketing', 'Team', 'Operations', 'Car Processing', 'Settings',
    ])
  })

  it('says when a link in it was pressed, so a phone can close the menu', () => {
    const onNavigate = vi.fn()
    render(<Sidebar user={USER} onNavigate={onNavigate} />)
    const link = screen.getByRole('link', { name: 'Sales' })
    link.addEventListener('click', (e) => e.preventDefault())
    fireEvent.click(link)
    expect(onNavigate).toHaveBeenCalledTimes(1)
  })
})

// ── MAIL-BADGE.1 / NAV-BADGE.1 — the per-row outstanding-items badges ───
// Two rows can badge at once now, so every assertion here scopes to a row
// rather than reaching for "the" pill.
const badgeOnRow = (label) =>
  screen.getAllByTestId('nav-badge').find(b => b.closest('a')?.textContent?.includes(label))

describe('Messages badge', () => {
  it('sums the two hub counts onto the Messages row, estate mail included', () => {
    usePolledCount.mockImplementation(({ url }) => {
      if (url === '/api/whatsapp/unread-count') return 3
      if (url === '/api/email/mail/count?scope=all') return 14
      return 0
    })
    render(<Sidebar user={USER} />)
    expect(badgeOnRow('Messages').textContent).toBe('17')
  })

  it('renders NO badge at zero — an empty pill is noise', () => {
    usePolledCount.mockReturnValue(0)
    render(<Sidebar user={USER} />)
    expect(screen.queryByTestId('nav-badge')).toBeNull()
  })

  it('polls mail with scope=all — the estate, not the active studio', () => {
    render(<Sidebar user={USER} />)
    const urls = usePolledCount.mock.calls.map(([a]) => a?.url)
    expect(urls).toContain('/api/email/mail/count?scope=all')
  })

  it('caps the render at 99+', () => {
    usePolledCount.mockImplementation(({ url }) =>
      url === '/api/email/mail/count?scope=all' ? 250 : 0)
    render(<Sidebar user={USER} />)
    expect(badgeOnRow('Messages').textContent).toBe('99+')
  })
})

// ── NAV-BADGE.1 — the Approvals row ────────────────────────────────────
describe('Approvals badge', () => {
  it('badges the Approvals row from its own endpoint, not the Messages one', () => {
    usePolledCount.mockImplementation(({ url }) =>
      url === '/api/approvals/count' ? 7 : 0)
    render(<Sidebar user={USER} />)
    expect(badgeOnRow('Approvals').textContent).toBe('7')
    expect(badgeOnRow('Messages')).toBeUndefined()
  })

  // The gate is `hasPerm('approvals_inbox')` — the SAME key the /approvals
  // row itself gates on (src/lib/nav-items.js). That is what makes gating
  // here safe rather than merely convenient: titleCount reduces over the
  // permission-filtered `nav` list, so nothing can render a pill or feed
  // the title without passing this exact check — the client gate and the
  // row gate are the same question. The endpoint still self-gates
  // independently underneath (its own eleven-provider isVisible/
  // permissionKey scoping); this poller gate is an optimisation on top of
  // that, not a replacement for it.
  it('polls when the user holds approvals_inbox', () => {
    render(<Sidebar user={USER} />)
    const call = usePolledCount.mock.calls.map(([a]) => a).find(a => a?.url === '/api/approvals/count')
    expect(call).toBeTruthy()
    expect(call.enabled).toBe(true)
  })

  // A revert to `enabled: true` (the pre-review-fix behaviour) would pass
  // every other test in this file silently — this is the one pinning the
  // false direction.
  it('does NOT poll when the user lacks approvals_inbox', () => {
    hasPermission.mockImplementation((_u, key) => key !== 'approvals_inbox')
    render(<Sidebar user={USER} />)
    const call = usePolledCount.mock.calls.map(([a]) => a).find(a => a?.url === '/api/approvals/count')
    expect(call).toBeTruthy()
    expect(call.enabled).toBe(false)
  })

  it('no longer polls /api/home-queue/count — the title sums the visible pills now', () => {
    render(<Sidebar user={USER} />)
    const urls = usePolledCount.mock.calls.map(([a]) => a?.url)
    expect(urls).not.toContain('/api/home-queue/count')
  })

  it('titles the tab with the SUM of both badges, so title and pills agree', () => {
    usePolledCount.mockImplementation(({ url }) => {
      if (url === '/api/approvals/count') return 7
      if (url === '/api/whatsapp/unread-count') return 3
      return 0
    })
    render(<Sidebar user={USER} />)
    expect(document.title).toBe('(10) Repset')
  })

  // The endpoint's gate and the nav row's gate are NOT the same question, so a
  // caller can have a real count with no visible row (a bookkeeper without
  // approvals_inbox). The title must follow the PILLS, not the pollers.
  it('excludes a row the user cannot see from the title', () => {
    hasPermission.mockImplementation((_u, key) => key !== 'approvals_inbox')
    usePolledCount.mockImplementation(({ url }) => {
      if (url === '/api/approvals/count') return 7
      if (url === '/api/whatsapp/unread-count') return 3
      return 0
    })
    render(<Sidebar user={USER} />)
    expect(screen.queryByRole('link', { name: /Approvals/ })).toBeNull()
    expect(document.title).toBe('(3) Repset')
  })

  // Review fix — the accessible text now lives in an sr-only sibling span,
  // not an aria-label on the pill (a bare <span>'s implicit role is
  // `generic`, which ARIA 1.2 prohibits naming). getByLabelText only
  // matches label associations / aria-label / aria-labelledby, so it can
  // no longer find this text — getByText does, since it's now literal
  // text content.
  it('carries the accessible text for screen readers — a bare number announces as nothing', () => {
    usePolledCount.mockImplementation(({ url }) =>
      url === '/api/approvals/count' ? 7 : 0)
    render(<Sidebar user={USER} />)
    expect(screen.getByText('7 items need your attention')).toBeTruthy()
  })

  it('says "item", singular, at one', () => {
    usePolledCount.mockImplementation(({ url }) =>
      url === '/api/approvals/count' ? 1 : 0)
    render(<Sidebar user={USER} />)
    expect(screen.getByText('1 item needs your attention')).toBeTruthy()
  })

  it('caps the tab title at 99+', () => {
    usePolledCount.mockImplementation(({ url }) =>
      url === '/api/approvals/count' ? 150 : 0)
    render(<Sidebar user={USER} />)
    expect(document.title).toBe('(99+) Repset')
  })

  // The visible pill IS capped at 99+ (SidebarItem's `badge > 99 ? '99+' :
  // badge`); the accessible text deliberately is NOT — "99+ items" is fine
  // to hear, an exact count is more useful. Nothing else in this file pins
  // that asymmetry, so a regression to a capped label would stay green.
  it('caps the visible pill at 99+ but NOT the accessible text', () => {
    usePolledCount.mockImplementation(({ url }) =>
      url === '/api/approvals/count' ? 150 : 0)
    render(<Sidebar user={USER} />)
    expect(badgeOnRow('Approvals').textContent).toBe('99+')
    expect(screen.getByText('150 items need your attention')).toBeTruthy()
  })
})

// ── TABTITLE.1 — the "(n)" prefix survives Next re-writing <title> ─────
// Every staff tab now names the ACTIVE studio, so the title changes under the
// Sidebar on a studio switch (cookie + router.refresh()) and between pages
// with different titles. The old effect ran on [titleCount] alone: it set the
// prefix once and lost it at the next metadata write. These simulate that
// write the two ways React can make it; whether Next really does either on a
// given navigation is a BROWSER check, not something jsdom can show.
describe('tab title prefix vs. Next metadata writes (TABTITLE.1)', () => {
  const flushObserver = () => new Promise((resolve) => setTimeout(resolve, 0))
  const sevenApprovals = ({ url }) => (url === '/api/approvals/count' ? 7 : 0)

  it('re-applies the prefix when the <title> TEXT is re-written (studio switch)', async () => {
    document.title = 'UN1T Hatch Street'
    usePolledCount.mockImplementation(sevenApprovals)
    render(<Sidebar user={USER} />)
    expect(document.title).toBe('(7) UN1T Hatch Street')

    document.querySelector('title').firstChild.nodeValue = 'UN1T Stillorgan'
    await flushObserver()
    // The NEW studio, prefixed. Not the old name replayed from a capture.
    expect(document.title).toBe('(7) UN1T Stillorgan')
  })

  it('re-applies the prefix when the <title> ELEMENT is replaced (navigation)', async () => {
    document.title = 'UN1T Stillorgan'
    usePolledCount.mockImplementation(sevenApprovals)
    render(<Sidebar user={USER} />)

    document.querySelector('title').remove()
    const next = document.createElement('title')
    next.textContent = 'Schedule · UN1T Stillorgan'
    document.head.appendChild(next)
    await flushObserver()
    expect(document.title).toBe('(7) Schedule · UN1T Stillorgan')
  })

  it('never writes a prefix at zero, and leaves the new title alone', async () => {
    document.title = 'UN1T Hatch Street'
    render(<Sidebar user={USER} />)
    document.querySelector('title').firstChild.nodeValue = 'UN1T Stillorgan'
    await flushObserver()
    expect(document.title).toBe('UN1T Stillorgan')
  })

  it('stops watching and strips the prefix on unmount', async () => {
    document.title = 'UN1T Stillorgan'
    usePolledCount.mockImplementation(sevenApprovals)
    const { unmount } = render(<Sidebar user={USER} />)
    expect(document.title).toBe('(7) UN1T Stillorgan')
    unmount()
    expect(document.title).toBe('UN1T Stillorgan')
    document.querySelector('title').firstChild.nodeValue = 'Login'
    await flushObserver()
    expect(document.title).toBe('Login')
  })

  // Nothing to re-apply at zero, so nothing to watch: <head> mutates on every
  // navigation (preloads, stylesheets) and the callback would be pure cost.
  it('does not observe <head> at all while the count is 0', () => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe')
    try {
      document.title = 'UN1T Stillorgan'
      render(<Sidebar user={USER} />)
      const watchedHead = observe.mock.calls.filter(([target]) => target === document.head)
      expect(watchedHead).toHaveLength(0)
    } finally {
      observe.mockRestore()
    }
  })

  it('going from n to 0 strips the prefix and stops watching', async () => {
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    try {
      document.title = 'UN1T Stillorgan'
      usePolledCount.mockImplementation(sevenApprovals)
      const { rerender } = render(<Sidebar user={USER} />)
      expect(document.title).toBe('(7) UN1T Stillorgan')

      usePolledCount.mockImplementation(() => 0)
      const observe = vi.spyOn(MutationObserver.prototype, 'observe')
      rerender(<Sidebar user={USER} />)
      expect(document.title).toBe('UN1T Stillorgan')
      expect(disconnect).toHaveBeenCalled()
      expect(observe.mock.calls.filter(([target]) => target === document.head)).toHaveLength(0)
      observe.mockRestore()
    } finally {
      disconnect.mockRestore()
    }
  })

  // No <title> yet (metadata streams): the getter reads '' and trims what we
  // write, which used to converge on "(7) (7)".
  it('an EMPTY title converges on one prefix, not two', async () => {
    document.title = ''
    usePolledCount.mockImplementation(sevenApprovals)
    render(<Sidebar user={USER} />)
    // Any <head> mutation re-runs the observer: a preload link is the usual one.
    const link = document.createElement('link')
    document.head.appendChild(link)
    await flushObserver()
    await flushObserver()
    link.remove()
    expect(document.title).toBe('(7)')
  })
})

