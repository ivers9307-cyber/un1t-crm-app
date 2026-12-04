import { describe, it, expect, vi } from 'vitest'
import { computeWhatsAppReachabilitySummary } from './whatsapp.js'

// applyAudienceFilterAsync is async and resolves virtual fields; stub it to a
// pass-through so we exercise only the count assembly.
vi.mock('./audience-filter', () => ({
  // AUDONCE.1 — callers resolve the virtual fields once and pass them on.
  resolveVirtualIdSets: async () => ({ include: null, exclude: new Set(), present: false }),
  applyAudienceFilter: (q) => q,
  applyAudienceFilterAsync: async ({ query }) => ({ query }),
}))

// A fluent builder whose terminal await resolves to a configured count. Each
// db.from() returns a fresh builder; we hand back counts in call order.
function dbReturningCounts(counts) {
  let i = 0
  function makeBuilder() {
    const value = { count: counts[i++] ?? 0, error: null }
    const builder = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') return (resolve) => resolve(value)
        return () => builder
      },
    })
    return builder
  }
  return { from: () => makeBuilder() }
}

describe('computeWhatsAppReachabilitySummary', () => {
  it('returns matched, reachable, and the four exclusion reason counts', async () => {
    // Call order in the helper: matched, reachable, no_number, no_consent, opted_out, undeliverable
    const db = dbReturningCounts([10, 6, 3, 2, 1, 4])
    const out = await computeWhatsAppReachabilitySummary(db, { logic: 'and', filters: [] }, 'loc')
    expect(out).toEqual({
      matched: 10,
      reachable: 6,
      excluded: { no_number: 3, no_consent: 2, opted_out: 1, undeliverable: 4 },
    })
  })

  // A failed count used to read as 0, so a count the database refused (a
  // timeout, an over-long request) showed "0 reachable" as if nobody matched.
  it('throws when any of the six counts fails, never a silent zero', async () => {
    for (let failing = 0; failing < 6; failing += 1) {
      let i = 0
      const db = {
        from: () => {
          const value = i++ === failing ? { count: null, error: { message: 'statement timeout' } } : { count: 3, error: null }
          const builder = new Proxy({}, { get: (_, prop) => (prop === 'then' ? (resolve) => resolve(value) : () => builder) })
          return builder
        },
      }
      await expect(computeWhatsAppReachabilitySummary(db, { logic: 'and', filters: [] }, 'loc'), `count ${failing}`)
        .rejects.toThrow(/WhatsApp audience count failed: statement timeout/)
    }
  })

  it('coerces null counts to 0', async () => {
    const db = dbReturningCounts([null, null, null, null, null, null])
    const out = await computeWhatsAppReachabilitySummary(db, { logic: 'and', filters: [] }, 'loc')
    expect(out).toEqual({ matched: 0, reachable: 0, excluded: { no_number: 0, no_consent: 0, opted_out: 0, undeliverable: 0 } })
  })
})
