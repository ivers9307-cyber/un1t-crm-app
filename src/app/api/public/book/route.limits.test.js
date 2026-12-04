// The public booking form's limits (src/lib/public-booking-limits.js) and its
// switched-off check. A public booking is confirmed at once and holds its slot
// against everyone else, so one visitor gets a daily budget per booking type,
// and one email or phone holds only a few upcoming bookings of a type.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createFakeDb } from '../../../../../tests/helpers/fake-db.js'

let db
const m = vi.hoisted(() => ({ confirm: vi.fn(async () => ({ sent: ['email', 'whatsapp'] })) }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn(() => db) }))
vi.mock('@/lib/turnstile', () => ({ refuseUnlessHuman: vi.fn(async () => null) }))
vi.mock('@/lib/marketing-consent', () => ({ applyFormMarketingConsent: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/sequences', () => ({ triggerSequencesForBooking: vi.fn(), triggerSequencesForFirstBooking: vi.fn() }))
vi.mock('@/lib/booking-confirmations', () => ({ sendBookingConfirmation: m.confirm, fmtBookingTime: () => 'soon' }))
vi.mock('@/lib/contact-first-touch-source', () => ({ stampFirstTouchSource: vi.fn() }))
vi.mock('@/lib/log', () => ({ logWarn: vi.fn(), logError: vi.fn(), logInfo: vi.fn() }))

const { POST } = await import('./route.js')
const { computeAvailableSlots } = await import('@/lib/booking-slots')
const { BOOK_DAILY_PER_ADDRESS, BOOK_DAILY_PER_PERSON, BOOK_MAX_LIVE_PER_PERSON } = await import('@/lib/public-booking-limits')

const LOC = 'a0000000-0000-4000-8000-000000000001'
const ET = 'e0000000-0000-4000-8000-000000000001'
const DAY = { start: '09:00', end: '11:00' }
const DAYS = ['2026-10-15', '2026-10-16', '2026-10-17']
const TIMES = ['09:00', '09:30', '10:00', '10:30']
const SLOTS = DAYS.flatMap((d) => TIMES.map((t) => [d, t]))

let limiterDown = false
function makeDb({ eventType = {}, availability } = {}) {
  const buckets = new Map()
  return createFakeDb({
    tables: {
      locations: [{ id: LOC, timezone: 'Europe/Dublin' }],
      event_types: [{
        id: ET, name: 'Consultation', duration_minutes: 30, buffer_minutes: 0, max_advance_days: 2, custom_fields: [],
        create_in_glofox: false, location_id: LOC, active: true,
        availability: availability || { mon: DAY, tue: DAY, wed: DAY, thu: DAY, fri: DAY, sat: DAY, sun: DAY },
        ...eventType,
      }],
      bookings: [],
      blocked_times: [],
      contacts: [],
    },
    rpc: {
      // The limiter's own rule: one counter per key and window.
      rate_limit_hit: ({ p_key, p_window_start }) => {
        if (limiterDown) throw new Error('limiter store down')
        const k = `${p_key}|${p_window_start}`
        buckets.set(k, (buckets.get(k) || 0) + 1)
        return buckets.get(k)
      },
    },
  })
}

const post = (over = {}, ip = '198.51.100.7') => POST(new Request('http://localhost/api/public/book', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip },
  body: JSON.stringify({ event_type_id: ET, booking_date: DAYS[1], start_time: '09:00', customer_name: 'Test Person', customer_email: 'one@example.test', ...over }),
}))
const live = () => db.tables.bookings.filter((b) => b.status === 'confirmed')
const ipNo = (i) => `203.0.113.${i + 1}`

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-15T06:00:00Z'))
  limiterDown = false
  m.confirm.mockClear()
  db = makeDb()
})
afterEach(() => { vi.useRealTimers() })

describe('POST /api/public/book: one client address cannot hold a whole booking type', () => {
  it('stops one address at its daily budget for the booking type, however the requests are spaced', async () => {
    const statuses = []
    for (let i = 0; i < SLOTS.length; i++) {
      // Stay inside the short burst limit: five, then wait out its window.
      if (i > 0 && i % 5 === 0) vi.setSystemTime(Date.now() + 15 * 60_000)
      const [booking_date, start_time] = SLOTS[i]
      const res = await post({ booking_date, start_time, customer_email: `p${i}@example.test`, customer_phone: `+35385000${String(1000 + i)}` })
      statuses.push(res.status)
    }

    expect(statuses.filter((s) => s === 200)).toHaveLength(BOOK_DAILY_PER_ADDRESS)
    expect(statuses.slice(BOOK_DAILY_PER_ADDRESS).every((s) => s === 429)).toBe(true)
    expect(live()).toHaveLength(BOOK_DAILY_PER_ADDRESS)
    expect(m.confirm).toHaveBeenCalledTimes(BOOK_DAILY_PER_ADDRESS)
    // Slots are still there for everyone else.
    const event = db.tables.event_types[0]
    const left = await computeAvailableSlots(db, event, DAYS[2], { zone: 'Europe/Dublin' })
    expect(left.length).toBeGreaterThan(0)
  })

  it('answers the refusal in the standard shape', async () => {
    for (let i = 0; i < BOOK_DAILY_PER_ADDRESS; i++) {
      if (i > 0 && i % 5 === 0) vi.setSystemTime(Date.now() + 15 * 60_000)
      const [booking_date, start_time] = SLOTS[i]
      await post({ booking_date, start_time, customer_email: `p${i}@example.test` })
    }
    vi.setSystemTime(Date.now() + 15 * 60_000)
    const res = await post({ booking_date: DAYS[2], start_time: '10:30', customer_email: 'late@example.test' })
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(await res.json()).toMatchObject({ success: false, error: expect.any(String) })
  })
})

describe('POST /api/public/book: one email or phone holds only a few upcoming bookings', () => {
  it('refuses the next booking for an email that already holds the most allowed, from any address', async () => {
    const statuses = []
    for (let i = 0; i <= BOOK_MAX_LIVE_PER_PERSON; i++) {
      const [booking_date, start_time] = SLOTS[i]
      const email = i % 2 ? 'Same@Example.test' : 'same@example.test'
      statuses.push((await post({ booking_date, start_time, customer_email: email }, ipNo(i))).status)
    }
    expect(statuses).toEqual([...Array(BOOK_MAX_LIVE_PER_PERSON).fill(200), 409])
    expect(live()).toHaveLength(BOOK_MAX_LIVE_PER_PERSON)
    expect(m.confirm).toHaveBeenCalledTimes(BOOK_MAX_LIVE_PER_PERSON)
  })

  it('refuses the next booking for a phone that already holds the most allowed', async () => {
    const statuses = []
    for (let i = 0; i <= BOOK_MAX_LIVE_PER_PERSON; i++) {
      const [booking_date, start_time] = SLOTS[i]
      statuses.push((await post({ booking_date, start_time, customer_email: `q${i}@example.test`, customer_phone: '+353851234567' }, ipNo(i))).status)
    }
    expect(statuses).toEqual([...Array(BOOK_MAX_LIVE_PER_PERSON).fill(200), 409])
  })

  it('gives one phone a daily budget of attempts, however the number is typed', async () => {
    const spellings = ['+353851234567', '085 123 4567', '00353 85 123 4567', '353851234567', '(085) 1234567']
    const statuses = []
    for (let i = 0; i < BOOK_DAILY_PER_PERSON + 1; i++) {
      for (const b of db.tables.bookings) b.status = 'cancelled'
      const [booking_date, start_time] = SLOTS[i % SLOTS.length]
      statuses.push((await post({ booking_date, start_time, customer_email: `q${i}@example.test`, customer_phone: spellings[i % spellings.length] }, ipNo(i))).status)
    }
    expect(statuses).toEqual([...Array(BOOK_DAILY_PER_PERSON).fill(200), 429])
  })

  it('a cancelled or past booking does not count, and another booking type is its own count', async () => {
    db.tables.bookings.push(
      { id: 'b1', event_type_id: ET, location_id: LOC, booking_date: '2026-10-14', start_time: '09:00:00', end_time: '09:30:00', status: 'confirmed', customer_name: 'T', customer_email: 'one@example.test' },
      { id: 'b2', event_type_id: ET, location_id: LOC, booking_date: DAYS[2], start_time: '09:00:00', end_time: '09:30:00', status: 'cancelled', customer_name: 'T', customer_email: 'one@example.test' },
      { id: 'b3', event_type_id: 'e0000000-0000-4000-8000-000000000002', location_id: LOC, booking_date: DAYS[2], start_time: '09:30:00', end_time: '10:00:00', status: 'confirmed', customer_name: 'T', customer_email: 'one@example.test' },
      { id: 'b4', event_type_id: ET, location_id: LOC, booking_date: DAYS[2], start_time: '10:00:00', end_time: '10:30:00', status: 'confirmed', customer_name: 'T', customer_email: 'one@example.test' },
      { id: 'b5', event_type_id: ET, location_id: LOC, booking_date: DAYS[2], start_time: '10:30:00', end_time: '11:00:00', status: 'confirmed', customer_name: 'T', customer_email: 'one@example.test' },
    )
    // Two live ones of this type: the third is allowed, the fourth is not.
    expect((await post({ booking_date: DAYS[1], start_time: '09:00' })).status).toBe(200)
    expect((await post({ booking_date: DAYS[1], start_time: '09:30' })).status).toBe(409)
  })

  it('gives one email a daily budget of attempts per booking type', async () => {
    const statuses = []
    for (let i = 0; i < BOOK_DAILY_PER_PERSON + 1; i++) {
      // Staff cancel each one, so the held count never stops it.
      for (const b of db.tables.bookings) b.status = 'cancelled'
      const [booking_date, start_time] = SLOTS[i % SLOTS.length]
      statuses.push((await post({ booking_date, start_time }, ipNo(i))).status)
    }
    expect(statuses).toEqual([...Array(BOOK_DAILY_PER_PERSON).fill(200), 429])
  })
})

describe('POST /api/public/book: a limit keyed on a typed email or phone', () => {
  // The email and phone are whatever the caller typed, so their allowance must
  // not be something one client address can use up for the person it names.
  it('one address spending its whole day on one email and phone leaves that person able to book', async () => {
    for (let i = 0; i < BOOK_DAILY_PER_ADDRESS + 3; i++) {
      // Stay inside the short burst limit: five, then wait out its window.
      if (i > 0 && i % 5 === 0) vi.setSystemTime(Date.now() + 15 * 60_000)
      for (const b of db.tables.bookings) b.status = 'cancelled'
      const [booking_date, start_time] = SLOTS[i % SLOTS.length]
      await post({ booking_date, start_time, customer_phone: '+353851234567' })
    }
    for (const b of db.tables.bookings) b.status = 'cancelled'
    expect((await post({ customer_phone: '+353851234567' }, '203.0.113.200')).status).toBe(200)
  })

  it('keeps the allowance of a person well above the budget of one address', () => {
    expect(BOOK_DAILY_PER_PERSON).toBeGreaterThanOrEqual(BOOK_DAILY_PER_ADDRESS * 3)
  })
})

describe('POST /api/public/book: the limits never stop a booking when they cannot be read', () => {
  it('a limiter that is down lets the booking through', async () => {
    limiterDown = true
    expect((await post()).status).toBe(200)
    expect(live()).toHaveLength(1)
  })

  it('an unreadable held-bookings count lets the booking through', async () => {
    const tables = db.tables
    db = createFakeDb({
      tables,
      rpc: { rate_limit_hit: () => 1 },
      errors: { bookings: { select: ({ filters }) => (filters.some((f) => f.column === 'customer_email' || f.column === 'customer_phone') ? { message: 'down' } : null) } },
    })
    expect((await post()).status).toBe(200)
    expect(live()).toHaveLength(1)
  })
})

describe('POST /api/public/book: a booking type that is switched off', () => {
  it('is answered as an unknown booking type and nothing is inserted', async () => {
    db = makeDb({ eventType: { active: false } })
    const res = await post()
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ success: false, error: 'Event type not found' })
    expect(db.tables.bookings).toHaveLength(0)
    expect(m.confirm).not.toHaveBeenCalled()
  })

  it('a live booking type still books', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(live()).toHaveLength(1)
  })
})
