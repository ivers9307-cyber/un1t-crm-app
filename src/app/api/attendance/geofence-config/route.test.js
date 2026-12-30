// GEO-ATT, ONBOARD.7 — who the phone asks for location. Invented ids.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

vi.mock('@/lib/auth', async () => ({ ...(await vi.importActual('@/lib/auth')), getCurrentUser: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))

import { GET } from './route'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { DEFAULT_GATE_COPY } from '@/lib/geofence-attendance'

const GEO = { enabled: true, latitude: 53.2905, longitude: -6.1988, radius_m: 200 }
const ME = 'prof-1'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-03-10T12:00:00Z') })
  getCurrentUser.mockResolvedValue({ id: ME, role: 'staff', activeLocation: { id: 'locA' }, locations: [{ id: 'locA' }] })
})
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

const shift = (loc, over = {}) => ({ loc, day: '2027-03-12', roster: 'published', status: 'scheduled', who: ME, ...over })

async function ask({ exempt = {}, off = [], shifts = [shift('locA')], waiting = [], errors } = {}) {
  createServerClient.mockReturnValue(createFakeDb({
    tables: {
      profile_locations: ['locA', 'locB'].map((id) => ({ id: `pl-${id}`, profile_id: ME, location_id: id, geofence_exempt: exempt[id] === true })),
      locations: ['locA', 'locB'].map((id) => ({ id, settings: { geofence: { ...GEO, enabled: !off.includes(id) } } })),
      rosters: shifts.map((s, i) => ({ id: `r${i}`, status: s.roster })),
      shift_blocks: shifts.map((s, i) => ({ id: `b${i}`, location_id: s.loc, block_date: s.day, roster_id: `r${i}` })),
      shift_assignments: shifts.map((s, i) => ({ id: `a${i}`, block_id: `b${i}`, profile_id: s.who, status: s.status })),
      location_excuses: waiting.map((id, i) => ({ id: `e${i}`, profile_id: ME, location_id: id, status: 'waiting' })),
    },
    errors,
  }))
  const res = await GET(new Request('http://x/api/attendance/geofence-config'))
  return { status: res.status, body: await res.json() }
}
const ids = (rows) => rows.map((r) => r.location_id).sort()

describe('GET /api/attendance/geofence-config', () => {
  it('401 when unauthenticated', async () => {
    getCurrentUser.mockResolvedValue(null)
    expect((await ask()).status).toBe(401)
  })

  it.each(['profile_locations', 'locations', 'shift_blocks', 'location_excuses'])('a failed read of %s answers a fixed 400, never the database text', async (table) => {
    const { status, body } = await ask({ errors: { [table]: { select: { message: 'permission denied' } } } })
    expect(status).toBe(400)
    expect(body).toEqual({ success: false, error: 'Could not read your studios.' })
  })

  it('asks somebody on a published rota, at that studio alone', async () => {
    const { data } = (await ask()).body
    expect(data).toMatchObject({ required: true, gate_copy: DEFAULT_GATE_COPY, by_hand: false, excuse: null })
    expect(data.regions).toEqual([{ location_id: 'locA', latitude: 53.2905, longitude: -6.1988, radius_m: 200 }])
    expect(ids(data.all_regions)).toEqual(['locA', 'locB'])
  })

  it.each([
    ['nobody on a rota', []],
    ['a rota not published yet', [shift('locA', { roster: 'draft' })]],
    ['a shift they were taken off', [shift('locA', { status: 'cancelled' })]],
    ['a colleague’s shift', [shift('locA', { who: 'prof-2' })]],
    ['a last shift more than two weeks ago', [shift('locA', { day: '2027-02-20' })]],
  ])('does not ask for %s', async (_what, shifts) => {
    const { data } = (await ask({ shifts })).body
    expect(data).toMatchObject({ required: false, regions: [], by_hand: false })
  })

  it('a gap between two rotas does not switch the phone off', async () => {
    expect((await ask({ shifts: [shift('locA', { day: '2027-03-01' })] })).body.data.required).toBe(true)
  })

  it('does not ask at a studio that does not record arrivals', async () => {
    expect((await ask({ off: ['locA'] })).body.data).toMatchObject({ required: false, by_hand: false })
  })

  it('an excused person clocks in by hand, and Home still knows the studio', async () => {
    const { data } = (await ask({ exempt: { locA: true } })).body
    expect(data).toMatchObject({ required: false, regions: [], by_hand: true, excuse: null })
    expect(ids(data.all_regions)).toEqual(['locA', 'locB'])
  })

  it('stops asking the moment they ask to be excused, before anybody answers', async () => {
    expect((await ask({ waiting: ['locA'] })).body.data).toMatchObject({ required: false, regions: [], by_hand: true, excuse: 'waiting' })
  })

  it('excused at one studio, still asked at the other', async () => {
    const { data } = (await ask({ exempt: { locA: true }, shifts: [shift('locA'), shift('locB')] })).body
    expect(data).toMatchObject({ required: true, by_hand: true })
    expect(ids(data.regions)).toEqual(['locB'])
  })
})
