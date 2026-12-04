// AUDCHECK.1 — the `check_email_audience` tool.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/audience-breakdown', () => ({
  emailAudienceBreakdown: vi.fn(),
  BREAKDOWN_MAX_CAMPAIGNS: 5,
  BREAKDOWN_DEFAULT_DAYS: '21',
}))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import checkEmailAudience from './check-email-audience.js'
import { emailAudienceBreakdown } from '@/lib/audience-breakdown'
import { InvalidAudienceFilterError } from '@/lib/audience-filter'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const NOEMAIL = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a02'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const CAMP = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1c01'
const OTHER_CAMP = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1c02'
const FILTER = { logic: 'and', filters: [{ field: 'current_member', op: 'neq', value: 'anywhere' }] }
const BREAKDOWN = {
  eligible: 4, members: { here: 0, anywhere: 0 }, bought: { days: 21, membership: 0, class_pack: 1, anything: 2 },
  stages: [{ stage: 'cold_lead', count: 4 }], sent: [],
}

function auth() {
  const loc = (id, name) => ({ id, name, timezone: 'Europe/Dublin', organization_id: 'org-1' })
  const locations = [loc(DUB, 'Dublin Studio'), loc(NOEMAIL, 'No Email')]
  const mk = (perms) => ({ role: 'manager', permissions: { mcp_access: true, ...perms } })
  return {
    token: 't', clientId: 'client-1', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'manager', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'manager', [NOEMAIL]: 'manager' },
        assignmentsByLocation: { [DUB]: mk({ email: true }), [NOEMAIL]: mk({ email: false }) },
      },
      enabledOrgIds: ['org-1'],
      mcpAccessAnywhere: true,
    },
  }
}

// campaigns at DUB: CAMP only. OTHER_CAMP belongs to another studio.
function makeDb() {
  const db = {
    from: vi.fn((table) => {
      const calls = []
      const answer = () => {
        if (table !== 'campaigns') return { data: [], error: null }
        const id = calls.find((c) => c[0] === 'eq' && c[1] === 'id')?.[2]
        const loc = calls.find((c) => c[0] === 'eq' && c[1] === 'location_id')?.[2]
        return { data: id === CAMP && loc === DUB ? { id: CAMP, location_id: DUB, audience_filter: FILTER } : null, error: null }
      }
      const b = {}
      for (const m of ['select', 'eq', 'in', 'order', 'limit']) b[m] = (...a) => { calls.push([m, ...a]); return b }
      b.maybeSingle = async () => answer()
      b.then = (res, rej) => Promise.resolve(answer()).then(res, rej)
      return b
    }),
  }
  return db
}

const run = (input, db = makeDb()) => runTool(checkEmailAudience, input, auth(), { db })

describe('check_email_audience', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    emailAudienceBreakdown.mockResolvedValue(BREAKDOWN)
  })

  it('is registered, read-only, and gated on the email permission', async () => {
    expect(TOOLS).toContain(checkEmailAudience)
    expect(checkEmailAudience.writes).toBeFalsy()
    expect(await run({ filter: FILTER, studio_id: NOEMAIL })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(emailAudienceBreakdown).not.toHaveBeenCalled()
  })

  it('returns the breakdown for an inline filter at the resolved studio', async () => {
    const out = await run({ filter: FILTER, days: '30', sent_campaign_ids: [CAMP] })
    expect(out).toMatchObject({ ok: true })
    expect(JSON.stringify(out)).toContain('"eligible":4')
    expect(emailAudienceBreakdown).toHaveBeenCalledWith(expect.anything(), {
      filter: FILTER, locationId: DUB, days: '30', sentCampaignIds: [CAMP],
    })
  })

  it('checks a campaign\'s saved audience', async () => {
    expect(await run({ campaign_id: CAMP })).toMatchObject({ ok: true })
    expect(emailAudienceBreakdown.mock.calls[0][1]).toMatchObject({ filter: FILTER, locationId: DUB })
  })

  it('needs exactly one of segment_id, filter and campaign_id', async () => {
    expect(await run({})).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(await run({ filter: FILTER, campaign_id: CAMP })).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(emailAudienceBreakdown).not.toHaveBeenCalled()
  })

  it('answers not_found for another studio\'s campaign, as the audience or as a comparison', async () => {
    expect(await run({ campaign_id: OTHER_CAMP })).toMatchObject({ ok: false, code: 'not_found' })
    expect(await run({ filter: FILTER, sent_campaign_ids: [OTHER_CAMP] })).toMatchObject({ ok: false, code: 'not_found' })
    expect(emailAudienceBreakdown).not.toHaveBeenCalled()
  })

  it('turns a filter that cannot be run into invalid_input, with its sentence', async () => {
    emailAudienceBreakdown.mockRejectedValueOnce(new InvalidAudienceFilterError('the member filter requires "here" or "anywhere"'))
    const out = await run({ filter: FILTER })
    expect(out).toMatchObject({ ok: false, code: 'invalid_input' })
    expect(JSON.stringify(out)).toContain('here')
  })

  it('refuses a window outside the listed days', async () => {
    expect(await run({ filter: FILTER, days: '5' })).toMatchObject({ ok: false })
    expect(emailAudienceBreakdown).not.toHaveBeenCalled()
  })
})
