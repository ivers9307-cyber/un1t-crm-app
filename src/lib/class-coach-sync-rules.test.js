// CLASSCOACH.2 — when the CRM may set a class's coach. Pure rules.
import { describe, it, expect } from 'vitest'
import { desiredCoachIds, needsLook, decideClassCoach, sameCoaches } from './class-coach-sync-rules.js'

const A = 'aaaaaaaa-0000-4000-8000-000000000001'
const B = 'bbbbbbbb-0000-4000-8000-000000000002'
const NOW = Date.parse('2026-12-22T10:00:00Z')
const links = new Map([['p1', A], ['p2', B]])
const row = (status, ...ids) => ({ status, coaches: ids.map((profile_id) => ({ profile_id })) })
const ago = (min) => new Date(NOW - min * 60_000).toISOString()
const state = (over) => ({ coach_ids: null, pending_ids: null, manual: false, last_code: null, checked_at: ago(1), ...over })

describe('desiredCoachIds', () => {
  it('is the linked coaches of a published, fully covering shift', () => {
    expect(desiredCoachIds(row('filled', 'p1', 'p2'), links)).toEqual([A, B])
  })
  it('leaves out a coach with no link', () => {
    expect(desiredCoachIds(row('filled', 'p1', 'p9'), links)).toEqual([A])
  })
  it('is nobody when no published shift covers the class', () => {
    expect(desiredCoachIds(row('none'), links)).toEqual([])
    expect(desiredCoachIds(row('partial', 'p1'), links)).toEqual([])
  })
  it('is null (leave alone) while the covering shift is unpublished', () => {
    expect(desiredCoachIds(row('draft', 'p1'), links)).toBeNull()
  })
})

describe('decideClassCoach', () => {
  it('fills an empty class the CRM never set', () => {
    expect(decideClassCoach({ live: [], state: null, desired: [A] })).toBe('set')
  })
  it('leaves a coach a person set, even the rostered one', () => {
    expect(decideClassCoach({ live: [B], state: null, desired: [A] })).toBe('manual')
    expect(decideClassCoach({ live: [A], state: null, desired: [A] })).toBe('manual')
  })
  it('updates a class still holding what the CRM set', () => {
    expect(decideClassCoach({ live: [A], state: state({ coach_ids: [A] }), desired: [B] })).toBe('set')
  })
  it('clears its own coach when nobody is rostered any more', () => {
    expect(decideClassCoach({ live: [A], state: state({ coach_ids: [A] }), desired: [] })).toBe('set')
  })
  it('leaves a class a person changed or emptied after the CRM set it', () => {
    expect(decideClassCoach({ live: [B], state: state({ coach_ids: [A] }), desired: [A] })).toBe('manual')
    expect(decideClassCoach({ live: [], state: state({ coach_ids: [A] }), desired: [A] })).toBe('manual')
  })
  it('knows its own write after a crash before it was recorded', () => {
    expect(decideClassCoach({ live: [A], state: state({ pending_ids: [A] }), desired: [A] })).toBe('match')
    expect(decideClassCoach({ live: [], state: state({ pending_ids: [A] }), desired: [A] })).toBe('set')
  })
  it('compares sets, not order or case', () => {
    expect(sameCoaches([A, B], [B.toUpperCase(), A])).toBe(true)
    expect(sameCoaches([A], [A, B])).toBe(false)
    expect(sameCoaches(null, [])).toBe(false)
  })
})

describe('needsLook', () => {
  it('skips a settled class and one with nothing to set', () => {
    expect(needsLook(state({ coach_ids: [A] }), [A], NOW)).toBe(false)
    expect(needsLook(null, [], NOW)).toBe(false)
    expect(needsLook(null, null, NOW)).toBe(false)
  })
  it('looks at a new class, a changed roster and an unfinished write', () => {
    expect(needsLook(null, [A], NOW)).toBe(true)
    expect(needsLook(state({ coach_ids: [A] }), [B], NOW)).toBe(true)
    expect(needsLook(state({ coach_ids: [A], pending_ids: [B] }), [A], NOW)).toBe(true)
  })
  it('re-checks a hand-set class once a day', () => {
    expect(needsLook(state({ manual: true, checked_at: ago(60) }), [A], NOW)).toBe(false)
    expect(needsLook(state({ manual: true, checked_at: ago(25 * 60) }), [A], NOW)).toBe(true)
  })
  it('backs off for an hour after a failure', () => {
    expect(needsLook(state({ last_code: 'COACHES_INVALID', checked_at: ago(15) }), [A], NOW)).toBe(false)
    expect(needsLook(state({ last_code: 'COACHES_INVALID', checked_at: ago(61) }), [A], NOW)).toBe(true)
  })
})
