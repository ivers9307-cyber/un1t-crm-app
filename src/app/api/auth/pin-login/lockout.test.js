// The five-wrong-PINs lockout, judged with the real lockout and PIN helpers on
// the fake database. route.test.js mocks every gate and locks the response
// shapes; this file locks the count itself: an attempt is on the record before
// its PIN is matched, so attempts that overlap count against each other.

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

const originalSecret = process.env.STUDIO_SESSION_SECRET
beforeAll(() => { process.env.STUDIO_SESSION_SECRET = 'test-secret' })
afterAll(() => { process.env.STUDIO_SESSION_SECRET = originalSecret })

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/studio-session-mint', () => ({ mintSupabaseSession: vi.fn() }))

// The PIN match is the slow part of a request. The gate holds it open, so a
// test decides what every other request has done before the first match ends.
// The candidates are three holders with real PIN hashes (the fake database
// cannot run the candidate query's embedded filters).
const match = { reached: 0, gate: Promise.resolve(), fail: null, holders: [] }
vi.mock('@/lib/studio-pin', async (orig) => {
  const actual = await orig()
  return {
    ...actual,
    findProfileByPin: vi.fn(async ({ pin }) => {
      match.reached += 1
      await match.gate
      if (match.fail) throw match.fail
      for (const h of match.holders) {
        if (await actual.verifyPin(pin, h.pin_hash)) return { id: h.id, full_name: h.full_name }
      }
      return null
    }),
  }
})

const { createServerClient } = await import('@/lib/supabase')
const { mintSupabaseSession } = await import('@/lib/studio-session-mint')
const { hashPin } = await import('@/lib/studio-pin')
const { hashDeviceToken, STUDIO_LOCKOUT } = await import('@/lib/studio-devices')
const { POST } = await import('./route.js')

const TOKEN = 'paired-device-token-long-enough-0001'
const HOLDER_PIN = '4271'
const DEVICE_ID = '00000000-0000-4000-8000-0000000000d1'
const LOCATION_ID = '00000000-0000-4000-8000-0000000000a1'
const ORG_ID = '00000000-0000-4000-8000-0000000000b1'
const HOLDERS = ['c1', 'c2', 'c3'].map((s) => `00000000-0000-4000-8000-0000000000${s}`)

beforeAll(async () => {
  const hashes = await Promise.all([HOLDER_PIN, '1836', '6402'].map((p) => hashPin(p)))
  match.holders = HOLDERS.map((id, i) => ({ id, full_name: `Holder ${i + 1}`, pin_hash: hashes[i] }))
})

// The fake gives a bigserial id no value; number the attempt rows as Postgres does.
function seedDb({ attempts = [], errors = {} } = {}) {
  const db = createFakeDb({
    errors,
    tables: {
      locations: [{ id: LOCATION_ID, organization_id: ORG_ID, name: 'Studio One', slug: 'studio-one' }],
      studio_devices: [{
        id: DEVICE_ID, location_id: LOCATION_ID, device_kind: 'ipad', label: 'Front desk',
        device_token_hash: hashDeviceToken(TOKEN), revoked_at: null,
      }],
      location_trusted_ips: [{ id: '00000000-0000-4000-8000-0000000000e1', location_id: LOCATION_ID, ip_cidr: '203.0.113.0/24' }],
      profiles: match.holders.map((h) => ({ ...h, active: true, role: 'staff', home_screen_path: '/schedule' })),
      pin_login_attempts: attempts.map((a, i) => ({ id: i + 1, device_id: DEVICE_ID, source_ip: '203.0.113.5', ...a })),
    },
  })
  let nextId = attempts.length + 1
  const from = db.from.bind(db)
  db.from = (table) => {
    const builder = from(table)
    if (table === 'pin_login_attempts') {
      const insert = builder.insert.bind(builder)
      builder.insert = (row, options) => insert({ id: nextId++, ...row }, options)
    }
    return builder
  }
  createServerClient.mockReturnValue(db)
  return db
}

function post(body) {
  return POST(new Request('http://test/api/auth/pin-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.5', 'user-agent': 'TestAgent/1.0' },
    body: JSON.stringify({ device_token: TOKEN, ...body }),
  }))
}

const outcomes = (db) => db.tables.pin_login_attempts.map((r) => r.outcome)
const count = (db, outcome) => outcomes(db).filter((o) => o === outcome).length
const minutesAgo = (m) => new Date(Date.now() - m * 60 * 1000).toISOString()
const tick = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  match.reached = 0
  match.gate = Promise.resolve()
  match.fail = null
  mintSupabaseSession.mockReset()
  mintSupabaseSession.mockResolvedValue({ access_token: 'at-1', refresh_token: 'rt-1' })
})

describe('pin-login lockout: attempts that overlap', () => {
  it('matches no more than five PINs while earlier matches are still running', async () => {
    const db = seedDb()
    let open
    match.gate = new Promise((resolve) => { open = resolve })

    // Twenty wrong PINs and then a right one, each arriving while every match
    // before it is still held open.
    const pins = [...Array.from({ length: 20 }, (_, i) => String(9000 + i)), HOLDER_PIN]
    const pending = []
    let answered = 0
    for (const [i, pin] of pins.entries()) {
      pending.push(post({ pin, mint_session: true }).then((res) => { answered += 1; return res }))
      for (let spins = 0; spins < 200 && match.reached + answered < i + 1; spins++) await tick()
    }

    expect(match.reached).toBe(STUDIO_LOCKOUT.threshold)
    open()
    const responses = await Promise.all(pending)

    const statuses = responses.map((r) => r.status)
    expect(statuses.filter((s) => s === 403)).toHaveLength(STUDIO_LOCKOUT.threshold)
    expect(statuses.filter((s) => s === 429)).toHaveLength(pins.length - STUDIO_LOCKOUT.threshold)
    // The right PIN came after the limit was reached: no session for it.
    expect(statuses.at(-1)).toBe(429)
    expect(mintSupabaseSession).not.toHaveBeenCalled()
    // Only the matched attempts count as wrong; a refused one never extends the lock.
    expect(count(db, 'wrong_pin')).toBe(STUDIO_LOCKOUT.threshold)
    expect(count(db, 'device_locked')).toBe(pins.length - STUDIO_LOCKOUT.threshold)
  })

  it('matches no more than five PINs of a burst sent together', async () => {
    const db = seedDb()
    const pins = Array.from({ length: 20 }, (_, i) => String(9000 + i))
    const responses = await Promise.all(pins.map((pin) => post({ pin })))

    expect(match.reached).toBeLessThanOrEqual(STUDIO_LOCKOUT.threshold)
    expect(count(db, 'wrong_pin')).toBe(match.reached)
    expect(responses.filter((r) => r.status === 403)).toHaveLength(match.reached)
    expect(responses.filter((r) => r.status === 429)).toHaveLength(pins.length - match.reached)
  })
})

describe('pin-login lockout: one attempt at a time', () => {
  it('lets the right PIN in on the first try, with four wrong PINs already in the window', async () => {
    const db = seedDb({ attempts: [1, 2, 3, 4].map((m) => ({ outcome: 'wrong_pin', attempted_at: minutesAgo(m) })) })
    const res = await post({ pin: HOLDER_PIN, mint_session: true })

    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.profile.id).toBe(HOLDERS[0])
    expect(json.access_token).toBe('at-1')
    expect(outcomes(db)).toEqual(['wrong_pin', 'wrong_pin', 'wrong_pin', 'wrong_pin', 'success'])
    expect(db.tables.pin_login_attempts.at(-1).matched_profile).toBe(HOLDERS[0])
  })

  it('locks on the sixth try after five wrong PINs, and a locked try adds nothing to the window', async () => {
    const db = seedDb()
    for (let i = 0; i < STUDIO_LOCKOUT.threshold; i++) {
      const res = await post({ pin: String(9000 + i) })
      expect(res.status).toBe(403)
    }
    const locked = await post({ pin: HOLDER_PIN })

    expect(locked.status).toBe(429)
    expect((await locked.json()).retry_after).toEqual(expect.any(String))
    expect(match.reached).toBe(STUDIO_LOCKOUT.threshold)
    expect(outcomes(db)).toEqual([...Array(STUDIO_LOCKOUT.threshold).fill('wrong_pin'), 'device_locked'])
  })

  it('does not count an attempt whose match could not be run', async () => {
    const db = seedDb()
    match.fail = new Error('candidates read failed')
    const res = await post({ pin: HOLDER_PIN })

    expect(res.status).toBe(500)
    expect(outcomes(db)).toEqual([])
  })

  it('matches nothing when the attempt cannot be put on the record', async () => {
    seedDb({ errors: { pin_login_attempts: { insert: { message: 'insert refused' } } } })
    const res = await post({ pin: HOLDER_PIN })

    expect(res.status).toBe(500)
    expect(match.reached).toBe(0)
  })
})
