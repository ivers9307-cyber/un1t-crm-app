// CONTACTDATES.1 — a record's DAY, written on its studio's clock.
//
// The contact page wrote its dates with `toLocaleDateString('en-IE')` and no
// zone, so the day was the machine's: UTC on the server, the viewer's own zone
// in the browser. Near a studio's midnight the two disagreed with the studio
// (and with each other: React's hydration error 418 in a client component).
// formatRecordDay writes an instant on the studio's clock, and a plain
// calendar date (a `date` column, "2026-07-14") as written, never re-zoned.
//
// This file moves the machine's zone (process.env.TZ) so that no assertion can
// pass on the machine's own zone: each one names a studio in another zone.
process.env.TZ = 'America/Los_Angeles' // neither studio's zone

import { describe, it, expect, afterEach } from 'vitest'
import { formatRecordDay, zoneForStudio } from './record-time'
import { formatDate, formatShortDateTime } from '@/components/contact/format'
import { formatLastSeen } from './person-view'
import { un1tHeaderRisk } from './contact-un1t-billing'
import { lensRisk } from './contact-lens'

afterEach(() => { process.env.TZ = 'America/Los_Angeles' })
const onMachineIn = (zone) => { process.env.TZ = zone }

const NY = 'America/New_York'
const DUB = 'Europe/Dublin'
// 23:30 on 14 Jul in New York (EDT), already 15 Jul in UTC and in Dublin.
const NY_LAST_HOUR_SUMMER = '2026-07-15T03:30:00.000Z'
// 23:30 on 1 Dec in New York (EST), already 2 Dec in UTC and in Dublin.
const NY_LAST_HOUR_WINTER = '2026-12-02T04:30:00.000Z'
// 00:30 on 15 Jul in Dublin (IST), still 14 Jul in UTC.
const DUB_FIRST_HOUR_SUMMER = '2026-07-14T23:30:00.000Z'

describe('this file can move the machine\'s zone', () => {
  it('or every test below would prove nothing', () => {
    onMachineIn('UTC')
    expect(new Date(NY_LAST_HOUR_SUMMER).getDate()).toBe(15)
    onMachineIn(NY)
    expect(new Date(NY_LAST_HOUR_SUMMER).getDate()).toBe(14)
  })
})

describe('formatRecordDay — an instant is written on its studio\'s clock', () => {
  it.each(['UTC', NY, DUB, 'Asia/Tokyo'])('on a machine in %s, a New York studio\'s last hour is still its own day, summer and winter', (machine) => {
    onMachineIn(machine)
    expect(formatRecordDay(NY_LAST_HOUR_SUMMER, NY)).toBe('14 Jul 2026')
    expect(formatRecordDay(NY_LAST_HOUR_WINTER, NY)).toBe('1 Dec 2026')
    expect(formatRecordDay(DUB_FIRST_HOUR_SUMMER, DUB)).toBe('15 Jul 2026')
  })

  it('no zone handed over is the platform\'s clock, never the machine\'s', () => {
    onMachineIn('UTC')
    expect(formatRecordDay(DUB_FIRST_HOUR_SUMMER, null)).toBe('15 Jul 2026')
    onMachineIn(NY)
    expect(formatRecordDay(NY_LAST_HOUR_SUMMER, undefined)).toBe('15 Jul 2026')
  })

  it('takes the site\'s own options (the cancellation chip\'s short date)', () => {
    onMachineIn('UTC')
    expect(formatRecordDay(NY_LAST_HOUR_SUMMER, NY, { day: 'numeric', month: 'numeric', year: 'numeric' })).toBe('14/7/2026')
  })

  it('nothing, or something unreadable, is null (each caller keeps its own fallback)', () => {
    expect(formatRecordDay(null, NY)).toBeNull()
    expect(formatRecordDay('', NY)).toBeNull()
    expect(formatRecordDay('not a date', NY)).toBeNull()
    expect(formatRecordDay('2026-02-30', NY)).toBeNull()
  })
})

describe('formatRecordDay — a calendar date is written as it is, never re-zoned', () => {
  it.each(['UTC', NY, 'Pacific/Honolulu', 'Asia/Tokyo'])('a date column\'s 14 Jul is 14 Jul on a machine in %s, whatever the studio', (machine) => {
    onMachineIn(machine)
    expect(formatRecordDay('2026-07-14', NY)).toBe('14 Jul 2026')
    expect(formatRecordDay('2026-12-01', 'Pacific/Kiritimati')).toBe('1 Dec 2026')
    expect(formatRecordDay('2026-07-14', null)).toBe('14 Jul 2026')
  })
})

describe('zoneForStudio — the zone of the studio a record was filed at', () => {
  const S = 'a0000000-0000-4000-8000-00000000000e'
  it('reads a plain object (what a client component receives) or a Map (what the page holds)', () => {
    expect(zoneForStudio({ [S]: NY }, S, DUB)).toBe(NY)
    expect(zoneForStudio(new Map([[S, NY]]), S, DUB)).toBe(NY)
  })
  it('a record with no studio, or a studio with no zone handed over, takes the fallback', () => {
    expect(zoneForStudio({ [S]: NY }, null, DUB)).toBe(DUB)
    expect(zoneForStudio({}, S, DUB)).toBe(DUB)
    expect(zoneForStudio(null, S, DUB)).toBe(DUB)
    expect(zoneForStudio(null, S)).toBeNull()
  })
})

describe('the contact page\'s shared helpers take the studio\'s zone', () => {
  it('formatDate: the studio\'s day, or null as before', () => {
    onMachineIn('UTC')
    expect(formatDate(NY_LAST_HOUR_SUMMER, NY)).toBe('14 Jul 2026')
    expect(formatDate(DUB_FIRST_HOUR_SUMMER, DUB)).toBe('15 Jul 2026')
    expect(formatDate(null, NY)).toBeNull()
    expect(formatDate('garbage', NY)).toBeNull()
  })

  it('formatLastSeen: the studio\'s day, or "Never" as before', () => {
    onMachineIn('UTC')
    expect(formatLastSeen(NY_LAST_HOUR_WINTER, NY)).toBe('1 Dec 2026')
    expect(formatLastSeen(DUB_FIRST_HOUR_SUMMER, DUB)).toBe('15 Jul 2026')
    expect(formatLastSeen(null, NY)).toBe('Never')
    expect(formatLastSeen('garbage', NY)).toBe('Never')
  })

  it('with no zone (the Pulse page\'s journey lane) both are on the platform\'s clock, not the machine\'s', () => {
    onMachineIn(NY)
    expect(formatDate(DUB_FIRST_HOUR_SUMMER)).toBe('15 Jul 2026')
    expect(formatLastSeen(DUB_FIRST_HOUR_SUMMER)).toBe('15 Jul 2026')
  })

  it('formatShortDateTime: the WhatsApp card\'s day and time on the studio\'s clock, its zone named only for a viewer elsewhere', () => {
    onMachineIn('UTC')
    expect(formatShortDateTime(NY_LAST_HOUR_SUMMER, NY)).toBe('14 Jul, 23:30')
    expect(formatShortDateTime(NY_LAST_HOUR_WINTER, NY, DUB)).toBe('1 Dec, 23:30 EST')
    expect(formatShortDateTime(DUB_FIRST_HOUR_SUMMER, DUB, DUB)).toBe('15 Jul, 00:30')
    expect(formatShortDateTime(null, DUB)).toBe('')
  })

  it('un1tHeaderRisk: "overdue since" is on the overdue studio\'s clock', () => {
    onMachineIn('UTC')
    const S = 'a0000000-0000-4000-8000-00000000000e'
    const billing = { overdue: true, studios: [{ locationId: S, locationName: 'Studio NY', pastDues: [{ since: NY_LAST_HOUR_SUMMER }] }] }
    expect(un1tHeaderRisk(billing, { [S]: NY }).title).toBe('Payment overdue on un1t.online at Studio NY since 14 Jul 2026')
    // No zones handed over: the platform's clock (Dublin's 15 Jul), not the machine's.
    onMachineIn(NY)
    expect(un1tHeaderRisk(billing).title).toBe('Payment overdue on un1t.online at Studio NY since 15 Jul 2026')
  })

  it('lensRisk hands the zones on, for one studio and for a studio picked by the lens', () => {
    onMachineIn('UTC')
    const S = 'a0000000-0000-4000-8000-00000000000e'
    const G = 'a0000000-0000-4000-8000-00000000000d'
    const un1tBilling = { overdue: true, studios: [{ locationId: S, locationName: 'Studio NY', pastDues: [{ since: NY_LAST_HOUR_WINTER }] }] }
    const zones = new Map([[S, NY]])
    expect(lensRisk({ lensId: S, memberships: [], un1tBilling, zones }).title).toContain('since 1 Dec 2026')
    const memberships = [{ locationId: G, platform: 'glofox' }, { locationId: S, platform: 'un1t_online' }]
    expect(lensRisk({ lensId: S, memberships, un1tBilling, zones }).title).toContain('since 1 Dec 2026')
  })
})
