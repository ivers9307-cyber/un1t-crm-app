// MIARESULT.1: a booking or cancellation result names the class the booking
// system holds, never the class the model said it was.
//
// book_class and cancel_class_booking at the Glofox studio answered
// `{ booked: true, class_name: input.class_name, class_time: input.class_time }`:
// the model's own words handed back to it as if the system had confirmed
// them. A wrong event id booked the wrong class and the result still named the
// right one. These helpers read the class by its id, and say when the words
// the model passed positively disagree with it.
process.env.TZ = 'America/Los_Angeles' // not a zone under test

import { describe, it, expect, vi } from 'vitest'
import {
  classFromEvents, classFromBookings, readGlofoxClass, classFields,
  suppliedTimeDisagrees, parseClassLabel,
} from './class-readback'

const DUBLIN = 'Europe/Dublin'
const sec = (iso) => Math.floor(Date.parse(iso) / 1000)
const EVENT = '64aa00000000000000000001'
const OTHER = '64aa00000000000000000002'
const NOW = Date.parse('2026-06-13T10:00:00+01:00')
const SUN_0715 = '2026-06-14T07:15:00+01:00'

describe('classFromEvents: the class with this id on the timetable', () => {
  const events = [
    { _id: OTHER, name: 'LIFT45', time_start: sec('2026-06-14T06:30:00+01:00') },
    { _id: EVENT, name: 'SWEAT45', time_start: sec(SUN_0715) },
  ]
  it('finds it by id and returns its own name and start', () => {
    expect(classFromEvents(events, EVENT)).toEqual({ name: 'SWEAT45', startSec: sec(SUN_0715) })
  })
  it('reads `id` as well as `_id`', () => {
    expect(classFromEvents([{ id: EVENT, name: 'SWEAT45', time_start: sec(SUN_0715) }], EVENT)).toEqual({ name: 'SWEAT45', startSec: sec(SUN_0715) })
  })
  it('null when the id is not there, the start is unusable, or there is nothing to read', () => {
    expect(classFromEvents(events, '64aa00000000000000000009')).toBe(null)
    expect(classFromEvents([{ _id: EVENT, name: 'SWEAT45', time_start: 'soon' }], EVENT)).toBe(null)
    expect(classFromEvents(null, EVENT)).toBe(null)
    expect(classFromEvents(events, null)).toBe(null)
  })
  it('a class with no name is still the class: the name is null, never a guess', () => {
    expect(classFromEvents([{ _id: EVENT, time_start: sec(SUN_0715) }], EVENT)).toEqual({ name: null, startSec: sec(SUN_0715) })
  })
})

describe('classFromBookings: the class a member booking row names', () => {
  const rows = [
    { _id: 'b-1', event_id: OTHER, event_name: 'LIFT45', status: 'BOOKED', time_start: sec('2026-06-14T06:30:00+01:00') },
    { _id: 'b-2', model_id: EVENT, event_name: 'SWEAT45', status: 'BOOKED', time_start: sec(SUN_0715) },
    { _id: 'b-3', event_id: EVENT, model_name: 'OLD', status: 'CANCELED', time_start: sec(SUN_0715) },
  ]
  it('by booking id', () => {
    expect(classFromBookings(rows, { bookingId: 'b-1' })).toEqual({ name: 'LIFT45', startSec: sec('2026-06-14T06:30:00+01:00') })
  })
  it('by event id (model_id or event_id), skipping a cancelled row', () => {
    expect(classFromBookings(rows, { eventId: EVENT })).toEqual({ name: 'SWEAT45', startSec: sec(SUN_0715) })
  })
  it('null when nothing matches', () => {
    expect(classFromBookings(rows, { bookingId: 'b-9' })).toBe(null)
    expect(classFromBookings(rows, {})).toBe(null)
    expect(classFromBookings(undefined, { bookingId: 'b-1' })).toBe(null)
  })
})

describe('readGlofoxClass: one class from the timetable, by id', () => {
  const found = { _id: EVENT, name: 'SWEAT45', time_start: sec(SUN_0715) }

  it('reads a narrow window round the start the model relayed', async () => {
    const fetchEvents = vi.fn(async () => ({ ok: true, events: [found] }))
    const out = await readGlofoxClass(fetchEvents, { k: 1 }, { eventId: EVENT, relayedStartMs: Date.parse(SUN_0715), nowMs: NOW })
    expect(out).toEqual({ state: 'found', name: 'SWEAT45', startSec: sec(SUN_0715) })
    expect(fetchEvents).toHaveBeenCalledTimes(1)
    const window = fetchEvents.mock.calls[0][1]
    expect(window.start).toBe(sec(SUN_0715) - 3600)
    expect(window.end).toBe(sec(SUN_0715) + 3600)
  })

  it('not in that window: reads the days the timetable tool lists, so a wrong relayed time still finds the class', async () => {
    const fetchEvents = vi.fn()
      .mockResolvedValueOnce({ ok: true, events: [] })
      .mockResolvedValueOnce({ ok: true, events: [found] })
    const out = await readGlofoxClass(fetchEvents, {}, { eventId: EVENT, relayedStartMs: Date.parse('2026-06-15T07:15:00+01:00'), nowMs: NOW })
    expect(out).toEqual({ state: 'found', name: 'SWEAT45', startSec: sec(SUN_0715) })
    expect(fetchEvents).toHaveBeenCalledTimes(2)
    const wide = fetchEvents.mock.calls[1][1]
    expect(wide.start).toBe(Math.floor(NOW / 1000))
    expect(wide.end).toBe(Math.floor(NOW / 1000) + 8 * 86400)
  })

  it('no relayed start: the wide read only', async () => {
    const fetchEvents = vi.fn(async () => ({ ok: true, events: [found] }))
    const out = await readGlofoxClass(fetchEvents, {}, { eventId: EVENT, relayedStartMs: NaN, nowMs: NOW })
    expect(out.state).toBe('found')
    expect(fetchEvents).toHaveBeenCalledTimes(1)
    expect(fetchEvents.mock.calls[0][1].start).toBe(Math.floor(NOW / 1000))
  })

  it('read both and not there: not_listed', async () => {
    const fetchEvents = vi.fn(async () => ({ ok: true, events: [] }))
    expect(await readGlofoxClass(fetchEvents, {}, { eventId: EVENT, relayedStartMs: Date.parse(SUN_0715), nowMs: NOW })).toEqual({ state: 'not_listed' })
  })

  it('a read that fails or throws is unreadable, never "not there"', async () => {
    const failed = vi.fn(async () => ({ ok: false, events: [] }))
    expect(await readGlofoxClass(failed, {}, { eventId: EVENT, relayedStartMs: NaN, nowMs: NOW })).toEqual({ state: 'unreadable' })
    const threw = vi.fn(async () => { throw new Error('network') })
    expect(await readGlofoxClass(threw, {}, { eventId: EVENT, relayedStartMs: NaN, nowMs: NOW })).toEqual({ state: 'unreadable' })
    // The narrow read answered, the wide one did not: still unreadable.
    const half = vi.fn().mockResolvedValueOnce({ ok: true, events: [] }).mockResolvedValueOnce({ ok: false, events: [] })
    expect(await readGlofoxClass(half, {}, { eventId: EVENT, relayedStartMs: Date.parse(SUN_0715), nowMs: NOW })).toEqual({ state: 'unreadable' })
  })

  it('no reader at all is unreadable', async () => {
    expect(await readGlofoxClass(undefined, {}, { eventId: EVENT, relayedStartMs: NaN, nowMs: NOW })).toEqual({ state: 'unreadable' })
  })
})

describe('classFields: what a result says about the class', () => {
  const held = { name: 'SWEAT45', startSec: sec(SUN_0715) }

  it('the booking system\'s own name, label and day when the class was read', () => {
    expect(classFields(held, { suppliedName: 'sweat', suppliedTime: 'tomorrow 7.15', zone: DUBLIN, nowMs: NOW }))
      .toEqual({ class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15', day: 'tomorrow' })
  })
  it('no day for a class later in the week', () => {
    const later = { name: 'ARENA', startSec: sec('2026-06-16T06:30:00+01:00') }
    expect(classFields(later, { zone: DUBLIN, nowMs: NOW })).toEqual({ class_name: 'ARENA', class_time: 'Tue 16 Jun, 06:30' })
  })
  it('a class the system gives no name for keeps the name that was passed', () => {
    expect(classFields({ name: null, startSec: sec(SUN_0715) }, { suppliedName: 'SWEAT45', zone: DUBLIN, nowMs: NOW }).class_name).toBe('SWEAT45')
  })
  it('not read: the words that were passed, marked as not read back', () => {
    expect(classFields(null, { suppliedName: 'SWEAT45', suppliedTime: 'Sun 14 Jun, 07:15', zone: DUBLIN, nowMs: NOW }))
      .toEqual({ class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15', read_back: false })
    expect(classFields(null, { zone: DUBLIN, nowMs: NOW })).toEqual({ class_name: null, class_time: null, read_back: false })
  })
})

describe('parseClassLabel: the day, month and time in a label', () => {
  it.each([
    ['Sun 14 Jun, 07:15', { day: 14, month: 5, minutes: 435 }],
    ['sun 14 jun 07:15', { day: 14, month: 5, minutes: 435 }],
    ['14 June at 7:15', { day: 14, month: 5, minutes: 435 }],
    ['Sunday 14 Jun, 7.15', { day: 14, month: 5, minutes: 435 }],
    ['Mon 1 Dec, 18:00', { day: 1, month: 11, minutes: 1080 }],
  ])('%s', (label, want) => {
    expect(parseClassLabel(label)).toEqual(want)
  })
  it.each(['tomorrow at 7', '07:15', '14 Jun', 'the early one', '', null, undefined, 42])('%s has no full date and time: null', (label) => {
    expect(parseClassLabel(label)).toBe(null)
  })
})

describe('suppliedTimeDisagrees: do the model\'s words name another class?', () => {
  const held = { name: 'SWEAT45', startSec: sec(SUN_0715) }

  it('an exact starts_at for this class agrees', () => {
    expect(suppliedTimeDisagrees(held, { startsAt: new Date(SUN_0715).toISOString() }, DUBLIN)).toBe(false)
    expect(suppliedTimeDisagrees(held, { startsAt: SUN_0715 }, DUBLIN)).toBe(false)
  })
  it('a starts_at for another time disagrees', () => {
    expect(suppliedTimeDisagrees(held, { startsAt: '2026-06-14T06:30:00+01:00' }, DUBLIN)).toBe(true)
    expect(suppliedTimeDisagrees(held, { startsAt: '2026-06-15T07:15:00+01:00' }, DUBLIN)).toBe(true)
  })
  it('a starts_at with no offset proves nothing either way: the label decides, or nothing does', () => {
    expect(suppliedTimeDisagrees(held, { startsAt: '2026-06-14T06:30:00' }, DUBLIN)).toBe(false)
    expect(suppliedTimeDisagrees(held, { startsAt: '2026-06-14T06:30:00', classTime: 'Sun 14 Jun, 06:30' }, DUBLIN)).toBe(true)
  })
  it('the label as listed agrees, however it is spaced or cased', () => {
    expect(suppliedTimeDisagrees(held, { classTime: 'Sun 14 Jun, 07:15' }, DUBLIN)).toBe(false)
    expect(suppliedTimeDisagrees(held, { classTime: 'sun 14 jun 07:15' }, DUBLIN)).toBe(false)
    expect(suppliedTimeDisagrees(held, { classTime: '14 June at 7:15' }, DUBLIN)).toBe(false)
  })
  it('a label with another day or another time disagrees', () => {
    expect(suppliedTimeDisagrees(held, { classTime: 'Sun 14 Jun, 06:30' }, DUBLIN)).toBe(true)
    expect(suppliedTimeDisagrees(held, { classTime: 'Mon 15 Jun, 07:15' }, DUBLIN)).toBe(true)
  })
  it('words with no full date and time are not a disagreement', () => {
    expect(suppliedTimeDisagrees(held, { classTime: 'tomorrow morning' }, DUBLIN)).toBe(false)
    expect(suppliedTimeDisagrees(held, { classTime: '7:15' }, DUBLIN)).toBe(false)
    expect(suppliedTimeDisagrees(held, {}, DUBLIN)).toBe(false)
  })
  it('a starts_at that agrees outweighs a label that was mistyped', () => {
    expect(suppliedTimeDisagrees(held, { startsAt: SUN_0715, classTime: 'Sun 14 Jun, 07:51' }, DUBLIN)).toBe(false)
  })
  it('nothing read is nothing to disagree with', () => {
    expect(suppliedTimeDisagrees(null, { startsAt: '2026-06-14T06:30:00+01:00', classTime: 'Sun 14 Jun, 06:30' }, DUBLIN)).toBe(false)
  })
  it('the label is compared in the studio zone', () => {
    const ny = { name: 'LIFT45', startSec: sec('2026-07-02T01:00:00Z') } // 21:00 on 1 July in New York
    expect(suppliedTimeDisagrees(ny, { classTime: 'Wed 1 Jul, 21:00' }, 'America/New_York')).toBe(false)
    expect(suppliedTimeDisagrees(ny, { classTime: 'Thu 2 Jul, 02:00' }, 'America/New_York')).toBe(true)
  })
})
