// SALESBRIEF.4 — member highlights: who reaches a milestone number of classes today.
import { describe, it, expect } from 'vitest'
import { isMilestone, ordinal, hasLifetimeCount, memberHighlights, MAX_HIGHLIGHTS } from './highlights.js'

const member = (contactId, count, over = {}) => [contactId, {
  contact_id: contactId, name: `Name ${contactId}`, platform: 'un1t_online', is_member: true,
  classes_attended: { count, floor: false }, ...over,
}]
const cls = (id, time, bookings, over = {}) => ({
  id, name: `Class ${id}`, time_label: time, recorded: bookings.some((b) => b.attended),
  bookings: bookings.map((b) => (typeof b === 'string' ? { contact_id: b, attended: false } : b)), ...over,
})
const run = (roster, people, aggregatorBookings = new Set()) => memberHighlights({ roster, byContact: new Map(people), aggregatorBookings })

describe('isMilestone', () => {
  it('is 10, 25, 50, 100, 150, 200, then every 100', () => {
    const hits = []
    for (let n = 0; n <= 620; n += 1) if (isMilestone(n)) hits.push(n)
    expect(hits).toEqual([10, 25, 50, 100, 150, 200, 300, 400, 500, 600])
  })

  it('is never a number that is not a whole positive count', () => {
    for (const n of [null, undefined, '100', 100.5, -100, NaN]) expect(isMilestone(n), String(n)).toBe(false)
  })
})

describe('ordinal', () => {
  it('reads as a place', () => {
    expect([1, 2, 3, 10, 11, 12, 13, 21, 25, 100, 101, 112, 300].map(ordinal))
      .toEqual(['1st', '2nd', '3rd', '10th', '11th', '12th', '13th', '21st', '25th', '100th', '101st', '112th', '300th'])
  })
})

describe('memberHighlights', () => {
  it('lists a member whose class today is the milestone: attended before plus one', () => {
    const out = run([cls('c1', '07:00', ['a', 'b', 'c'])], [member('a', 99), member('b', 100), member('c', 98)])
    expect(out).toEqual({
      people: [{ contact_id: 'a', name: 'Name a', milestone: 100, class_id: 'c1', class_name: 'Class c1', time_label: '07:00' }],
      more: 0,
    })
  })

  it('only a current member of this studio, on a platform with a lifetime count', () => {
    const out = run([cls('c1', '07:00', ['lead', 'unknown', 'glofox', 'elsewhere'])], [
      member('lead', 9, { is_member: false }),
      member('unknown', 9, { is_member: null }),
      // A Glofox count starts in June 2026: an exact-looking number is still not a lifetime count.
      member('glofox', 9, { platform: 'glofox' }),
      member('elsewhere', 9, { is_member: false, is_member_elsewhere: true }),
    ])
    expect(out).toEqual({ people: [], more: 0 })
    expect(hasLifetimeCount('un1t_online')).toBe(true)
    for (const platform of ['glofox', 'none', null, undefined]) expect(hasLifetimeCount(platform)).toBe(false)
  })

  it('unknown is never a milestone: a count that was not read, or is a floor, leaves the member out', () => {
    const out = run([cls('c1', '07:00', ['a', 'b', 'c', 'd'])], [
      member('a', null), member('b', 9, { classes_attended: { count: 9, floor: true } }),
      member('c', 9, { classes_attended: null }), member('d', 9.5),
    ])
    expect(out.people).toEqual([])
  })

  it('two classes today: the second is the one after the first', () => {
    const roster = [cls('c1', '07:00', ['a', 'b']), cls('c2', '18:00', ['a', 'b'])]
    const out = run(roster, [member('a', 9), member('b', 8)])
    expect(out.people.map((p) => [p.contact_id, p.milestone, p.class_id])).toEqual([['a', 10, 'c1'], ['b', 10, 'c2']])
  })

  it('a class today they are already marked into is counted where it fell, not twice', () => {
    // Asked at midday: the count of 10 already holds the 07:00 class.
    const roster = [cls('c1', '07:00', [{ contact_id: 'a', attended: true }]), cls('c2', '18:00', ['a'])]
    const out = run(roster, [member('a', 10)])
    expect(out.people.map((p) => [p.milestone, p.class_id])).toEqual([[10, 'c1']])
  })

  it('a class whose register was taken without them is not one of theirs', () => {
    const roster = [
      cls('c1', '07:00', [{ contact_id: 'a', attended: false }, { contact_id: 'x', attended: true }]),
      cls('c2', '18:00', ['a']),
    ]
    const out = run(roster, [member('a', 9), member('x', 3)])
    expect(out.people.map((p) => [p.contact_id, p.milestone, p.class_id])).toEqual([['a', 10, 'c2']])
  })

  it('a booking through an aggregator is never listed, and still counts as a class of theirs', () => {
    const roster = [cls('c1', '07:00', ['a']), cls('c2', '18:00', ['a', 'b'])]
    const out = run(roster, [member('a', 9), member('b', 9)], new Set(['c1:a', 'c2:b']))
    expect(out.people).toEqual([])
    // Booked direct into the evening class instead, the 07:00 aggregator class made it the 11th.
    expect(run(roster, [member('a', 8)], new Set(['c1:a'])).people.map((p) => [p.milestone, p.class_id])).toEqual([[10, 'c2']])
  })

  it('is in class order, then by name, capped with the rest counted', () => {
    const ids = Array.from({ length: MAX_HIGHLIGHTS + 3 }, (_, i) => `m${String(i).padStart(2, '0')}`)
    const roster = [cls('c1', '07:00', ['zed', 'amy']), cls('c2', '09:00', ids)]
    const people = [member('zed', 24, { name: 'Zed' }), member('amy', 49, { name: 'amy' }), ...ids.map((cid) => member(cid, 9))]
    const out = run(roster, people)
    expect(out.people.slice(0, 3).map((p) => p.contact_id)).toEqual(['amy', 'zed', 'm00'])
    expect(out.people).toHaveLength(MAX_HIGHLIGHTS)
    expect(out.more).toBe(5)
  })

  it('carries a name and a class only: no reason, fact, phone or email', () => {
    const [person] = run([cls('c1', '07:00', ['a'])], [member('a', 9, { email: 'a@example.com', phone: '0871234567' })]).people
    expect(Object.keys(person).sort()).toEqual(['class_id', 'class_name', 'contact_id', 'milestone', 'name', 'time_label'])
  })
})
