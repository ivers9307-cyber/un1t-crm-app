// CLASSCOACH.3 — matching rostered staff to un1t.online coaches by name.
import { describe, it, expect } from 'vitest'
import { matchCoachesByName } from './class-coach-links.js'

const staff = (id, name) => ({ profile_id: id, name })
const coach = (id, name, over = {}) => ({ id, name, active: true, blocked: false, ...over })
const match = (people, coaches, taken = []) => matchCoachesByName(people, coaches, new Set(taken))

describe('matchCoachesByName', () => {
  it('matches the same full name whatever its case, spacing or accents', () => {
    expect(match([staff('p1', 'Zoe Example')], [coach('c1', ' ZOÉ  example ')])).toEqual([{ profile_id: 'p1', un1t_user_id: 'c1' }])
  })
  it('never matches a near miss, a first name alone or a blank', () => {
    expect(match([staff('p1', 'Sam Sample')], [coach('c1', 'Samuel Sample')])).toEqual([])
    expect(match([staff('p1', 'Sam')], [coach('c1', 'Sam')])).toEqual([])
    expect(match([staff('p1', '')], [coach('c1', '')])).toEqual([])
  })
  it('leaves a name held twice, on either side, for a person to decide', () => {
    expect(match([staff('p1', 'Sam Sample')], [coach('c1', 'Sam Sample'), coach('c2', 'sam sample')])).toEqual([])
    expect(match([staff('p1', 'Sam Sample'), staff('p2', 'Sam Sample')], [coach('c1', 'Sam Sample')])).toEqual([])
  })
  it('never takes a coach already matched to someone, or a blocked one', () => {
    expect(match([staff('p1', 'Sam Sample')], [coach('c1', 'Sam Sample')], ['c1'])).toEqual([])
    expect(match([staff('p1', 'Sam Sample')], [coach('c1', 'Sam Sample', { blocked: true })])).toEqual([])
  })
  it('matches an inactive coach who is on the roster', () => {
    expect(match([staff('p1', 'Sam Sample')], [coach('c1', 'Sam Sample', { active: false })])).toHaveLength(1)
  })
})
