import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/audience-filter', () => ({
  // AUDONCE.1 — the count resolves the virtual fields once and passes them on.
  resolveVirtualIdSets: vi.fn(async () => ({ include: null, exclude: new Set(), present: false })),
  applyAudienceFilterAsync: vi.fn(async ({ query }) => ({ query })),
  scopedAudienceSource: vi.fn(),
}))
vi.mock('@/lib/audience-eligibility', () => ({
  buildEligibleAudienceQuery: vi.fn(async () => ({
    query: { then: (resolve) => resolve({ count: 2300, error: null }) },
  })),
}))

import { emailAudienceCounts } from './email-audience-counts'
import { buildEligibleAudienceQuery } from '@/lib/audience-eligibility'
import { applyAudienceFilterAsync, resolveVirtualIdSets } from '@/lib/audience-filter'

// One count per awaited view query, in call order; a count of an Error
// object resolves as a query error.
function fakeCountDb(...counts) {
  const remaining = [...counts]
  const makeBuilder = () => new Proxy({}, {
    get(_, prop) {
      if (prop === 'then') {
        const next = remaining.shift()
        return (resolve) => resolve(
          next instanceof Error ? { count: null, error: { message: next.message } } : { count: next, error: null },
        )
      }
      return function chain() { return this }
    },
  })
  return { from: () => makeBuilder() }
}

describe('emailAudienceCounts', () => {
  // AUDONCE.1 — five counts of one filter are one set of lookups, not five.
  it('resolves the filter\'s virtual fields once and hands the same result to every count', async () => {
    resolveVirtualIdSets.mockClear(); applyAudienceFilterAsync.mockClear(); buildEligibleAudienceQuery.mockClear()
    const filter = { logic: 'and', filters: [{ field: 'current_member', op: 'neq', value: 'anywhere' }] }
    await emailAudienceCounts(fakeCountDb(10, 1, 1, 1), { filter, locationId: 'loc' })
    expect(resolveVirtualIdSets).toHaveBeenCalledTimes(1)
    expect(resolveVirtualIdSets).toHaveBeenCalledWith(expect.objectContaining({ filter, locationId: 'loc' }))
    const sets = await resolveVirtualIdSets.mock.results[0].value
    expect(applyAudienceFilterAsync).toHaveBeenCalledTimes(4)
    for (const call of applyAudienceFilterAsync.mock.calls) expect(call[0].virtualSets).toBe(sets)
    expect(buildEligibleAudienceQuery.mock.calls[0][0].virtualSets).toBe(sets)
  })

  it('returns matched, eligible and the three excluded counts', async () => {
    const filter = { logic: 'and', filters: [] }
    const out = await emailAudienceCounts(fakeCountDb(4900, 1200, 24, 300), { filter, locationId: 'loc' })
    expect(out).toEqual({
      matched: 4900,
      eligible: 2300,
      excluded: { not_opted_in: 1200, bounced_or_complained: 24, suppressed: 300 },
    })
    expect(buildEligibleAudienceQuery).toHaveBeenCalledWith(expect.objectContaining({
      channel: 'email', filter, locationId: 'loc',
      columns: 'id', selectOpts: { count: 'exact', head: true },
    }))
  })

  it('throws when a count query errors', async () => {
    const filter = { logic: 'and', filters: [] }
    await expect(
      emailAudienceCounts(fakeCountDb(4900, new Error('view boom')), { filter, locationId: 'loc' }),
    ).rejects.toThrow(/view boom/)
    buildEligibleAudienceQuery.mockResolvedValueOnce({
      query: { then: (resolve) => resolve({ count: null, error: { message: 'eligible boom' } }) },
    })
    await expect(
      emailAudienceCounts(fakeCountDb(1, 1, 1, 1), { filter, locationId: 'loc' }),
    ).rejects.toThrow(/eligible boom/)
  })
})
