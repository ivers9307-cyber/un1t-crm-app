// MCPAGENT.3 — the sales brief's roster, on the schema-checked fake database.
import { describe, it, expect } from 'vitest'
import { readTodaysRoster, readRecentRoster, readClassesById, readLaterBookings, isLiveBookingStatus } from './roster.js'
import { GLO, UNI, ZONE, TODAY, at, id, studioOf, occurrence, booking, makeDb } from './sales-brief.test-helpers.js'

const A = id(101)
const B = id(102)
const C = id(103)

describe('isLiveBookingStatus', () => {
  it('drops cancelled and waitlisted spellings and keeps everything else, a missing status included', () => {
    for (const s of ['CANCELLED', 'canceled', 'LATE_CANCELLED', 'WAITING', 'waitlisted', 'WAIT_LIST']) {
      expect(isLiveBookingStatus(s), s).toBe(false)
    }
    for (const s of ['BOOKED', 'booked', 'ATTENDED', 'NO_SHOW', null, undefined, '']) {
      expect(isLiveBookingStatus(s), String(s)).toBe(true)
    }
  })
})

describe('readTodaysRoster', () => {
  it("lists the studio's local day in start order, with a time label in its zone", async () => {
    const db = makeDb({
      class_occurrences: [
        occurrence(GLO, id(12), 'e2', 'Evening', 17),
        occurrence(GLO, id(11), 'e1', 'Morning', 6),
        // 23:30 UTC the day before is 00:30 on TODAY in Dublin: on the day.
        occurrence(GLO, id(13), 'e3', 'Midnight', 6, { starts_at: '2031-07-14T23:30:00.000Z' }),
        // 23:30 UTC on TODAY is tomorrow in Dublin: off the day.
        occurrence(GLO, id(14), 'e4', 'Tomorrow', 6, { starts_at: '2031-07-15T23:30:00.000Z' }),
        occurrence(GLO, id(15), 'e5', 'Cancelled', 9, { cancelled_at: at(-1) }),
        occurrence(UNI, id(16), 'un1t:x', 'Other studio', 9),
      ],
      class_bookings: [booking(GLO, 'e1', A)],
    })
    const roster = await readTodaysRoster(db, { studio: studioOf(GLO), today: TODAY, zone: ZONE })
    expect(roster.map((c) => [c.name, c.time_label])).toEqual([['Midnight', '00:30'], ['Morning', '07:00'], ['Evening', '18:00']])
    expect(roster[1]).toMatchObject({ id: id(11), event_id: 'e1', starts_at: at(0, 6), booked: 1, recorded: false, bookings: [{ contact_id: A, raw_source: null, attended: false }] })
    expect(roster[2]).toMatchObject({ booked: 0, bookings: [] })
  })

  it('drops cancelled, waitlisted and contact-less bookings from the people, and counts the contact-less place', async () => {
    const db = makeDb({
      class_occurrences: [occurrence(GLO, id(11), 'e1', 'Morning', 6)],
      class_bookings: [
        booking(GLO, 'e1', A),
        booking(GLO, 'e1', B, { status: 'CANCELLED' }),
        booking(GLO, 'e1', C, { status: 'WAITING' }),
        booking(GLO, 'e1', null),
        // The same person twice in one class is one person.
        booking(GLO, 'e1', A),
        // Another studio's booking under the same event id never joins.
        booking(UNI, 'e1', C),
      ],
    })
    const [cls] = await readTodaysRoster(db, { studio: studioOf(GLO), today: TODAY, zone: ZONE })
    expect(cls.bookings).toEqual([{ contact_id: A, raw_source: null, attended: false }])
    expect(cls.booked).toBe(3)
  })

  it("carries a un1t.online booking's own source", async () => {
    const db = makeDb({
      class_occurrences: [occurrence(UNI, id(21), 'un1t:ev1', 'Hatch', 6)],
      class_bookings: [booking(UNI, 'un1t:ev1', A, { source: 'classpass' }), booking(UNI, 'un1t:ev1', B)],
    })
    const [cls] = await readTodaysRoster(db, { studio: studioOf(UNI), today: TODAY, zone: ZONE })
    expect(cls.bookings).toEqual(expect.arrayContaining([{ contact_id: A, raw_source: 'classpass', attended: false }, { contact_id: B, raw_source: 'direct', attended: false }]))
  })

  it('reads past the 1,000-row page', async () => {
    const many = Array.from({ length: 1100 }, (_, i) => booking(GLO, 'e1', id(2000 + i)))
    const db = makeDb({ class_occurrences: [occurrence(GLO, id(11), 'e1', 'Big', 6)], class_bookings: many })
    const [cls] = await readTodaysRoster(db, { studio: studioOf(GLO), today: TODAY, zone: ZONE })
    expect(cls.bookings).toHaveLength(1100)
  })

  it('throws when the classes or the bookings cannot be read, and on a date that is not one', async () => {
    const tables = { class_occurrences: [occurrence(GLO, id(11), 'e1', 'Morning', 6)], class_bookings: [booking(GLO, 'e1', A)] }
    const args = { studio: studioOf(GLO), today: TODAY, zone: ZONE }
    await expect(readTodaysRoster(makeDb(tables, { class_occurrences: { select: { message: 'boom' } } }), args)).rejects.toThrow(/classes/)
    await expect(readTodaysRoster(makeDb(tables, { class_bookings: { select: { message: 'boom' } } }), args)).rejects.toThrow(/bookings/)
    await expect(readTodaysRoster(makeDb(tables), { ...args, today: 'soon' })).rejects.toThrow(/not a real date/)
  })
})

describe('attendance on the roster (SALESBRIEF.2)', () => {
  it('a booking carries its own attended flag, and a class is recorded once anybody in it is marked', async () => {
    const db = makeDb({
      class_occurrences: [occurrence(GLO, id(11), 'e1', 'Marked', 6), occurrence(GLO, id(12), 'e2', 'Unmarked', 9)],
      class_bookings: [
        booking(GLO, 'e1', A, { attended: true }),
        booking(GLO, 'e1', B),
        // Two rows for one person: attended on either counts.
        booking(GLO, 'e1', C), booking(GLO, 'e1', C, { attended: true }),
        booking(GLO, 'e2', A),
      ],
    })
    const [marked, unmarked] = await readTodaysRoster(db, { studio: studioOf(GLO), today: TODAY, zone: ZONE })
    expect(marked.recorded).toBe(true)
    expect(marked.bookings).toEqual([
      { contact_id: A, raw_source: null, attended: true },
      { contact_id: B, raw_source: null, attended: false },
      { contact_id: C, raw_source: null, attended: true },
    ])
    expect(unmarked.recorded).toBe(false)
  })
})

describe('readRecentRoster (SALESBRIEF.2)', () => {
  it('lists the classes of the days before today, never today, this studio only', async () => {
    const db = makeDb({
      class_occurrences: [
        occurrence(GLO, id(31), 'r1', 'Yesterday', 6, { starts_at: at(-1, 6) }),
        occurrence(GLO, id(32), 'r2', 'Two weeks ago', 6, { starts_at: at(-14, 6) }),
        occurrence(GLO, id(33), 'r3', 'Too old', 6, { starts_at: at(-15, 6) }),
        occurrence(GLO, id(34), 'r4', 'Today', 6),
        occurrence(GLO, id(35), 'r5', 'Cancelled', 6, { starts_at: at(-2, 6), cancelled_at: at(-3) }),
        occurrence(UNI, id(36), 'un1t:r6', 'Other studio', 6, { starts_at: at(-1, 6) }),
      ],
      class_bookings: [booking(GLO, 'r1', A, { starts_at: at(-1, 6), attended: true }), booking(GLO, 'r4', B)],
    })
    const recent = await readRecentRoster(db, { studio: studioOf(GLO), today: TODAY, zone: ZONE, days: 14 })
    expect(recent.map((c) => c.name)).toEqual(['Two weeks ago', 'Yesterday'])
    expect(recent[1].bookings).toEqual([{ contact_id: A, raw_source: null, attended: true }])
  })

  it('needs a whole number of days and throws on a failed read', async () => {
    const args = { studio: studioOf(GLO), today: TODAY, zone: ZONE }
    await expect(readRecentRoster(makeDb({}), { ...args, days: 0 })).rejects.toThrow(/days/)
    await expect(readRecentRoster(makeDb({}, { class_occurrences: { select: { message: 'boom' } } }), { ...args, days: 14 })).rejects.toThrow(/classes/)
  })
})

describe('readClassesById (SALESBRIEF.2)', () => {
  it('answers the named classes of this studio that have started, with their bookings', async () => {
    const db = makeDb({
      class_occurrences: [
        occurrence(GLO, id(41), 'p1', 'Started', 6, { starts_at: at(-1, 6) }),
        occurrence(GLO, id(42), 'p2', 'Not yet', 6, { starts_at: at(1, 6) }),
        occurrence(UNI, id(43), 'un1t:p3', 'Other studio', 6, { starts_at: at(-1, 6) }),
        occurrence(GLO, id(44), 'p4', 'Not asked for', 6, { starts_at: at(-1, 7) }),
      ],
      class_bookings: [booking(GLO, 'p1', A, { starts_at: at(-1, 6), attended: true }), booking(GLO, 'p1', B, { starts_at: at(-1, 6) })],
    })
    const classes = await readClassesById(db, { studio: studioOf(GLO), classIds: [id(41), id(42), id(43), id(41)], zone: ZONE, nowMs: Date.parse(at(0, 5)) })
    expect(classes.map((c) => c.id)).toEqual([id(41)])
    expect(classes[0].recorded).toBe(true)
    expect(classes[0].bookings.map((b) => [b.contact_id, b.attended])).toEqual([[A, true], [B, false]])
  })

  it('reads nothing for no ids', async () => {
    expect(await readClassesById(makeDb({}), { studio: studioOf(GLO), classIds: [], zone: ZONE, nowMs: Date.parse(at(0, 5)) })).toEqual([])
  })
})

describe('readLaterBookings', () => {
  it('finds a held place after the local day, at this studio only', async () => {
    const db = makeDb({
      class_bookings: [
        booking(GLO, 'e9', A, { starts_at: at(2) }),
        // Later today is not "later".
        booking(GLO, 'e8', B, { starts_at: at(0, 20) }),
        booking(GLO, 'e9', C, { starts_at: at(2), status: 'CANCELLED' }),
        booking(UNI, 'un1t:e9', B, { starts_at: at(2) }),
      ],
    })
    const later = await readLaterBookings(db, { studio: studioOf(GLO), contactIds: [A, B, C], today: TODAY, zone: ZONE })
    expect([...later]).toEqual([[A, 1]])
  })

  it('counts the classes, not the rows: two rows for one class are one (SALESBRIEF.2)', async () => {
    const db = makeDb({
      class_bookings: [
        booking(GLO, 'e9', A, { starts_at: at(2) }),
        booking(GLO, 'e9', A, { starts_at: at(2) }),
        booking(GLO, 'e10', A, { starts_at: at(3) }),
        booking(GLO, 'e11', A, { starts_at: at(4), status: 'WAITING' }),
        booking(GLO, 'e9', B, { starts_at: at(2) }),
      ],
    })
    const later = await readLaterBookings(db, { studio: studioOf(GLO), contactIds: [A, B, C], today: TODAY, zone: ZONE })
    expect(later.get(A)).toBe(2)
    expect(later.get(B)).toBe(1)
    expect(later.has(C)).toBe(false)
  })

  it('throws on a failed read', async () => {
    const db = makeDb({}, { class_bookings: { select: { message: 'boom' } } })
    await expect(readLaterBookings(db, { studio: studioOf(GLO), contactIds: [A], today: TODAY, zone: ZONE })).rejects.toThrow(/later class bookings/)
  })
})
