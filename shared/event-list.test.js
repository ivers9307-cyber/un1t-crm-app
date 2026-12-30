import { describe, it, expect } from 'vitest'
import {
  ALL, OWN, eventDayParts, eventFillPercent, eventHostOptions, eventKindOptions, eventMonth, eventPeopleText,
  eventPlacesText, eventRoomText, filterEvents, groupEventsByMonth, nextEventLabel, splitNextEvent,
} from './event-list'

const ev = (id, race_date, extra = {}) => ({ id, name: `Event ${id}`, slug: `event-${id}`, kind: 'workshop', race_date, start_time: null, is_public: true, hosted_by: null, ...extra })
const ids = (list) => list.map((e) => e.id)

describe('months', () => {
  it('names a month from the date itself, and gives a dateless page its own group', () => {
    expect(eventMonth('2027-01-09')).toEqual({ key: '2027-01', label: 'January 2027' })
    expect(eventMonth(null).label).toBe('No set date')
    expect(eventMonth('2027-13-01').key).toBe('undated')
  })
  it('keeps the order it is given, days by start time, the undated group last', () => {
    const groups = groupEventsByMonth([
      ev('page', null), ev('late', '2027-01-09', { start_time: '18:00' }), ev('early', '2027-01-09', { start_time: '09:00' }), ev('feb', '2027-02-01'),
    ])
    expect(groups.map((g) => [g.label, ids(g.events)])).toEqual([
      ['January 2027', ['early', 'late']], ['February 2027', ['feb']], ['No set date', ['page']],
    ])
  })
  it('keeps past events newest first', () => {
    expect(groupEventsByMonth([ev('b', '2026-12-20'), ev('a', '2026-12-05'), ev('n', '2026-11-28')]).map((g) => ids(g.events))).toEqual([['b', 'a'], ['n']])
  })
})

describe('splitNextEvent', () => {
  it('leads with the soonest dated event the public can see', () => {
    const list = [ev('page', null), ev('draft', '2027-01-02', { is_public: false }), ev('late', '2027-01-09', { start_time: '18:00' }), ev('early', '2027-01-09', { start_time: '09:00' })]
    const { next, rest } = splitNextEvent(list)
    expect(next.id).toBe('early')
    expect(ids(rest)).toEqual(['page', 'draft', 'late'])
  })
  it('has no next event when nothing dated is public', () => {
    const list = [ev('page', null), ev('draft', '2027-01-02', { is_public: false })]
    expect(splitNextEvent(list)).toEqual({ next: null, rest: list })
  })
})

describe('filters', () => {
  const list = [ev('a', '2027-01-01', { name: 'Rowing workshop' }), ev('b', '2027-01-02', { name: 'Winter race', kind: 'race' }), ev('c', '2027-01-03', { name: 'Strength day', kind: 'masterclass', hosted_by: 'Harbour Coaching' })]
  it('searches name, host and link, every word', () => {
    expect(ids(filterEvents(list, { query: ' rowing ' }))).toEqual(['a'])
    expect(ids(filterEvents(list, { query: 'harbour strength' }))).toEqual(['c'])
    expect(ids(filterEvents(list, { query: 'event-b' }))).toEqual(['b'])
    expect(filterEvents(list, { query: 'rowing race' })).toEqual([])
  })
  it('narrows by type and by who runs it', () => {
    expect(ids(filterEvents(list, { kind: 'race' }))).toEqual(['b'])
    expect(ids(filterEvents(list, { host: OWN }))).toEqual(['a', 'b'])
    expect(ids(filterEvents(list, { host: 'Harbour Coaching' }))).toEqual(['c'])
    expect(filterEvents(list, { kind: ALL, host: ALL })).toHaveLength(3)
  })
  it('offers only the types and hosts there are', () => {
    expect(eventKindOptions(list).map((k) => k.value)).toEqual(['race', 'workshop', 'masterclass'])
    expect(eventHostOptions(list)).toEqual(['Harbour Coaching'])
    expect(eventHostOptions([ev('x', null)])).toEqual([])
  })
})

describe('words', () => {
  it('says how far off the next event is', () => {
    expect([0, 1, 12, null].map(nextEventLabel)).toEqual(['Next, today', 'Next, tomorrow', 'Next, in 12 days', 'Next'])
  })
  it('says how full an event is, with and without a limit', () => {
    expect(eventPlacesText({ taken: 18, capacity: 24, unit: 'places' })).toBe('18 of 24 places')
    expect(eventPlacesText({ taken: 0, capacity: 1, unit: 'places' })).toBe('0 of 1 place')
    expect(eventPlacesText({ taken: 1, capacity: null, unit: 'teams' })).toBe('1 team')
    expect(eventPlacesText({ taken: 41, capacity: null, unit: 'places' })).toBe('41 signed up')
  })
  it('adds the headcount only when it says something new', () => {
    expect(eventPeopleText({ taken: 22, people: 88 })).toBe('88 people')
    expect(eventPeopleText({ taken: 22, people: 22 })).toBe('')
  })
  it('fills the bar to 100 at most and draws none without a limit', () => {
    expect(eventFillPercent({ taken: 41, capacity: 40 })).toBe(100)
    expect(eventFillPercent({ taken: 5, capacity: null })).toBe(null)
  })
  it('says what is left, or who is waiting', () => {
    expect(eventRoomText({ taken: 18, capacity: 24 })).toBe('6 left')
    expect(eventRoomText({ taken: 30, capacity: 30, waiting: 4 })).toBe('4 on the waiting list')
    expect(eventRoomText({ taken: 41, capacity: 40 })).toBe('')
  })
  it('writes a calendar day the same everywhere', () => {
    expect(eventDayParts('2027-01-09')).toEqual({ day: '9', month: 'Jan', weekday: 'Sat', long: 'Saturday 9 January' })
    expect(eventDayParts(null)).toBe(null)
  })
})
