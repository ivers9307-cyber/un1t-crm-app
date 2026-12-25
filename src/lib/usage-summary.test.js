import { describe, it, expect } from 'vitest'
import { aggregateRollups, getOrgUsageSummary } from './usage-summary.js'

describe('aggregateRollups (SAAS4-M3)', () => {
  const rows = [
    { location_id: 'a', meter: 'anthropic_tokens', quantity: 100, cost_cents: 5, locations: { name: 'Stillorgan' } },
    { location_id: 'a', meter: 'anthropic_tokens', quantity: 50, cost_cents: 2.5, locations: { name: 'Stillorgan' } },
    { location_id: 'a', meter: 'email_send', quantity: 10, cost_cents: null, locations: { name: 'Stillorgan' } },
    { location_id: 'b', meter: 'email_send', quantity: 7, cost_cents: null, locations: { name: 'Hatch' } },
  ]

  it('sums quantities and costs per meter and per location', () => {
    const { meters, byLocation } = aggregateRollups(rows)
    expect(meters.anthropic_tokens).toEqual({ quantity: 150, cost_cents: 7.5 })
    expect(meters.email_send).toEqual({ quantity: 17, cost_cents: 0 })
    expect(byLocation.a.name).toBe('Stillorgan')
    expect(byLocation.a.meters.anthropic_tokens.quantity).toBe(150)
    expect(byLocation.b.meters.email_send.quantity).toBe(7)
  })

  it('tolerates empty/absent input', () => {
    expect(aggregateRollups([])).toEqual({ meters: {}, byLocation: {} })
    expect(aggregateRollups(null)).toEqual({ meters: {}, byLocation: {} })
  })
})

describe('getOrgUsageSummary names what it could not read', () => {
  // Every builder method returns the builder; awaiting it gives the answer.
  const fakeDb = (bad) => {
    const table = (name) => {
      const data = name === 'org_settings' ? { ai_hard_cap_cents: 5000 } : []
      const answer = bad.includes(name) ? { data: null, error: { message: 'x' } } : { data, error: null }
      const b = new Proxy({}, { get: (_, k) => (k === 'then' ? (done) => done(answer) : () => b) })
      return b
    }
    return { from: table, rpc: async (fn) => (bad.includes(fn) ? { data: null, error: { message: 'x' } } : { data: 7, error: null }) }
  }

  it('nothing failed', async () => {
    const s = await getOrgUsageSummary(fakeDb([]), 'org')
    expect(s.unread).toEqual({ caps: false, ai_spend: false, email_sends: false, rollups: false })
    expect(s.caps.ai_hard_cap_cents).toBe(5000)
  })

  it.each([
    ['org_settings', 'caps'], ['org_ai_spend_month_cents', 'ai_spend'],
    ['org_email_sends_month', 'email_sends'], ['usage_rollups_daily', 'rollups'],
  ])('%s failing marks only %s', async (source, flag) => {
    const { unread } = await getOrgUsageSummary(fakeDb([source]), 'org')
    expect(Object.keys(unread).filter((k) => unread[k])).toEqual([flag])
  })
})
