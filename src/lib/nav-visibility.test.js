// The menu and the phone bar ask the same question here. These use the REAL
// permission resolver and role defaults: a mistake shows somebody a link that
// was hidden from them before.
import { describe, it, expect } from 'vitest'
import { canSeeNavItem, phoneBarLinks, visibleNav } from './nav-visibility'
import { ALL_NAV } from './nav-items'

const LOC = { id: 'loc-1', features: {} }
const person = (role, permissions = {}, extra = {}) => ({
  id: 'p1', role, profileRole: role, isMaster: role === 'master',
  activeLocation: LOC, locations: [LOC], activeAssignment: { role, permissions }, ...extra,
})
const hrefs = (user) => visibleNav(user).map((i) => i.href)
const bar = (user) => phoneBarLinks(user).map((i) => i.id)

describe('visibleNav', () => {
  it('shows a master everything, in menu order', () => {
    expect(hrefs(person('master'))).toEqual(ALL_NAV.map((i) => i.href))
  })

  it('shows nothing to nobody', () => {
    expect(visibleNav(null)).toEqual([])
  })

  it('keeps settings, money and messages from staff by default', () => {
    const seen = hrefs(person('staff'))
    for (const href of ['/settings', '/money', '/communications', '/approvals', '/portfolio', '/cars/active']) {
      expect(seen, href).not.toContain(href)
    }
    expect(seen).toContain('/team')
  })

  it('follows one person’s own grant and refusal over the role', () => {
    expect(hrefs(person('staff', { whatsapp: true }))).toContain('/communications')
    expect(hrefs(person('manager', { settings: false }))).not.toContain('/settings')
  })

  it('shows Account home to an admin of the active organisation only', () => {
    const at = (orgAdminOrgIds) => hrefs(person('owner', {}, { activeOrganization: { id: 'org-a' }, orgAdminOrgIds }))
    expect(at(['org-a'])).toContain('/portfolio')
    expect(at(['org-b'])).not.toContain('/portfolio')
    expect(at([])).not.toContain('/portfolio')
  })

  it('reads masterOnly as masters only', () => {
    expect(canSeeNavItem(person('owner'), { masterOnly: true })).toBe(false)
    expect(canSeeNavItem(person('master'), { masterOnly: true })).toBe(true)
  })

  // The flat menu draws no nested rows; an entry with children would lose them.
  it('has no entry with children', () => {
    expect(ALL_NAV.filter((i) => i.children)).toEqual([])
  })
})

describe('phoneBarLinks', () => {
  it('offers Today, Messages and Members to someone who has all three', () => {
    expect(phoneBarLinks(person('master'))).toEqual([
      { id: 'today', label: 'Today', href: '/dashboard/today' },
      { id: 'messages', label: 'Messages', href: '/communications' },
      { id: 'members', label: 'Members', href: '/members' },
    ])
  })

  it('never offers a link the menu hides, for any role', () => {
    for (const role of ['owner', 'manager', 'head_coach', 'staff']) {
      const menu = hrefs(person(role))
      for (const link of phoneBarLinks(person(role))) {
        const entry = link.id === 'today' ? '/dashboard' : link.href
        expect(menu, `${role} ${link.id}`).toContain(entry)
      }
    }
  })

  it('drops each button with its permission', () => {
    expect(bar(person('manager', { dashboard_personal: false }))).not.toContain('today')
    expect(bar(person('manager', { email: false, whatsapp: false, email_inbox: false }))).not.toContain('messages')
    expect(bar(person('staff'))).not.toContain('messages')
  })

  // /dashboard/today sends anyone without dashboard_personal away.
  it('does not offer Today on another dashboard key alone', () => {
    expect(bar(person('staff', { dashboard_personal: false, dashboard_studio: true }))).not.toContain('today')
  })
})
