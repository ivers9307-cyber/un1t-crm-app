// EVENTREPORTS.1 — /events/reports: who gets in, what is read for them, and
// that a filter never widens it.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const redirect = vi.fn((url) => { throw new Error(`REDIRECT:${url}`) })
vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({}) }))

const HOST = '5e000000-0000-4000-8000-0000000000a1'
const state = { user: null, access: null, scope: null, reports: null }
vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn(async () => state.user) }))
vi.mock('@/lib/event-reports-load', () => ({
  staffReportAccess: vi.fn(() => state.access),
  loadStaffReportScope: vi.fn(async () => state.scope),
  buildEventReports: vi.fn(async () => state.reports),
}))
vi.mock('@/components/EventReportsView', () => ({ default: function EventReportsView() { return null } }))

const { default: Page } = await import('./page.js')
const { loadStaffReportScope, buildEventReports } = await import('@/lib/event-reports-load')
const { default: EventReportsView } = await import('@/components/EventReportsView')

function walk(el, visit) {
  if (!el || typeof el !== 'object') return
  if (Array.isArray(el)) { el.forEach((c) => walk(c, visit)); return }
  visit(el)
  walk(el.props?.children, visit)
}
function text(el) {
  let s = ''
  const go = (n) => {
    if (n == null || typeof n === 'boolean') return
    if (typeof n === 'string' || typeof n === 'number') { s += n; return }
    if (Array.isArray(n)) { n.forEach(go); return }
    go(n.props?.context) // the line under a PageHeader's title
    go(n.props?.children)
  }
  go(el)
  return s
}
const hrefs = (el) => { const out = []; walk(el, (n) => { if (n.props?.href) out.push(n.props.href) }); return out }
const view = (el) => { let hit = null; walk(el, (n) => { if (n.type === EventReportsView) hit = n }); return hit }
const page = (searchParams = {}) => Page({ searchParams: Promise.resolve(searchParams) })

beforeEach(() => {
  vi.clearAllMocks()
  state.user = { id: 'u1', activeLocation: { id: 'loc-a', name: 'Studio A' } }
  state.access = { allowed: true, studioId: 'loc-a', hosted: true, money: true, members: true }
  state.scope = { ok: true, visible: [], history: [], hosts: [{ id: HOST, name: 'Run Club' }], organizationId: 'org' }
  state.reports = { event_count: 3 }
})

describe('/events/reports', () => {
  it('sends a signed-out visitor to login and anyone without access home', async () => {
    state.user = null
    await expect(page()).rejects.toThrow('REDIRECT:/login')
    state.user = { id: 'u1' }
    state.access = { allowed: false }
    await expect(page()).rejects.toThrow('REDIRECT:/')
    expect(loadStaffReportScope).not.toHaveBeenCalled()
  })

  it('reads the active studio, with the last 90 days and every event by default', async () => {
    const el = await page()
    expect(loadStaffReportScope).toHaveBeenCalledWith(expect.anything(), { studioId: 'loc-a', hosted: true })
    expect(buildEventReports).toHaveBeenCalledWith(expect.anything(), { scope: state.scope, filter: 'all', period: '90', money: true, members: { studioId: 'loc-a' } })
    expect(view(el).props).toMatchObject({ reports: state.reports, scope: 'staff' })
    expect(text(el)).toContain('Studio A. Events dated in the chosen period, and every upcoming event. 3 events.')
  })

  it('asks for no money for a head coach, and still shows them the page', async () => {
    state.access = { allowed: true, studioId: 'loc-a', hosted: false, money: false, members: true }
    const el = await page()
    expect(buildEventReports.mock.calls[0][1]).toMatchObject({ money: false })
    expect(view(el)).not.toBe(null)
    // Anything short of an explicit yes is no money.
    state.access = { allowed: true, studioId: 'loc-a', hosted: false, members: true }
    await page()
    expect(buildEventReports.mock.calls[1][1].money).toBe(false)
  })

  it('does not ask for event-to-member without Contacts', async () => {
    state.access = { allowed: true, studioId: 'loc-a', hosted: false, money: false, members: false }
    await page()
    expect(buildEventReports.mock.calls[0][1].members).toBe(null)
  })

  it('takes the period and a host it may see from the address', async () => {
    const el = await page({ period: '365', show: HOST })
    expect(buildEventReports.mock.calls[0][1]).toMatchObject({ filter: HOST, period: '365' })
    expect(hrefs(el)).toContain(`/events/reports?show=${HOST}&period=30`)
    expect(hrefs(el)).toContain('/events/reports?show=studio&period=365')
  })

  it('treats a host it may not see, and an unknown period, as the defaults', async () => {
    await page({ period: 'forever', show: '5e000000-0000-4000-8000-0000000000ff' })
    expect(buildEventReports.mock.calls[0][1]).toMatchObject({ filter: 'all', period: '90' })
  })

  it('hides the studio and host filter when there is no host to pick', async () => {
    state.scope = { ...state.scope, hosts: [] }
    const el = await page()
    expect(hrefs(el).some((h) => h.includes('show='))).toBe(false)
  })

  it('says unavailable when the events could not be read or the reports threw', async () => {
    state.scope = { ok: false }
    expect(text(await page())).toContain('The reports are unavailable right now.')
    expect(buildEventReports).not.toHaveBeenCalled()
    state.scope = { ok: true, visible: [], history: [], hosts: [], organizationId: null }
    buildEventReports.mockRejectedValueOnce(new Error('boom'))
    expect(text(await page())).toContain('The reports are unavailable right now.')
  })
})
