// TVDATE.1 — the phone TV screen's pure rules: date label, selectable range,
// "On now" and which push choices each tab offers. Pure strings: any TZ.

import { describe, it, expect } from 'vitest'
import {
  formatScheduleDate, addDays, scheduleDateRange, onNowState, whenChoicesFor, comingUpRow, datePickerState,
} from './tv-schedule'

describe('formatScheduleDate', () => {
  it('writes the weekday, day and month straight from the string', () => {
    expect(formatScheduleDate('2026-12-01')).toBe('Tue 1 Dec')
    expect(formatScheduleDate('2026-01-31')).toBe('Sat 31 Jan')
  })
})

describe('addDays', () => {
  it('crosses month, year and leap boundaries', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
  })
})

describe('scheduleDateRange', () => {
  it('starts on the studio\'s today and ends 366 days later', () => {
    expect(scheduleDateRange('2026-11-30')).toEqual({ min: '2026-11-30', max: '2027-12-01' })
    expect(scheduleDateRange('2027-12-01')).toEqual({ min: '2027-12-01', max: '2028-12-01' })
  })
  it('without today there is no range yet', () => {
    expect(scheduleDateRange(null)).toBeNull()
  })
})

describe('onNowState', () => {
  const content = { source_type: 'storage', label: 'Welcome' }
  it('a dated image for today wins over what was pushed', () => {
    const tv = { scheduled_today: { id: 'e1', label: 'Xmas' }, content }
    expect(onNowState(tv)).toEqual({ kind: 'scheduled', text: 'Scheduled for today · Xmas', live: true })
  })
  it('a dated image with no label still reads as scheduled', () => {
    expect(onNowState({ scheduled_today: { id: 'e1', label: null }, content: null }).text).toBe('Scheduled for today')
  })
  it('otherwise the pushed content, by its label or type', () => {
    expect(onNowState({ scheduled_today: null, content })).toEqual({ kind: 'pushed', text: 'Welcome', live: true })
    expect(onNowState({ content: { source_type: 'url', label: null } }).text).toBe('Showing url')
  })
  it('otherwise idle', () => {
    expect(onNowState({ scheduled_today: null, content: null })).toEqual({ kind: 'idle', text: 'Idle screen', live: false })
    expect(onNowState({})).toEqual({ kind: 'idle', text: 'Idle screen', live: false })
  })
})

describe('whenChoicesFor', () => {
  it('Photo offers Now and On a date; URL offers Now only', () => {
    expect(whenChoicesFor('photo')).toEqual(['now', 'date'])
    expect(whenChoicesFor('url')).toEqual(['now'])
  })
})

describe('comingUpRow', () => {
  const e = { id: 'a', show_on: '2026-11-30', label: 'Xmas', overridden_at: null }
  it('today reads Today; a later day reads its date', () => {
    expect(comingUpRow(e, '2026-11-30').dayLabel).toBe('Today')
    expect(comingUpRow({ ...e, show_on: '2026-12-01' }, '2026-11-30').dayLabel).toBe('Tue 1 Dec')
  })
  it('marks only today\'s replaced row as replaced by a manual push', () => {
    expect(comingUpRow({ ...e, overridden_at: '2026-11-30T09:00:00Z' }, '2026-11-30').replaced).toBe(true)
    expect(comingUpRow(e, '2026-11-30').replaced).toBe(false)
    expect(comingUpRow({ ...e, show_on: '2026-12-01', overridden_at: '2026-11-30T09:00:00Z' }, '2026-11-30').replaced).toBe(false)
  })
})

describe('datePickerState', () => {
  it('a read in flight is loading, even after an earlier failure', () => {
    expect(datePickerState({ loading: true, error: null, today: null })).toBe('loading')
    expect(datePickerState({ loading: true, error: 'x', today: null })).toBe('loading')
  })
  it('a failed read with no date is an error to retry', () => {
    expect(datePickerState({ loading: false, error: 'Network error', today: null })).toBe('error')
  })
  it('a known today is ready', () => {
    expect(datePickerState({ loading: false, error: null, today: '2026-11-30' })).toBe('ready')
  })
  it('no today and no error yet (the read has not started) is still loading, never a dead end', () => {
    expect(datePickerState({ loading: false, error: null, today: null })).toBe('loading')
  })
})
