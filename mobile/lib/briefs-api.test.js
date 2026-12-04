// MCPAGENT.4 — the phone's Briefs screens read through api() with the studio
// the call is for, a 404 is "not available" (null), and the studio a brief is
// opened at is the route's only when it is one of the person's own.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('./api', () => ({ api: vi.fn() }))

import { api } from './api'
import { listBriefs, getBrief, briefRowSubtitle, studioForBrief } from './briefs-api'

const LOC = '0a000000-0000-4000-8000-000000000001'
const OTHER = '0a000000-0000-4000-8000-000000000002'
const RUN = '00000000-0000-4000-8000-000000000301'

beforeEach(() => {
  vi.clearAllMocks()
  api.mockResolvedValue({ success: true, data: [] })
})

describe('listBriefs', () => {
  it('GET /api/briefs through api(), for the studio it is given', async () => {
    const rows = [{ id: RUN, title: 'Sales brief', local_date: '2026-12-02', plain: false, empty: false, item_count: 3, agent_name: 'Morning Agent' }]
    api.mockResolvedValue({ success: true, data: rows })
    expect(await listBriefs({ locationId: LOC })).toEqual(rows)
    expect(api).toHaveBeenCalledTimes(1)
    expect(api).toHaveBeenCalledWith('/api/briefs', { locationId: LOC })
  })

  it('an answer with no list is an empty list', async () => {
    api.mockResolvedValue({ success: true, data: null })
    expect(await listBriefs({ locationId: LOC })).toEqual([])
  })

  it('a refusal or a dropped connection throws the route\'s words', async () => {
    api.mockResolvedValue({ success: false, status: 403, error: 'Forbidden' })
    await expect(listBriefs({ locationId: LOC })).rejects.toThrow('Forbidden')
    api.mockResolvedValue({ success: false, transport: true, error: 'Network error: offline' })
    await expect(listBriefs({ locationId: LOC })).rejects.toThrow('Network error: offline')
  })
})

describe('getBrief', () => {
  it('GET /api/briefs/[id] through api(), for the studio it is given', async () => {
    const doc = { id: RUN, title: 'Sales brief', items: [] }
    api.mockResolvedValue({ success: true, data: doc })
    expect(await getBrief(RUN, { locationId: OTHER })).toEqual(doc)
    expect(api).toHaveBeenCalledWith(`/api/briefs/${RUN}`, { locationId: OTHER })
  })

  it('encodes the id, so it can never add a path or a query', async () => {
    api.mockResolvedValue({ success: false, status: 404, error: 'Not found' })
    await getBrief('../admin?x=1', { locationId: LOC })
    expect(api).toHaveBeenCalledWith('/api/briefs/..%2Fadmin%3Fx%3D1', { locationId: LOC })
  })

  it('the server\'s 404 is null: not available', async () => {
    api.mockResolvedValue({ success: false, status: 404, error: 'Not found' })
    expect(await getBrief(RUN, { locationId: LOC })).toBeNull()
  })

  it('every other failure throws, with its status', async () => {
    api.mockResolvedValue({ success: false, status: 403, error: 'Forbidden' })
    await expect(getBrief(RUN, { locationId: LOC })).rejects.toMatchObject({ message: 'Forbidden', status: 403 })
    api.mockResolvedValue({ success: false, status: 500, error: 'Internal error' })
    await expect(getBrief(RUN, { locationId: LOC })).rejects.toThrow('Internal error')
    api.mockResolvedValue({ success: false, transport: true, error: 'Network error: offline' })
    await expect(getBrief(RUN, { locationId: LOC })).rejects.toMatchObject({ transport: true })
    api.mockResolvedValue({ success: false })
    await expect(getBrief(RUN, { locationId: LOC })).rejects.toThrow('Could not load the brief')
  })

  it('a 404 page that is not the server\'s answer is a failure, never "not available"', async () => {
    api.mockResolvedValue({ success: false, transport: true, status: 404, error: 'Non-JSON response (404)' })
    await expect(getBrief(RUN, { locationId: LOC })).rejects.toThrow('Non-JSON response (404)')
  })
})

describe('briefRowSubtitle', () => {
  const row = (over = {}) => ({ local_date: '2026-12-02', plain: false, empty: false, item_count: 5, ...over })

  it('the date, then how many people', () => {
    expect(briefRowSubtitle(row({ grouped: true }))).toBe('Wednesday 2 December · 5 people')
    expect(briefRowSubtitle(row({ grouped: true, item_count: 1 }))).toBe('Wednesday 2 December · 1 person')
    // A brief that is not laid out by class counts items, not people.
    expect(briefRowSubtitle(row())).toBe('Wednesday 2 December · 5 items')
    expect(briefRowSubtitle(row({ item_count: 1 }))).toBe('Wednesday 2 December · 1 item')
    expect(briefRowSubtitle(row({ item_count: 0 }))).toBe('Wednesday 2 December · 0 items')
  })

  it('a plain brief says so; an empty one says nobody, whatever else is set', () => {
    expect(briefRowSubtitle(row({ plain: true }))).toBe('Wednesday 2 December · Plain list')
    expect(briefRowSubtitle(row({ empty: true, item_count: 0 }))).toBe('Wednesday 2 December · Nobody to flag')
    expect(briefRowSubtitle(row({ empty: true, plain: true }))).toBe('Wednesday 2 December · Nobody to flag')
  })

  it('reads a row it cannot use without failing', () => {
    expect(briefRowSubtitle({ local_date: 'x' })).toBe('x · 0 items')
    expect(briefRowSubtitle(null)).toBe(' · 0 items')
  })
})

describe('studioForBrief (Review Focus 3)', () => {
  const locations = [{ id: LOC, name: 'One' }, { id: OTHER, name: 'Two' }]
  const activeLocation = locations[0]

  it('the studio the route names, when it is one of the person\'s own', () => {
    expect(studioForBrief({ paramLocationId: OTHER, locations, activeLocation })).toBe(OTHER)
    expect(studioForBrief({ paramLocationId: LOC, locations, activeLocation })).toBe(LOC)
  })

  it('a studio that is not theirs, or no studio in the route: the active one', () => {
    expect(studioForBrief({ paramLocationId: '0a000000-0000-4000-8000-000000000009', locations, activeLocation })).toBe(LOC)
    expect(studioForBrief({ paramLocationId: undefined, locations, activeLocation })).toBe(LOC)
    expect(studioForBrief({ paramLocationId: '', locations, activeLocation })).toBe(LOC)
    expect(studioForBrief({ paramLocationId: { id: OTHER }, locations, activeLocation })).toBe(LOC)
    expect(studioForBrief({ paramLocationId: OTHER, locations: null, activeLocation })).toBe(LOC)
  })

  it('a param given twice reads its first value', () => {
    expect(studioForBrief({ paramLocationId: [OTHER, LOC], locations, activeLocation })).toBe(OTHER)
  })

  it('no active studio and nothing usable: undefined', () => {
    expect(studioForBrief({ paramLocationId: OTHER, locations: [], activeLocation: null })).toBeUndefined()
    expect(studioForBrief()).toBeUndefined()
  })
})
