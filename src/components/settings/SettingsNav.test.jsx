// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const at = vi.hoisted(() => ({ path: '/settings', query: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(at.query),
}))

import SettingsNav from './SettingsNav'
import SettingsBreadcrumb from './SettingsBreadcrumb'

const groups = [{ id: 'workspace', label: 'Workspace' }, { id: 'team', label: 'Team' }]
const paths = { '/settings/holidays': 'workspace', '/settings/staff': 'team', '/settings/api-keys': 'data' }
const go = (path, query = '') => Object.assign(at, { path, query })
const current = () => screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current')).map((a) => a.textContent)

afterEach(cleanup)

describe('SettingsNav', () => {
  it.each([
    ['/settings', '', ['Workspace']],
    ['/settings', 'group=team', ['Team']],
    ['/settings', 'group=nonsense', ['Workspace']],
    ['/settings', 'xero=connected', ['Workspace']],
    ['/settings/staff/abc', '', ['Team']],
    ['/settings/api-keys', '', []],
  ])('%s?%s marks %j', (path, query, expected) => {
    go(path, query)
    render(<SettingsNav groups={groups} paths={paths} />)
    expect(current()).toEqual(expected)
    expect(screen.getByRole('link', { name: 'Team' }).getAttribute('href')).toBe('/settings?group=team')
  })
})

describe('the landing page editor', () => {
  it('has no column, and keeps its way back at every width', () => {
    go('/settings/landing-page/abc')
    const { container } = render(<><SettingsNav groups={groups} paths={paths} /><SettingsBreadcrumb groups={groups} paths={paths} /></>)
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(container.innerHTML).not.toContain('xl:hidden')
  })

  it('the list of pages keeps the column', () => {
    go('/settings/landing-page')
    render(<SettingsNav groups={groups} paths={paths} />)
    expect(screen.getByRole('navigation')).toBeTruthy()
  })
})

describe('SettingsBreadcrumb', () => {
  const back = () => { const a = screen.queryByRole('link'); return a && [a.textContent.trim(), a.getAttribute('href')] }

  it.each([
    ['/settings', '', null],
    ['/settings', 'group=team', ['Settings', '/settings']],
    ['/settings/staff', '', ['Team', '/settings?group=team']],
    ['/settings/api-keys', '', ['Settings', '/settings']],
  ])('%s?%s leads back to %j', (path, query, expected) => {
    go(path, query)
    render(<SettingsBreadcrumb groups={groups} paths={paths} />)
    expect(back()).toEqual(expected)
  })

  it('leads to Settings for a person with no groups', () => {
    go('/settings/staff')
    render(<SettingsBreadcrumb />)
    expect(back()).toEqual(['Settings', '/settings'])
  })
})
