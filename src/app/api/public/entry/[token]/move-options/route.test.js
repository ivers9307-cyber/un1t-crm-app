// EVENT-MOVE.6 — GET /api/public/entry/[token]/move-options: the dates and
// times the token holder may move to. Eligible options only; no capacity, no
// places left, no count of any kind, in any key or any sentence.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => ({ from: vi.fn() })) }))
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal()),
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 59, resetAt: new Date(), retryAfterSec: 1 })),
}))
vi.mock('@/lib/registration-move', async (importOriginal) => ({
  ...(await importOriginal()),
  readRegistrationForMove: vi.fn(),
  countEntryCheckins: vi.fn(),
  listMoveTargets: vi.fn(),
  moveLocationIds: vi.fn(),
}))
// TZ.9: "today" is the event studio's day at the (fake) clock, 2026-10-09 in
// Dublin as the old dublinTodayStr mock pinned (see beforeEach).

const { checkRateLimit } = await import('@/lib/rate-limit')
const { readRegistrationForMove, countEntryCheckins, listMoveTargets, moveLocationIds } = await import('@/lib/registration-move')
const { signEntryManageToken } = await import('@/lib/entry-manage-tokens')
const { GET } = await import('./route.js')

const SECRET = 'svc-key'
const R1 = 'c0000000-0000-0000-0000-000000000001'
const REG = { id: R1, status: 'confirmed', race_event_id: 'e1', race_started_at: null, race_finished_at: null,
  race: { id: 'e1', race_date: '2026-10-18', location_id: 'L1', locations: { id: 'L1', organization_id: 'O1' } } }
const TARGETS = {
  ok: true,
  entry: { id: R1, headcount: 2, label: 'The Crushers', member_count: 1, non_member_count: 1 },
  source: { event_id: 'e1' },
  targets: [{
    id: 'e2', name: 'Hatch Oct 25', race_date: '2026-10-25', location_name: 'Hatch St', capacity_mode: 'teams', price_gap_cents: 1000, currency: 'EUR',
    crosses_studio: false, location_id: 'L1',
    waves: [
      { id: 'w1', start_time: '09:00:00', label: null, capacity: 10, spots_left: 3 },
      { id: 'w2', start_time: '11:00:00', label: null, capacity: 10, spots_left: 0 },
    ],
  }],
}
const props = (token = signEntryManageToken({ registrationId: R1 }, SECRET)) => ({ params: Promise.resolve({ token }) })
const get = () => new Request('http://localhost/api/public/entry/x/move-options', { headers: { 'x-forwarded-for': '1.2.3.4' } })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-09T12:00:00Z'))
  vi.clearAllMocks()
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', SECRET)
  readRegistrationForMove.mockResolvedValue({ registration: REG, error: null })
  countEntryCheckins.mockResolvedValue({ count: 0, error: null })
  listMoveTargets.mockResolvedValue(TARGETS)
  moveLocationIds.mockResolvedValue(['L1', 'L2'])
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

describe('GET /api/public/entry/[token]/move-options', () => {
  it('a bad token is a 404 with no read', async () => {
    expect((await GET(get(), props('x.y'))).status).toBe(404)
    expect(readRegistrationForMove).not.toHaveBeenCalled()
  })
  it('lists every studio\'s eligible options for the entry, with no number about room anywhere', async () => {
    const res = await GET(get(), props())
    expect(res.status).toBe(200)
    const body = await res.json()
    // review I2: the entry's organisation, never every studio.
    expect(moveLocationIds).toHaveBeenCalledWith(expect.anything(), 'L1', { organizationId: 'O1' })
    // customer: true — dates a customer move would refuse are never offered.
    expect(listMoveTargets).toHaveBeenCalledWith(expect.anything(), { registrationId: R1, allowedLocationIds: ['L1', 'L2'], customer: true })
    expect(body.data.can_move).toBe(true)
    expect(body.data.options).toHaveLength(1)
    expect(body.data.options[0].times.map((t) => t.wave_id)).toEqual(['w1'])
    expect(body.data.options[0].price_note).toBe('€10.00 more, paid before the move')
    const text = JSON.stringify(body)
    expect(text).not.toMatch(/spot|capacity|count|left/i)
  })
  it('is rate limited on the shared entry bucket', async () => {
    await GET(get(), props())
    expect(checkRateLimit).toHaveBeenCalledWith(expect.anything(), 'entry:1.2.3.4', { max: 60, windowMs: 5 * 60_000 })
  })
  it.each([
    ['unpaid', { status: 'pending_payment' }, 0],
    ['checked in', {}, 1],
    ['past', { race: { ...REG.race, race_date: '2026-10-01' } }, 0],
  ])('%s: can_move false with a reason, and no options looked up', async (_w, over, checkins) => {
    readRegistrationForMove.mockResolvedValue({ registration: { ...REG, ...over }, error: null })
    countEntryCheckins.mockResolvedValue({ count: checkins, error: null })
    const body = await (await GET(get(), props())).json()
    expect(body.data).toEqual({ can_move: false, move_blocked_reason: expect.any(String), options: [] })
    expect(listMoveTargets).not.toHaveBeenCalled()
  })
  it('TZ.9: "past" is by the event studio\'s day, not Dublin\'s', async () => {
    // 2026-11-01T03:30Z: Dublin is Sunday 1 Nov; New York is Saturday 31 Oct 23:30.
    vi.setSystemTime(new Date('2026-11-01T03:30:00Z'))
    // ENTRYPOLICY.1: a race today is inside the default 48 h cutoff; this test
    // is about the DAY, so the event carries no cutoff.
    const on = (timezone) => ({ ...REG, race: { ...REG.race, race_date: '2026-10-31', entry_policy: { cutoff_hours: 0 }, locations: { ...REG.race.locations, timezone } } })
    readRegistrationForMove.mockResolvedValue({ registration: on('America/New_York'), error: null })
    expect((await (await GET(get(), props())).json()).data.can_move).toBe(true)
    readRegistrationForMove.mockResolvedValue({ registration: on('Europe/Dublin'), error: null })
    expect((await (await GET(get(), props())).json()).data.can_move).toBe(false)
  })
  it('a failed read is a 500, never an empty list', async () => {
    listMoveTargets.mockResolvedValue({ ok: false, error: 'load_failed' })
    expect((await GET(get(), props())).status).toBe(500)
    countEntryCheckins.mockResolvedValue({ count: null, error: { message: 'down' } })
    expect((await GET(get(), props())).status).toBe(500)
  })
})

describe('GET /api/public/entry/[token]/move-options — the organisation fence fails closed', () => {
  it('an unreadable fence is a 500 with no options looked up', async () => {
    moveLocationIds.mockResolvedValue(null)
    expect((await GET(get(), props())).status).toBe(500)
    expect(listMoveTargets).not.toHaveBeenCalled()
  })
})

// ENTRYPOLICY.1 — the policy block answers can_move false with the operator
// copy and no options, and never looks the options up.
describe('GET /api/public/entry/[token]/move-options — the entry policy', () => {
  it('inside the default cutoff on the eve of the race', async () => {
    vi.setSystemTime(new Date('2026-10-17T12:00:00Z'))
    readRegistrationForMove.mockResolvedValue({ registration: { ...REG, wave: { start_time: '11:00:00' } }, error: null })
    const body = await (await GET(get(), props())).json()
    expect(body.data.can_move).toBe(false)
    expect(body.data.move_blocked_reason).toMatch(/48 hours before the start time/)
    expect(body.data.options).toEqual([])
    expect(listMoveTargets).not.toHaveBeenCalled()
  })
})

