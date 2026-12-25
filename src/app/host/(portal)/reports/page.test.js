// EVENTREPORTS.1 — /host/reports: the host's own events, and never the
// staff-only event-to-member report.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const redirect = vi.fn((url) => { throw new Error(`REDIRECT:${url}`) })
vi.mock('next/navigation', () => ({ notFound: vi.fn(), redirect }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: () => ({}) }))

const state = { session: null, scope: null, reports: null }
vi.mock('@/lib/host-auth', () => ({ getCurrentHost: vi.fn(async () => state.session) }))
vi.mock('@/lib/event-reports-load', () => ({
  loadHostReportScope: vi.fn(async () => state.scope),
  buildEventReports: vi.fn(async () => state.reports),
}))
vi.mock('@/components/EventReportsView', () => ({ default: function EventReportsView() { return null } }))

const { default: Page } = await import('./page.js')
const { loadHostReportScope, buildEventReports } = await import('@/lib/event-reports-load')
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
  state.session = { host: { id: 'h1', name: 'Run Club' } }
  state.scope = { ok: true, visible: [], history: [], hosts: [], organizationId: null }
  state.reports = { event_count: 1 }
})

describe('/host/reports', () => {
  it('redirects to login without a session', async () => {
    state.session = null
    await expect(page()).rejects.toThrow('REDIRECT:/host/login')
    expect(loadHostReportScope).not.toHaveBeenCalled()
  })

  it('reads the signed-in host\'s own events and never asks for the member report', async () => {
    const el = await page({ show: 'another-host', members: '1' })
    expect(loadHostReportScope).toHaveBeenCalledWith(expect.anything(), 'h1')
    expect(buildEventReports).toHaveBeenCalledTimes(1)
    const opts = buildEventReports.mock.calls[0][1]
    expect(opts).toEqual({ scope: state.scope, period: '90' })
    expect('members' in opts).toBe(false)
    expect('filter' in opts).toBe(false)
    expect(view(el).props).toMatchObject({ reports: state.reports, scope: 'host' })
    expect(text(el)).toContain('1 event.')
  })

  it('takes the period from the address and links the four periods', async () => {
    const el = await page({ period: 'all' })
    expect(buildEventReports.mock.calls[0][1].period).toBe('all')
    expect(hrefs(el)).toEqual(['/host/reports?period=30', '/host/reports?period=90', '/host/reports?period=365', '/host/reports?period=all'])
  })

  it('says unavailable when the events could not be read or the reports threw', async () => {
    state.scope = { ok: false }
    expect(text(await page())).toContain('Reports are unavailable right now.')
    expect(buildEventReports).not.toHaveBeenCalled()
    state.scope = { ok: true, visible: [], history: [], hosts: [], organizationId: null }
    buildEventReports.mockRejectedValueOnce(new Error('boom'))
    expect(text(await page())).toContain('Reports are unavailable right now.')
  })
})
