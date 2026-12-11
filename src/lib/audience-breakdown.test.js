// AUDCHECK.1 — the audience breakdown: counts of an eligible email audience.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/audience-filter', () => ({
  resolveVirtualIdSets: vi.fn(async () => ({ include: null, exclude: new Set(), present: false })),
}))
vi.mock('@/lib/audience-eligibility', () => ({ buildEligibleAudienceQuery: vi.fn() }))
vi.mock('@/lib/audience-fact-loaders', () => ({
  PURCHASE_DAYS: ['7', '14', '21', '30', '60', '90'],
  currentMemberIds: vi.fn(),
  classPackHolderIds: vi.fn(),
  buyerIds: vi.fn(),
  campaignSentIds: vi.fn(),
}))

import { emailAudienceBreakdown, BREAKDOWN_MAX_CAMPAIGNS } from './audience-breakdown'
import { resolveVirtualIdSets } from '@/lib/audience-filter'
import { buildEligibleAudienceQuery } from '@/lib/audience-eligibility'
import { currentMemberIds, classPackHolderIds, buyerIds, campaignSentIds } from '@/lib/audience-fact-loaders'

const FILTER = { logic: 'and', filters: [{ field: 'current_member', op: 'neq', value: 'anywhere' }] }
const row = (id, stage) => ({ id, studio_stage_slug: stage })

// Pages of the eligible audience, one per build of the query.
function audience(...pages) {
  const ranges = []
  let i = 0
  buildEligibleAudienceQuery.mockImplementation(async () => {
    const page = pages[i++] ?? []
    const q = { order: () => q, range: (from, to) => { ranges.push([from, to]); return Promise.resolve(page instanceof Error ? { data: null, error: { message: page.message } } : { data: page, error: null }) } }
    return { query: q }
  })
  return ranges
}

describe('emailAudienceBreakdown', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    currentMemberIds.mockImplementation(async (_db, _loc, scope) => (scope === 'here' ? ['c1'] : ['c1', 'c2', 'someone-else']))
    classPackHolderIds.mockImplementation(async (_db, _loc, scope) => (scope === 'here' ? ['c3'] : ['c3', 'c4', 'elsewhere']))
    buyerIds.mockImplementation(async (_db, _loc, kind) => ({ membership: ['c2'], class_pack: ['c3', 'not-in-audience'], anything: ['c2', 'c3', 'c4'] }[kind]))
    campaignSentIds.mockImplementation(async (_db, id) => (id === 'camp-a' ? ['c1', 'c4'] : []))
  })

  it('counts the eligible audience against each fact, people outside it never counted', async () => {
    audience([row('c1', 'cold_lead'), row('c2', 'cold_lead'), row('c3', 'dormant'), row('c4', null)])
    const out = await emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc', sentCampaignIds: ['camp-a', 'camp-b'] })
    expect(out).toEqual({
      eligible: 4,
      members: { here: 1, anywhere: 2 },
      pack_holders: { here: 1, anywhere: 2 },
      bought: { days: 21, membership: 1, class_pack: 1, anything: 3 },
      stages: [{ stage: 'cold_lead', count: 2 }, { stage: 'dormant', count: 1 }, { stage: null, count: 1 }],
      sent: [{ campaign_id: 'camp-a', count: 2 }, { campaign_id: 'camp-b', count: 0 }],
    })
  })

  // PACKHOLD.2 — the check counts pack holders as the filter does, the class
  // packs bought on the offers page included, or the two would disagree.
  it('asks for class pack holders the way the filter does, offers page packs included', async () => {
    audience([row('c1', null)])
    await emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc' })
    expect(classPackHolderIds.mock.calls).toEqual([
      ['db', 'loc', 'here', { offerPagePacks: true }],
      ['db', 'loc', 'anywhere', { offerPagePacks: true }],
    ])
  })

  it('reads the audience through the send path, with the stage at this studio, resolving the filter once', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => row(`p${i}`, 'cold_lead'))
    const ranges = audience(full, [row('last', 'dormant')])
    const out = await emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc', days: '7' })
    expect(out.eligible).toBe(1001)
    expect(out.bought.days).toBe(7)
    expect(ranges).toEqual([[0, 999], [1000, 1999]])
    expect(resolveVirtualIdSets).toHaveBeenCalledTimes(1)
    const sets = await resolveVirtualIdSets.mock.results[0].value
    for (const call of buildEligibleAudienceQuery.mock.calls) {
      expect(call[0]).toMatchObject({ channel: 'email', filter: FILTER, locationId: 'loc', columns: 'id, studio_stage_slug' })
      expect(call[0].virtualSets).toBe(sets)
    }
    expect(buyerIds).toHaveBeenCalledWith('db', 'loc', 'class_pack', '7')
  })

  it('a failed read throws: a count that could not be read is never a zero', async () => {
    audience(new Error('view down'))
    await expect(emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc' })).rejects.toThrow(/view down/)
    audience([row('c1', null)])
    buyerIds.mockRejectedValueOnce(new Error('invoices down'))
    await expect(emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc' })).rejects.toThrow(/invoices down/)
  })

  it('refuses a window or a campaign list it does not support, before reading anything', async () => {
    audience([])
    await expect(emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc', days: '5' })).rejects.toThrow(/7, 14, 21/)
    const many = Array.from({ length: BREAKDOWN_MAX_CAMPAIGNS + 1 }, (_, i) => `camp-${i}`)
    await expect(emailAudienceBreakdown('db', { filter: FILTER, locationId: 'loc', sentCampaignIds: many })).rejects.toThrow(/at most/)
    expect(buildEligibleAudienceQuery).not.toHaveBeenCalled()
  })
})
