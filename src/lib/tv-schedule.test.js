// TVDATE.1 — the schedule library: short code, schedule input, today's row.
// The database is the recording double of tv-admin.test-helpers.js, not
// createFakeDb: that one reads supabase/schema/snapshot.json, which does not
// know tv_scheduled_content until mig 879 is applied and the snapshot refreshed.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn() }))

import { logError } from '@/lib/log'
import { todayStrIn } from '@/lib/location-time'
import {
  TV_SCHEDULE_COLUMNS, TV_SCHEDULE_MAX_DAYS_AHEAD, TvScheduleSchema,
  normaliseTvCode, validateScheduleInput, readTodaysScheduled, stampTodayOverridden,
} from './tv-schedule.js'
import { makeFakeDb } from './tv-admin.test-helpers.js'

const LOC = 'a0000000-0000-4000-8000-0000000000a1'
const OTHER = 'a0000000-0000-4000-8000-0000000000b2'
const TV = 'e0000000-0000-4000-8000-0000000000e1'
const ctx = { locationId: LOC, today: '2026-12-01' }

beforeEach(() => vi.clearAllMocks())

describe('constants', () => {
  it('are the agreed values', () => {
    expect(TV_SCHEDULE_COLUMNS).toBe('id, tv_display_id, show_on, source_ref, label, updated_at, overridden_at')
    expect(TV_SCHEDULE_MAX_DAYS_AHEAD).toBe(366)
  })
})

describe('normaliseTvCode', () => {
  it('normalises a typed code', () => {
    expect(normaliseTvCode(' k7m3qp ')).toBe('K7M3QP')
    expect(normaliseTvCode('K7M3Q')).toBeNull()
    expect(normaliseTvCode('K7M3QPX')).toBeNull()
    expect(normaliseTvCode('K7M3QO')).toBeNull()
    expect(normaliseTvCode('K7M3Q1')).toBeNull()
    expect(normaliseTvCode('K7M3QI')).toBeNull()
    expect(normaliseTvCode('K7M3QL')).toBeNull()
    expect(normaliseTvCode('K7M3Q0')).toBeNull()
    expect(normaliseTvCode('cast')).toBeNull()
    expect(normaliseTvCode(undefined)).toBeNull()
    expect(normaliseTvCode(123456)).toBeNull()
  })
})

describe('validateScheduleInput', () => {
  it('accepts today and the last day within the limit, and returns the cleaned value', () => {
    const a = validateScheduleInput({ show_on: '2026-12-01', source_ref: `${LOC}/a.png` }, ctx)
    expect(a).toEqual({ ok: true, value: { show_on: '2026-12-01', source_ref: `${LOC}/a.png`, label: null } })
    expect(validateScheduleInput({ show_on: '2027-12-02', source_ref: `${LOC}/a.png`, label: ' Sale ' }, ctx))
      .toEqual({ ok: true, value: { show_on: '2027-12-02', source_ref: `${LOC}/a.png`, label: 'Sale' } })
  })
  it.each(['2026-11-30', '2026-02-30', 'tomorrow', '2027-12-03', '', undefined, '2026-12-1'])('rejects the date %s', (d) => {
    expect(validateScheduleInput({ show_on: d, source_ref: `${LOC}/a.png` }, ctx).ok).toBe(false)
  })
  it('rejects a photo from another studio folder, traversal and nothing', () => {
    expect(validateScheduleInput({ show_on: '2026-12-01', source_ref: `${OTHER}/a.png` }, ctx).ok).toBe(false)
    expect(validateScheduleInput({ show_on: '2026-12-01', source_ref: `${LOC}/../${OTHER}/a.png` }, ctx).ok).toBe(false)
    expect(validateScheduleInput({ show_on: '2026-12-01', source_ref: '' }, ctx).ok).toBe(false)
    expect(validateScheduleInput({ show_on: '2026-12-01' }, ctx).ok).toBe(false)
  })
})

describe('TvScheduleSchema', () => {
  it('takes a date, a ref and an optional nullable label', () => {
    expect(TvScheduleSchema.safeParse({ show_on: '2026-12-01', source_ref: 'x' }).success).toBe(true)
    expect(TvScheduleSchema.safeParse({ show_on: '2026-12-01', source_ref: 'x', label: null }).success).toBe(true)
    expect(TvScheduleSchema.safeParse({ show_on: '2026-12-01', source_ref: '' }).success).toBe(false)
    expect(TvScheduleSchema.safeParse({ show_on: '2026-12-01', source_ref: 'x'.repeat(501) }).success).toBe(false)
    expect(TvScheduleSchema.safeParse({ show_on: '2026-12-01', source_ref: 'x', label: 'y'.repeat(201) }).success).toBe(false)
  })
})

describe('readTodaysScheduled', () => {
  it('reads the TV\'s row for today that has not been overridden', async () => {
    const row = { id: 's1', tv_display_id: TV, show_on: '2026-12-01', source_ref: `${LOC}/a.png` }
    const db = makeFakeDb(() => ({ data: row, error: null }))
    expect(await readTodaysScheduled(db, TV, '2026-12-01')).toEqual({ row, error: null })
    const c = db.calls[0]
    expect(c.table).toBe('tv_scheduled_content')
    expect(c.columns).toBe(TV_SCHEDULE_COLUMNS)
    expect(c.filters).toEqual([['eq', 'tv_display_id', TV], ['eq', 'show_on', '2026-12-01'], ['is', 'overridden_at', null]])
    expect(c.terminal).toBe('maybeSingle')
  })
  it('answers row null for no row and passes a read error through', async () => {
    expect(await readTodaysScheduled(makeFakeDb(() => ({ data: null, error: null })), TV, '2026-12-01')).toEqual({ row: null, error: null })
    const error = { message: 'boom' }
    expect(await readTodaysScheduled(makeFakeDb(() => ({ data: null, error })), TV, '2026-12-01')).toEqual({ row: null, error })
  })
})

describe('stampTodayOverridden', () => {
  it('stamps only today\'s not-yet-overridden row for that TV', async () => {
    const db = makeFakeDb()
    await expect(stampTodayOverridden(db, TV, '2026-12-01')).resolves.toBeUndefined()
    const c = db.calls[0]
    expect(c.op).toBe('update')
    expect(c.table).toBe('tv_scheduled_content')
    expect(Object.keys(c.payload)).toEqual(['overridden_at'])
    expect(Number.isNaN(Date.parse(c.payload.overridden_at))).toBe(false)
    expect(c.filters).toEqual([['eq', 'tv_display_id', TV], ['eq', 'show_on', '2026-12-01'], ['is', 'overridden_at', null]])
  })
  it('never throws when the write fails, and logs it', async () => {
    const db = makeFakeDb(() => ({ data: null, error: { message: 'boom' } }))
    await expect(stampTodayOverridden(db, TV, '2026-12-01')).resolves.toBeUndefined()
    expect(logError).toHaveBeenCalledWith('tv-schedule', expect.any(String), expect.anything())
  })
  it('never throws when the client itself throws', async () => {
    const db = { from() { throw new Error('down') } }
    await expect(stampTodayOverridden(db, TV, '2026-12-01')).resolves.toBeUndefined()
    expect(logError).toHaveBeenCalled()
  })
})

describe('the studio date', () => {
  it('is not the server date', () => {
    expect(todayStrIn('Asia/Dubai', Date.parse('2026-12-01T23:30:00Z'))).toBe('2026-12-02')
  })
})
