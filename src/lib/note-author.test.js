// NOTEAUTHOR.1 — who wrote a contact note (notes.author, mig 909), and the one
// rule that decides the orange highlight on the profile's timeline.
import { describe, it, expect } from 'vitest'
import { NOTE_AUTHOR, noteLeftByPerson } from './note-author'

describe('noteLeftByPerson', () => {
  it('a person: a note a signed-in staff member typed', () => {
    expect(noteLeftByPerson({ author: 'staff', content: 'Rang back, booked in for Tuesday.' })).toBe(true)
  })

  it('an automatic writer: Mia', () => {
    expect(noteLeftByPerson({ author: 'mia', content: '[Mia] Asked about the six week programme.' })).toBe(false)
  })

  it('an automatic writer: code (a donation, a paid trial match)', () => {
    expect(noteLeftByPerson({ author: 'system', content: 'Donated €25.00 to Example Charity (Example 5K)' })).toBe(false)
  })

  it.each([
    ['the column is null', { author: null, content: 'Rang back.' }],
    ['the row was read without the column', { content: 'Rang back.' }],
    ['the value is undefined', { author: undefined, content: 'Rang back.' }],
    ['the value is empty', { author: '', content: 'Rang back.' }],
  ])('no recorded author (%s): not a person, because an unknown is never a guess', (_label, note) => {
    expect(noteLeftByPerson(note)).toBe(false)
  })

  it.each([['person'], ['STAFF'], [' staff'], ['staff '], [true], [1], [{}]])(
    'an author nobody defined (%j) is not a person',
    (author) => {
      expect(noteLeftByPerson({ author, content: 'Rang back.' })).toBe(false)
    },
  )

  it('no note at all is not a person', () => {
    expect(noteLeftByPerson(null)).toBe(false)
    expect(noteLeftByPerson(undefined)).toBe(false)
  })

  it('the text of a note never decides', () => {
    expect(noteLeftByPerson({ author: null, content: 'Typed by a member of staff at the desk.' })).toBe(false)
    expect(noteLeftByPerson({ author: 'staff', content: '[Mia] pasted from a chat by the front desk' })).toBe(true)
  })
})

describe('NOTE_AUTHOR', () => {
  it('names the three writers a note can record', () => {
    expect(NOTE_AUTHOR).toEqual({ STAFF: 'staff', MIA: 'mia', SYSTEM: 'system' })
  })

  it('cannot be changed by a caller', () => {
    expect(Object.isFrozen(NOTE_AUTHOR)).toBe(true)
  })
})
