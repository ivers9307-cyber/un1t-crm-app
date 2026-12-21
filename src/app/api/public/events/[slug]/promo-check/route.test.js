// EVENTFORM.1 — POST /api/public/events/[slug]/promo-check, the signup form's
// "Apply" button. It previews what a code would take off a booking, with the
// register route's own pricing and judgement, and:
//   * never writes anything (a use is claimed only by the register route);
//   * answers ONE sentence for every code that does not apply;
//   * has a tight budget, keyed on the studio whose codes it reads.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fakeDb, eqOf } from '@/lib/event-waitlist.test-helpers'
import { PROMO_CHECK_REFUSAL, PROMO_CHECK_LIMIT } from '@/lib/event-entry-pricing'

let db
let race
let promo
let host
let limited = false
vi.mock('@/lib/supabase', () => ({ createServerClient: () => db }))
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal()),
  checkRateLimit: vi.fn(async () => (limited ? { allowed: false, retryAfterSec: 60, resetAt: new Date('2099-01-01T00:00:00Z') } : { allowed: true })),
}))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))
let notHuman = null
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn(async () => notHuman) }))

const { checkRateLimit } = await import('@/lib/rate-limit')
const { refuseUnlessHuman } = await import('@/lib/turnstile')
const { POST } = await import('./route.js')

const RACE = {
  id: 'e1', location_id: 'L1', kind: 'workshop', allowed_team_sizes: [1, 2, 3], active: true, status: 'published',
  member_pricing_enabled: false, member_fee_cents: null, non_member_fee_cents: 2000, members_only: false, payment_currency: 'EUR',
  host_id: null, find_team: null, pricing_tiers: null, charity_enabled: false, charity: null,
}
const PROMO = { id: 'pc1', event_id: null, discount_type: 'percent', discount_value: 25, max_redemptions: 5, redeemed_count: 2, member_only: false, expires_at: null, active: true }

function checkDb() {
  return fakeDb((q) => {
    if (q.table === 'race_events') return { data: race, error: null }
    if (q.table === 'promo_codes') return { data: promo && eqOf(q, 'code') === 'SAVE' && eqOf(q, 'location_id') === 'L1' ? { ...promo } : null, error: null }
    if (q.table === 'event_hosts') return { data: host, error: null }
    return { data: null, error: null }
  })
}
const post = (b, headers = {}) => POST(
  new Request('https://crm.test/api/public/events/mob/promo-check', { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers } }),
  { params: Promise.resolve({ slug: 'mob' }) },
)
const writes = () => db.queries.filter((q) => q.action !== 'select')

beforeEach(() => {
  vi.clearAllMocks()
  limited = false
  notHuman = null
  race = { ...RACE }
  promo = { ...PROMO }
  host = null
  db = checkDb()
})

describe('promo-check: a code that applies', () => {
  it('answers the discount and the new total for the seats asked about', async () => {
    const res = await post({ promo_code: ' save ', team_size: 2 })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      success: true,
      data: { applies: true, currency: 'EUR', entry_cents: 4000, discount_cents: 1000, total_cents: 3000, booking_fee_cents: 0, payable_cents: 3000 },
    })
  })

  it('a hosted event adds the booking fee to every seat of a paid order', async () => {
    race.host_id = 'h1'
    host = { id: 'h1', payment_provider: 'stripe_connect', platform_fee_cents: 200 }
    const json = await (await post({ promo_code: 'SAVE', team_size: 2 })).json()
    expect(json.data).toMatchObject({ entry_cents: 4000, discount_cents: 1000, total_cents: 3000, booking_fee_cents: 400, payable_cents: 3400 })
  })

  it('a code that brings the total to zero carries no booking fee', async () => {
    race.host_id = 'h1'
    host = { id: 'h1', payment_provider: 'stripe_connect', platform_fee_cents: 200 }
    promo.discount_value = 100
    const json = await (await post({ promo_code: 'SAVE', team_size: 2 })).json()
    expect(json.data).toMatchObject({ applies: true, discount_cents: 4000, total_cents: 0, booking_fee_cents: 0, payable_cents: 0 })
  })

  it('a chosen entry amount is the price it discounts', async () => {
    race.charity_enabled = true
    race.charity = { name: 'Example Charity', entry_choose_amount: true, entry_min_cents: 1000 }
    const json = await (await post({ promo_code: 'SAVE', team_size: 1, entry_amount_cents: 4000 })).json()
    expect(json.data).toMatchObject({ applies: true, entry_cents: 4000, discount_cents: 1000, total_cents: 3000 })
  })
})

describe('promo-check: one sentence for every code that does not apply', () => {
  const cases = {
    'an unknown code': () => { promo = null },
    'a code that is switched off': () => { promo.active = false },
    'an expired code': () => { promo.expires_at = '2020-01-01T00:00:00Z' },
    'a code that is used up': () => { promo.redeemed_count = 5 },
    "another event's code": () => { promo.event_id = 'another-event' },
    'a members-only code on a non-member booking': () => { promo.member_only = true },
    'a code on a free booking': () => { race.non_member_fee_cents = null },
  }
  for (const [label, arrange] of Object.entries(cases)) {
    it(label, async () => {
      arrange()
      const res = await post({ promo_code: 'SAVE', team_size: 1 })
      expect(res.status).toBe(200)
      // The whole answer: nothing in it tells one refusal from another.
      expect(await res.json()).toEqual({ success: true, data: { applies: false, message: PROMO_CHECK_REFUSAL } })
    })
  }
  it('the sentence is the agreed one', () => {
    expect(PROMO_CHECK_REFUSAL).toBe("This code can't be used for this booking")
  })
})

describe('promo-check: it never takes or counts a use', () => {
  it('writes nothing, whether the code applies or not', async () => {
    await post({ promo_code: 'SAVE', team_size: 2 })
    promo.redeemed_count = 5
    await post({ promo_code: 'SAVE', team_size: 2 })
    promo = null
    await post({ promo_code: 'NOPE', team_size: 2 })
    expect(writes()).toEqual([])
    expect(db.queries.filter((q) => q.table === 'promo_codes').every((q) => q.action === 'select')).toBe(true)
  })

  it('the route has no claim, release or write in it at all', () => {
    const src = readFileSync(path.resolve(import.meta.dirname, 'route.js'), 'utf8')
    const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
    expect(code).not.toMatch(/claimPromoRedemption|releasePromo|redeemed_count/)
    expect(code).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/)
  })

  it('prices and judges with the functions the register route uses', () => {
    const read = (rel) => readFileSync(path.resolve(import.meta.dirname, rel), 'utf8')
    for (const src of [read('route.js'), read('../register/route.js')]) {
      for (const fn of ['validateEntryRoster', 'priceEntryRoster', 'judgeEntryPromo']) expect(src).toContain(`${fn}(db,`)
    }
    // The fee is the charge's own sum.
    expect(read('route.js')).toContain('entryCharge(host,')
    expect(read('../../../../../../lib/race-payments.js')).toContain('entryCharge(host,')
  })
})

describe('promo-check: the budget', () => {
  it('is counted per client address and per studio, not per event', async () => {
    await post({ promo_code: 'SAVE', team_size: 1 })
    expect(checkRateLimit).toHaveBeenCalledTimes(1)
    expect(checkRateLimit.mock.calls[0][1]).toBe('promo-check:L1:203.0.113.9')
    expect(checkRateLimit.mock.calls[0][2]).toEqual(PROMO_CHECK_LIMIT)
    expect(PROMO_CHECK_LIMIT).toEqual({ max: 10, windowMs: 15 * 60_000 })
  })

  it('reads the address the platform saw, not one the caller wrote', async () => {
    await post({ promo_code: 'SAVE', team_size: 1 }, { 'x-vercel-forwarded-for': '198.51.100.4' })
    expect(checkRateLimit.mock.calls[0][1]).toBe('promo-check:L1:198.51.100.4')
  })

  it('an unknown event shares one bucket and answers 404', async () => {
    race = null
    const res = await post({ promo_code: 'SAVE', team_size: 1 })
    expect(checkRateLimit.mock.calls[0][1]).toBe('promo-check:unresolved:203.0.113.9')
    expect(res.status).toBe(404)
  })

  it('a spent budget is refused before the code is read', async () => {
    limited = true
    const res = await post({ promo_code: 'SAVE', team_size: 1 })
    expect(res.status).toBe(429)
    expect((await res.json()).success).toBe(false)
    expect(db.queries.some((q) => q.table === 'promo_codes')).toBe(false)
  })
})

describe('promo-check: the booking it is asked about', () => {
  it('refuses a seat count the event does not sell', async () => {
    const res = await post({ promo_code: 'SAVE', team_size: 7 })
    expect(res.status).toBe(400)
    expect(db.queries.some((q) => q.table === 'promo_codes')).toBe(false)
  })
  it('refuses a body with no code', async () => {
    expect((await post({ team_size: 1 })).status).toBe(400)
    expect((await post({ promo_code: '  ', team_size: 1 })).status).toBe(400)
  })
  it('an unpublished event is not found', async () => {
    race.status = 'draft'
    expect((await post({ promo_code: 'SAVE', team_size: 1 })).status).toBe(404)
  })
})

// Review 3 — the bot check, exactly as the register route runs it.
describe('promo-check: the bot check', () => {
  it('asks the shared helper with the request, as the register route does', async () => {
    await post({ promo_code: 'SAVE', team_size: 1 }, { 'cf-turnstile-response': 'tok' })
    expect(refuseUnlessHuman).toHaveBeenCalledTimes(1)
    const [req, form] = refuseUnlessHuman.mock.calls[0]
    expect(req.headers.get('cf-turnstile-response')).toBe('tok')
    expect(form).toBe('event-promo-check')
    const read = (rel) => readFileSync(path.resolve(import.meta.dirname, rel), 'utf8')
    expect(read('route.js')).toMatch(/await refuseUnlessHuman\(request, 'event-promo-check'\)/)
    expect(read('../register/route.js')).toMatch(/await refuseUnlessHuman\(request, 'event-register'\)/)
  })
  it('a refusal is returned as it is, before the code is read', async () => {
    const { NextResponse } = await import('next/server')
    notHuman = NextResponse.json({ success: false, error: 'bot' }, { status: 400 })
    const res = await post({ promo_code: 'SAVE', team_size: 1 })
    expect(res.status).toBe(400)
    expect(db.queries.some((q) => q.table === 'promo_codes')).toBe(false)
  })
  it('not configured (the helper answers null): the check carries on', async () => {
    const res = await post({ promo_code: 'SAVE', team_size: 1 })
    expect((await res.json()).data.applies).toBe(true)
  })
})

// Review 3 — the body is held to what the event can take, before any lookup.
describe('promo-check: an over-size body', () => {
  const lookups = () => db.queries.filter((q) => q.table !== 'race_events')
  it('refuses more emails than seats asked for', async () => {
    const res = await post({ promo_code: 'SAVE', team_size: 2, emails: ['a@example.test', 'b@example.test', 'c@example.test'] })
    expect(res.status).toBe(400)
    expect(lookups()).toEqual([])
  })
  it('refuses more emails than one seat on a find-a-team entry', async () => {
    Object.assign(race, { kind: 'race', find_team: { enabled: true } })
    const res = await post({ promo_code: 'SAVE', find_team: true, emails: ['a@example.test', 'b@example.test'] })
    expect(res.status).toBe(400)
    expect(lookups()).toEqual([])
  })
  it('refuses a seat count over the event\'s largest size even when the event lists no sizes', async () => {
    race.allowed_team_sizes = null
    const res = await post({ promo_code: 'SAVE', team_size: 51 })
    expect(res.status).toBe(400)
    expect(lookups()).toEqual([])
  })
  it('accepts exactly as many emails as seats', async () => {
    const res = await post({ promo_code: 'SAVE', team_size: 2, emails: ['a@example.test', null] })
    expect(res.status).toBe(200)
  })
})
