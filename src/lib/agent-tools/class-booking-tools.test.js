// MCPWRITES.3 — book_class, cancel_class_booking, move_class_booking. The
// platform work is src/lib/staff-class-bookings.js (its own test); here it is
// mocked and each tool is held to its gate, its fences and how it answers.
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', () => ({ logError: vi.fn(), logWarn: vi.fn(), logInfo: vi.fn() }))
vi.mock('@/lib/contact-studios', async (orig) => ({ ...(await orig()), studiosOfContact: vi.fn(async () => ({ ok: true, rows: [] })) }))
vi.mock('@/lib/staff-class-bookings', () => ({
  loadBookableClass: vi.fn(), staffBookClass: vi.fn(), staffCancelClass: vi.fn(), staffMoveClass: vi.fn(),
}))

import { runTool } from './registry.js'
import { TOOLS } from './index.js'
import bookClass from './book-class.js'
import cancelClassBooking from './cancel-class-booking.js'
import moveClassBooking from './move-class-booking.js'
import { loadBookableClass, staffBookClass, staffCancelClass, staffMoveClass } from '@/lib/staff-class-bookings'

const DUB = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1a01'
const ME = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1b01'
const C1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1e01'
const O1 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f01'
const O2 = '0b6d5d8e-6f0c-4a49-9a8e-2b8f0c6d1f02'
const NOW_MS = Date.UTC(2031, 6, 15, 12, 0, 0)

function auth(perms = { contacts: true }) {
  const locations = [{ id: DUB, name: 'Dublin Studio', timezone: 'Europe/Dublin', organization_id: 'org-1' }]
  return {
    token: 't', clientId: 'c', scopes: [],
    extra: {
      user: {
        id: ME, full_name: 'Pat', role: 'staff', isMaster: false, locations, activeLocation: locations[0],
        rolesByLocation: { [DUB]: 'staff' },
        assignmentsByLocation: { [DUB]: { role: 'staff', permissions: { mcp_access: true, ...perms } } },
      },
      enabledOrgIds: ['org-1'], mcpAccessAnywhere: true,
    },
  }
}
/** Only the contact reach read and the call log may touch a table. */
function makeDb(contact = { id: C1, location_id: DUB }) {
  return {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    from: vi.fn((table) => {
      if (table === 'mcp_tool_calls') return { insert: async () => ({ error: null }) }
      if (table !== 'contacts') throw new Error(`a booking tool must not query ${table} itself`)
      const b = { select: () => b, in: () => b, maybeSingle: async () => ({ data: contact, error: null }) }
      return b
    }),
  }
}
const run = (tool, input, db = makeDb(), perms) => runTool(tool, input, auth(perms), { db, nowMs: NOW_MS })
const klass = (over = {}) => ({ id: O1, name: 'HIIT', starts_at: '2031-07-16T05:30:00Z', platform: 'glofox', eventId: 'ev1', ...over })

beforeEach(() => {
  vi.clearAllMocks()
  loadBookableClass.mockImplementation(async (_db, _loc, id) => klass({ id }))
  staffBookClass.mockResolvedValue({ outcome: 'done', already_booked: false, booking_id: 'b1' })
  staffCancelClass.mockResolvedValue({ outcome: 'done', booking_id: 'b1' })
  staffMoveClass.mockResolvedValue({ outcome: 'done', booking_id: 'b1' })
})

describe('the registry', () => {
  it('lists the three booking tools once, as writes, each telling the agent to go one at a time and never retry', () => {
    for (const name of ['book_class', 'cancel_class_booking', 'move_class_booking']) {
      const found = TOOLS.filter((t) => t.name === name)
      expect(found, name).toHaveLength(1)
      expect(found[0].writes).toBe(true)
      expect(found[0].description).toMatch(/one booking change at a time/)
      expect(found[0].description).toMatch(/never retry on your own/)
      expect(found[0].description).toMatch(/confirm the member/)
    }
  })

  it('no booking tool takes a platform id, a credit, a fee or a confirm flag', () => {
    expect(Object.keys(bookClass.inputSchema.shape).sort()).toEqual(['contact_id', 'occurrence_id', 'studio_id'])
    expect(Object.keys(cancelClassBooking.inputSchema.shape).sort()).toEqual(['contact_id', 'occurrence_id', 'studio_id'])
    expect(Object.keys(moveClassBooking.inputSchema.shape).sort()).toEqual(['contact_id', 'from_occurrence_id', 'studio_id', 'to_occurrence_id'])
  })
})

describe('book_class', () => {
  it('books the class at this studio for a readable contact and shows the time on the studio\'s clock', async () => {
    const db = makeDb()
    const r = await run(bookClass, { contact_id: C1, occurrence_id: O1 }, db)
    expect(r.ok).toBe(true)
    expect(loadBookableClass).toHaveBeenCalledWith(db, DUB, O1)
    expect(staffBookClass).toHaveBeenCalledWith(db, expect.objectContaining({ id: ME }), { locationId: DUB, contactId: C1, klass: klass() })
    expect(r.data).toMatchObject({ booked: true, already_booked: false, platform: 'glofox', class: { name: 'HIIT', zone: 'Europe/Dublin' } })
    expect(r.data.class.starts).toContain('06:30')
    expect(r.data.note).toMatch(/has not been told/)
  })

  it('answers not_found for a class that is not at this studio and for a contact out of reach, booking nothing', async () => {
    loadBookableClass.mockResolvedValue(null)
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 })).toMatchObject({ ok: false, code: 'not_found' })
    loadBookableClass.mockResolvedValue(klass())
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 }, makeDb(null))).toMatchObject({ ok: false, code: 'not_found' })
    expect(staffBookClass).not.toHaveBeenCalled()
  })

  it('refuses a class that has started, and anyone without Contacts at the studio', async () => {
    loadBookableClass.mockResolvedValue(klass({ starts_at: '2031-07-15T11:00:00Z' }))
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 })).toMatchObject({ ok: false, code: 'conflict' })
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 }, makeDb(), { contacts: false })).toMatchObject({ ok: false, code: 'forbidden' })
    expect(staffBookClass).not.toHaveBeenCalled()
  })

  it('gives the platform\'s refusal as a conflict in its words, and an unknown outcome as a conflict, never a failure or a success', async () => {
    staffBookClass.mockResolvedValue({ outcome: 'refused', message: 'Glofox refused the booking: YOU_HAVE_NO_CREDITS_LEFT' })
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 })).toEqual({ ok: false, code: 'conflict', message: 'Glofox refused the booking: YOU_HAVE_NO_CREDITS_LEFT' })
    staffBookClass.mockResolvedValue({ outcome: 'unknown', message: 'It is not known whether the booking went through. Check the class roster before trying again.' })
    const u = await run(bookClass, { contact_id: C1, occurrence_id: O1 })
    expect(u).toMatchObject({ ok: false, code: 'conflict' })
    expect(u.message).toMatch(/not known/)
    staffBookClass.mockResolvedValue({ outcome: 'busy', message: 'The booking system is busy just now. Try again in a minute.' })
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 })).toMatchObject({ ok: false, code: 'conflict' })
    staffBookClass.mockRejectedValue(new Error('settings unreadable'))
    expect(await run(bookClass, { contact_id: C1, occurrence_id: O1 })).toMatchObject({ ok: false, code: 'tool_failed' })
  })
})

describe('cancel_class_booking', () => {
  it('cancels by member and class, a past class included, and says nothing about fees when none applies', async () => {
    loadBookableClass.mockResolvedValue(klass({ platform: 'un1t_online', starts_at: '2031-07-15T11:00:00Z' }))
    staffCancelClass.mockResolvedValue({ outcome: 'done', booking_id: 'ub1', late_cancel: { applies: false } })
    const r = await run(cancelClassBooking, { contact_id: C1, occurrence_id: O1 })
    expect(r.ok).toBe(true)
    expect(r.data).toMatchObject({ cancelled: true, platform: 'un1t_online' })
    expect(r.data).not.toHaveProperty('late_cancellation')
    expect(staffCancelClass.mock.calls[0][2]).toMatchObject({ locationId: DUB, contactId: C1, nowMs: NOW_MS })
  })

  it('says what the studio\'s fee rules will do after a late cancel, or that it could not be checked', async () => {
    staffCancelClass.mockResolvedValue({ outcome: 'done', late_cancel: { applies: true, penalty: 'fee', amount_cents: 750 } })
    expect((await run(cancelClassBooking, { contact_id: C1, occurrence_id: O1 })).data.late_cancellation).toMatch(/late fee of €7\.50 may be charged/)
    staffCancelClass.mockResolvedValue({ outcome: 'done', late_cancel: { applies: true, penalty: 'credit_forfeit' } })
    expect((await run(cancelClassBooking, { contact_id: C1, occurrence_id: O1 })).data.late_cancellation).toMatch(/credit used for it is not given back/)
    staffCancelClass.mockResolvedValue({ outcome: 'done', late_cancel: { unreadable: true } })
    expect((await run(cancelClassBooking, { contact_id: C1, occurrence_id: O1 })).data.late_cancellation).toMatch(/could not be checked/)
  })

  it('no booking is not_found; a platform refusal (a late-cancel rule) is a conflict in its words', async () => {
    staffCancelClass.mockResolvedValue({ outcome: 'not_found', message: 'This member has no booking for that class.' })
    expect(await run(cancelClassBooking, { contact_id: C1, occurrence_id: O1 })).toMatchObject({ ok: false, code: 'not_found' })
    staffCancelClass.mockResolvedValue({ outcome: 'refused', message: 'Glofox refused the cancellation: Cancellation window has passed' })
    expect(await run(cancelClassBooking, { contact_id: C1, occurrence_id: O1 })).toMatchObject({ ok: false, code: 'conflict', message: expect.stringContaining('window has passed') })
  })
})

describe('move_class_booking', () => {
  it('moves between two classes at this studio; the target must be ahead', async () => {
    const r = await run(moveClassBooking, { contact_id: C1, from_occurrence_id: O1, to_occurrence_id: O2 })
    expect(r).toMatchObject({ ok: true, data: { moved: true } })
    const arg = staffMoveClass.mock.calls[0][2]
    expect(arg.from.id).toBe(O1)
    expect(arg.to.id).toBe(O2)
    loadBookableClass.mockImplementation(async (_db, _loc, id) => klass({ id, starts_at: id === O2 ? '2031-07-15T11:00:00Z' : '2031-07-16T05:30:00Z' }))
    expect(await run(moveClassBooking, { contact_id: C1, from_occurrence_id: O1, to_occurrence_id: O2 })).toMatchObject({ ok: false, code: 'conflict' })
  })

  it('refuses the same class twice, and passes on the studio-without-a-move refusal', async () => {
    expect(await run(moveClassBooking, { contact_id: C1, from_occurrence_id: O1, to_occurrence_id: O1 })).toMatchObject({ ok: false, code: 'invalid_input' })
    staffMoveClass.mockResolvedValue({ outcome: 'refused', message: 'A booking cannot be moved in one step at this studio. Cancel the one class and book the other, each when the user asks for it.' })
    const r = await run(moveClassBooking, { contact_id: C1, from_occurrence_id: O1, to_occurrence_id: O2 })
    expect(r).toMatchObject({ ok: false, code: 'conflict' })
    expect(r.message).toMatch(/Cancel the one class and book the other/)
  })
})
