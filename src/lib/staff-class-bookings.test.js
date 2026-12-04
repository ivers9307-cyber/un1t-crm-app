// MCPWRITES.3 — the staff MCP tools' booking library. The platforms are
// mocked at the SHARED booking layer (bookingOpsFor) and the staff gate, the
// same seams the CRM's Book panel routes use; what is pinned here is how this
// file reads their answers: done, refused, unknown, busy, not found.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { stripComments } from '../../tests/helpers/js-code.js'

const ops = { glofox: { canMove: false, book: vi.fn(), cancel: vi.fn() }, un1t_online: { canMove: true, book: vi.fn(), cancel: vi.fn(), move: vi.fn() } }
vi.mock('@/lib/booking-ops', () => ({ bookingOpsFor: (p) => ops[p] }))
vi.mock('@/lib/glofox', () => ({
  glofoxCredentialsForLocation: vi.fn(), missingGlofoxCredentialsForLocation: vi.fn(), findLandedBooking: vi.fn(),
}))
vi.mock('@/lib/un1t-staff-booking', async (importActual) => ({
  ...(await importActual()), gateUn1tStaffBooking: vi.fn(), findUn1tStaffBooking: vi.fn(), un1tMoveTargetAvailable: vi.fn(),
}))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn() }))
vi.mock('@/lib/un1t-online-write', async (importActual) => ({ ...(await importActual()), createUn1tWriter: vi.fn() }))
vi.mock('@/lib/class-fees-quote', () => ({ lateCancelQuote: vi.fn() }))

import {
  loadBookableClass, staffBookClass, staffCancelClass, staffMoveClass, staffLateCancelNote, claimMemberBooking,
} from './staff-class-bookings.js'
import { glofoxCredentialsForLocation, missingGlofoxCredentialsForLocation, findLandedBooking } from '@/lib/glofox'
import { gateUn1tStaffBooking, findUn1tStaffBooking, un1tMoveTargetAvailable } from '@/lib/un1t-staff-booking'
import { checkRateLimit } from '@/lib/rate-limit'
import { UN1T_WRITE_CODES } from '@/lib/un1t-online-write'

const LOC = 'loc-1'
const CONTACT = 'c-1'
const USER = { id: 'u-1', locations: [{ id: LOC }] }
const NOW = Date.UTC(2031, 6, 15, 12)
const glofoxClass = { id: 'o1', name: 'HIIT', starts_at: '2031-07-16T06:30:00Z', platform: 'glofox', eventId: 'a'.repeat(24) }
const un1tClass = { id: 'o2', name: 'Strength', starts_at: '2031-07-16T06:30:00Z', platform: 'un1t_online', eventId: 'ev9' }

/** A db whose table reads answer from `tables`; records each chain. */
function makeDb(tables = {}) {
  const calls = []
  return {
    calls,
    from(table) {
      const q = { table, calls: [] }
      calls.push(q)
      const b = {}
      for (const m of ['select', 'eq', 'in', 'is', 'limit']) b[m] = (...a) => { q.calls.push([m, ...a]); return b }
      b.maybeSingle = async () => tables[table] ?? { data: null, error: null }
      return b
    },
  }
}
const homeContact = { contacts: { data: { id: CONTACT, location_id: LOC, glofox_member_id: 'm1' }, error: null } }

beforeEach(() => {
  vi.clearAllMocks()
  glofoxCredentialsForLocation.mockResolvedValue({ token: 't' })
  missingGlofoxCredentialsForLocation.mockReturnValue([])
  checkRateLimit.mockResolvedValue({ allowed: true })
  gateUn1tStaffBooking.mockResolvedValue({ ok: true, un1tUserId: 'uu1', studioName: 'Hatch' })
})

describe('what this file may never reach (read from its source)', () => {
  const file = path.resolve(import.meta.dirname, 'staff-class-bookings.js')
  const code = stripComments(fs.readFileSync(file, 'utf8'), file)
  it('names no credit grant, trial, charge, refund or purchase', () => {
    expect(code).not.toMatch(/grantTrial|grantCompCredits|grantPromoCredits|regrantTrialCredits|chargeClassFee|purchaseGlofoxMembership|refund|createCheckoutLink|publishClassBookingJob/i)
  })
  it('writes no table itself: every write is the shared booking layer\'s', () => {
    expect(code).not.toMatch(/\.(insert|update|upsert|delete)\(/)
    expect(code).not.toMatch(/from\(\s*['"`](class_bookings|class_fees\w*|un1t_write_\w+|trial_purchases)['"`]/)
  })
})

describe('loadBookableClass', () => {
  it('reads the class at this studio, not cancelled, and strips the un1t: prefix', async () => {
    const db = makeDb({ class_occurrences: { data: { id: 'o2', location_id: LOC, glofox_event_id: 'un1t:ev9', name: 'Strength', starts_at: 'x', source_platform: 'un1t_online' }, error: null } })
    expect(await loadBookableClass(db, LOC, 'o2')).toEqual({ id: 'o2', name: 'Strength', starts_at: 'x', platform: 'un1t_online', eventId: 'ev9' })
    const chain = db.calls[0].calls.map((c) => c.slice(0, 3))
    expect(chain).toContainEqual(['eq', 'location_id', LOC])
    expect(chain).toContainEqual(['is', 'cancelled_at', null])
  })
  it('a Glofox class keeps its id; a missing row is null; a failed read throws', async () => {
    const g = makeDb({ class_occurrences: { data: { id: 'o1', glofox_event_id: 'abc', name: 'HIIT', starts_at: 'x', source_platform: 'glofox' }, error: null } })
    expect(await loadBookableClass(g, LOC, 'o1')).toMatchObject({ platform: 'glofox', eventId: 'abc' })
    expect(await loadBookableClass(makeDb(), LOC, 'o1')).toBeNull()
    await expect(loadBookableClass(makeDb({ class_occurrences: { data: null, error: { message: 'down' } } }), LOC, 'o1')).rejects.toThrow(/down/)
  })
})

describe('Glofox', () => {
  const args = { locationId: LOC, contactId: CONTACT, klass: glofoxClass }

  it('books through the shared layer and counts "already booked" as done', async () => {
    ops.glofox.book.mockResolvedValue({ verdict: 'done', id: 'b1', alreadyBooked: false, raw: { status: 200 } })
    expect(await staffBookClass(makeDb(homeContact), USER, args)).toEqual({ outcome: 'done', already_booked: false, booking_id: 'b1' })
    expect(ops.glofox.book).toHaveBeenCalledWith({ creds: { token: 't' } }, { glofoxMemberId: 'm1', eventId: glofoxClass.eventId })
    ops.glofox.book.mockResolvedValue({ verdict: 'done', id: null, alreadyBooked: true, raw: { status: 200 } })
    expect(await staffBookClass(makeDb(homeContact), USER, args)).toMatchObject({ outcome: 'done', already_booked: true, booking_id: null })
  })

  it('passes Glofox\'s own refusal on (no credits) and never calls it unknown', async () => {
    ops.glofox.book.mockResolvedValue({ verdict: 'refused', code: 'YOU_HAVE_NO_CREDITS_LEFT', raw: { status: 200, body: { message_code: 'YOU_HAVE_NO_CREDITS_LEFT' } } })
    const r = await staffBookClass(makeDb(homeContact), USER, args)
    expect(r.outcome).toBe('refused')
    expect(r.message).toContain('YOU_HAVE_NO_CREDITS_LEFT')
  })

  it('a network failure or a 5xx is UNKNOWN (it may have landed), not refused', async () => {
    for (const status of [0, 500, 503]) {
      ops.glofox.book.mockResolvedValue({ verdict: 'refused', code: `status_${status}`, raw: { status } })
      const r = await staffBookClass(makeDb(homeContact), USER, args)
      expect(r.outcome, String(status)).toBe('unknown')
      expect(r.message).toMatch(/not known whether the booking went through/)
    }
  })

  it('refuses a second booking for the member inside the claim, before any platform call', async () => {
    checkRateLimit.mockResolvedValue({ allowed: false })
    const r = await staffBookClass(makeDb(homeContact), USER, args)
    expect(r).toMatchObject({ outcome: 'refused' })
    expect(r.message).toMatch(/in progress/)
    expect(ops.glofox.book).not.toHaveBeenCalled()
    expect(checkRateLimit).toHaveBeenCalledWith(expect.anything(), `mcp-class:${CONTACT}`, { max: 1, windowMs: 15_000 })
  })

  it('needs the contact homed at this studio, a Glofox link and a configured studio; a failed settings read throws', async () => {
    const elsewhere = makeDb({ contacts: { data: { id: CONTACT, location_id: 'loc-2', glofox_member_id: 'm1' }, error: null } })
    expect((await staffBookClass(elsewhere, USER, args)).outcome).toBe('not_found')
    const unlinked = makeDb({ contacts: { data: { id: CONTACT, location_id: LOC, glofox_member_id: null }, error: null } })
    expect((await staffBookClass(unlinked, USER, args)).outcome).toBe('refused')
    missingGlofoxCredentialsForLocation.mockReturnValue(['token'])
    expect((await staffBookClass(makeDb(homeContact), USER, args)).message).toMatch(/no booking platform/)
    glofoxCredentialsForLocation.mockResolvedValue({ readError: true })
    await expect(staffBookClass(makeDb(homeContact), USER, args)).rejects.toThrow()
    expect(ops.glofox.book).not.toHaveBeenCalled()
  })

  it('cancels the booking a LIVE read finds, and reports a late-cancel rule in Glofox\'s words', async () => {
    findLandedBooking.mockResolvedValue({ state: 'landed', booking: { _id: 'bk7' } })
    ops.glofox.cancel.mockResolvedValue({ verdict: 'done', id: 'bk7', raw: { status: 200 } })
    expect(await staffCancelClass(makeDb(homeContact), USER, args)).toEqual({ outcome: 'done', booking_id: 'bk7' })
    expect(findLandedBooking).toHaveBeenCalledWith({ token: 't' }, 'm1', glofoxClass.eventId)
    expect(ops.glofox.cancel).toHaveBeenCalledWith({ creds: { token: 't' } }, { glofoxMemberId: 'm1', bookingId: 'bk7' })
    ops.glofox.cancel.mockResolvedValue({ verdict: 'refused', message: 'Cancellation window has passed', raw: { status: 200, body: { success: false } } })
    const late = await staffCancelClass(makeDb(homeContact), USER, args)
    expect(late).toMatchObject({ outcome: 'refused' })
    expect(late.message).toContain('Cancellation window has passed')
  })

  it('no booking is not_found; a booking it cannot confirm is unknown and nothing is cancelled', async () => {
    findLandedBooking.mockResolvedValue({ state: 'absent', booking: null })
    expect((await staffCancelClass(makeDb(homeContact), USER, args)).outcome).toBe('not_found')
    findLandedBooking.mockResolvedValue({ state: 'unknown', booking: null })
    const r = await staffCancelClass(makeDb(homeContact), USER, args)
    expect(r.outcome).toBe('unknown')
    expect(r.message).toMatch(/Nothing was cancelled/)
    expect(ops.glofox.cancel).not.toHaveBeenCalled()
  })

  it('a move is refused without touching Glofox at all', async () => {
    const r = await staffMoveClass(makeDb(homeContact), USER, { locationId: LOC, contactId: CONTACT, from: glofoxClass, to: { ...glofoxClass, id: 'o9' } })
    expect(r.outcome).toBe('refused')
    expect(r.message).toMatch(/Cancel the one class and book the other/)
    for (const fn of [ops.glofox.book, ops.glofox.cancel, findLandedBooking]) expect(fn).not.toHaveBeenCalled()
  })
})

describe('un1t.online', () => {
  const args = { locationId: LOC, contactId: CONTACT, klass: un1tClass, nowMs: NOW }

  it('books as staff with the caller as actor, through the staff gate at this studio', async () => {
    ops.un1t_online.book.mockResolvedValue({ verdict: 'done', id: 'ub1' })
    expect(await staffBookClass(makeDb(), USER, args)).toMatchObject({ outcome: 'done', booking_id: 'ub1', already_booked: false })
    expect(gateUn1tStaffBooking).toHaveBeenCalledWith(expect.anything(), USER, { locationId: LOC, contactId: CONTACT })
    expect(ops.un1t_online.book.mock.calls[0][1]).toEqual({ locationId: LOC, contactId: CONTACT, un1tUserId: 'uu1', eventId: 'ev9', origin: 'staff', actor: { id: 'u-1' } })
  })

  it('reads the staff answer: refused in un1t.online\'s words, unknown as unknown, a spent budget as busy', async () => {
    ops.un1t_online.book.mockResolvedValue({ verdict: 'refused', code: 'no_credits', message: 'No credits left.' })
    expect(await staffBookClass(makeDb(), USER, args)).toMatchObject({ outcome: 'refused', message: 'No credits left.' })
    ops.un1t_online.book.mockResolvedValue({ verdict: 'unknown', code: 'outcome_unknown' })
    const u = await staffBookClass(makeDb(), USER, args)
    expect(u.outcome).toBe('unknown')
    expect(u.message).toMatch(/Check the class roster before trying again/)
    ops.un1t_online.book.mockResolvedValue({ verdict: 'refused', code: UN1T_WRITE_CODES.RATE_BUDGET })
    expect((await staffBookClass(makeDb(), USER, args)).outcome).toBe('busy')
  })

  it('the gate\'s refusals stop it before any write: writes off, no account, another organisation, unreadable', async () => {
    gateUn1tStaffBooking.mockResolvedValue({ ok: false, status: 400, error: 'Bookings from the CRM are switched off at Hatch.' })
    expect(await staffBookClass(makeDb(), USER, args)).toMatchObject({ outcome: 'refused', message: 'Bookings from the CRM are switched off at Hatch.' })
    gateUn1tStaffBooking.mockResolvedValue({ ok: false, status: 404, error: 'Contact not found' })
    expect((await staffBookClass(makeDb(), USER, args)).outcome).toBe('not_found')
    gateUn1tStaffBooking.mockResolvedValue({ ok: false, status: 503, error: 'x' })
    await expect(staffBookClass(makeDb(), USER, args)).rejects.toThrow()
    expect(ops.un1t_online.book).not.toHaveBeenCalled()
  })

  it('cancels the booking the mirror holds for that class and says what the fee rules will do', async () => {
    findUn1tStaffBooking.mockResolvedValue({ ok: true, booking: { un1t_id: 'ub1', event_id: 'ev9', credit_charged: true } })
    ops.un1t_online.cancel.mockResolvedValue({ verdict: 'done', id: 'ub1' })
    const r = await staffCancelClass(makeDb(), USER, args)
    expect(findUn1tStaffBooking).toHaveBeenCalledWith(expect.anything(), { locationId: LOC, un1tUserId: 'uu1', eventId: 'ev9' })
    expect(ops.un1t_online.cancel.mock.calls[0][1]).toMatchObject({ bookingId: 'ub1', origin: 'staff', actor: { id: 'u-1' } })
    expect(r.outcome).toBe('done')
    // createUn1tWriter is mocked to resolve undefined, so the quote cannot be made: said, not hidden.
    expect(r.late_cancel).toEqual({ unreadable: true })
  })

  it('no booking is not_found, an unreadable mirror throws, and neither cancels', async () => {
    findUn1tStaffBooking.mockResolvedValue({ ok: true, booking: null })
    expect((await staffCancelClass(makeDb(), USER, args)).outcome).toBe('not_found')
    findUn1tStaffBooking.mockResolvedValue({ ok: false })
    await expect(staffCancelClass(makeDb(), USER, args)).rejects.toThrow()
    expect(ops.un1t_online.cancel).not.toHaveBeenCalled()
  })

  it('moves only to a class that is scheduled and ahead, with the booking it found', async () => {
    const to = { ...un1tClass, id: 'o3', eventId: 'ev10' }
    findUn1tStaffBooking.mockResolvedValue({ ok: true, booking: { un1t_id: 'ub1', event_id: 'ev9' } })
    un1tMoveTargetAvailable.mockResolvedValue({ ok: true, found: false })
    expect((await staffMoveClass(makeDb(), USER, { locationId: LOC, contactId: CONTACT, from: un1tClass, to, nowMs: NOW })).outcome).toBe('refused')
    expect(ops.un1t_online.move).not.toHaveBeenCalled()
    un1tMoveTargetAvailable.mockResolvedValue({ ok: true, found: true })
    ops.un1t_online.move.mockResolvedValue({ verdict: 'done', id: 'ub1' })
    expect((await staffMoveClass(makeDb(), USER, { locationId: LOC, contactId: CONTACT, from: un1tClass, to, nowMs: NOW })).outcome).toBe('done')
    expect(ops.un1t_online.move.mock.calls[0][1]).toEqual({ locationId: LOC, contactId: CONTACT, un1tUserId: 'uu1', bookingId: 'ub1', eventId: 'ev10', fromEventId: 'ev9', origin: 'staff', actor: { id: 'u-1' } })
    ops.un1t_online.move.mockResolvedValue({ verdict: 'refused', code: 'move_late_other_day' })
    expect((await staffMoveClass(makeDb(), USER, { locationId: LOC, contactId: CONTACT, from: un1tClass, to, nowMs: NOW })).outcome).toBe('refused')
  })
})

describe('staffLateCancelNote and the claim', () => {
  const base = { locationId: LOC, un1tUserId: 'uu1', contactId: CONTACT, bookingId: 'ub1', eventId: 'ev9', startsAt: 'x', creditCharged: true, nowMs: NOW }
  const writerFactory = async () => ({ studioId: 's1', read: async () => ({ default_cancelation_window_hours: 12 }) })

  it('says a fee or a lost credit only when the studio\'s rules say so', async () => {
    const fee = await staffLateCancelNote({}, base, { writerFactory, quote: async (_db, a) => ({ applies: true, penalty: 'fee', amountCents: 500, windowHours: await a.readWindowHours() }) })
    expect(fee).toEqual({ applies: true, penalty: 'fee', amount_cents: 500 })
    expect(await staffLateCancelNote({}, base, { writerFactory, quote: async () => ({ applies: true, penalty: 'credit_forfeit' }) })).toEqual({ applies: true, penalty: 'credit_forfeit' })
    expect(await staffLateCancelNote({}, base, { writerFactory, quote: async () => ({ applies: false, reason: 'fees_off' }) })).toEqual({ applies: false })
  })

  it('is "could not be checked" when anything throws, never a guess', async () => {
    expect(await staffLateCancelNote({}, base, { writerFactory, quote: async () => { throw new Error('db') } })).toEqual({ unreadable: true })
    expect(await staffLateCancelNote({}, base, { writerFactory: async () => { throw new Error('off') }, quote: async () => ({ applies: false }) })).toEqual({ unreadable: true })
  })

  it('the claim is one per member per 15 seconds', async () => {
    checkRateLimit.mockResolvedValue({ allowed: false })
    expect(await claimMemberBooking({}, CONTACT)).toBe(false)
  })
})
