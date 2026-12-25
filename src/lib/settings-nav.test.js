import { describe, it, expect } from 'vitest'
import { SETTINGS_TREE } from './settings-tree'
import { settingsNavGroups, settingsPathGroups } from './settings-nav'
import { groupForPath } from '@/components/settings/settings-frame'

describe('settingsPathGroups', () => {
  const paths = settingsPathGroups()

  it('puts every settings page of the tree in its own group', () => {
    const rows = SETTINGS_TREE.flatMap((g) => g.rows.map((r) => ({ group: g.id, href: r.href })))
      .filter((r) => r.href?.startsWith('/settings/'))
    expect(rows.length).toBeGreaterThan(15)
    for (const r of rows) expect([r.href, groupForPath(paths, r.href)]).toEqual([r.href, r.group])
  })

  it('names only groups that exist', () => {
    const ids = new Set(SETTINGS_TREE.map((g) => g.id))
    for (const id of Object.values(paths)) expect(ids.has(id)).toBe(true)
  })

  it('finds a page below a listed one by its nearest parent', () => {
    expect(groupForPath(paths, '/settings/pipelines/new')).toBe('workspace')
    expect(groupForPath(paths, '/settings/staff/abc')).toBe('team')
    expect(groupForPath(paths, '/settings/customer-agent/requests')).toBe('communications')
    expect(groupForPath(paths, '/settings/locations/abc')).toBe('workspace')
    expect(groupForPath(paths, '/settings/integrations/zoom-contacts')).toBe('integrations')
    expect(groupForPath(paths, '/settings/nothing-here')).toBeNull()
    expect(groupForPath(paths, '/settings')).toBeNull()
  })
})

describe('settingsNavGroups', () => {
  it('always offers Workspace, which holds the studios', () => {
    const groups = settingsNavGroups({ role: 'staff', profileRole: 'staff' }, () => false)
    expect(groups[0]).toEqual({ id: 'workspace', label: 'Workspace' })
  })

  it('sends names only, never the rows', () => {
    const groups = settingsNavGroups({ role: 'master', profileRole: 'master' }, () => true)
    expect(groups.map((g) => g.id)).toEqual(SETTINGS_TREE.map((g) => g.id))
    for (const g of groups) expect(Object.keys(g)).toEqual(['id', 'label'])
  })
})
