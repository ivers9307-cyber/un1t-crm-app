// HOSTTOOLS.1 — the attendee search is plain text over one event's rows.
import { describe, it, expect } from 'vitest'
import { matchesAttendeeQuery, hostEntryFields, staffRegistrationFields, searchWords } from './attendee-search'

const crushers = { label: 'The Crushers', people: [{ name: 'Aoife Byrne', email: 'aoife@example.test' }, { name: 'Dan Walsh', email: '' }] }
const solo = { label: 'Mark Kelly', people: [{ name: 'Mark Kelly', email: 'mark_k@example.test' }] }
const odd = { label: '100% Effort', people: [{ name: 'Zoë Ní Bhriain', email: 'zoe@example.test' }] }
const find = (q) => [crushers, solo, odd].filter((e) => matchesAttendeeQuery(hostEntryFields(e), q)).map((e) => e.label)

describe('matchesAttendeeQuery', () => {
  it('a blank query matches every entry', () => {
    expect(find('')).toHaveLength(3)
    expect(find('   ')).toHaveLength(3)
    expect(searchWords(null)).toEqual([])
  })
  it('finds by a person\'s name, an email or the team name, in any case', () => {
    expect(find('dan')).toEqual(['The Crushers'])
    expect(find('AOIFE@EXAMPLE')).toEqual(['The Crushers'])
    expect(find('crushers')).toEqual(['The Crushers'])
    expect(find('kelly')).toEqual(['Mark Kelly'])
  })
  it('every word must be found, in any order and across fields', () => {
    expect(find('walsh crushers')).toEqual(['The Crushers'])
    expect(find('byrne dan')).toEqual(['The Crushers'])
    expect(find('byrne kelly')).toEqual([])
  })
  it('ignores accents', () => {
    expect(find('zoe ni')).toEqual(['100% Effort'])
    expect(find('Zoë')).toEqual(['100% Effort'])
  })
  it('% is an ordinary character, never "anything"', () => {
    expect(find('%')).toEqual(['100% Effort'])
    expect(find('%@example.test')).toEqual([])
    expect(find('a%e')).toEqual([])
  })
  it('_ is an ordinary character, never "any one character"', () => {
    expect(find('_')).toEqual(['Mark Kelly'])
    expect(find('mark_k')).toEqual(['Mark Kelly'])
    expect(find('m_rk')).toEqual([])
  })
  it('a regular-expression character is just text', () => {
    expect(find('.*')).toEqual([])
    expect(find('(')).toEqual([])
  })
})

describe('staffRegistrationFields', () => {
  const reg = {
    teams: { name: 'Rockets', team_members: [{ name: 'Ann Example', email: 'ann@example.test' }] },
    contact: { first_name: 'Ann', last_name: 'Example', email: 'ann@example.test' },
    payment: { contact_name: 'Bill Payer', contact_email: 'bill@example.test' },
  }
  it('covers the team, its members, the lead contact and the booking contact', () => {
    for (const q of ['rockets', 'ann example', 'bill@example.test', 'payer']) expect(matchesAttendeeQuery(staffRegistrationFields(reg), q)).toBe(true)
    expect(matchesAttendeeQuery(staffRegistrationFields(reg), 'nobody')).toBe(false)
  })
  it('an entry with no team or contact still answers', () => {
    expect(matchesAttendeeQuery(staffRegistrationFields({}), 'x')).toBe(false)
    expect(matchesAttendeeQuery(staffRegistrationFields(null), '')).toBe(true)
  })
})
