import { describe, it, expect } from 'vitest'
import { signalsFor, SIGNAL_KEYS, DEFAULT_THRESHOLDS } from './signals.js'

const row = (o = {}) => ({ day: '2026-12-11', standing: 'active', leaving_on: null, cancel_requested_on: null, cycle_months: 1, period_end: '2026-12-20',
  member_since: '2026-03-01', member_since_exact: true, attended_30d: 8, attended_prev_30d: 8, attended_90d: 24, noshow_30d: 0, next_booking_on: null, unknown: [], ...o })

describe('signalsFor', () => {
  it('a regular member trips nothing', () => { expect(signalsFor(row())).toEqual([]) })

  it('leaving: an end date inside 45 days, or an open request; not one 46 days out', () => {
    expect(signalsFor(row({ leaving_on: '2027-01-25' }))).toContain('leaving')     // 45 days
    expect(signalsFor(row({ leaving_on: '2027-01-26' }))).not.toContain('leaving') // 46 days
    expect(signalsFor(row({ cancel_requested_on: '2026-12-05' }))).toContain('leaving')
  })
  it('leaving: an end date today trips it, one yesterday does not', () => {
    expect(signalsFor(row({ leaving_on: '2026-12-11' }))).toContain('leaving')
    expect(signalsFor(row({ leaving_on: '2026-12-10' }))).not.toContain('leaving')
  })

  it('absent: no class in 30 days, a member 30 days or more, nothing booked', () => {
    expect(signalsFor(row({ attended_30d: 0 }))).toContain('absent')
    expect(signalsFor(row({ attended_30d: 0, next_booking_on: '2026-12-13' }))).not.toContain('absent')
    expect(signalsFor(row({ attended_30d: 0, member_since: '2026-11-20' }))).not.toContain('absent')
    expect(signalsFor(row({ attended_30d: 0, member_since: '2026-08-01', member_since_exact: false }))).toContain('absent')
  })
  it('absent on a rebuilt day ignores the booking clause', () => {
    expect(signalsFor(row({ attended_30d: 0, unknown: ['next_booking_on'] }))).toContain('absent')
    expect(signalsFor(row({ attended_30d: 0, next_booking_on: '2026-12-13', unknown: ['next_booking_on'] }))).toContain('absent')
  })
  it('absent: exactly 30 days a member trips, 29 does not, no join date does not', () => {
    expect(signalsFor(row({ attended_30d: 0, member_since: '2026-11-11' }))).toContain('absent')
    expect(signalsFor(row({ attended_30d: 0, member_since: '2026-11-12' }))).not.toContain('absent')
    expect(signalsFor(row({ attended_30d: 0, member_since: null }))).not.toContain('absent')
  })

  it('renewal_due: a cycle over a month, the charge inside 30 days, under 4 classes; never a monthly plan', () => {
    expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-03', attended_30d: 3 }))).toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-03', attended_30d: 4 }))).not.toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: 1, period_end: '2026-12-20', attended_30d: 0 }))).not.toContain('renewal_due')
  })
  it('renewal_due: 30 days out trips, 31 does not, a past end does not, nulls do not', () => {
    expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-10', attended_30d: 2 }))).toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-11', attended_30d: 2 }))).not.toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: 3, period_end: '2026-12-10', attended_30d: 2 }))).not.toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: null, period_end: '2027-01-03', attended_30d: 2 }))).not.toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: 3, period_end: '2027-01-03', attended_30d: null }))).not.toContain('renewal_due')
    expect(signalsFor(row({ cycle_months: 3, period_end: null, attended_30d: 2 }))).not.toContain('renewal_due')
  })

  it('no_show: 3 or more and above classes attended', () => {
    expect(signalsFor(row({ noshow_30d: 3, attended_30d: 2 }))).toContain('no_show')
    expect(signalsFor(row({ noshow_30d: 3, attended_30d: 3 }))).not.toContain('no_show')
  })
  it('no_show: fewer than 3, or a null count, trips nothing', () => {
    expect(signalsFor(row({ noshow_30d: 2, attended_30d: 0 }))).not.toContain('no_show')
    expect(signalsFor(row({ noshow_30d: 3, attended_30d: null }))).not.toContain('no_show')
  })

  it('new_not_settling: joined 14 to 42 days ago on an exact date, under one class a week', () => {
    expect(signalsFor(row({ member_since: '2026-11-20', attended_30d: 1 }))).toContain('new_not_settling') // 3 weeks, 1 class
    expect(signalsFor(row({ member_since: '2026-11-20', attended_30d: 3 }))).not.toContain('new_not_settling')
    expect(signalsFor(row({ member_since: '2026-11-20', member_since_exact: false, attended_30d: 1 }))).not.toContain('new_not_settling')
  })
  it('new_not_settling: the window is 14 to 42 days', () => {
    // attended 0 is under any whole-week count of 1 or more
    expect(signalsFor(row({ member_since: '2026-11-28', attended_30d: 0, attended_90d: 0 }))).not.toContain('new_not_settling') // 13
    expect(signalsFor(row({ member_since: '2026-11-27', attended_30d: 1 }))).toContain('new_not_settling') // 14: 2 weeks, 1 class
    expect(signalsFor(row({ member_since: '2026-10-30', attended_30d: 5, attended_90d: 5 }))).toContain('new_not_settling') // 42: 6 weeks
    expect(signalsFor(row({ member_since: '2026-10-29', attended_30d: 0, attended_90d: 0 }))).not.toContain('new_not_settling') // 43
  })
  it('new_not_settling: reads attended_30d to 30 days and attended_90d from 31', () => {
    // 30 days: 4 whole weeks; attended_30d decides
    expect(signalsFor(row({ member_since: '2026-11-11', attended_30d: 3, attended_90d: 20 }))).toContain('new_not_settling')
    expect(signalsFor(row({ member_since: '2026-11-11', attended_30d: 4, attended_90d: 0 }))).not.toContain('new_not_settling')
    // 31 days: 4 whole weeks; attended_90d decides
    expect(signalsFor(row({ member_since: '2026-11-10', attended_30d: 0, attended_90d: 4 }))).not.toContain('new_not_settling')
    expect(signalsFor(row({ member_since: '2026-11-10', attended_30d: 9, attended_90d: 3 }))).toContain('new_not_settling')
  })
  it('new_not_settling: a null count trips nothing', () => {
    expect(signalsFor(row({ member_since: '2026-11-20', attended_30d: null }))).not.toContain('new_not_settling')
    expect(signalsFor(row({ member_since: '2026-11-05', attended_30d: 9, attended_90d: null }))).not.toContain('new_not_settling')
  })

  it('low_use is 1 to 3; dropped is half or less of 6 or more', () => {
    expect(signalsFor(row({ attended_30d: 3 }))).toContain('low_use')
    expect(signalsFor(row({ attended_30d: 4, attended_prev_30d: 8 }))).toEqual(['dropped'])
    expect(signalsFor(row({ attended_30d: 3, attended_prev_30d: 5 }))).not.toContain('dropped')
  })
  it('low_use: 0 and 4 are outside it', () => {
    expect(signalsFor(row({ attended_30d: 0 }))).not.toContain('low_use')
    expect(signalsFor(row({ attended_30d: 4 }))).not.toContain('low_use')
    expect(signalsFor(row({ attended_30d: 1 }))).toContain('low_use')
  })
  it('dropped: exactly half trips, one over half does not, prev under 6 does not', () => {
    expect(signalsFor(row({ attended_30d: 3, attended_prev_30d: 6 }))).toContain('dropped')
    expect(signalsFor(row({ attended_30d: 4, attended_prev_30d: 7 }))).not.toContain('dropped') // 3.5 < 4
    expect(signalsFor(row({ attended_30d: 3, attended_prev_30d: 7 }))).toContain('dropped')
    expect(signalsFor(row({ attended_30d: 2, attended_prev_30d: 5 }))).not.toContain('dropped')
    expect(signalsFor(row({ attended_30d: 2, attended_prev_30d: null }))).not.toContain('dropped')
  })

  it('unknown attendance trips no attendance signal', () => {
    expect(signalsFor(row({ attended_30d: null, attended_prev_30d: null, noshow_30d: null, unknown: ['attended_30d', 'attended_prev_30d', 'noshow_30d'] }))).toEqual([])
  })
  it('a paused or behind member trips nothing', () => {
    expect(signalsFor(row({ standing: 'behind', attended_30d: 0 }))).toEqual([])
    expect(signalsFor(row({ standing: 'paused', leaving_on: '2026-12-20' }))).toEqual([])
  })

  it('several signs at once come back in SIGNAL_KEYS order', () => {
    const out = signalsFor(row({ leaving_on: '2026-12-20', cycle_months: 3, period_end: '2026-12-20', attended_30d: 2, attended_prev_30d: 6, noshow_30d: 4 }))
    expect(out).toEqual(['leaving', 'renewal_due', 'no_show', 'low_use', 'dropped'])
    expect(out).toEqual(SIGNAL_KEYS.filter(k => out.includes(k)))
  })

  it('one threshold handed in changes one answer and leaves the rest at the defaults', () => {
    const r = row({ leaving_on: '2027-01-26' })
    expect(signalsFor(r)).not.toContain('leaving')
    expect(signalsFor(r, { leavingWithinDays: 46 })).toContain('leaving')
    expect(signalsFor(row({ attended_30d: 3, attended_prev_30d: 3 }), { leavingWithinDays: 46 })).toEqual(['low_use'])
  })

  it('an invalid date trips nothing and does not throw', () => {
    const bad = row({ leaving_on: 'soon', member_since: '2026-13-45', period_end: 'x', cycle_months: 3, attended_30d: 0, attended_prev_30d: null })
    expect(() => signalsFor(bad)).not.toThrow()
    expect(signalsFor(bad)).toEqual([])
    expect(signalsFor(row({ day: 'nope', leaving_on: '2026-12-20' }))).toEqual([])
    expect(signalsFor(row({ leaving_on: '2026-02-30' }))).not.toContain('leaving')
  })

  it('does not change the row', () => {
    const r = row({ attended_30d: 0, unknown: ['next_booking_on'] })
    const copy = structuredClone(r)
    signalsFor(r)
    expect(r).toEqual(copy)
  })

  it('both constants are frozen and hold the agreed values', () => {
    expect(Object.isFrozen(SIGNAL_KEYS)).toBe(true)
    expect(Object.isFrozen(DEFAULT_THRESHOLDS)).toBe(true)
    expect(SIGNAL_KEYS).toEqual(['leaving', 'absent', 'renewal_due', 'no_show', 'new_not_settling', 'low_use', 'dropped'])
    expect(DEFAULT_THRESHOLDS).toEqual({ leavingWithinDays: 45, absentMinMemberDays: 30, renewalWithinDays: 30, renewalMaxAttended: 3,
      noShowMin: 3, newMinDays: 14, newMaxDays: 42, lowUseMin: 1, lowUseMax: 3, droppedPrevMin: 6 })
  })
})
