// LOOK.7.1: a settings page whose read failed says so. It never shows an empty
// list or a default, which a save would then write over the real thing.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const ORG = 'd0000000-0000-0000-0000-00000000000d'
const LOC = 'a0000000-0000-0000-0000-00000000000a'
const USER = {
  id: 'u1', role: 'master', profileRole: 'master',
  activeLocation: { id: LOC, name: 'Studio A' }, activeOrganization: { id: ORG, name: 'Org A' },
  locations: [{ id: LOC }], rolesByLocation: { [LOC]: 'owner' },
}
const state = vi.hoisted(() => ({ broken: null, props: {} }))

vi.mock('@/lib/auth', () => ({ getCurrentUser: async () => USER, getUserLocationIds: () => [USER.activeLocation.id] }))
vi.mock('@/lib/org-admin', () => ({ activeOrganizationId: () => ORG, isOrgAdmin: () => true }))
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }))
vi.mock('@/lib/log', () => ({ logError: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (to) => { throw new Error(`redirect ${to}`) }, useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: (table) => {
      const answer = { data: table === 'locations' ? { country: 'IE' } : [], count: 0, error: null }
      const q = new Proxy({}, {
        get: (_, key) => (key === 'then'
          ? (res, rej) => Promise.resolve(state.broken === table ? { data: null, count: null, error: { code: '57014' } } : answer).then(res, rej)
          : () => q),
      })
      return q
    },
  }),
}))
const stub = (name) => ({ default: (props) => { state.props = props; return <i>{name}</i> } })
vi.mock('@/components/HolidayManager', () => stub('EDITOR'))
vi.mock('@/components/ClassCategoriesManager', () => stub('EDITOR'))
vi.mock('@/components/settings/ApiKeysSettings', () => stub('EDITOR'))
vi.mock('@/components/IntegrationsAdmin', () => stub('EDITOR'))
vi.mock('@/components/AuditLogTable', () => stub('EDITOR'))

const html = async (page) => renderToStaticMarkup(await (await page()).default())
beforeEach(() => { state.broken = null; state.props = {} })

describe('settings pages whose read failed', () => {
  it.each([
    ['holidays', 'location_holidays', () => import('./holidays/page.js'), 'The holidays could not be loaded.'],
    ['the country', 'locations', () => import('./holidays/page.js'), 'The holidays could not be loaded.'],
    ['class names', 'class_occurrences', () => import('./class-categories/page.js'), 'The classes could not be loaded.'],
    ['class mappings', 'class_categories', () => import('./class-categories/page.js'), 'The classes could not be loaded.'],
    ['API keys', 'api_keys', () => import('./api-keys/page.js'), 'The API keys could not be loaded.'],
    ['service integrations', 'service_integrations', () => import('./service-credentials/page.js'), 'The service integrations could not be loaded.'],
  ])('%s: says so, and offers nothing to save', async (_, table, page, words) => {
    expect(await html(page)).toContain('EDITOR')
    state.broken = table
    const out = await html(page)
    expect(out).toContain(words)
    expect(out).not.toContain('EDITOR')
  })

  it('audit log: a list of names that did not load reaches the filter as unknown, not empty', async () => {
    const page = () => import('./audit-log/page.js')
    await html(page)
    expect(state.props).toEqual({ staff: [], locations: expect.anything() })
    state.broken = 'profiles'
    await html(page)
    expect(state.props.staff).toBeNull()
  })
})
