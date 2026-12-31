import { describe, it, expect } from 'vitest'
import { groupMoreItems } from './more-groups'

const tiles = (...keys) => keys.map((key) => ({ key }))
const keysOf = (items) => items.map((t) => t.key)
const ALL = [
  'schedule', 'whatsapp', 'email', 'studio', 'tasks', 'bookings', 'pipeline', 'contacts', 'notifications', 'briefs', 'plan', 'setup', 'accounting',
  'radar', 'reports', 'contracts', 'policies', 'approvals', 'hyrox', 'staff', 'events', 'cars', 'features', 'widgets',
  'customise', 'impersonate', 'ads', 'email-results',
]
const everything = ({ top, groups, settings }) => [...top, ...groups.flatMap((g) => g.items), ...settings]

describe('groupMoreItems', () => {
  it('puts a full list in the agreed order', () => {
    const { top, groups, settings } = groupMoreItems(tiles(...ALL))
    expect(keysOf(top)).toEqual(['approvals', 'notifications', 'briefs'])
    expect(groups.map((g) => [g.title, keysOf(g.items)])).toEqual([
      ['Sales and members', ['whatsapp', 'contacts', 'pipeline', 'bookings', 'email', 'radar', 'ads', 'email-results']],
      ['Team and money', ['schedule', 'staff', 'tasks', 'accounting', 'plan', 'setup', 'contracts', 'policies']],
      ['Operations', ['studio', 'events', 'hyrox', 'reports', 'cars', 'features', 'impersonate']],
    ])
    expect(keysOf(settings)).toEqual(['customise', 'widgets'])
  })
  it('an item nobody placed goes last in Operations, never away', () => {
    const { groups } = groupMoreItems(tiles('brand-new', 'events', 'constructor'))
    expect(groups).toEqual([{ title: 'Operations', items: tiles('events', 'brand-new', 'constructor') }])
  })
  it('leaves out a group with nothing in it', () => {
    expect(groupMoreItems(tiles('tasks')).groups.map((g) => g.title)).toEqual(['Team and money'])
    expect(groupMoreItems([])).toEqual({ top: [], groups: [], settings: [] })
  })
  it('every item comes out once, as the same object', () => {
    const given = tiles(...ALL, 'brand-new')
    const out = everything(groupMoreItems(given))
    expect(out).toHaveLength(given.length)
    expect(new Set(out)).toEqual(new Set(given))
  })
})
