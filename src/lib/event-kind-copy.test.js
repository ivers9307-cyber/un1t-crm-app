// EVENTCONFIRM.1 — the confirmed page's words fit the event's kind, and one
// person is never called a team. One map (KIND_COPY) serves the signup widget
// and the confirmed page.
import { describe, it, expect } from 'vitest'
import { EVENT_KINDS } from '@shared/events'
import { KIND_COPY, copyFor, confirmedCopy } from './event-kind-copy'

const line = (c) => `${c.sentence.before}${c.sentence.strong}${c.sentence.after}`

describe('KIND_COPY', () => {
  it('has an entry for every kind, each with its confirmed and opens copy', () => {
    for (const kind of EVENT_KINDS) {
      expect(KIND_COPY[kind], kind).toBeTruthy()
      expect(typeof KIND_COPY[kind].opensLabel, kind).toBe('string')
      expect(typeof KIND_COPY[kind].confirmed.title, kind).toBe('string')
      expect(typeof KIND_COPY[kind].closedNotYet, kind).toBe('string')
    }
  })
  it('an unknown kind reads as a race', () => {
    expect(copyFor('nonsense')).toBe(KIND_COPY.race)
    expect(copyFor(null)).toBe(KIND_COPY.race)
  })
})

describe('confirmedCopy', () => {
  it('a race team keeps the team sentence', () => {
    const c = confirmedCopy('race', { eventName: 'City Relay', teamName: 'Fast Four', places: 4 })
    expect(c.title).toBe("You're in")
    expect(line(c)).toBe('Team Fast Four is registered for City Relay.')
    expect(c.sentence.strong).toBe('Fast Four')
    expect(c.fact).toEqual({ label: 'Team', value: '4-person' })
  })
  it('a solo race entry is not a team', () => {
    const c = confirmedCopy('race', { eventName: 'City Relay', teamName: 'Ann Example', places: 1 })
    expect(line(c)).toBe("You're registered for City Relay.")
    expect(line(c)).not.toMatch(/team/i)
    expect(c.fact).toEqual({ label: 'Entry', value: 'Solo' })
  })
  it.each(['workshop', 'seminar', 'masterclass'])('a %s is booked by the spot, with no team or wave words', (kind) => {
    const one = confirmedCopy(kind, { eventName: 'Mobility', teamName: 'Ann Example', places: 1 })
    expect(one.title).toBe("You're booked")
    expect(line(one)).toBe('Your spot is booked for Mobility.')
    expect(one.fact).toEqual({ label: 'Places', value: '1 place' })
    const three = confirmedCopy(kind, { eventName: 'Mobility', teamName: 'Ann Example', places: 3 })
    expect(line(three)).toBe('3 spots are booked for Mobility.')
    expect(three.fact).toEqual({ label: 'Places', value: '3 places' })
    for (const c of [one, three]) expect(`${line(c)} ${c.whatsNext}`).not.toMatch(/team|wave|start line|race/i)
  })
  it('an open day is reserved', () => {
    expect(confirmedCopy('open_day', { eventName: 'Open Day', places: 1 }).title).toBe('Spot reserved')
    expect(line(confirmedCopy('open_day', { eventName: 'Open Day', places: 2 }))).toBe('2 spots are reserved for Open Day.')
  })
  it('a lead-gen form is a sign-up, with no places cell', () => {
    const c = confirmedCopy('lead_gen', { eventName: 'Launch list', places: 1 })
    expect(line(c)).toBe("You're signed up for Launch list.")
    expect(c.fact).toBeNull()
  })
  it('a missing size reads as one place and a missing name as "the event"', () => {
    const c = confirmedCopy('workshop', {})
    expect(line(c)).toBe('Your spot is booked for the event.')
  })
})
