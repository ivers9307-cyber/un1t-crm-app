// RESENDDAY.1 — when a resend goes out.
import { describe, it, expect } from 'vitest'
import { resendDueMs, resendGapSetting } from './campaign-resend-time.js'

const iso = (c, zone) => { const ms = resendDueMs(c, zone); return ms == null ? null : new Date(ms).toISOString() }
const sent = (send_started_at, over = {}) => ({ send_started_at, sent_at: send_started_at, resend_wait_hours: null, ...over })

describe('resendDueMs', () => {
  it('with no wait set: 11:00 the next day on the studio clock', () => {
    expect(iso(sent('2027-01-02T09:30:00Z'), 'Europe/Dublin')).toBe('2027-01-03T11:00:00.000Z')
    expect(iso(sent('2027-07-02T20:00:00Z'), 'Europe/Dublin')).toBe('2027-07-03T10:00:00.000Z')
    expect(iso(sent('2027-01-02T20:00:00Z'), 'Australia/Sydney')).toBe('2027-01-04T00:00:00.000Z')
  })
  it('keeps 11:00 when the clocks change overnight', () => {
    expect(iso(sent('2027-03-27T12:00:00Z'), 'Europe/Dublin')).toBe('2027-03-28T10:00:00.000Z')
  })
  it('counts from the day the send started, however late it finished', () => {
    expect(iso({ send_started_at: '2027-01-02T09:30:00Z', sent_at: '2027-01-03T09:55:00Z', resend_wait_hours: null }, 'Europe/Dublin'))
      .toBe('2027-01-03T11:00:00.000Z')
  })
  it('with a wait set: that many hours after it finished', () => {
    expect(iso(sent('2027-01-02T09:30:00Z', { resend_wait_hours: 48 }), 'Europe/Dublin')).toBe('2027-01-04T09:30:00.000Z')
  })
  it('is null before the send finished', () => {
    expect(iso({ send_started_at: '2027-01-02T09:30:00Z', sent_at: null, resend_wait_hours: null }, 'Europe/Dublin')).toBeNull()
  })
})

describe('resendGapSetting', () => {
  it('is at least 24 hours, whatever the studio has set', () => {
    expect(resendGapSetting({ enabled: false, minHoursBetween: 72 })).toEqual({ enabled: true, minHoursBetween: 24 })
    expect(resendGapSetting({ enabled: true, minHoursBetween: 6 })).toEqual({ enabled: true, minHoursBetween: 24 })
    expect(resendGapSetting({ enabled: true, minHoursBetween: 48 })).toEqual({ enabled: true, minHoursBetween: 48 })
  })
})
