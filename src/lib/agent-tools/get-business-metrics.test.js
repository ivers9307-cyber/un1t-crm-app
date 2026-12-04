// BIZBRIEF.1 — get_business_metrics through the MCP door: the gate, the
// strict schema, the refusal for a studio with no platform, and counts only.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ load: null }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }))
vi.mock('@/lib/mcp/log', () => ({ recordToolCall: vi.fn(async () => {}) }))
vi.mock('@/lib/studio-agents/business-brief/metrics', async (importOriginal) => ({
  ...(await importOriginal()),
  loadBusinessMetrics: (...args) => h.load(...args),
}))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import getBusinessMetrics, { NO_BUSINESS_PLATFORM_MESSAGE } from './get-business-metrics.js'
import { NoBusinessPlatformError } from '@/lib/studio-agents/business-brief/metrics'

const id = (n) => `0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d${String(n).padStart(4, '0')}`
const ORG = id(1)
const STUDIO = id(2)
const OTHER = id(3)
const NOW_MS = Date.UTC(2031, 6, 14, 6)

function auth(perms = { dashboard_business: true }) {
  const loc = (lid, name) => ({ id: lid, name, timezone: 'Europe/Dublin', organization_id: ORG })
  const locations = [loc(STUDIO, 'Test Studio'), loc(OTHER, 'Other Studio')]
  const mk = (over) => ({ role: 'manager', permissions: { mcp_access: true, ...over } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: id(600), full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [STUDIO]: 'manager', [OTHER]: 'manager' },
        assignmentsByLocation: { [STUDIO]: mk(perms), [OTHER]: mk({ dashboard_business: false }) },
      },
      enabledOrgIds: [ORG],
      mcpAccessAnywhere: true,
    },
  }
}
const run = (input = {}, perms) => runTool(getBusinessMetrics, input, auth(perms), { db: {}, nowMs: NOW_MS })

beforeEach(() => {
  vi.clearAllMocks()
  h.load = vi.fn(async (_db, { studio, today }) => ({ date: today, studio: { id: studio.id, name: studio.name }, members: {}, activity: {}, unknown_reads: [] }))
})

describe('get_business_metrics', () => {
  it('is in the registry, reads only, and declares nothing an agent would be refused for', () => {
    expect(TOOLS).toContain(getBusinessMetrics)
    expect(getBusinessMetrics).toMatchObject({ name: 'get_business_metrics', writes: false, readsPay: false, needsPerson: false })
    expect(getBusinessMetrics.description).toMatch(/Counts only: no names, no contact details and no money/)
    expect(getBusinessMetrics.description).not.toMatch(/—/)
  })

  it('answers for the caller\'s studio, today on its calendar', async () => {
    const res = await run()
    expect(res.ok).toBe(true)
    expect(res.data).toMatchObject({ date: '2031-07-14', studio: { id: STUDIO, name: 'Test Studio' } })
    expect(h.load.mock.calls[0][1]).toMatchObject({ studio: expect.objectContaining({ id: STUDIO }), today: '2031-07-14', zone: 'Europe/Dublin' })
  })

  it('needs the Business dashboard permission at the studio', async () => {
    expect(await run({}, { dashboard_business: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(h.load).not.toHaveBeenCalled()
    expect(await run({ studio_id: OTHER })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(h.load).not.toHaveBeenCalled()
  })

  it('refuses a date or any other input rather than ignore it', async () => {
    expect(await run({ date: '2031-07-01' })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(h.load).not.toHaveBeenCalled()
  })

  it('a studio with no membership platform is refused in plain words', async () => {
    h.load = vi.fn(async () => { throw new NoBusinessPlatformError('none') })
    expect(await run()).toMatchObject({ ok: false, code: 'invalid_input', message: NO_BUSINESS_PLATFORM_MESSAGE })
  })
})
