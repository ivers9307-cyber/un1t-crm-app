import { describe, it, expect } from 'vitest'
import { CHANGE_LOOKBACK_OK_DAYS, diffMemberDays, lookbackOf } from './member-changes.js'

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

  it('a member missing from prev only has their standing compared with prev2, dated today', () => {
    expect(diff([r('a', { standing: 'paused' })], [], [r('a')])).toEqual([{ contact_id: 'a', occurred_on: '2026-12-11', kind: 'paused' }])
  })

  it('a member in today with no row on prev or prev2 gets nothing', () => {
    expect(diff([r('a', { standing: 'paused' })], [], [])).toEqual([])
    expect(diff([r('a', { leaving_on: '2027-01-14' })], [], [])).toEqual([])
  })

  it('with only prev2 given, absent then present twice is still a join', () => {
    expect(diffMemberDays({ ...days, today: [r('a')], prev: [r('a')], prev2: [] })).toEqual([{ contact_id: 'a', occurred_on: '2026-12-10', kind: 'joined' }])
  })
})

// Replays a presence string (P = has a row, A = no row; day n is 2026-12-0n) the way the
// writer does: each day from the second is compared with up to CHANGE_LOOKBACK_OK_DAYS
// days before it, newest first. Answers every change as 'kind@day'.
function replay(presence, rowOf = () => r('a')) {
  const seq = presence.split(' ')
  const dateOf = (i) => `2026-12-${String(i + 1).padStart(2, '0')}`
  const rowsOf = (i) => (seq[i] === 'P' ? [rowOf(i)] : [])
  const out = []
  for (let d = 1; d < seq.length; d++) {
    const before = []
    for (let k = d - 1; k >= 0 && before.length < CHANGE_LOOKBACK_OK_DAYS; k--) before.push(k)
    out.push(...diffMemberDays({
      day: dateOf(d),
      today: rowsOf(d),
      prevDay: dateOf(before[0]),
      prev: rowsOf(before[0]),
      prev2: before.length > 1 ? rowsOf(before[1]) : null,
      earlier: before.slice(2).map(rowsOf),
    }))
  }
  return out.map((c) => `${c.kind}@${Number(c.occurred_on.slice(-2))}`)
}

describe('diffMemberDays: a sequence of days', () => {
  it('looks back six ok days', () => {
    expect(CHANGE_LOOKBACK_OK_DAYS).toBe(6)
  })

  it('gone one day and back the next is neither a leave nor a join', () => {
    expect(replay('P P A P P')).toEqual([])
  })

  it('seen one day only is neither a join nor a leave', () => {
    expect(replay('A A P A A')).toEqual([])
  })

  it('back for one day between absences is one leave, dated the first day of the second absence', () => {
    expect(replay('P P A P A A')).toEqual(['left@5'])
  })

  it('a join and a leave are dated the first of the two days', () => {
    expect(replay('A A P P')).toEqual(['joined@3'])
    expect(replay('P P A A')).toEqual(['left@3'])
  })

  it('a leave and a later return are both written', () => {
    expect(replay('P P A A P P')).toEqual(['left@3', 'joined@5'])
    expect(replay('P P A A A P P')).toEqual(['left@3', 'joined@6'])
  })

  it('a standing change across a one-day gap is dated the day it is seen, once', () => {
    const at = (i) => r('a', { standing: i === 0 ? 'active' : 'paused' })
    const d3 = diffMemberDays({ day: '2026-12-03', today: [at(2)], prevDay: '2026-12-02', prev: [], prev2: [at(0)] })
    expect(d3).toEqual([{ contact_id: 'a', occurred_on: '2026-12-03', kind: 'paused' }])
    const d4 = diffMemberDays({ day: '2026-12-04', today: [at(3)], prevDay: '2026-12-03', prev: [at(2)], prev2: [], earlier: [[at(0)]] })
    expect(d4).toEqual([])
    expect(replay('P A P P', at)).toEqual(['paused@3'])
  })

  it('a notice change across a one-day gap is dated the day it is seen, once', () => {
    const at = (i) => r('a', i === 0 ? {} : { cancel_requested_on: '2026-12-02' })
    const d3 = diffMemberDays({ day: '2026-12-03', today: [at(2)], prevDay: '2026-12-02', prev: [], prev2: [at(0)] })
    expect(d3).toEqual([{ contact_id: 'a', occurred_on: '2026-12-03', kind: 'notice_given' }])
    const d4 = diffMemberDays({ day: '2026-12-04', today: [at(3)], prevDay: '2026-12-03', prev: [at(2)], prev2: [], earlier: [[at(0)]] })
    expect(d4).toEqual([])
    expect(replay('P A P P', at)).toEqual(['notice_given@3'])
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

  it('an end date seen with today\'s date unknown gives nothing', () => {
    expect(run({ leaving_on: '2027-01-14', unknown: ['leaving_on'] }, {})).toEqual([])
  })

  it('an end date read as unknown on the earlier row and none today gives nothing', () => {
    expect(run({}, { leaving_on: '2027-01-14', unknown: ['leaving_on'] })).toEqual([])
  })

  it('a request appearing while both days\' end dates are unknown is notice given', () => {
    const unknown = ['leaving_on']
    expect(run({ cancel_requested_on: '2026-12-10', unknown }, { unknown })).toEqual(['notice_given'])
  })

  it('an end date counts only when both days\' dates were read', () => {
    expect(run({ leaving_on: '2027-01-14' }, { unknown: ['leaving_on'] })).toEqual([])
    expect(run({ leaving_on: '2027-01-14' }, {})).toEqual(['notice_given'])
  })

  it('a request or an end date appearing where the other already stood gives nothing', () => {
    expect(run({ leaving_on: '2027-01-14', cancel_requested_on: '2026-12-10' }, { leaving_on: '2027-01-14' })).toEqual([])
    expect(run({ leaving_on: '2027-01-14', cancel_requested_on: '2026-12-05' }, { cancel_requested_on: '2026-12-05' })).toEqual([])
  })

  it('a request clearing is withdrawn unless a known end date holds', () => {
    expect(run({ leaving_on: '2027-01-14' }, { leaving_on: '2027-01-14', cancel_requested_on: '2026-12-05' })).toEqual([])
    expect(run({}, { cancel_requested_on: '2026-12-05' })).toEqual(['notice_withdrawn'])
    expect(run({ unknown: ['leaving_on'] }, { cancel_requested_on: '2026-12-05' })).toEqual(['notice_withdrawn'])
  })

  it('an end date clearing, both days read, is withdrawn unless a request holds', () => {
    expect(run({ cancel_requested_on: '2026-12-05' }, { leaving_on: '2027-01-14', cancel_requested_on: '2026-12-05' })).toEqual([])
    expect(run({}, { leaving_on: '2027-01-14' })).toEqual(['notice_withdrawn'])
  })

  it('a request and an end date trading places on one day gives nothing (notice is continuous)', () => {
    expect(run({ cancel_requested_on: '2026-12-10' }, { leaving_on: '2027-01-14' })).toEqual([])
    expect(run({ leaving_on: '2027-01-14' }, { cancel_requested_on: '2026-12-05' })).toEqual([])
  })

  it('a request and an end date appearing on one day give one notice given', () => {
    expect(run({ leaving_on: '2027-01-14', cancel_requested_on: '2026-12-10' }, {})).toEqual(['notice_given'])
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

describe('diffMemberDays: a row whose standing is unknown', () => {
  it('files no standing change when the earlier row names standing unknown', () => {
    expect(kinds([r('a', { standing: 'paused' })], [r('a', { unknown: ['standing'] })], [r('a')])).toEqual([])
    expect(kinds([r('a')], [r('a', { standing: 'behind', unknown: ['standing'] })], [r('a')])).toEqual([])
  })

  it('files no standing change when the later row names standing unknown', () => {
    expect(kinds([r('a', { standing: 'behind', unknown: ['standing'] })], [r('a')], [r('a')])).toEqual([])
  })

  it('still files notice across such a row', () => {
    expect(kinds([r('a', { cancel_requested_on: '2026-12-11', unknown: ['standing'] })], [r('a', { unknown: ['standing'] })], [r('a')])).toEqual(['notice_given'])
  })
})

describe('lookbackOf', () => {
  const rowsByDay = new Map([
    ['2026-12-10', [r('a')]], ['2026-12-09', [r('b')]], ['2026-12-08', [r('c')]],
    ['2026-12-07', []], ['2026-12-06', [r('d')]], ['2026-12-05', [r('e')]], ['2026-12-04', [r('f')]],
  ])

  it('splits the ok days, newest first, into prev, prev2 and the earlier days', () => {
    const okDays = ['2026-12-10', '2026-12-09', '2026-12-08', '2026-12-07', '2026-12-06', '2026-12-05']
    expect(lookbackOf(okDays, rowsByDay)).toEqual({
      prevDay: '2026-12-10',
      prev: [r('a')],
      prev2: [r('b')],
      earlier: [[r('c')], [], [r('d')], [r('e')]],
    })
  })

  it('reads no further back than the look-back, however many days it is handed', () => {
    const okDays = [...rowsByDay.keys()]
    expect(okDays.length).toBeGreaterThan(CHANGE_LOOKBACK_OK_DAYS)
    expect(lookbackOf(okDays, rowsByDay).earlier).toHaveLength(CHANGE_LOOKBACK_OK_DAYS - 2)
  })

  it('with no ok day there is no prev, and with one there is no prev2', () => {
    expect(lookbackOf([], rowsByDay)).toEqual({ prevDay: null, prev: null, prev2: null, earlier: [] })
    expect(lookbackOf(['2026-12-10'], rowsByDay)).toEqual({ prevDay: '2026-12-10', prev: [r('a')], prev2: null, earlier: [] })
  })

  it('an ok day with no rows handed over is an empty day', () => {
    expect(lookbackOf(['2026-11-30', '2026-11-29'], rowsByDay)).toMatchObject({ prev: [], prev2: [] })
  })
})
