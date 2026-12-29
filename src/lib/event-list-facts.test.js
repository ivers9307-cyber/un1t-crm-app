import { describe, it, expect, vi } from 'vitest'
import { eventSale, loadWaitingCounts, shapeEventForList } from './event-list-facts'

const NOW = Date.parse('2026-12-28T12:00:00Z')
const reg = (status = 'confirmed', extra = {}) => ({ id: Math.random(), status, team: { size: 1 }, ...extra })
const event = (extra = {}) => ({
  id: 'e1', name: 'Rowing workshop', slug: 'rowing', kind: 'workshop', race_date: '2027-01-09', start_time: '10:00:00',
  active: true, status: 'published', capacity: null, capacity_mode: 'teams', allowed_team_sizes: [1], shared: false,
  locations: { id: 'l1', timezone: 'Europe/Dublin' }, host: null, registration_opens_at: null, registration_closes_at: null,
  waves: [{ id: 'w1', capacity: 2, start_time: '10:00' }], registrations: [], ...extra,
})
const sale = (extra, opts) => eventSale(event(extra), { now: NOW, ...opts })?.label

describe('eventSale', () => {
  it('names each state', () => {
    expect(sale()).toBe('On sale')
    expect(sale({ registrations: [reg(), reg()] })).toBe('Full')
    expect(sale({ registration_opens_at: '2027-01-02T09:00:00Z' })).toBe('Opens 2 Jan')
    expect(sale({ registration_closes_at: '2026-12-27T09:00:00Z' })).toBe('Booking closed')
    expect(sale({ active: false })).toBe('Off sale')
    expect(sale({ active: false, status: 'draft' })).toBe('Draft')
    expect(sale({ active: true, status: 'draft' })).toBe('Draft')
    expect(sale({ status: 'pending_review' })).toBe('Waiting for review')
  })
  it('writes the opening day on the studio clock', () => {
    expect(sale({ registration_opens_at: '2027-01-02T03:00:00Z', locations: { timezone: 'America/New_York' } })).toBe('Opens 1 Jan')
  })
  it('is full only when every session is', () => {
    const waves = [{ id: 'w1', capacity: 1 }, { id: 'w2', capacity: 1 }]
    expect(sale({ waves, registrations: [reg('confirmed', { wave_id: 'w1' }), reg('confirmed', { wave_id: 'w1' })] })).toBe('On sale')
    expect(sale({ waves, registrations: [reg('confirmed', { wave_id: 'w1' }), reg('confirmed', { wave_id: 'w2' })] })).toBe('Full')
  })
  it('never calls an event with no limit full, and counts confirmed entries only', () => {
    expect(sale({ waves: [{ id: 'w1', capacity: null }], registrations: [reg(), reg(), reg()] })).toBe('On sale')
    expect(sale({ registrations: [reg(), reg('pending_payment')] })).toBe('On sale')
  })
  it('says nothing about an event that ran, unless it was never public', () => {
    expect(eventSale(event(), { now: NOW, isPast: true })).toBe(null)
    expect(sale({ active: false }, { isPast: true })).toBe('Off sale')
  })
})

describe('shapeEventForList', () => {
  it('counts what the limit counts', () => {
    const teams = shapeEventForList(event({ kind: 'race', allowed_team_sizes: [4], registrations: [reg('confirmed', { team: { size: 4 } })] }), { now: NOW })
    expect(teams).toMatchObject({ taken: 1, people: 4, unit: 'teams', capacity: 2, days_away: 12, signup_summary: '4 people · 1 / 2 team' })
    expect(shapeEventForList(event(), { now: NOW }).unit).toBe('places')
    expect(shapeEventForList(event({ allowed_team_sizes: [1, 2] }), { now: NOW }).unit).toBe('bookings')
    expect(shapeEventForList(event({ allowed_team_sizes: [1, 2], capacity_mode: 'people', registrations: [reg('confirmed', { team: { size: 2 } })] }), { now: NOW })).toMatchObject({ unit: 'places', taken: 2 })
  })
  it('counts days on the studio clock and gives a past or dateless event none', () => {
    const late = Date.parse('2027-01-09T02:00:00Z')
    expect(shapeEventForList(event(), { now: late }).days_away).toBe(0)
    expect(shapeEventForList(event({ locations: { timezone: 'America/New_York' } }), { now: late }).days_away).toBe(1)
    expect(shapeEventForList(event({ race_date: '2026-12-01' }), { now: NOW }).days_away).toBe(null)
    expect(shapeEventForList(event({ race_date: null }), { now: NOW }).days_away).toBe(null)
  })
  it('never hands on a registration', () => {
    const shaped = shapeEventForList(event({ registrations: [reg()] }), { now: NOW, waiting: new Map([['e1', 4]]) })
    expect(shaped.waiting).toBe(4)
    expect(shaped).not.toHaveProperty('registrations')
    expect(shaped).not.toHaveProperty('host')
  })
})

describe('loadWaitingCounts', () => {
  const dbOf = (answer) => {
    const q = { select: vi.fn(() => q), in: vi.fn(() => q), order: vi.fn(() => q), range: vi.fn(async () => answer) }
    return { q, from: vi.fn(() => q) }
  }
  it('counts live entries by event, and asks nothing for no events', async () => {
    const db = dbOf({ data: [{ race_event_id: 'a' }, { race_event_id: 'a' }, { race_event_id: 'b' }], error: null })
    expect([...await loadWaitingCounts(db, ['a', 'b'])]).toEqual([['a', 2], ['b', 1]])
    expect(db.q.in).toHaveBeenCalledWith('status', ['waiting', 'offered'])
    const none = dbOf({ data: [], error: null })
    await loadWaitingCounts(none, [])
    expect(none.from).not.toHaveBeenCalled()
  })
  it('answers nothing, not zero, when the read fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await loadWaitingCounts(dbOf({ data: null, error: { message: 'no' } }), ['a'])).size).toBe(0)
  })
})
