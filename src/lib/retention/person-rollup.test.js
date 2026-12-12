import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import { loadPersonGroups, rollUpPeople } from './person-rollup.js'

const base = (id, o = {}) => ({ contact_id: id, standing: 'active', monthly_value_cents: 9900, person_group_id: null, unknown: [], ...o })
const groups = new Map([['g1', { primary_contact_id: 'c1', contact_ids: ['c1', 'c2', 'c3'] }]])

describe('rollUpPeople', () => {
  it('two member accounts of one person make one row on the primary', () => {
    const out = rollUpPeople([base('c2', { person_group_id: 'g1' }), base('c1', { person_group_id: 'g1', standing: 'paused' })], groups)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ contact_id: 'c1', standing: 'paused' })
    expect([...out[0].attendance_contact_ids].sort()).toEqual(['c1', 'c2', 'c3'])
  })

  it('when the primary is not a member, the member account keeps the row and still counts the linked accounts', () => {
    const out = rollUpPeople([base('c2', { person_group_id: 'g1' })], groups)
    expect(out[0].contact_id).toBe('c2')
    expect([...out[0].attendance_contact_ids].sort()).toEqual(['c1', 'c2', 'c3'])
  })

  it('with no primary among them, active beats behind beats paused', () => {
    const g = new Map([['g2', { primary_contact_id: null, contact_ids: ['c5', 'c6'] }]])
    expect(rollUpPeople([base('c5', { person_group_id: 'g2', standing: 'behind' }), base('c6', { person_group_id: 'g2' })], g)[0].contact_id).toBe('c6')
    const g3 = new Map([['g3', { primary_contact_id: null, contact_ids: ['c7', 'c8'] }]])
    expect(rollUpPeople([base('c7', { person_group_id: 'g3', standing: 'paused' }), base('c8', { person_group_id: 'g3', standing: 'behind' })], g3)[0].contact_id).toBe('c8')
  })

  it('an unlinked member passes through', () => {
    expect(rollUpPeople([base('c9')], new Map())[0].attendance_contact_ids).toEqual(['c9'])
  })

  it('a base with no person_group_id key at all passes through', () => {
    const { person_group_id, ...bare } = base('c9')
    void person_group_id
    expect(rollUpPeople([bare], new Map())[0].attendance_contact_ids).toEqual(['c9'])
  })

  it('the primary wins whatever its standing, even against an active account', () => {
    const out = rollUpPeople([base('c2', { person_group_id: 'g1' }), base('c1', { person_group_id: 'g1', standing: 'behind', monthly_value_cents: null })], groups)
    expect(out[0].contact_id).toBe('c1')
  })

  it('on equal standing the higher monthly value wins, and null money loses', () => {
    const g = new Map([['g2', { primary_contact_id: null, contact_ids: ['c5', 'c6', 'c7'] }]])
    const out = rollUpPeople([
      base('c5', { person_group_id: 'g2', monthly_value_cents: null }),
      base('c6', { person_group_id: 'g2', monthly_value_cents: 5000 }),
      base('c7', { person_group_id: 'g2', monthly_value_cents: 12000 }),
    ], g)
    expect(out[0].contact_id).toBe('c7')
    const nullLoses = rollUpPeople([
      base('c5', { person_group_id: 'g2', monthly_value_cents: null }),
      base('c6', { person_group_id: 'g2', monthly_value_cents: 0 }),
    ], g)
    expect(nullLoses[0].contact_id).toBe('c6')
  })

  it('standing outranks money', () => {
    const g = new Map([['g2', { primary_contact_id: null, contact_ids: ['c5', 'c6'] }]])
    const out = rollUpPeople([
      base('c5', { person_group_id: 'g2', standing: 'behind', monthly_value_cents: 50000 }),
      base('c6', { person_group_id: 'g2', standing: 'active', monthly_value_cents: 100 }),
    ], g)
    expect(out[0].contact_id).toBe('c6')
  })

  it('on equal standing and money the lower contact_id wins, whatever the input order', () => {
    const g = new Map([['g2', { primary_contact_id: null, contact_ids: ['c5', 'c6'] }]])
    const a = base('c5', { person_group_id: 'g2' })
    const b = base('c6', { person_group_id: 'g2' })
    expect(rollUpPeople([b, a], g)[0].contact_id).toBe('c5')
    expect(rollUpPeople([a, b], g)[0].contact_id).toBe('c5')
  })

  it('bases sharing a group missing from the map still make one row, counting their own ids', () => {
    const out = rollUpPeople([
      base('c6', { person_group_id: 'gx', standing: 'paused' }),
      base('c5', { person_group_id: 'gx' }),
    ], new Map())
    expect(out).toHaveLength(1)
    expect(out[0].contact_id).toBe('c5')
    expect(out[0].attendance_contact_ids).toEqual(['c5', 'c6'])
  })

  it('a lone base in a group missing from the map counts only itself', () => {
    const out = rollUpPeople([base('c5', { person_group_id: 'gx' })], new Map())
    expect(out[0].attendance_contact_ids).toEqual(['c5'])
  })

  it('lists the winner first, then every other id once, ascending', () => {
    const g = new Map([['g1', { primary_contact_id: 'c3', contact_ids: ['c1', 'c2', 'c3', 'c4'] }]])
    const out = rollUpPeople([base('c2', { person_group_id: 'g1' }), base('c3', { person_group_id: 'g1' })], g)
    expect(out[0].contact_id).toBe('c3')
    expect(out[0].attendance_contact_ids).toEqual(['c3', 'c1', 'c2', 'c4'])
  })

  it('a base that is not in the group contact list is still counted once', () => {
    const g = new Map([['g1', { primary_contact_id: null, contact_ids: ['c1'] }]])
    const out = rollUpPeople([base('c2', { person_group_id: 'g1' })], g)
    expect(out[0].attendance_contact_ids).toEqual(['c2', 'c1'])
  })

  it('keeps the input order: each person sits where their first base sat', () => {
    const g = new Map([
      ['g1', { primary_contact_id: 'c1', contact_ids: ['c1', 'c3'] }],
      ['g2', { primary_contact_id: 'c2', contact_ids: ['c2', 'c4'] }],
    ])
    const out = rollUpPeople([
      base('c3', { person_group_id: 'g1' }),
      base('c4', { person_group_id: 'g2' }),
      base('c0'),
      base('c1', { person_group_id: 'g1' }),
      base('c2', { person_group_id: 'g2' }),
    ], g)
    expect(out.map((r) => r.contact_id)).toEqual(['c1', 'c2', 'c0'])
  })

  it('takes the winner\'s facts, not another account\'s', () => {
    const out = rollUpPeople([
      base('c2', { person_group_id: 'g1', plan_name: 'Other', unknown: ['x'] }),
      base('c1', { person_group_id: 'g1', plan_name: 'Mine', unknown: [] }),
    ], groups)
    expect(out[0]).toMatchObject({ plan_name: 'Mine', unknown: [] })
  })

  it('never mutates its inputs and returns new objects', () => {
    const bases = [base('c2', { person_group_id: 'g1' }), base('c1', { person_group_id: 'g1' }), base('c9')]
    const g = new Map([['g1', { primary_contact_id: 'c1', contact_ids: ['c3', 'c2', 'c1'] }]])
    const basesBefore = structuredClone(bases)
    const groupsBefore = structuredClone([...g])
    const out = rollUpPeople(bases, g)
    expect(bases).toEqual(basesBefore)
    expect([...g]).toEqual(groupsBefore)
    for (const r of out) expect(bases).not.toContain(r)
    expect(out[1].attendance_contact_ids).toEqual(['c9'])
    expect(out[1]).not.toBe(bases[2])
    expect(bases[2]).not.toHaveProperty('attendance_contact_ids')
  })
})

describe('loadPersonGroups', () => {
  const tables = () => ({
    person_groups: [
      { id: 'g1', primary_contact_id: 'c1' },
      { id: 'g2', primary_contact_id: null },
      { id: 'g9', primary_contact_id: 'c99' },
    ],
    contacts: [
      { id: 'c3', person_group_id: 'g1' },
      { id: 'c1', person_group_id: 'g1' },
      { id: 'c2', person_group_id: 'g1' },
      { id: 'c5', person_group_id: 'g2' },
      { id: 'c6', person_group_id: 'g3' },
      { id: 'c7', person_group_id: null },
    ],
  })

  it('a group with a primary and three contacts', async () => {
    const db = createFakeDb({ tables: tables() })
    const out = await loadPersonGroups(db, ['g1'])
    expect(out.get('g1')).toEqual({ primary_contact_id: 'c1', contact_ids: ['c1', 'c2', 'c3'] })
    expect(out.size).toBe(1)
  })

  it('a group row naming no primary has a null primary', async () => {
    const out = await loadPersonGroups(createFakeDb({ tables: tables() }), ['g2'])
    expect(out.get('g2')).toEqual({ primary_contact_id: null, contact_ids: ['c5'] })
  })

  it('a group id with contacts but no group row has a null primary', async () => {
    const out = await loadPersonGroups(createFakeDb({ tables: tables() }), ['g3'])
    expect(out.get('g3')).toEqual({ primary_contact_id: null, contact_ids: ['c6'] })
  })

  it('a group row with no contacts still has an entry; an id with neither has none', async () => {
    const out = await loadPersonGroups(createFakeDb({ tables: tables() }), ['g9', 'nope'])
    expect(out.get('g9')).toEqual({ primary_contact_id: 'c99', contact_ids: [] })
    expect(out.has('nope')).toBe(false)
  })

  it('ignores null, empty and repeated ids', async () => {
    const out = await loadPersonGroups(createFakeDb({ tables: tables() }), [null, '', undefined, 'g1', 'g1'])
    expect([...out.keys()]).toEqual(['g1'])
  })

  it('runs no query when there is no usable id', async () => {
    const db = createFakeDb({ tables: tables() })
    expect((await loadPersonGroups(db, [])).size).toBe(0)
    expect((await loadPersonGroups(db, [null, ''])).size).toBe(0)
    expect(db.calls).toHaveLength(0)
  })

  it('brings back every contact when more than 1,000 sit across the asked groups', async () => {
    const contacts = Array.from({ length: 1200 }, (_, i) => ({ id: `c${String(i).padStart(5, '0')}`, person_group_id: i % 2 ? 'g1' : 'g2' }))
    const db = createFakeDb({ tables: { person_groups: [{ id: 'g1', primary_contact_id: null }, { id: 'g2', primary_contact_id: null }], contacts } })
    const out = await loadPersonGroups(db, ['g1', 'g2'])
    expect(out.get('g1').contact_ids).toHaveLength(600)
    expect(out.get('g2').contact_ids).toHaveLength(600)
  })

  it('throws on a failed read of person_groups', async () => {
    const db = createFakeDb({ tables: tables(), errors: { person_groups: { select: { message: 'boom' } } } })
    await expect(loadPersonGroups(db, ['g1'])).rejects.toThrow('boom')
  })

  it('throws on a failed read of contacts', async () => {
    const db = createFakeDb({ tables: tables(), errors: { contacts: { select: { message: 'boom' } } } })
    await expect(loadPersonGroups(db, ['g1'])).rejects.toThrow('boom')
  })
})
