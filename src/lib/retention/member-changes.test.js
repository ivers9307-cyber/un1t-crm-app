import { describe, it, expect } from 'vitest'
import { diffMemberDays } from './member-changes.js'

const r = (id, o = {}) => ({ contact_id: id, standing: 'active', leaving_on: null, cancel_requested_on: null, unknown: [], ...o })
const days = { day: '2026-12-11', prevDay: '2026-12-10' }
const diff = (today, prev, prev2) => diffMemberDays({ ...days, today, prev, prev2 })
const kinds = (today, prev, prev2) => diff(today, prev, prev2).map((c) => c.kind)
const standing = (from, to) => kinds([r('a', { standing: to })], [r('a', { standing: from })], [r('a')])

describe('diffMemberDays: joined and left', () => {
  it('missing for one day only is neither a leave nor a join', () => {
    expect(diff([r('a')], [], [r('a')])).toEqual([])
  })

  it('missing two ok days running is a leave dated the first day missing', () => {
    expect(diff([], [], [r('a')])).toEqual([{ contact_id: 'a', occurred_on: '2026-12-10', kind: 'left' }])
  })

  it('present two days running after an absence is a join dated the first day present', () => {
    expect(diff([r('a')], [r('a')], [])).toEqual([{ contact_id: 'a', occurred_on: '2026-12-10', kind: 'joined' }])
  })

  it('the first days of the record join nobody', () => {
    expect(diff([r('a')], [r('a')], null)).toEqual([])
    expect(diff([r('a')], null, null)).toEqual([])
  })

  it('with no earlier ok day at all the answer is empty', () => {
    expect(diff([r('a', { standing: 'paused' })], null, [r('a')])).toEqual([])
  })

  it('a member absent from all three days makes nothing', () => {
    expect(diff([r('b')], [r('b')], [r('b')])).toEqual([])
  })

  it('a member in the two earlier days but not today makes nothing yet', () => {
    expect(diff([], [r('a')], [r('a')])).toEqual([])
  })

  it('a member in today only gets nothing, even when their standing differs from the earlier day', () => {
    expect(diff([r('a', { standing: 'paused' })], [], [r('a')])).toEqual([])
    expect(diff([r('a', { standing: 'paused' })], [], [])).toEqual([])
  })
})

describe('diffMemberDays: standing', () => {
  it('prev2 null still gives a standing change, and no join', () => {
    expect(diff([r('a', { standing: 'paused' })], [r('a')], null)).toEqual([{ contact_id: 'a', occurred_on: '2026-12-11', kind: 'paused' }])
  })

  it('standing changes are dated today', () => {
    expect(standing('active', 'paused')).toEqual(['paused'])
    expect(standing('paused', 'active')).toEqual(['resumed'])
    expect(standing('active', 'behind')).toEqual(['behind'])
    expect(standing('behind', 'active')).toEqual(['cleared'])
    expect(diff([r('a', { standing: 'behind' })], [r('a')], [r('a')])[0].occurred_on).toBe('2026-12-11')
  })

  it('behind to paused is paused only, paused to behind is behind only', () => {
    expect(standing('behind', 'paused')).toEqual(['paused'])
    expect(standing('paused', 'behind')).toEqual(['behind'])
  })

  it('the same standing gives nothing', () => {
    expect(standing('paused', 'paused')).toEqual([])
    expect(standing('active', 'active')).toEqual([])
  })

  it('an unrecognised standing on either side gives nothing', () => {
    expect(standing('active', 'frozen')).toEqual([])
    expect(standing('frozen', 'active')).toEqual([])
    expect(standing('frozen', 'paused')).toEqual([])
  })
})

describe('diffMemberDays: notice', () => {
  const run = (t, p) => kinds([r('a', t)], [r('a', p)], [r('a')])

  it('an end date appearing is notice given; an unknown end date is not', () => {
    expect(run({ leaving_on: '2027-01-14' }, {})).toEqual(['notice_given'])
    expect(run({ leaving_on: '2027-01-14' }, { unknown: ['leaving_on'] })).toEqual([])
    expect(run({}, { cancel_requested_on: '2026-12-05' })).toEqual(['notice_withdrawn'])
  })

  it('a cancellation request appearing is notice given', () => {
    expect(run({ cancel_requested_on: '2026-12-10' }, {})).toEqual(['notice_given'])
  })

  it('a notice date that only changes gives nothing', () => {
    expect(run({ leaving_on: '2027-02-01' }, { leaving_on: '2027-01-14' })).toEqual([])
    expect(run({ leaving_on: '2027-02-01' }, { cancel_requested_on: '2026-12-05' })).toEqual([])
  })

  it('notice is dated today', () => {
    expect(diff([r('a', { leaving_on: '2027-01-14' })], [r('a')], [r('a')])).toEqual([{ contact_id: 'a', occurred_on: '2026-12-11', kind: 'notice_given' }])
  })

  it('leaving_on unknown on today row blocks both notice kinds', () => {
    expect(run({ leaving_on: '2027-01-14', unknown: ['leaving_on'] }, {})).toEqual([])
    expect(run({ unknown: ['leaving_on'] }, { cancel_requested_on: '2026-12-05' })).toEqual([])
  })

  it('leaving_on unknown on the earlier row blocks notice withdrawn', () => {
    expect(run({}, { leaving_on: '2027-01-14', unknown: ['leaving_on'] })).toEqual([])
  })

  it('works with prev2 null', () => {
    expect(diff([r('a', { leaving_on: '2027-01-14' })], [r('a')], null)).toEqual([{ contact_id: 'a', occurred_on: '2026-12-11', kind: 'notice_given' }])
  })
})

describe('diffMemberDays: shape and order', () => {
  it('one member can join and pause in the same answer, with their two dates', () => {
    expect(diff([r('a', { standing: 'paused' })], [r('a')], [])).toEqual([
      { contact_id: 'a', occurred_on: '2026-12-10', kind: 'joined' },
      { contact_id: 'a', occurred_on: '2026-12-11', kind: 'paused' },
    ])
  })

  it('one contact comes back in the kind order', () => {
    const today = [r('a', { standing: 'paused', leaving_on: '2027-01-14' })]
    const prev = [r('a')]
    expect(kinds(today, prev, [])).toEqual(['joined', 'paused', 'notice_given'])
    expect(kinds([r('a', { standing: 'behind' })], [r('a', { standing: 'paused', cancel_requested_on: '2026-12-01' })], [])).toEqual(['joined', 'behind', 'notice_withdrawn'])
  })

  it('several members come back in contact_id order whatever the input order', () => {
    const out = diff([r('c'), r('a'), r('b')], [r('b'), r('c'), r('a')], [r('a')])
    expect(out.map((c) => `${c.contact_id}:${c.kind}`)).toEqual(['b:joined', 'c:joined'])
    const left = diff([], [], [r('z'), r('m'), r('a')])
    expect(left.map((c) => c.contact_id)).toEqual(['a', 'm', 'z'])
  })

  it('a row with no unknown field is tolerated', () => {
    const noUnknown = (id, o = {}) => {
      const row = r(id, o)
      delete row.unknown
      return row
    }
    expect(diff([noUnknown('a', { leaving_on: '2027-01-14' })], [noUnknown('a')], [noUnknown('a')])).toEqual([
      { contact_id: 'a', occurred_on: '2026-12-11', kind: 'notice_given' },
    ])
    expect(diff([r('a', { leaving_on: '2027-01-14', unknown: null })], [r('a', { unknown: null })], null).map((c) => c.kind)).toEqual(['notice_given'])
  })

  it('does not mutate its inputs', () => {
    const freeze = (rows) => Object.freeze(rows.map((x) => Object.freeze({ ...x, unknown: Object.freeze([...(x.unknown ?? [])]) })))
    const today = freeze([r('b', { standing: 'paused' }), r('a')])
    const prev = freeze([r('a'), r('b')])
    const prev2 = freeze([r('c')])
    const copy = JSON.parse(JSON.stringify({ today, prev, prev2 }))
    const out = diffMemberDays({ ...days, today, prev, prev2 })
    expect(out.length).toBeGreaterThan(0)
    expect(JSON.parse(JSON.stringify({ today, prev, prev2 }))).toEqual(copy)
  })
})
