// MCPAGENT.2 — when a job is due, and who gets to run it.
//
// The plan's Review Focus cases live here:
//   1. a run that died mid-flight (a stale `running` row) is swept to `failed`
//      and retried inside the window, and not after the third attempt;
//   2. two overlapping cron passes: one scheduled run a day. The unique claim
//      and the conditional retry update decide, never a read-then-write;
//   5. daylight-saving days and a studio in another zone: a 07:00 job is due
//      once on the 23-hour day and once on the 25-hour day, by the studio's
//      own zone.
import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

import { logError, logWarn } from '@/lib/log'
import { LATE_LIMIT_MINUTES, MAX_SCHEDULED_ATTEMPTS, RUN_REQUEST_MAX_AGE_MINUTES, STALE_RUNNING_MINUTES } from './constants'
import {
  ScheduleReadError, claimManualRun, claimRetry, claimScheduledRun, clearStaleRequests, dueState, finishRun, readDueWork,
  readJobNow, recordMiss, requestIsLive, scheduledDecision, sweepStaleRuns,
} from './schedule'
import {
  ADMIN, AGENT, JOB, JOB_2, NY_AGENT, NY_JOB, NY_STUDIO, ORG, STUDIO, agentRow, jobRow, runRow, scheduleWorld, studioRow,
} from './schedule.test-helpers'

const DUBLIN = 'Europe/Dublin'
const NEW_YORK = 'America/New_York'
const MIN = 60_000
const TICK = 5 * MIN
const at = (iso) => Date.parse(iso)
const job = (over = {}) => jobRow(JOB, AGENT, over)

beforeEach(() => vi.clearAllMocks())

/**
 * Every 5-minute cron tick from `fromIso` to `toIso` whose studio-local date is
 * `localDate`, with what the scheduler decides at each.
 */
function ticksOfDay({ job: j, zone, localDate, fromIso, toIso, existingRun = null }) {
  const out = []
  for (let nowMs = at(fromIso); nowMs <= at(toIso); nowMs += TICK) {
    const state = dueState({ job: j, zone, nowMs })
    if (state.localDate !== localDate) continue
    out.push({ nowMs, iso: new Date(nowMs).toISOString(), state, decision: scheduledDecision({ job: j, zone, nowMs, existingRun }) })
  }
  return out
}

/** The `start` ticks form one unbroken run of ticks; answers them. */
function oneStartWindow(ticks) {
  const starts = ticks.map((t, i) => (t.decision === 'start' ? i : -1)).filter((i) => i >= 0)
  expect(starts.length).toBeGreaterThan(0)
  expect(starts.at(-1) - starts[0] + 1, 'the start window is contiguous').toBe(starts.length)
  return starts.map((i) => ticks[i])
}

describe('dueState', () => {
  it('reads the date, the ISO weekday and the lateness on the studio clock', () => {
    // Tuesday 1 Dec 2026, 07:10 in Dublin (winter: UTC).
    expect(dueState({ job: job(), zone: DUBLIN, nowMs: at('2026-12-01T07:10:00Z') }))
      .toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: 10 })
  })

  it('is negative before the time and 0 on it', () => {
    expect(dueState({ job: job(), zone: DUBLIN, nowMs: at('2026-12-01T06:59:30Z') }).minutesLate).toBe(-1)
    expect(dueState({ job: job(), zone: DUBLIN, nowMs: at('2026-12-01T07:00:00Z') }).minutesLate).toBe(0)
    expect(dueState({ job: job(), zone: DUBLIN, nowMs: at('2026-12-01T03:00:00Z') }).minutesLate).toBe(-240)
  })

  it('Sunday is 7', () => {
    expect(dueState({ job: job(), zone: DUBLIN, nowMs: at('2026-12-06T12:00:00Z') }).isoWeekday).toBe(7)
  })

  it('uses the studio zone, not the server clock: New York is still on yesterday', () => {
    // 01:00 UTC on 2 Dec is 20:00 on 1 Dec in New York.
    expect(dueState({ job: job({ local_time: '20:00:00' }), zone: NEW_YORK, nowMs: at('2026-12-02T01:00:00Z') }))
      .toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: 0 })
  })

  it('a time it cannot read is never due', () => {
    const state = dueState({ job: job({ local_time: 'soon' }), zone: DUBLIN, nowMs: at('2026-12-01T07:10:00Z') })
    expect(state.minutesLate).toBeNull()
    expect(scheduledDecision({ job: job({ local_time: 'soon' }), zone: DUBLIN, nowMs: at('2026-12-01T07:10:00Z'), existingRun: null })).toBe('wait')
  })
})

describe('scheduledDecision', () => {
  const NOW = at('2026-12-01T07:00:00Z') // Tuesday
  const decide = (over = {}, minutes = 0, existingRun = null) => scheduledDecision({ job: job(over), zone: DUBLIN, nowMs: NOW + minutes * MIN, existingRun })

  it('waits before the time, starts on it and until 180 minutes late', () => {
    expect(decide({}, -1)).toBe('wait')
    expect(decide({}, 0)).toBe('start')
    expect(decide({}, 5)).toBe('start')
    expect(decide({}, LATE_LIMIT_MINUTES)).toBe('start')
  })

  it('181 minutes late is a miss, not a run', () => {
    expect(decide({}, LATE_LIMIT_MINUTES + 1)).toBe('miss')
    expect(decide({}, 600)).toBe('miss')
  })

  it('a day not in `days` waits, however late', () => {
    expect(decide({ days: [1, 3, 4, 5, 6, 7] }, 0)).toBe('wait')
    expect(decide({ days: [1, 3, 4, 5, 6, 7] }, 300)).toBe('wait')
  })

  it('a job switched off neither starts nor is missed', () => {
    expect(decide({ enabled: false }, 0)).toBe('wait')
    expect(decide({ enabled: false }, 300)).toBe('wait')
  })

  it('a run for the day is done: never a second start, never a miss', () => {
    for (const status of ['running', 'ok', 'plain', 'missed', 'skipped_cap', 'skipped_off']) {
      expect(decide({}, 5, { status, attempts: 1 }), status).toBe('done')
      expect(decide({}, 300, { status, attempts: 1 }), status).toBe('done')
    }
  })

  it('a failed run is retried inside the window, at most twice', () => {
    expect(decide({}, 5, { status: 'failed', attempts: 1 })).toBe('retry')
    expect(decide({}, LATE_LIMIT_MINUTES, { status: 'failed', attempts: 2 })).toBe('retry')
    expect(decide({}, 5, { status: 'failed', attempts: MAX_SCHEDULED_ATTEMPTS })).toBe('done')
    expect(decide({}, LATE_LIMIT_MINUTES + 1, { status: 'failed', attempts: 1 })).toBe('done')
    expect(decide({ enabled: false }, 5, { status: 'failed', attempts: 1 })).toBe('done')
  })
})

describe('a job near midnight is judged by its most recent occurrence', () => {
  // Winter in Dublin is UTC. 1 Dec 2026 is a Tuesday, 6 Dec a Sunday.
  const late = (time, over = {}) => job({ local_time: time, ...over })

  it('a 23:57 job is started by the 00:00 tick, for yesterday', () => {
    const j = late('23:57:00')
    const nowMs = at('2026-12-02T00:00:00Z')
    expect(dueState({ job: j, zone: DUBLIN, nowMs })).toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: 3 })
    expect(scheduledDecision({ job: j, zone: DUBLIN, nowMs, existingRun: null })).toBe('start')
    // The tick before it was too early, on the day itself.
    expect(dueState({ job: j, zone: DUBLIN, nowMs: at('2026-12-01T23:55:00Z') })).toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: -2 })
    expect(scheduledDecision({ job: j, zone: DUBLIN, nowMs: at('2026-12-01T23:55:00Z'), existingRun: null })).toBe('wait')
  })

  it('and is started once: a pass every 5 minutes through the night', () => {
    const j = late('23:57:00')
    const runs = new Map()
    for (let nowMs = at('2026-12-01T20:00:00Z'); nowMs <= at('2026-12-02T08:00:00Z'); nowMs += TICK) {
      const { localDate } = dueState({ job: j, zone: DUBLIN, nowMs })
      const existingRun = runs.get(localDate) || null
      if (scheduledDecision({ job: j, zone: DUBLIN, nowMs, existingRun }) === 'start') runs.set(localDate, { status: 'ok', attempts: 1, at: nowMs })
    }
    expect([...runs.keys()]).toEqual(['2026-12-01'])
    expect(new Date(runs.get('2026-12-01').at).toISOString()).toBe('2026-12-02T00:00:00.000Z')
  })

  it('a 22:00 job keeps its whole 180 minutes across midnight: a failed run is retried at 00:30', () => {
    const j = late('22:00:00')
    const failed = { status: 'failed', attempts: 1 }
    const nowMs = at('2026-12-02T00:30:00Z')
    expect(dueState({ job: j, zone: DUBLIN, nowMs })).toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: 150 })
    expect(scheduledDecision({ job: j, zone: DUBLIN, nowMs, existingRun: failed })).toBe('retry')
    expect(scheduledDecision({ job: j, zone: DUBLIN, nowMs: at('2026-12-02T01:00:00Z'), existingRun: failed })).toBe('retry')
    // 181 minutes: the window is over, and the new day's 22:00 has not come.
    expect(dueState({ job: j, zone: DUBLIN, nowMs: at('2026-12-02T01:01:00Z') })).toEqual({ localDate: '2026-12-02', isoWeekday: 3, minutesLate: -1259 })
    expect(scheduledDecision({ job: j, zone: DUBLIN, nowMs: at('2026-12-02T01:01:00Z'), existingRun: null })).toBe('wait')
  })

  it('readDueWork finds the run by the occurrence\'s date, not by today\'s', async () => {
    const failed = runRow({ status: 'failed', error_code: 'run_error', attempts: 1, local_date: '2026-12-01', started_at: '2026-12-01T22:00:00.000Z' })
    const db = scheduleWorld({ jobs: [late('22:00:00')], runs: [failed] })
    const [entry] = await readDueWork(db, at('2026-12-02T00:30:00Z'))
    expect(entry.state).toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: 150 })
    expect(entry.today).toBe('2026-12-02')
    expect(entry.existingRun).toMatchObject({ id: failed.id, status: 'failed' })
    expect(entry.decision).toBe('retry')
  })

  it('yesterday\'s weekday is the one checked: a Sunday-only 23:57 job runs on Monday 00:00', () => {
    const nowMs = at('2026-12-07T00:00:00Z') // Monday
    const sunday = late('23:57:00', { days: [7] })
    expect(dueState({ job: sunday, zone: DUBLIN, nowMs })).toEqual({ localDate: '2026-12-06', isoWeekday: 7, minutesLate: 3 })
    expect(scheduledDecision({ job: sunday, zone: DUBLIN, nowMs, existingRun: null })).toBe('start')
    // A Monday-only job is not started by Sunday's occurrence.
    expect(scheduledDecision({ job: late('23:57:00', { days: [1] }), zone: DUBLIN, nowMs, existingRun: null })).toBe('wait')
  })

  it('a morning job is never judged by yesterday: before its time it waits on today', () => {
    expect(dueState({ job: job(), zone: DUBLIN, nowMs: at('2026-12-02T00:00:00Z') })).toEqual({ localDate: '2026-12-02', isoWeekday: 3, minutesLate: -420 })
  })

  it('by the studio zone: 23:57 in New York is started at 05:00 UTC, for New York\'s yesterday', () => {
    const j = jobRow(NY_JOB, NY_AGENT, { local_time: '23:57:00' })
    expect(dueState({ job: j, zone: NEW_YORK, nowMs: at('2026-12-02T05:00:00Z') })).toEqual({ localDate: '2026-12-01', isoWeekday: 2, minutesLate: 3 })
  })
})

describe('a job does not act for an occurrence that predates it (schedule_from)', () => {
  const decide = (j, iso, existingRun = null) => scheduledDecision({ job: j, zone: DUBLIN, nowMs: at(iso), existingRun })

  it('created at 14:00 for 07:00: no miss today, and it runs tomorrow', () => {
    const j = job({ schedule_from: '2026-12-01T14:00:00.000Z' })
    for (const iso of ['2026-12-01T14:00:00Z', '2026-12-01T14:05:00Z', '2026-12-01T23:55:00Z', '2026-12-02T00:00:00Z', '2026-12-02T06:55:00Z']) {
      expect(decide(j, iso), iso).toBe('wait')
    }
    expect(decide(j, '2026-12-02T07:00:00Z')).toBe('start')
  })

  it('created at 14:00 for 07:00: the pass records no miss', async () => {
    const db = scheduleWorld({ jobs: [job({ schedule_from: '2026-12-01T14:00:00.000Z' })] })
    const [entry] = await readDueWork(db, at('2026-12-01T14:05:00Z'))
    expect(entry.decision).toBe('wait')
  })

  it('created at 09:00 for 07:00: inside the late window, and still not run today', () => {
    const j = job({ schedule_from: '2026-12-01T09:00:00.000Z' })
    expect(decide(j, '2026-12-01T09:00:00Z')).toBe('wait')
    expect(decide(j, '2026-12-01T10:00:00Z')).toBe('wait')
    expect(decide(j, '2026-12-01T10:05:00Z')).toBe('wait')
    expect(decide(j, '2026-12-02T07:00:00Z')).toBe('start')
  })

  it('time changed from 07:00 to 16:00 at 09:00: runs at 16:00 today when today has no run', () => {
    const j = job({ local_time: '16:00:00', schedule_from: '2026-12-01T09:00:00.000Z' })
    expect(decide(j, '2026-12-01T15:55:00Z')).toBe('wait')
    expect(decide(j, '2026-12-01T16:00:00Z')).toBe('start')
    // The 07:00 run already took the day: one scheduled brief a day.
    expect(decide(j, '2026-12-01T16:00:00Z', { status: 'ok', attempts: 1 })).toBe('done')
  })

  it('a failed run of an occurrence that now predates the job is not retried', () => {
    const j = job({ schedule_from: '2026-12-01T07:30:00.000Z' })
    expect(decide(j, '2026-12-01T07:35:00Z', { status: 'failed', attempts: 1 })).toBe('done')
  })

  it('an occurrence due exactly at schedule_from counts', () => {
    expect(decide(job({ schedule_from: '2026-12-01T07:00:00.000Z' }), '2026-12-01T07:00:00Z')).toBe('start')
  })
})

describe('Review Focus 5: daylight-saving days and another zone', () => {
  it('Europe/Dublin, the 23-hour day (2027-03-28): 07:00 starts in exactly one window', () => {
    const ticks = ticksOfDay({ job: job(), zone: DUBLIN, localDate: '2027-03-28', fromIso: '2027-03-27T20:00:00Z', toIso: '2027-03-29T04:00:00Z' })
    expect(ticks).toHaveLength(23 * 12)
    const starts = oneStartWindow(ticks)
    // 07:00 summer time is 06:00 UTC; the window is 0 to 180 minutes late.
    expect(starts[0].iso).toBe('2027-03-28T06:00:00.000Z')
    expect(starts[0].state.minutesLate).toBe(0)
    expect(starts.at(-1).iso).toBe('2027-03-28T09:00:00.000Z')
    expect(starts).toHaveLength(LATE_LIMIT_MINUTES / 5 + 1)
    expect(ticks.filter((t) => t.nowMs < starts[0].nowMs).every((t) => t.decision === 'wait')).toBe(true)
    expect(ticks.filter((t) => t.nowMs > starts.at(-1).nowMs).every((t) => t.decision === 'miss')).toBe(true)
  })

  it('Europe/Dublin, the 25-hour day (2027-10-31): 07:00 starts in exactly one window', () => {
    const ticks = ticksOfDay({ job: job(), zone: DUBLIN, localDate: '2027-10-31', fromIso: '2027-10-30T20:00:00Z', toIso: '2027-11-01T04:00:00Z' })
    expect(ticks).toHaveLength(25 * 12)
    const starts = oneStartWindow(ticks)
    // Winter time again by 07:00: 07:00 UTC.
    expect(starts[0].iso).toBe('2027-10-31T07:00:00.000Z')
    expect(starts.at(-1).iso).toBe('2027-10-31T10:00:00.000Z')
    expect(starts).toHaveLength(LATE_LIMIT_MINUTES / 5 + 1)
  })

  it.each([
    ['2027-03-28', '2027-03-27T20:00:00Z', '2027-03-29T04:00:00Z'],
    ['2027-10-31', '2027-10-30T20:00:00Z', '2027-11-01T04:00:00Z'],
  ])('Europe/Dublin %s: with the run recorded it is never `start` again', (localDate, fromIso, toIso) => {
    for (const status of ['running', 'ok', 'plain', 'failed', 'missed']) {
      const ticks = ticksOfDay({ job: job(), zone: DUBLIN, localDate, fromIso, toIso, existingRun: { status, attempts: 3 } })
      expect(ticks.length).toBeGreaterThan(270)
      expect(ticks.filter((t) => t.decision === 'start' || t.decision === 'miss')).toEqual([])
    }
  })

  it.each([
    ['2027-03-28', '2027-03-27T20:00:00Z', '2027-03-29T04:00:00Z'],
    ['2027-10-31', '2027-10-30T20:00:00Z', '2027-11-01T04:00:00Z'],
  ])('Europe/Dublin %s: a pass every 5 minutes runs the brief once', (localDate, fromIso, toIso) => {
    let existingRun = null
    let started = 0
    for (let nowMs = at(fromIso); nowMs <= at(toIso); nowMs += TICK) {
      if (dueState({ job: job(), zone: DUBLIN, nowMs }).localDate !== localDate) continue
      if (scheduledDecision({ job: job(), zone: DUBLIN, nowMs, existingRun }) === 'start') {
        started += 1
        existingRun = { status: 'ok', attempts: 1 }
      }
    }
    expect(started).toBe(1)
  })

  it('a time inside the spring gap (01:30 does not exist on 2027-03-28) is due from the first instant after it', () => {
    const j = job({ local_time: '01:30:00' })
    const ticks = ticksOfDay({ job: j, zone: DUBLIN, localDate: '2027-03-28', fromIso: '2027-03-27T20:00:00Z', toIso: '2027-03-29T04:00:00Z' })
    const starts = oneStartWindow(ticks)
    // The clocks go from 00:59:59 GMT to 02:00 IST at 01:00 UTC.
    expect(starts[0].iso).toBe('2027-03-28T01:00:00.000Z')
    expect(starts[0].state.minutesLate).toBe(0)
    expect(dueState({ job: j, zone: DUBLIN, nowMs: at('2027-03-28T00:55:00Z') }).minutesLate).toBe(-5)
    expect(starts).toHaveLength(LATE_LIMIT_MINUTES / 5 + 1)
  })

  it('a time that happens twice (01:30 on 2027-10-31) still has exactly one window', () => {
    const j = job({ local_time: '01:30:00' })
    const ticks = ticksOfDay({ job: j, zone: DUBLIN, localDate: '2027-10-31', fromIso: '2027-10-30T20:00:00Z', toIso: '2027-11-01T04:00:00Z' })
    const starts = oneStartWindow(ticks)
    expect(starts).toHaveLength(LATE_LIMIT_MINUTES / 5 + 1)
    expect(starts[0].state.minutesLate).toBe(0)
  })

  it('America/New_York: 07:00 is 12:00 UTC in winter, and starts once', () => {
    const j = jobRow(NY_JOB, NY_AGENT)
    const ticks = ticksOfDay({ job: j, zone: NEW_YORK, localDate: '2026-12-01', fromIso: '2026-11-30T20:00:00Z', toIso: '2026-12-02T12:00:00Z' })
    expect(ticks).toHaveLength(24 * 12)
    const starts = oneStartWindow(ticks)
    expect(starts[0].iso).toBe('2026-12-01T12:00:00.000Z')
    expect(starts.at(-1).iso).toBe('2026-12-01T15:00:00.000Z')
    // At 07:00 in Dublin the New York studio is not due.
    expect(scheduledDecision({ job: j, zone: NEW_YORK, nowMs: at('2026-12-01T07:00:00Z'), existingRun: null })).toBe('wait')
  })

  it('America/New_York changes its clocks on its own days (2027-03-14 and 2027-11-07)', () => {
    const j = jobRow(NY_JOB, NY_AGENT)
    const spring = ticksOfDay({ job: j, zone: NEW_YORK, localDate: '2027-03-14', fromIso: '2027-03-13T20:00:00Z', toIso: '2027-03-15T12:00:00Z' })
    expect(spring).toHaveLength(23 * 12)
    expect(oneStartWindow(spring)[0].iso).toBe('2027-03-14T11:00:00.000Z')
    const autumn = ticksOfDay({ job: j, zone: NEW_YORK, localDate: '2027-11-07', fromIso: '2027-11-06T20:00:00Z', toIso: '2027-11-08T12:00:00Z' })
    expect(autumn).toHaveLength(25 * 12)
    expect(oneStartWindow(autumn)[0].iso).toBe('2027-11-07T12:00:00.000Z')
    // Dublin's spring day is an ordinary day in New York.
    const ordinary = ticksOfDay({ job: j, zone: NEW_YORK, localDate: '2027-03-28', fromIso: '2027-03-27T20:00:00Z', toIso: '2027-03-29T12:00:00Z' })
    expect(ordinary).toHaveLength(24 * 12)
  })
})

describe('Review Focus 2: two passes overlap', () => {
  const NOW = at('2026-12-01T07:00:10Z')

  it('two claims for the same day: the second gets null and one row exists', async () => {
    const db = scheduleWorld()
    const args = { job: job(), agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW }
    const first = await claimScheduledRun(db, args)
    const second = await claimScheduledRun(db, args)
    expect(first).toMatchObject({
      job_id: JOB, agent_id: AGENT, organization_id: ORG, location_id: STUDIO, local_date: '2026-12-01', trigger: 'schedule',
      status: 'running', attempts: 1, started_at: new Date(NOW).toISOString(),
    })
    expect(first.id).toBeTruthy()
    expect(second).toBeNull()
    expect(db.tables.agent_runs).toHaveLength(1)
  })

  it('both passes claiming at once: exactly one wins', async () => {
    const db = scheduleWorld()
    const args = { job: job(), agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW }
    const won = (await Promise.all([claimScheduledRun(db, args), claimScheduledRun(db, args)])).filter(Boolean)
    expect(won).toHaveLength(1)
    expect(db.tables.agent_runs).toHaveLength(1)
  })

  it('another day is its own claim', async () => {
    const db = scheduleWorld()
    const args = { job: job(), agent: agentRow(AGENT, STUDIO), nowMs: NOW }
    expect(await claimScheduledRun(db, { ...args, localDate: '2026-12-01' })).not.toBeNull()
    expect(await claimScheduledRun(db, { ...args, localDate: '2026-12-02' })).not.toBeNull()
  })

  it('a claim that fails for another reason throws: it is not "somebody else has it"', async () => {
    const db = scheduleWorld({ errors: { agent_runs: { insert: { code: '57014', message: 'timeout' } } } })
    await expect(claimScheduledRun(db, { job: job(), agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW }))
      .rejects.toThrow(/claim/)
  })

  it('two retries of the same failed run: the second gets null', async () => {
    const failed = runRow({ status: 'failed', error_code: 'run_error', attempts: 1, finished_at: '2026-12-01T07:01:00.000Z' })
    const db = scheduleWorld({ runs: [failed] })
    const read = { ...failed }
    const first = await claimRetry(db, read, NOW + 5 * MIN)
    const second = await claimRetry(db, read, NOW + 5 * MIN)
    expect(first).toMatchObject({ id: failed.id, status: 'running', attempts: 2, started_at: new Date(NOW + 5 * MIN).toISOString() })
    expect(second).toBeNull()
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'running', attempts: 2, error_code: null, finished_at: null })
  })

  it('a retry read at attempts 1 cannot take a row already at attempts 2', async () => {
    const db = scheduleWorld({ runs: [runRow({ status: 'failed', attempts: 2 })] })
    expect(await claimRetry(db, { id: db.tables.agent_runs[0].id, attempts: 1 }, NOW)).toBeNull()
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', attempts: 2 })
  })

  it('a second miss for the day is ignored', async () => {
    const db = scheduleWorld()
    const args = { job: job(), agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW + 200 * MIN }
    expect(await recordMiss(db, args)).toBe(true)
    expect(await recordMiss(db, args)).toBe(false)
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({
      trigger: 'schedule', status: 'missed', local_date: '2026-12-01', job_id: JOB, agent_id: AGENT, organization_id: ORG, location_id: STUDIO,
      finished_at: new Date(NOW + 200 * MIN).toISOString(),
    })
  })

  it('a run-now request is taken by one pass only', async () => {
    const requested = job({ run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })
    const db = scheduleWorld({ jobs: [requested] })
    const args = { job: { ...requested }, agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW }
    const first = await claimManualRun(db, args)
    const second = await claimManualRun(db, args)
    expect(first).toMatchObject({ trigger: 'manual', requested_by: ADMIN, status: 'running', local_date: '2026-12-01', job_id: JOB })
    expect(second).toBeNull()
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_jobs[0]).toMatchObject({ run_requested_at: null, run_requested_by: null })
  })

  it('a newer run-now request is not cleared by a pass that read the older one', async () => {
    const db = scheduleWorld({ jobs: [job({ run_requested_at: '2026-12-01T09:04:00.000Z', run_requested_by: ADMIN })] })
    const stale = job({ run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })
    expect(await claimManualRun(db, { job: stale, agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW })).toBeNull()
    expect(db.tables.agent_jobs[0].run_requested_at).toBe('2026-12-01T09:04:00.000Z')
    expect(db.tables.agent_runs).toHaveLength(0)
  })

  it('a manual run whose row cannot be written puts the request back and throws', async () => {
    const requested = job({ run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })
    const db = scheduleWorld({ jobs: [requested], errors: { agent_runs: { insert: { code: '57014', message: 'timeout' } } } })
    await expect(claimManualRun(db, { job: { ...requested }, agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: NOW }))
      .rejects.toThrow(/manual/)
    expect(db.tables.agent_jobs[0]).toMatchObject({ run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })
  })
})

describe('a manual run does not block the scheduled one', () => {
  it('the manual row is not a claim, and the day still starts', async () => {
    const requested = job({ run_requested_at: '2026-12-01T06:00:00.000Z', run_requested_by: ADMIN })
    const db = scheduleWorld({ jobs: [requested] })
    const agent = agentRow(AGENT, STUDIO)
    const manual = await claimManualRun(db, { job: { ...requested }, agent, localDate: '2026-12-01', nowMs: at('2026-12-01T06:05:00Z') })
    expect(manual).not.toBeNull()

    // The next pass reads the day's scheduled runs: the manual row is not one.
    const nowMs = at('2026-12-01T07:00:00Z')
    const [entry] = await readDueWork(db, nowMs)
    expect(entry.existingRun).toBeNull()
    expect(entry.decision).toBe('start')
    const scheduled = await claimScheduledRun(db, { job: entry.job, agent, localDate: entry.state.localDate, nowMs })
    expect(scheduled).not.toBeNull()
    expect(db.tables.agent_runs.map((r) => r.trigger).sort()).toEqual(['manual', 'schedule'])
  })

  it('and a second manual run the same day is allowed', async () => {
    const db = scheduleWorld({ runs: [runRow({ trigger: 'manual', status: 'ok' })], jobs: [job({ run_requested_at: '2026-12-01T10:00:00.000Z', run_requested_by: ADMIN })] })
    const run = await claimManualRun(db, { job: { ...db.tables.agent_jobs[0] }, agent: agentRow(AGENT, STUDIO), localDate: '2026-12-01', nowMs: at('2026-12-01T10:05:00Z') })
    expect(run).not.toBeNull()
    expect(db.tables.agent_runs).toHaveLength(2)
  })
})

describe('Review Focus 1: the function died mid-run', () => {
  const STARTED = at('2026-12-01T07:00:00Z')
  const iso = (ms) => new Date(ms).toISOString()

  it('sweeps a `running` row older than 10 minutes to failed (timed_out), and only that', async () => {
    const stale = runRow({ started_at: iso(STARTED) })
    const fresh = runRow({ job_id: JOB_2, started_at: iso(STARTED + 2 * MIN) })
    const finished = runRow({ job_id: NY_JOB, status: 'ok', started_at: iso(STARTED - 60 * MIN), finished_at: iso(STARTED - 59 * MIN) })
    const db = scheduleWorld({ runs: [stale, fresh, finished] })
    const nowMs = STARTED + (STALE_RUNNING_MINUTES + 1) * MIN

    expect(await sweepStaleRuns(db, nowMs)).toBe(1)
    const byId = Object.fromEntries(db.tables.agent_runs.map((r) => [r.id, r]))
    expect(byId[stale.id]).toMatchObject({ status: 'failed', error_code: 'timed_out', finished_at: iso(nowMs) })
    expect(byId[fresh.id]).toMatchObject({ status: 'running', error_code: null })
    expect(byId[finished.id]).toMatchObject({ status: 'ok', finished_at: iso(STARTED - 59 * MIN) })
  })

  it('a run exactly 10 minutes old is left alone', async () => {
    const db = scheduleWorld({ runs: [runRow({ started_at: iso(STARTED) })] })
    expect(await sweepStaleRuns(db, STARTED + STALE_RUNNING_MINUTES * MIN)).toBe(0)
    expect(db.tables.agent_runs[0].status).toBe('running')
  })

  it('a failed sweep throws', async () => {
    const db = scheduleWorld({ errors: { agent_runs: { update: { message: 'boom' } } } })
    await expect(sweepStaleRuns(db, STARTED)).rejects.toBeInstanceOf(ScheduleReadError)
  })

  it('swept, then retried in the same pass, inside the window', async () => {
    const db = scheduleWorld({ runs: [runRow({ started_at: iso(STARTED) })] })
    const nowMs = STARTED + 15 * MIN
    await sweepStaleRuns(db, nowMs)

    const [entry] = await readDueWork(db, nowMs)
    expect(entry.existingRun).toMatchObject({ status: 'failed', attempts: 1 })
    expect(entry.decision).toBe('retry')
    const retried = await claimRetry(db, entry.existingRun, nowMs)
    expect(retried).toMatchObject({ status: 'running', attempts: 2, started_at: iso(nowMs) })
    expect(db.tables.agent_runs).toHaveLength(1)
  })

  it('a crash on every attempt stops at the third: one run and two retries', async () => {
    const db = scheduleWorld()
    let nowMs = STARTED
    const [first] = await readDueWork(db, nowMs)
    await claimScheduledRun(db, { job: first.job, agent: first.agent, localDate: first.state.localDate, nowMs })

    const decisions = []
    for (let pass = 0; pass < 6; pass += 1) {
      nowMs += 15 * MIN // each attempt dies; the next pass finds it stale
      await sweepStaleRuns(db, nowMs)
      const [entry] = await readDueWork(db, nowMs)
      decisions.push(entry.decision)
      if (entry.decision === 'retry') await claimRetry(db, entry.existingRun, nowMs)
    }
    expect(decisions).toEqual(['retry', 'retry', 'done', 'done', 'done', 'done'])
    expect(db.tables.agent_runs).toHaveLength(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'timed_out', attempts: MAX_SCHEDULED_ATTEMPTS })
  })

  it('a run swept after the window is not retried', async () => {
    const db = scheduleWorld({ runs: [runRow({ started_at: iso(STARTED + 175 * MIN) })] })
    const nowMs = STARTED + 190 * MIN
    await sweepStaleRuns(db, nowMs)
    const [entry] = await readDueWork(db, nowMs)
    expect(entry.existingRun.status).toBe('failed')
    expect(entry.decision).toBe('done')
  })
})

describe('a run-now request does not outlive its hour', () => {
  const NOW = at('2026-12-01T12:00:00Z')
  const ago = (minutes) => new Date(NOW - minutes * MIN).toISOString()

  it('the limit is 60 minutes', () => {
    expect(RUN_REQUEST_MAX_AGE_MINUTES).toBe(60)
    expect(requestIsLive(ago(60), NOW)).toBe(true)
    expect(requestIsLive(ago(61), NOW)).toBe(false)
    expect(requestIsLive(null, NOW)).toBe(false)
    expect(requestIsLive('soon', NOW)).toBe(false)
  })

  it('clears requests older than 60 minutes, on any job, and leaves newer ones', async () => {
    const db = scheduleWorld({
      jobs: [
        job({ run_requested_at: ago(61), run_requested_by: ADMIN }),
        jobRow(JOB_2, AGENT, { run_requested_at: ago(59), run_requested_by: ADMIN }),
        jobRow(NY_JOB, NY_AGENT, { enabled: false, run_requested_at: ago(3 * 24 * 60), run_requested_by: ADMIN }),
      ],
    })
    expect(await clearStaleRequests(db, NOW)).toBe(2)
    const byId = Object.fromEntries(db.tables.agent_jobs.map((j) => [j.id, j]))
    expect(byId[JOB]).toMatchObject({ run_requested_at: null, run_requested_by: null })
    expect(byId[NY_JOB]).toMatchObject({ run_requested_at: null, run_requested_by: null })
    expect(byId[JOB_2]).toMatchObject({ run_requested_at: ago(59), run_requested_by: ADMIN })
  })

  it('nothing to clear is 0, and a failed clear throws', async () => {
    expect(await clearStaleRequests(scheduleWorld(), NOW)).toBe(0)
    const db = scheduleWorld({ errors: { agent_jobs: { update: { message: 'boom' } } } })
    await expect(clearStaleRequests(db, NOW)).rejects.toBeInstanceOf(ScheduleReadError)
  })
})

describe('readJobNow', () => {
  it('answers the switch, the removal and the request as they are now', async () => {
    const db = scheduleWorld({ jobs: [job({ enabled: false, run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN })] })
    expect(await readJobNow(db, JOB)).toEqual({
      id: JOB, enabled: false, removed_at: null, run_requested_at: '2026-12-01T09:00:00.000Z', run_requested_by: ADMIN,
    })
    expect(await readJobNow(db, JOB_2)).toBeNull()
  })

  it('a failed read throws', async () => {
    const db = scheduleWorld({ errors: { agent_jobs: { select: { message: 'boom' } } } })
    await expect(readJobNow(db, JOB)).rejects.toThrow(/job/)
  })
})

describe('a retry carries what the row already holds', () => {
  const NOW = at('2026-12-01T07:10:00Z')
  const DOC = { kind: 'todays_classes', title: 'Today', items: [] }

  it('claimRetry answers the earlier spend, error code, brief and brief status', async () => {
    const failed = runRow({
      status: 'failed', error_code: 'delivery_failed', attempts: 1, model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120,
      cost_cents: 0.6, result: DOC, brief_status: 'plain', finished_at: '2026-12-01T07:01:00.000Z',
    })
    const db = scheduleWorld({ runs: [failed] })
    const [entry] = await readDueWork(db, NOW)
    const run = await claimRetry(db, entry.existingRun, NOW)
    expect(run).toMatchObject({
      id: failed.id, status: 'running', attempts: 2, error_code: 'delivery_failed', result: DOC, brief_status: 'plain',
      model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120, cost_cents: 0.6,
    })
    // The row itself is running again, with its spend and its brief untouched.
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'running', error_code: null, cost_cents: 0.6, result: DOC, brief_status: 'plain' })
  })

  it('finishRun writes the earlier attempts plus this one', async () => {
    const db = scheduleWorld({ runs: [runRow({ attempts: 2, input_tokens: 900, output_tokens: 120, cost_cents: 0.6 })] })
    const prior = { input_tokens: 900, output_tokens: 120, cost_cents: 0.6 }
    await finishRun(db, db.tables.agent_runs[0].id, {
      status: 'ok', model: 'claude-sonnet-5-5', input_tokens: 1000, output_tokens: 200, cost_cents: 0.9, doc: DOC,
    }, { nowMs: NOW, prior })
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'ok', input_tokens: 1900, output_tokens: 320, cost_cents: 1.5 })
  })

  it('an attempt that spent nothing keeps the earlier spend and the earlier model', async () => {
    const db = scheduleWorld({ runs: [runRow({ attempts: 2, model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120, cost_cents: 0.6 })] })
    await finishRun(db, db.tables.agent_runs[0].id, { status: 'failed', error_code: 'run_error' }, {
      nowMs: NOW, prior: { model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120, cost_cents: 0.6 },
    })
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', model: 'claude-sonnet-5-5', input_tokens: 900, output_tokens: 120, cost_cents: 0.6 })
  })

  it('the sweep leaves the spend, the brief and its status on the row', async () => {
    const db = scheduleWorld({ runs: [runRow({ attempts: 2, started_at: '2026-12-01T06:50:00.000Z', cost_cents: 0.6, input_tokens: 900, result: DOC, brief_status: 'ok' })] })
    expect(await sweepStaleRuns(db, NOW)).toBe(1)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'timed_out', cost_cents: 0.6, input_tokens: 900, result: DOC, brief_status: 'ok' })
  })
})

describe('finishRun', () => {
  const NOW = at('2026-12-01T07:02:00Z')
  const DOC = { kind: 'todays_classes', title: 'Today', items: [] }

  it('stamps the outcome, the brief and the counts', async () => {
    const db = scheduleWorld({ runs: [runRow()] })
    const ok = await finishRun(db, db.tables.agent_runs[0].id, {
      status: 'ok', error_code: null, model: 'claude-sonnet-5-5', input_tokens: 1200, output_tokens: 300, cost_cents: 1.4, doc: DOC, emailed: 2, skipped: 1,
      failedRecipients: 1,
    }, { nowMs: NOW })
    expect(ok).toBe(true)
    expect(db.tables.agent_runs[0]).toMatchObject({
      status: 'ok', error_code: null, model: 'claude-sonnet-5-5', input_tokens: 1200, output_tokens: 300, cost_cents: 1.4, result: DOC,
      brief_status: 'ok', emailed_count: 2, skipped_recipients: 1, failed_recipients: 1, finished_at: new Date(NOW).toISOString(),
    })
  })

  it.each(['ok', 'plain', 'skipped_cap'])('a stored brief is stamped with its status (%s)', async (status) => {
    const db = scheduleWorld({ runs: [runRow()] })
    await finishRun(db, db.tables.agent_runs[0].id, { status, doc: DOC }, { nowMs: NOW })
    expect(db.tables.agent_runs[0]).toMatchObject({ status, result: DOC, brief_status: status })
  })

  it('a brief that was not delivered keeps the status it would have had', async () => {
    const db = scheduleWorld({ runs: [runRow()] })
    await finishRun(db, db.tables.agent_runs[0].id, { status: 'failed', error_code: 'delivery_failed', doc: DOC, brief_status: 'plain' }, { nowMs: NOW })
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'delivery_failed', result: DOC, brief_status: 'plain' })
  })

  it('a run with no doc and no delivery stores nulls', async () => {
    const db = scheduleWorld({ runs: [runRow()] })
    await finishRun(db, db.tables.agent_runs[0].id, { status: 'failed', error_code: 'run_error' }, { nowMs: NOW })
    expect(db.tables.agent_runs[0]).toMatchObject({
      status: 'failed', error_code: 'run_error', model: null, input_tokens: 0, output_tokens: 0, cost_cents: 0, result: null,
      brief_status: null, emailed_count: null, skipped_recipients: null, failed_recipients: null,
    })
  })

  it('does not overwrite a run the sweep already failed, and says so', async () => {
    const db = scheduleWorld({ runs: [runRow({ status: 'failed', error_code: 'timed_out', finished_at: '2026-12-01T07:11:00.000Z' })] })
    const ok = await finishRun(db, db.tables.agent_runs[0].id, { status: 'ok', doc: DOC, emailed: 1, skipped: 0 }, { nowMs: NOW })
    expect(ok).toBe(false)
    expect(db.tables.agent_runs[0]).toMatchObject({ status: 'failed', error_code: 'timed_out', result: null, finished_at: '2026-12-01T07:11:00.000Z' })
    expect(logWarn).toHaveBeenCalledWith('studio-agents/schedule', expect.stringMatching(/no longer running/), expect.objectContaining({ runId: db.tables.agent_runs[0].id }))
  })

  it('a failed write is tried once more, then logged, never thrown', async () => {
    let failures = 1
    const db = scheduleWorld({ runs: [runRow()], errors: { agent_runs: { update: () => (failures-- > 0 ? { message: 'blip' } : null) } } })
    expect(await finishRun(db, db.tables.agent_runs[0].id, { status: 'ok', doc: DOC }, { nowMs: NOW })).toBe(true)
    expect(db.tables.agent_runs[0].status).toBe('ok')

    const dead = scheduleWorld({ runs: [runRow()], errors: { agent_runs: { update: { message: 'down' } } } })
    expect(await finishRun(dead, dead.tables.agent_runs[0].id, { status: 'ok', doc: DOC }, { nowMs: NOW })).toBe(false)
    expect(logError).toHaveBeenCalledWith('studio-agents/schedule', expect.stringMatching(/not stamped/), expect.anything())
  })
})

describe('readDueWork', () => {
  const NOW = at('2026-12-01T07:00:00Z')

  it('answers each live enabled job with its agent, studio, zone and decision', async () => {
    const db = scheduleWorld({ jobs: [job(), jobRow(NY_JOB, NY_AGENT)] })
    const work = await readDueWork(db, NOW)
    expect(work.map((w) => [w.job.id, w.agent.id, w.studio.id, w.zone, w.state.localDate, w.decision])).toEqual([
      [JOB, AGENT, STUDIO, DUBLIN, '2026-12-01', 'start'],
      [NY_JOB, NY_AGENT, NY_STUDIO, NEW_YORK, '2026-12-01', 'wait'],
    ])
    expect(work[0].studio).toMatchObject({ name: 'Test Studio', organization_id: ORG, features: {} })
  })

  it('leaves out removed and switched-off jobs, and jobs of removed, switched-off or studio-less agents', async () => {
    const id = (n) => `10000000-0000-4000-8000-0000000000${n}`
    const agentId = (n) => `e0000000-0000-4000-8000-0000000000${n}`
    const db = scheduleWorld({
      locations: [studioRow(STUDIO), studioRow(NY_STUDIO, { active: false })],
      agents: [
        agentRow(AGENT, STUDIO),
        agentRow(agentId(11), STUDIO, { enabled: false }),
        agentRow(agentId(12), STUDIO, { removed_at: '2026-11-20T10:00:00.000Z' }),
        agentRow(agentId(13), NY_STUDIO),
      ],
      jobs: [
        job(),
        jobRow(id(21), AGENT, { removed_at: '2026-11-20T10:00:00.000Z' }),
        jobRow(id(22), AGENT, { enabled: false }),
        jobRow(id(23), agentId(11)),
        jobRow(id(24), agentId(12)),
        jobRow(id(25), agentId(13)),
        jobRow(id(26), agentId(99)),
      ],
    })
    expect((await readDueWork(db, NOW)).map((w) => w.job.id)).toEqual([JOB])
  })

  it('matches a run to its job by the job\'s own local date', async () => {
    // 01:00 UTC on 2 Dec: Dublin is on the 2nd, New York still on the 1st.
    const nowMs = at('2026-12-02T01:00:00Z')
    const db = scheduleWorld({
      jobs: [job(), jobRow(NY_JOB, NY_AGENT, { local_time: '20:00:00' })],
      runs: [
        runRow({ status: 'ok', local_date: '2026-12-01' }), // Dublin's run for yesterday
        runRow({ job_id: NY_JOB, agent_id: NY_AGENT, location_id: NY_STUDIO, status: 'ok', local_date: '2026-12-01' }),
        runRow({ job_id: NY_JOB, agent_id: NY_AGENT, location_id: NY_STUDIO, status: 'ok', local_date: '2026-12-01', trigger: 'manual' }),
      ],
    })
    const work = await readDueWork(db, nowMs)
    expect(work[0]).toMatchObject({ state: { localDate: '2026-12-02' }, existingRun: null, decision: 'wait' })
    expect(work[1]).toMatchObject({ state: { localDate: '2026-12-01' }, existingRun: { status: 'ok', trigger: 'schedule' }, decision: 'done' })
  })

  it('reads the jobs in ordered pages and never asks for a stored brief', async () => {
    const db = scheduleWorld()
    await readDueWork(db, NOW)
    const jobRead = db.calls.find((c) => c.table === 'agent_jobs' && c.op === 'select')
    expect(jobRead.orders).toEqual([['id', true]])
    expect(jobRead.range).toEqual([0, 999])
    const runRead = db.calls.find((c) => c.table === 'agent_runs' && c.op === 'select')
    expect(runRead.orders).toEqual([['id', true]])
    expect(runRead.range).toEqual([0, 999])
    expect(runRead.columns.split(',').map((c) => c.trim())).not.toContain('result')
    expect(db.calls.find((c) => c.table === 'locations').columns).not.toMatch(/profiles/)
  })

  it('reads past the first page of jobs', async () => {
    const jobs = Array.from({ length: 1003 }, (_, i) => jobRow(`10000000-0000-4000-8000-${String(i).padStart(12, '0')}`, AGENT))
    const db = scheduleWorld({ jobs })
    const work = await readDueWork(db, NOW)
    expect(work).toHaveLength(1003)
    expect(db.calls.filter((c) => c.table === 'agent_jobs').map((c) => c.range)).toEqual([[0, 999], [1000, 1999]])
  })

  it.each(['agent_jobs', 'studio_agents', 'locations', 'agent_runs'])('a failed %s read throws', async (table) => {
    const db = scheduleWorld({ errors: { [table]: { select: { message: 'boom' } } } })
    await expect(readDueWork(db, NOW)).rejects.toBeInstanceOf(ScheduleReadError)
  })
})

describe('the pass leaves room for a whole run', () => {
  it('stops starting runs early enough that the last one can finish and stamp its cost', async () => {
    const { CRON_BUDGET_MS, RUN_DEADLINE_MS } = await import('./constants.js')
    const { maxDuration } = await import('@/app/api/cron/run-agent-jobs/route.js')
    // 30 s for delivery and the stamp after the run's own deadline.
    expect(CRON_BUDGET_MS + RUN_DEADLINE_MS + 30_000).toBeLessThanOrEqual(maxDuration * 1000)
    // The route's import graph is large: on a loaded machine the first import
    // alone can pass the default 5 s.
  }, 60_000)
})
