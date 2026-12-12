// MIACARE.1: after a cancellation, the next sessions of the same class.
import { describe, it, expect, vi } from 'vitest'
import {
  MAX_REBOOK_SESSIONS, REBOOK_NOTE, pickRebookSessions, withRebookOptions, addRebookOptions,
} from './rebook-options'

const row = (event_id, name, extra = {}) => ({ event_id, name, time: 'Thu 10 Dec, 18:00', full: false, ...extra })

const WEEK = [
  row('e1', 'LIFT45'),
  row('e2', 'SWEAT45'),
  row('e3', 'LIFT45'),
  row('e4', 'LIFT45'),
  row('e5', 'LIFT45'),
]

describe('pickRebookSessions', () => {
  it('gives the next two sessions of the same class, earliest first, as the list gave them', () => {
    const picked = pickRebookSessions(WEEK, { className: 'LIFT45', cancelledEventId: 'e1' })
    expect(picked).toEqual([WEEK[2], WEEK[3]])
    expect(picked).toHaveLength(MAX_REBOOK_SESSIONS)
  })

  it('never offers the session that was just cancelled', () => {
    const picked = pickRebookSessions(WEEK, { className: 'LIFT45', cancelledEventId: 'e3' })
    expect(picked.map((c) => c.event_id)).toEqual(['e1', 'e4'])
  })

  it('never offers a full session', () => {
    const classes = [row('e1', 'LIFT45'), row('e3', 'LIFT45', { full: true }), row('e4', 'LIFT45')]
    expect(pickRebookSessions(classes, { className: 'LIFT45', cancelledEventId: 'e1' }).map((c) => c.event_id)).toEqual(['e4'])
  })

  it('never offers a session the member already holds', () => {
    const picked = pickRebookSessions(WEEK, { className: 'LIFT45', cancelledEventId: 'e1', alreadyBooked: ['e3'] })
    expect(picked.map((c) => c.event_id)).toEqual(['e4', 'e5'])
  })

  it('matches the name whatever its case or spacing, and nothing that only resembles it', () => {
    const classes = [row('e1', 'Lift45'), row('e2', ' lift45  '), row('e3', 'LIFT45 PLUS'), row('e4', 'LIFT 45')]
    expect(pickRebookSessions(classes, { className: 'LIFT45', cancelledEventId: 'e0' }).map((c) => c.event_id)).toEqual(['e1', 'e2'])
  })

  it('gives nothing when there is no other session of that class', () => {
    expect(pickRebookSessions(WEEK, { className: 'SWEAT45', cancelledEventId: 'e2' })).toEqual([])
  })

  it('gives nothing when the cancelled class has no name, or only the placeholder', () => {
    expect(pickRebookSessions(WEEK, { className: '', cancelledEventId: 'e1' })).toEqual([])
    expect(pickRebookSessions(WEEK, { className: null, cancelledEventId: 'e1' })).toEqual([])
    expect(pickRebookSessions([row('e1', 'Class'), row('e2', 'Class')], { className: 'Class', cancelledEventId: 'e1' })).toEqual([])
  })

  it('gives nothing when the cancelled session is not known: it could be offered straight back', () => {
    expect(pickRebookSessions(WEEK, { className: 'LIFT45', cancelledEventId: null })).toEqual([])
    expect(pickRebookSessions(WEEK, { className: 'LIFT45' })).toEqual([])
    expect(pickRebookSessions(WEEK, { className: 'LIFT45', cancelledEventId: '' })).toEqual([])
  })

  it('skips a row with no id, and reads a list that is not a list as empty', () => {
    expect(pickRebookSessions([{ name: 'LIFT45' }, null, row('e9', 'LIFT45')], { className: 'LIFT45', cancelledEventId: 'e1' }).map((c) => c.event_id)).toEqual(['e9'])
    expect(pickRebookSessions(undefined, { className: 'LIFT45', cancelledEventId: 'e1' })).toEqual([])
    expect(pickRebookSessions({ classes: WEEK }, { className: 'LIFT45', cancelledEventId: 'e1' })).toEqual([])
  })

  it('compares ids as text, so a number and its text are the same session', () => {
    const classes = [row(101, 'LIFT45'), row(102, 'LIFT45')]
    expect(pickRebookSessions(classes, { className: 'LIFT45', cancelledEventId: '101' }).map((c) => c.event_id)).toEqual([102])
  })
})

describe('withRebookOptions', () => {
  const done = { cancelled: true, class_name: 'LIFT45', class_time: 'Thu 10 Dec, 18:00' }

  it('adds the sessions and the note beside a completed cancellation, and changes nothing else', () => {
    const out = withRebookOptions(done, [WEEK[2], WEEK[3]])
    expect(out).toEqual({ ...done, other_sessions: { note: REBOOK_NOTE, classes: [WEEK[2], WEEK[3]] } })
    expect(done).not.toHaveProperty('other_sessions')
  })

  it('adds nothing when there are no sessions', () => {
    expect(withRebookOptions(done, [])).toBe(done)
    expect(withRebookOptions(done, null)).toBe(done)
  })

  it('adds nothing to a cancellation that did not go through, or went to the team', () => {
    for (const result of [
      { cancelled: false, reason: 'CANCELLATION_FAILED' },
      { requested: true, message: 'Queued for the team to confirm.' },
      { cancelled: false, needs_confirmation: 'late_cancel_fee' },
      { cancelled: false, pending_approval: true },
      null,
    ]) expect(withRebookOptions(result, [WEEK[2]])).toBe(result)
  })

  it('never carries more than two', () => {
    expect(withRebookOptions(done, WEEK).other_sessions.classes).toHaveLength(2)
  })
})

describe('REBOOK_NOTE', () => {
  it('says these are not the class cancelled, to book only on a yes, and not to press', () => {
    expect(REBOOK_NOTE).toMatch(/not the one cancelled/)
    expect(REBOOK_NOTE).toMatch(/only after a clear yes/)
    expect(REBOOK_NOTE).toMatch(/Do not press/)
  })

  it('has no long dash', () => {
    expect(REBOOK_NOTE).not.toMatch(/[–—]/)
  })
})

describe('addRebookOptions', () => {
  const done = { cancelled: true, class_name: 'LIFT45', class_time: 'Thu 10 Dec, 18:00' }
  const of = { className: 'LIFT45', cancelledEventId: 'e1' }

  it('reads the class list once and adds the sessions', async () => {
    const read = vi.fn().mockResolvedValue(WEEK)
    const out = await addRebookOptions(done, of, read)
    expect(read).toHaveBeenCalledTimes(1)
    expect(out.other_sessions.classes.map((c) => c.event_id)).toEqual(['e3', 'e4'])
    expect(out.cancelled).toBe(true)
  })

  it('reads nothing for a cancellation that did not go through', async () => {
    const read = vi.fn().mockResolvedValue(WEEK)
    const failed = { cancelled: false, reason: 'CANCELLATION_FAILED' }
    expect(await addRebookOptions(failed, of, read)).toBe(failed)
    expect(read).not.toHaveBeenCalled()
  })

  it('a read that throws leaves the cancellation exactly as it was', async () => {
    expect(await addRebookOptions(done, of, vi.fn().mockRejectedValue(new Error('timetable down')))).toBe(done)
  })

  it('a read that gives nothing, or something that is not a list, leaves it as it was', async () => {
    expect(await addRebookOptions(done, of, async () => null)).toBe(done)
    expect(await addRebookOptions(done, of, async () => ({ error: 'list_failed' }))).toBe(done)
  })

  it('no reader, nothing added', async () => {
    expect(await addRebookOptions(done, of, undefined)).toBe(done)
  })
})
