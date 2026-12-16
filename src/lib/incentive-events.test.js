import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { isCountedEvent, quarterEvents, eventMarginValues } from './incentive-events.js'

const LOC = '00000000-0000-4000-8000-0000000000a1'
const LOC2 = '00000000-0000-4000-8000-0000000000a2'
const HOST = '00000000-0000-4000-8000-0000000000b1'
const Q = { from: '2027-01-01', to: '2027-03-31' }

const ev = (id, over = {}) => ({ id, location_id: LOC, name: `Event ${id}`, race_date: '2027-02-10', host_id: null, status: 'published', ...over })
const pay = (id, eventId, over = {}) => ({
  id, race_event_id: eventId, amount_cents: 10000, application_fee_cents: null, net_to_host_cents: null,
  refunded_amount_cents: 0, status: 'completed', currency: 'EUR', ...over,
})
const dbWith = (tables) => createFakeDb({ tables: { race_events: [], race_payments: [], stripe_disputes: [], ...tables } })

describe('isCountedEvent', () => {
  it('counts only a published event with no outside host', () => {
    expect(isCountedEvent({ host_id: null, status: 'published' })).toBe(true)
    expect(isCountedEvent({ host_id: HOST, status: 'published' })).toBe(false)
    expect(isCountedEvent({ host_id: null, status: 'draft' })).toBe(false)
  })
})

describe('quarterEvents', () => {
  it('leaves out host events, drafts, other studios and other quarters', async () => {
    const db = dbWith({
      race_events: [
        ev('e1'), ev('e2', { host_id: HOST }), ev('e3', { status: 'draft' }),
        ev('e4', { location_id: LOC2 }), ev('e5', { race_date: '2027-04-01' }), ev('e6', { race_date: '2027-03-31' }),
      ],
      race_payments: [pay('p1', 'e1'), pay('p2', 'e2')],
    })
    const out = await quarterEvents(db, LOC, Q)
    expect(out.map((e) => e.id).sort()).toEqual(['e1', 'e6'])
    expect(out.find((e) => e.id === 'e1').sales).toBe(100)
    expect(out.find((e) => e.id === 'e6').sales).toBe(0)
  })

  it('takes a refunded part and a lost dispute off sales, and ignores unsettled payments', async () => {
    const db = dbWith({
      race_events: [ev('e1')],
      race_payments: [
        pay('p1', 'e1', { amount_cents: 20000, refunded_amount_cents: 5000 }),
        pay('p2', 'e1', { amount_cents: 10000 }),
        pay('p3', 'e1', { status: 'pending' }),
      ],
      stripe_disputes: [
        { id: 'd1', source_type: 'race_registration', source_id: 'p2', amount_cents: 4000, status: 'lost' },
        { id: 'd2', source_type: 'race_registration', source_id: 'p1', amount_cents: 9000, status: 'won' },
      ],
    })
    const out = await quarterEvents(db, LOC, Q)
    expect(out).toEqual([{ id: 'e1', name: 'Event e1', race_date: '2027-02-10', sales: 210 }])
  })

  it('throws on a failed read', async () => {
    const db = { from: () => { throw new Error('boom') } }
    await expect(quarterEvents(db, LOC, Q)).rejects.toThrow()
  })
})

const KPI = { target: 50, stretch: 70 }

describe('eventMarginValues', () => {
  const e = (id, sales) => ({ id, name: id, race_date: '2027-02-10', sales })

  it('gives a studio with an event with no cost entered a null level', () => {
    const v = eventMarginValues(KPI, { [LOC]: [e('a', 100)] }, new Map(), 'per_studio_half')
    expect(v[LOC].level).toBeNull()
  })

  it('omits a studio with no events from the per-studio value', () => {
    const v = eventMarginValues(KPI, { [LOC]: [e('a', 100)], [LOC2]: [] }, new Map([['a', 40]]), 'per_studio_half')
    expect(Object.keys(v)).toEqual([LOC])
    expect(v[LOC].level).toBe('target')
    expect(v[LOC].figure).toBe(60)
  })

  it('gives an empty object when neither studio had events', () => {
    expect(eventMarginValues(KPI, { [LOC]: [], [LOC2]: [] }, new Map(), 'per_studio_half')).toEqual({})
  })

  it('combines all events for a combined scope, undefined when none', () => {
    const costs = new Map([['a', 20], ['b', 20]])
    const v = eventMarginValues(KPI, { [LOC]: [e('a', 100)], [LOC2]: [e('b', 100)] }, costs, 'combined')
    expect(v.figure).toBe(80)
    expect(eventMarginValues(KPI, { [LOC]: [], [LOC2]: [] }, costs, 'combined')).toBeUndefined()
  })
})
