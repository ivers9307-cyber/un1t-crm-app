import { describe, it, expect } from 'vitest'
import { handoverWhen, normaliseHandover } from './shift-handover.js'

describe('normaliseHandover', () => {
  it('trims, and turns blank or anything that is not text into null', () => {
    expect(normaliseHandover('  Rower 4 is down\n')).toBe('Rower 4 is down')
    for (const v of ['', ' \n\t', null, undefined, 4]) expect(normaliseHandover(v)).toBeNull()
  })
})

describe('handoverWhen', () => {
  const now = Date.parse('2027-07-02T08:00:00Z')
  it('names the day on the studio’s clock, not UTC', () => {
    expect(handoverWhen('2027-07-02T06:52:00Z', 'Europe/Dublin', now)).toBe('Today 07:52')
    expect(handoverWhen('2027-07-01T23:30:00Z', 'Europe/Dublin', now)).toBe('Today 00:30')
    expect(handoverWhen('2027-07-01T20:05:00Z', 'Europe/Dublin', now)).toBe('Yesterday 21:05')
    expect(handoverWhen('2027-06-29T12:52:00Z', 'Europe/Dublin', now)).toBe('Tue 29 Jun 13:52')
  })
})
