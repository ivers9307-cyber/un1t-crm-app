import { describe, it, expect } from 'vitest'
import { groupByDay, reachOf, reachText, ringPreview } from './staff-notifications'

const to = (...phones) => phones.map((phone) => ({ phone }))

describe('ringPreview', () => {
  it('says whose phone rings, when, and who only sees it later', () => {
    expect(ringPreview(to('yes', 'yes', 'no_phone', 'no_phone', 'off'), true))
      .toBe('2 people’s phones will ring now. 2 people have no phone set up and 1 person has notifications off. They will see it in the app or on the website.')
    expect(ringPreview(to('yes'), false)).toBe('1 person’s phone will ring at 07:00.')
    expect(ringPreview(to('off'), true)).toBe('No phone will ring. 1 person has notifications off. That person will see it in the app or on the website.')
  })
})

it('reachOf groups people by what happened; one being rung is still waiting', () => {
  const groups = reachOf([{ name: 'Ann', state: 'sent' }, { name: 'Bo', state: 'no_phone' }, { name: 'Cy', state: 'sending' }])
  expect(groups.map(reachText)).toEqual(['1 sent to a phone', '1 ring at 07:00', '1 no phone: Bo'])
})

it('groupByDay uses each row’s own studio clock', () => {
  const now = Date.parse('2026-07-02T10:00:00Z')
  const rows = ['2026-07-02T09:00:00Z', '2026-07-01T23:30:00Z', '2026-07-01T12:00:00Z', '2026-06-20T12:00:00Z'].map((created_at) => ({ created_at, zone: 'Europe/Dublin' }))
  expect(groupByDay(rows, now).map((g) => [g.title, g.items.length])).toEqual([['Today', 2], ['Yesterday', 1], ['20 Jun', 1]])
})
