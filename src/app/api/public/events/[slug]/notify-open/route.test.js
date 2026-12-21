// OPENSOON.1 — the public "tell me when booking opens": a budget per slug and
// address, validation, the refusals (not public, past, already open, closed)
// add nothing, and the answer never says whether the address had asked before.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true })),
  getClientIp: vi.fn(() => '1.2.3.4'),
  rateLimitResponse: vi.fn(() => new Response('{}', { status: 429 })),
}))
let RACE
vi.mock('@/lib/supabase', () => ({
  createServerClient: () => ({
    from: () => {
      const b = {}
      for (const m of ['select', 'eq']) b[m] = () => b
      b.maybeSingle = async () => ({ data: RACE, error: null })
      return b
    },
  }),
}))
vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn() }))
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn(async () => null) }))
vi.mock('@/lib/event-open-notices', async (importOriginal) => ({
  ...(await importOriginal()),
  requestOpenNotice: vi.fn(async () => ({ row: { id: 'n1' }, created: true, again: false })),
}))

const { requestOpenNotice } = await import('@/lib/event-open-notices')
const { checkRateLimit } = await import('@/lib/rate-limit')
const { refuseUnlessHuman } = await import('@/lib/turnstile')
const { POST } = await import('./route.js')

const BASE = { id: 'e1', name: 'Mobility', slug: 'mob', race_date: '2026-10-18', active: true, status: 'published', location_id: 'L1',
  registration_opens_at: '2026-10-12T09:00:00Z', registration_closes_at: null,
  locations: { id: 'L1', timezone: 'Europe/Dublin' }, waves: [{ id: 'w1', capacity: 10, start_time: '10:00:00' }] }
const post = (body = { email: 'ann@example.test', name: 'Ann Example' }) => POST(
  new Request('https://crm.test/api/public/events/mob/notify-open', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  { params: Promise.resolve({ slug: 'mob' }) },
)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-09T12:00:00Z'))
  vi.clearAllMocks()
  RACE = { ...BASE }
  checkRateLimit.mockResolvedValue({ allowed: true })
  refuseUnlessHuman.mockResolvedValue(null)
  requestOpenNotice.mockResolvedValue({ row: { id: 'n1' }, created: true, again: false })
})
afterEach(() => { vi.useRealTimers() })

describe('POST /api/public/events/[slug]/notify-open', () => {
  it('budgets per slug + address, 5 per 15 minutes, read through getClientIp', async () => {
    await post()
    expect(checkRateLimit).toHaveBeenCalledWith(expect.anything(), 'notify-open:mob:1.2.3.4', { max: 5, windowMs: 15 * 60_000 })
  })

  it('a spent budget is refused before anything is read or written', async () => {
    checkRateLimit.mockResolvedValue({ allowed: false })
    expect((await post()).status).toBe(429)
    expect(requestOpenNotice).not.toHaveBeenCalled()
  })

  it('stores the ask for an event that is not open yet and answers only success', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
    expect(requestOpenNotice).toHaveBeenCalledWith(expect.anything(), { race: expect.objectContaining({ id: 'e1' }), email: 'ann@example.test' })
  })

  it('the answer is the same when the address had already asked', async () => {
    requestOpenNotice.mockResolvedValue({ row: { id: 'n1' }, created: false, again: false })
    expect(await (await post()).json()).toEqual({ success: true })
  })

  it('a name in the body is never passed on or stored', async () => {
    expect((await post({ email: 'ann@example.test', name: 'Mallory' })).status).toBe(200)
    expect(JSON.stringify(requestOpenNotice.mock.calls[0][1])).not.toContain('Mallory')
  })

  it.each([[{}], [{ email: 'not-an-address' }], [{ email: `${'x'.repeat(320)}@example.test` }]])('refuses a bad body %#', async (body) => {
    expect((await post(body)).status).toBe(400)
    expect(requestOpenNotice).not.toHaveBeenCalled()
  })

  it('takes no consent: a marketing tick in the body is never passed on', async () => {
    await post({ email: 'ann@example.test', consent: true, marketing_consent: true })
    const passed = requestOpenNotice.mock.calls[0][1]
    expect(Object.keys(passed).sort()).toEqual(['email', 'race'])
  })

  it('runs the bot check before the event is read', async () => {
    refuseUnlessHuman.mockResolvedValue(new Response('{}', { status: 400 }))
    expect((await post()).status).toBe(400)
    expect(refuseUnlessHuman).toHaveBeenCalledWith(expect.anything(), 'event-notify-open')
    expect(requestOpenNotice).not.toHaveBeenCalled()
  })

  it.each([
    ['a missing event', () => { RACE = null }, 404, 'not_found'],
    ['an event already open', () => { RACE = { ...BASE, registration_opens_at: '2026-10-01T09:00:00Z' } }, 409, 'open'],
    ['an event with no opening time (open from the start)', () => { RACE = { ...BASE, registration_opens_at: null } }, 409, 'open'],
    ['a past event', () => { RACE = { ...BASE, race_date: '2026-10-01' } }, 409, 'past'],
  ])('refuses %s and adds nothing', async (_label, arrange, status, code) => {
    arrange()
    const res = await post()
    expect(res.status).toBe(status)
    expect((await res.json()).code).toBe(code)
    expect(requestOpenNotice).not.toHaveBeenCalled()
  })

  it('a write that failed is a 500', async () => {
    requestOpenNotice.mockResolvedValue({ error: 'write_failed' })
    expect((await post()).status).toBe(500)
  })
})
