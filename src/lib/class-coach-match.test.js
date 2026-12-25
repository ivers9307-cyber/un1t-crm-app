// CLASSCOACH.1 — which rostered coach covers which class. Pure rules only.
import { describe, it, expect } from 'vitest'
import { matchCoachesToClasses, summariseClassCoaches } from './class-coach-match'

const ZONE = 'Europe/Dublin'
const klass = (id, starts_at, ends_at, over = {}) => ({ id, name: 'DUO', starts_at, ends_at, ...over })
const shift = (profile_id, block_date, start_time, end_time, over = {}) => ({
  profile_id, coach_name: `Coach ${profile_id}`, published: true, status: 'scheduled', kind: 'class',
  block_id: `b-${profile_id}-${start_time}`, block_date, start_time, end_time, ...over,
})
const one = (c, shifts) => matchCoachesToClasses([c], shifts, ZONE)[0]
const SIX = klass('c6', '2027-01-11T06:00:00Z', '2027-01-11T07:00:00Z')

describe('matchCoachesToClasses', () => {
  it('gives every class inside a shift the coach on that shift', () => {
    const classes = [SIX, klass('c7', '2027-01-11T07:00:00Z', '2027-01-11T08:00:00Z'), klass('c8', '2027-01-11T08:00:00Z', '2027-01-11T09:00:00Z')]
    const out = matchCoachesToClasses(classes, [shift('p1', '2027-01-11', '05:45:00', '09:00:00')], ZONE)
    expect(out.map((c) => [c.status, c.coaches.map((x) => x.name)])).toEqual([
      ['filled', ['Coach p1']], ['filled', ['Coach p1']], ['filled', ['Coach p1']],
    ])
  })

  it('leaves a class nobody is rostered for empty, never a guess', () => {
    expect(one(SIX, [shift('p1', '2027-01-11', '12:15:00', '13:30:00')])).toMatchObject({ status: 'none', coaches: [] })
  })

  it('reads shift times on the studio clock in summer time', () => {
    const c = klass('s', '2027-06-14T05:00:00Z', '2027-06-14T06:00:00Z') // 06:00 in Dublin
    expect(one(c, [shift('p1', '2027-06-14', '05:45:00', '07:00:00')])).toMatchObject({ status: 'filled', date: '2027-06-14', start: '06:00', end: '07:00' })
  })

  it('names a coach whose shift covers only part of the class as partial', () => {
    expect(one(SIX, [shift('p1', '2027-01-11', '05:45:00', '06:30:00')])).toMatchObject({
      status: 'partial', coaches: [{ profile_id: 'p1', shift_start: '05:45', shift_end: '06:30' }],
    })
  })

  it('does not count a shift that ends as the class starts', () => {
    expect(one(SIX, [shift('p1', '2027-01-11', '05:00:00', '06:00:00')]).status).toBe('none')
  })

  it('prefers the coach who covers the whole class over one who covers part', () => {
    const out = one(SIX, [shift('p1', '2027-01-11', '05:45:00', '06:30:00'), shift('p2', '2027-01-11', '05:45:00', '08:00:00')])
    expect(out).toMatchObject({ status: 'filled' })
    expect(out.coaches.map((c) => c.profile_id)).toEqual(['p2'])
  })

  it('marks a coach on an unpublished roster as draft', () => {
    expect(one(SIX, [shift('p1', '2027-01-11', '05:45:00', '08:00:00', { published: false })]).status).toBe('draft')
  })

  it('uses only the published coach when a draft shift covers the class too', () => {
    const out = one(SIX, [shift('p1', '2027-01-11', '05:45:00', '08:00:00', { published: false }), shift('p2', '2027-01-11', '05:45:00', '08:00:00')])
    expect(out.status).toBe('filled')
    expect(out.coaches.map((c) => c.profile_id)).toEqual(['p2'])
  })

  it('lists both coaches on a two-coach class, by name, and one person once', () => {
    const out = one(SIX, [
      shift('p2', '2027-01-11', '05:45:00', '08:00:00'), shift('p1', '2027-01-11', '05:45:00', '08:00:00'),
      shift('p1', '2027-01-11', '05:30:00', '09:00:00'),
    ])
    expect(out.coaches.map((c) => c.profile_id)).toEqual(['p1', 'p2'])
  })

  it('ignores cancelled assignments and admin shifts', () => {
    const out = one(SIX, [
      shift('p1', '2027-01-11', '05:45:00', '08:00:00', { status: 'cancelled' }),
      shift('p2', '2027-01-11', '05:45:00', '08:00:00', { kind: 'admin' }),
    ])
    expect(out.status).toBe('none')
  })

  it("uses the coach's own adjusted hours, not the shift's", () => {
    const s = shift('p1', '2027-01-11', '05:45:00', '08:00:00', { start_time_override: '07:00:00' })
    expect(one(SIX, [s]).status).toBe('none')
  })
})

describe('summariseClassCoaches', () => {
  it('counts each status', () => {
    expect(summariseClassCoaches([{ status: 'filled' }, { status: 'filled' }, { status: 'draft' }, { status: 'partial' }, { status: 'none' }]))
      .toEqual({ total: 5, filled: 2, draft: 1, partial: 1, none: 1 })
  })
})
