import { describe, it, expect } from 'vitest'
import { dateProblem, resendMisses } from './release.js'
import { brandTemplate, fillBrandEmail } from './index.js'
import { checkFields } from './fields.js'
import { SAMPLES } from './samples.js'

const zone = 'Europe/Dublin'
const at = (iso) => ({ atMs: Date.parse(iso), zone })
const mark = (id, fields) => {
  const template = brandTemplate(id)
  const { values } = checkFields(template, { ...SAMPLES[id], ...fields })
  return fillBrandEmail({ template, values, photoUrl: 'https://cdn.example.test/p.jpg', studio: { name: 'North', zone } }).mark
}
const lastCall = (ends_at, big_word = 'day') => mark('last-call', { ends_at, big_word })
const event = (event_on) => mark('event', { event_on })

describe('dateProblem', () => {
  it('a last call goes out until the minute it ends, and not after', () => {
    const m = lastCall('2027-01-17T18:00')
    expect(dateProblem(m, at('2027-01-17T17:59:00Z'))).toBeNull()
    expect(dateProblem(m, at('2027-01-17T18:00:00Z'))).toMatch(/18:00.*17 January/)
  })
  it('“Tonight” goes out only on the day it ends', () => {
    const m = lastCall('2027-01-17T23:59', 'tonight')
    expect(dateProblem(m, at('2027-01-16T20:00:00Z'))).toMatch(/Tonight/)
    expect(dateProblem(m, at('2027-01-17T00:30:00Z'))).toBeNull()
    expect(dateProblem(lastCall('2027-01-17T23:59'), at('2027-01-16T20:00:00Z'))).toBeNull()
  })
  it('the hour is right on the days the clocks change', () => {
    const spring = lastCall('2027-03-28T12:00')
    expect(dateProblem(spring, at('2027-03-28T10:59:00Z'))).toBeNull()
    expect(dateProblem(spring, at('2027-03-28T11:00:00Z'))).not.toBeNull()
    const autumn = lastCall('2027-10-31T12:00')
    expect(dateProblem(autumn, at('2027-10-31T11:59:00Z'))).toBeNull()
    expect(dateProblem(autumn, at('2027-10-31T12:00:00Z'))).not.toBeNull()
  })
  it('an event goes out up to its own day, by the studio’s clock', () => {
    const m = event('2027-07-10')
    expect(dateProblem(m, at('2027-07-10T20:00:00Z'))).toBeNull()
    expect(dateProblem(m, at('2027-07-10T23:30:00Z'))).toMatch(/10 July/)
  })
  it('nothing else has a date to miss', () => {
    for (const m of [null, undefined, mark('big-offer'), mark('need-to-know')]) expect(dateProblem(m, at('2030-01-01T00:00:00Z'))).toBeNull()
  })
})

describe('resendMisses', () => {
  const r = (m, iso) => resendMisses(m, { resendAtMs: Date.parse(iso), zone })
  it('a last call and a service message are never sent twice', () => {
    expect(r(lastCall('2027-01-17T23:59'), '2027-01-10T11:00:00Z')).toBe(true)
    expect(r(mark('need-to-know'), '2027-01-10T11:00:00Z')).toBe(true)
  })
  it('an event’s second send must come before the day', () => {
    expect(r(event('2027-01-16'), '2027-01-15T11:00:00Z')).toBe(false)
    expect(r(event('2027-01-16'), '2027-01-16T11:00:00Z')).toBe(true)
  })
  it('everything else may be', () => {
    expect(r(mark('big-offer'), '2027-01-16T11:00:00Z')).toBe(false)
    expect(r(null, '2027-01-16T11:00:00Z')).toBe(false)
  })
})
