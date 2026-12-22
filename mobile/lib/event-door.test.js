import { describe, it, expect } from 'vitest'
import {
  PAY_LABEL, payChip, doorOutcome, undoOutcome, teamOutcome, checkedInAtLabel,
  createScanGate, SAME_CODE_HOLD_MS, holdsTicket, createTapClock, buildDoorView, findOthers, DOOR_FILTERS,
} from './event-door'

// What api() hands a screen: the server's envelope, or one api() minted.
const NETWORK = { success: false, transport: true, error: 'Network error: TypeError: Network request failed' }
const SESSION = { success: false, transport: true, error: 'Network error: could not refresh your session — check your connection and try again' }
const HTML_502 = { success: false, transport: true, status: 502, error: 'Non-JSON response (502)' }

describe('doorOutcome — every tap and scan ends in words', () => {
  it('a first check-in is a success that names the person', () => {
    const o = doorOutcome({ success: true, data: { checked_in: true, already_checked_in: false, name: 'Alex Example' } })
    expect(o).toEqual({ kind: 'checked_in', tone: 'ok', title: 'Alex Example checked in', detail: null })
  })

  it('falls back to the name the screen knows, then to plain words', () => {
    expect(doorOutcome({ success: true, data: { checked_in: true } }, { name: 'Sam Example' }).title).toBe('Sam Example checked in')
    expect(doorOutcome({ success: true, data: { checked_in: true } }).title).toBe('Checked in')
  })

  it('a repeat is its own state: not a success, not an error', () => {
    const o = doorOutcome({ success: true, data: { checked_in: true, already_checked_in: true, name: 'Alex Example' } }, { at: '14:05' })
    expect(o.kind).toBe('already')
    expect(o.tone).toBe('warn')
    expect(o.title).toBe('Already checked in')
    expect(o.detail).toBe('Alex Example · at 14:05')
  })

  it('a repeat with no time on record says who, and no time', () => {
    const o = doorOutcome({ success: true, data: { already_checked_in: true, name: 'Alex Example' } })
    expect(o.detail).toBe('Alex Example')
  })

  it('a request that got no answer does not say for sure what happened, and never shows the raw fetch error', () => {
    for (const res of [NETWORK, SESSION, HTML_502, undefined, null, 'ok']) {
      const o = doorOutcome(res, { name: 'Alex Example' })
      expect(o).toEqual({ kind: 'failed', tone: 'bad', title: 'No answer', detail: 'Alex Example may not be checked in. Check the connection and try again.' })
    }
    expect(doorOutcome(NETWORK).detail).toBe('They may not be checked in. Check the connection and try again.')
  })

  it('a server that answered and failed is a definite failure', () => {
    for (const res of [{ success: false, status: 500, error: 'Could not check them in. Try again.' }, { success: false, status: 504, error: 'HTTP 504' }]) {
      const o = doorOutcome(res)
      expect(o.kind).toBe('failed')
      expect(o.tone).toBe('bad')
      expect(o.title).toBe('Could not check in')
      expect(o.detail).toBe('The server could not take it just now. Try again.')
    }
  })

  it('an unpaid entry says Not paid', () => {
    // The route's own `status` (the entry's) wins over the HTTP one in api().
    const res = { success: false, code: 'not_checkable', status: 'pending_payment', error: 'This entry has not been paid for, so it cannot be checked in.' }
    expect(doorOutcome(res, { name: 'Alex Example' })).toEqual({ kind: 'not_paid', tone: 'bad', title: 'Not paid', detail: 'Alex Example: this entry has not been paid for.' })
    expect(doorOutcome(res).detail).toBe('This entry has not been paid for.')
  })

  it('a cancelled entry says Cancelled', () => {
    const res = { success: false, code: 'not_checkable', status: 'cancelled', error: 'This entry was cancelled, so it cannot be checked in.' }
    expect(doorOutcome(res)).toEqual({ kind: 'cancelled', tone: 'bad', title: 'Cancelled', detail: 'This entry was cancelled.' })
  })

  it('any other refusal gives the server\'s reason', () => {
    expect(doorOutcome({ success: false, code: 'not_checkable', status: 'placed', error: 'This entry cannot be checked in.' }))
      .toEqual({ kind: 'refused', tone: 'bad', title: 'Not checked in', detail: 'This entry cannot be checked in.' })
    expect(doorOutcome({ success: false, status: 400, code: 'bad_token', error: 'Invalid check-in code' }))
      .toEqual({ kind: 'refused', tone: 'bad', title: 'Not checked in', detail: 'Invalid check-in code' })
    expect(doorOutcome({ success: false, status: 403, error: 'Events feature is disabled at this location' }).detail)
      .toBe('Events feature is disabled at this location')
    expect(doorOutcome({ success: false, status: 400 }).detail).toBe('That could not be checked in.')
  })

  it('not found and signed out have their own words', () => {
    expect(doorOutcome({ success: false, status: 404, error: 'Registration not found for this event' }))
      .toEqual({ kind: 'not_found', tone: 'bad', title: 'Not found', detail: 'Nobody on this event matches that.' })
    expect(doorOutcome({ success: false, status: 401, error: 'Unauthorised' }).detail).toBe('You are signed out. Sign in again.')
  })

  it('nothing readable is a failure, never a success', () => {
    for (const res of [undefined, null, {}, { success: false }, { success: 'true' }, 'ok']) {
      const o = doorOutcome(res)
      expect(o.kind).toBe('failed')
      expect(o.tone).toBe('bad')
    }
  })
})

describe('undoOutcome and teamOutcome', () => {
  it('an undo that landed says who is marked not in', () => {
    expect(undoOutcome({ success: true, data: { checked_in: false } }, { name: 'Alex Example' }))
      .toEqual({ kind: 'undone', tone: 'warn', title: 'Alex Example marked not in', detail: null })
  })

  it('an undo that got no answer says they may still be in, not that they are', () => {
    for (const res of [NETWORK, HTML_502, null]) {
      expect(undoOutcome(res, { name: 'Alex Example' }))
        .toEqual({ kind: 'failed', tone: 'bad', title: 'No answer', detail: 'Alex Example may still be checked in. Pull to refresh.' })
    }
    expect(undoOutcome(NETWORK).detail).toBe('They may still be checked in. Pull to refresh.')
  })

  it('an undo the server refused says they are still checked in, and why', () => {
    expect(undoOutcome({ success: false, status: 403, error: 'Events feature is disabled at this location' }, { name: 'Alex Example' }).detail)
      .toBe('Alex Example is still checked in. Events feature is disabled at this location')
    expect(undoOutcome({ success: false, status: 500, error: 'boom' }, {}).detail)
      .toBe('They are still checked in. The server could not take it just now. Try again.')
  })

  it('a whole entry checked in names it', () => {
    expect(teamOutcome({ success: true, data: { checked_in: 3 } }, { label: 'Team Example' }))
      .toEqual({ kind: 'checked_in', tone: 'ok', title: 'Team Example checked in', detail: null })
  })

  it('a whole entry that got no answer does not say for sure', () => {
    expect(teamOutcome(NETWORK, { label: 'Team Example' }))
      .toEqual({ kind: 'failed', tone: 'bad', title: 'No answer', detail: 'They may not be checked in. Check the connection and try again.' })
  })

  it('a whole entry the server refused says so, and why', () => {
    expect(teamOutcome({ success: false, status: 400, error: 'Could not check the team in.' }, { label: '2 people' }).detail)
      .toBe('Could not check the team in.')
    expect(teamOutcome({ success: false, status: 404, error: 'Registration not found for this event' }, {}).detail)
      .toBe('Registration not found for this event')
  })
})

describe('checkedInAtLabel — the event studio\'s clock', () => {
  it('reads the instant in the zone it is given', () => {
    const iso = '2026-07-04T13:05:00Z'
    expect(checkedInAtLabel(iso, 'Europe/Dublin', 'Europe/Dublin')).toBe('14:05')
    expect(checkedInAtLabel(iso, 'America/New_York', 'America/New_York')).toBe('09:05')
  })

  it('names the zone when the phone is on another clock', () => {
    expect(checkedInAtLabel('2026-07-04T13:05:00Z', 'America/New_York', 'Europe/Dublin')).toMatch(/^09:05 \S+/)
  })

  it('no time on record is no label', () => {
    expect(checkedInAtLabel(null, 'Europe/Dublin')).toBeNull()
    expect(checkedInAtLabel('not a date', 'Europe/Dublin')).toBeNull()
  })

  it('a zone the formatter throws on is no label, never an exception', () => {
    expect(() => new Intl.DateTimeFormat('en-IE', { timeZone: 'Not/A_Zone' })).toThrow()
    expect(checkedInAtLabel('2026-07-04T13:05:00Z', 'Not/A_Zone', 'Europe/Dublin')).toBeNull()
  })
})

describe('payChip — the web door\'s labels', () => {
  it('labels each payment state in words', () => {
    expect(PAY_LABEL).toMatchObject({ paid: 'Paid', free: 'Free', added: 'Added by host', refunded: 'Refunded', none: 'No payment recorded' })
    expect(payChip('paid')).toEqual({ label: 'Paid', tone: 'ok' })
    expect(payChip('free')).toEqual({ label: 'Free', tone: 'plain' })
    expect(payChip('added')).toEqual({ label: 'Added by host', tone: 'plain' })
    expect(payChip('refunded')).toEqual({ label: 'Refunded', tone: 'bad' })
    expect(payChip('none')).toEqual({ label: 'No payment recorded', tone: 'plain' })
  })

  it('a list from before the field, or a state it does not know, has no chip', () => {
    expect(payChip(undefined)).toBeNull()
    expect(payChip(null)).toBeNull()
    expect(payChip('something_new')).toBeNull()
  })
})

describe('createScanGate — one ticket, one request', () => {
  it('takes a code once while its request is in flight', () => {
    const gate = createScanGate()
    expect(gate.take('A', 1000)).toBe(true)
    expect(gate.take('A', 1010)).toBe(false)
    expect(gate.take('A', 1020)).toBe(false)
  })

  it('ignores a different ticket while one is in flight or its answer is on screen', () => {
    const gate = createScanGate()
    expect(gate.take('A', 1000)).toBe(true)
    expect(gate.take('B', 1100)).toBe(false)
    gate.release()
    expect(gate.take('B', 1200)).toBe(true)
  })

  it('a ticket still held to the camera after its answer is not sent again', () => {
    const gate = createScanGate()
    expect(gate.take('A', 0)).toBe(true)
    // Seen the whole time the answer was on screen, and after it was dismissed.
    for (let t = 500; t <= 10_000; t += 500) expect(gate.take('A', t)).toBe(false)
    gate.release()
    for (let t = 10_500; t <= 20_000; t += 500) expect(gate.take('A', t)).toBe(false)
  })

  it('counts the same ticket again once it has been out of view for the hold', () => {
    const gate = createScanGate()
    expect(gate.take('A', 0)).toBe(true)
    gate.release()
    expect(gate.take('A', SAME_CODE_HOLD_MS - 1)).toBe(false)
    // That sighting restarted the hold.
    expect(gate.take('A', SAME_CODE_HOLD_MS + 5)).toBe(false)
    expect(gate.take('A', 2 * SAME_CODE_HOLD_MS + 10)).toBe(true)
  })

  it('the hold is a few seconds', () => {
    expect(SAME_CODE_HOLD_MS).toBeGreaterThanOrEqual(2000)
    expect(SAME_CODE_HOLD_MS).toBeLessThanOrEqual(5000)
  })

  it('only an answer that checked the person in keeps the ticket held', () => {
    expect(holdsTicket('checked_in')).toBe(true)
    expect(holdsTicket('already')).toBe(true)
    for (const kind of ['failed', 'refused', 'not_paid', 'cancelled', 'not_found', 'not_a_code', undefined, null]) {
      expect(holdsTicket(kind)).toBe(false)
    }
  })

  it('any answer that is not a check-in forgets the ticket, so it is read again at once while still in view', () => {
    for (const res of [
      NETWORK,
      { success: false, status: 500, error: 'boom' },
      { success: false, code: 'not_checkable', status: 'pending_payment', error: 'x' },
      { success: false, code: 'not_checkable', status: 'cancelled', error: 'x' },
      { success: false, status: 404, error: 'x' },
      { success: false, status: 400, code: 'bad_token', error: 'Invalid check-in code' },
    ]) {
      const gate = createScanGate()
      expect(gate.take('A', 0)).toBe(true)
      expect(gate.take('A', 100)).toBe(false) // still in view while the answer shows
      gate.release({ forget: !holdsTicket(doorOutcome(res).kind) })
      expect(gate.take('A', 200)).toBe(true)
    }
  })

  it('a check-in, new or repeated, keeps the ticket held after its answer is dismissed', () => {
    for (const data of [{ checked_in: true }, { checked_in: true, already_checked_in: true }]) {
      const gate = createScanGate()
      expect(gate.take('A', 0)).toBe(true)
      gate.release({ forget: !holdsTicket(doorOutcome({ success: true, data }).kind) })
      expect(gate.take('A', 200)).toBe(false)
    }
  })
})

describe('createTapClock — a refresh that raced a tap', () => {
  it('a read with no tap finishing under it is fresh', () => {
    const clock = createTapClock()
    const mark = clock.mark()
    expect(clock.isStale(mark)).toBe(false)
  })

  it('a read that began before a tap finished is stale', () => {
    const clock = createTapClock()
    const mark = clock.mark()
    clock.tapDone()
    expect(clock.isStale(mark)).toBe(true)
  })

  it('a read that began after the latest finished tap is fresh', () => {
    const clock = createTapClock()
    clock.tapDone()
    clock.tapDone()
    const mark = clock.mark()
    expect(clock.isStale(mark)).toBe(false)
    clock.tapDone()
    expect(clock.isStale(mark)).toBe(true)
    expect(clock.isStale(clock.mark())).toBe(false)
  })

  it('a second ticket straight after the first is taken', () => {
    const gate = createScanGate()
    expect(gate.take('A', 0)).toBe(true)
    gate.release()
    expect(gate.take('B', 50)).toBe(true)
    gate.release()
    // A is no longer the last code: it is a new sighting.
    expect(gate.take('A', 100)).toBe(true)
  })
})

const member = (id, name, checked_in = false, extra = {}) => ({ id, name, email: `${id}@example.test`, checked_in, ...extra })
const reg = (id, wave, team, members) => ({ id, ...wave, team: { id: `t-${id}`, name: team, team_members: members } })
const W1 = { wave_id: 'w1', wave_label: 'Wave 1', wave_time: '09:00' }
const W2 = { wave_id: 'w2', wave_label: '10:30', wave_time: '10:30' }
const NONE = { wave_id: null, wave_label: null, wave_time: null }

const ROSTER = [
  reg('r1', W1, 'Team Alpha', [member('m1', 'Alex Example', true), member('m2', 'Sam Example')]),
  reg('r2', W1, 'Team Bravo', [member('m3', 'Jo Sample')]),
  reg('r3', W2, 'Team Charlie', [member('m4', 'Pat Sample', true)]),
]

describe('buildDoorView — filters, search and wave groups', () => {
  it('offers all, not in and in', () => {
    expect(DOOR_FILTERS.map((f) => f.key)).toEqual(['all', 'out', 'in'])
    expect(DOOR_FILTERS.map((f) => f.label)).toEqual(['All', 'Not in', 'In'])
  })

  it('groups by wave, in the list\'s order, with a count per group', () => {
    const v = buildDoorView(ROSTER)
    expect(v.grouped).toBe(true)
    expect(v.groups.map((g) => [g.key, g.title, g.present, g.expected])).toEqual([
      ['w1', '09:00 · Wave 1', 1, 3],
      ['w2', '10:30', 1, 1],
    ])
    expect(v.groups[0].entries.map((e) => e.reg.id)).toEqual(['r1', 'r2'])
    expect([v.present, v.expected]).toEqual([2, 4])
  })

  it('an event with one session (or none) is one group with no header', () => {
    const one = buildDoorView(ROSTER.slice(0, 2))
    expect(one.grouped).toBe(false)
    expect(one.groups).toHaveLength(1)
    const none = buildDoorView([reg('r9', NONE, 'Entry', [member('m9', 'Alex Example')])])
    expect(none.grouped).toBe(false)
    expect(none.groups[0].entries).toHaveLength(1)
  })

  it('entries with no session sit under their own heading when others have one', () => {
    const v = buildDoorView([...ROSTER, reg('r4', NONE, 'Entry', [member('m5', 'Robin Sample')])])
    expect(v.groups.map((g) => g.title)).toEqual(['09:00 · Wave 1', '10:30', 'No time'])
  })

  it('Not in lists only people still to arrive; the counts still cover everyone', () => {
    const v = buildDoorView(ROSTER, { filter: 'out' })
    expect(v.groups[0].entries.map((e) => e.members.map((m) => m.id))).toEqual([['m2'], ['m3']])
    expect(v.groups[1].entries).toEqual([])
    expect([v.groups[0].present, v.groups[0].expected]).toEqual([1, 3])
    expect([v.present, v.expected]).toEqual([2, 4])
    expect(v.shown).toBe(2)
  })

  it('In lists only people checked in', () => {
    const v = buildDoorView(ROSTER, { filter: 'in' })
    expect(v.groups.flatMap((g) => g.entries.flatMap((e) => e.members.map((m) => m.id)))).toEqual(['m1', 'm4'])
    expect(v.shown).toBe(2)
  })

  it('search finds a person by name or email, in any case', () => {
    expect(buildDoorView(ROSTER, { query: '  sam ex ' }).groups[0].entries.map((e) => e.members.map((m) => m.id))).toEqual([['m2']])
    expect(buildDoorView(ROSTER, { query: 'M3@EXAMPLE' }).shown).toBe(1)
    expect(buildDoorView(ROSTER, { query: 'nobody' }).shown).toBe(0)
  })

  it('search by team name shows the whole team', () => {
    const v = buildDoorView(ROSTER, { query: 'alpha' })
    expect(v.groups[0].entries.map((e) => e.members.map((m) => m.id))).toEqual([['m1', 'm2']])
  })

  it('search and filter apply together', () => {
    const v = buildDoorView(ROSTER, { query: 'alpha', filter: 'in' })
    expect(v.groups[0].entries.map((e) => e.members.map((m) => m.id))).toEqual([['m1']])
  })

  it('keeps the entry\'s full member list beside the visible ones', () => {
    const v = buildDoorView(ROSTER, { filter: 'out' })
    expect(v.groups[0].entries[0].reg.team.team_members).toHaveLength(2)
  })

  it('an entry with nobody named on it counts as one person to arrive, as the header does', () => {
    const v = buildDoorView([reg('r1', NONE, 'Entry', [])])
    expect([v.present, v.expected]).toEqual([0, 1])
    expect(buildDoorView([reg('r1', NONE, 'Entry', [])], { filter: 'in' }).shown).toBe(0)
  })

  it('never throws on a list that is not one', () => {
    expect(buildDoorView(null).groups).toEqual([])
    expect(buildDoorView(undefined, { query: 'x', filter: 'in' }).expected).toBe(0)
  })
})

describe('findOthers — entries that cannot come in', () => {
  const OTHERS = [
    { id: 'o1', status: 'pending_payment', wave_label: 'Wave 1', refunded: false, team: { name: 'Team Delta', team_members: [{ id: 'x1', name: 'Chris Sample', email: 'x1@example.test' }] } },
    { id: 'o2', status: 'cancelled', wave_label: null, refunded: true, team: { name: 'Entry', team_members: [{ id: 'x2', name: 'Chris Example', email: 'x2@example.test' }] } },
    { id: 'o3', status: 'cancelled', wave_label: null, refunded: false, team: { name: 'Entry', team_members: [{ id: 'x3', name: 'Lee Sample', email: null }] } },
  ]

  it('shows nobody until something is searched for', () => {
    expect(findOthers(OTHERS, '')).toEqual([])
    expect(findOthers(OTHERS, '   ')).toEqual([])
  })

  it('finds them by name, email or team and says why they are not on the list', () => {
    expect(findOthers(OTHERS, 'chris').map((o) => [o.member.id, o.label])).toEqual([['x1', 'Not paid'], ['x2', 'Cancelled · refunded']])
    expect(findOthers(OTHERS, 'lee')[0].label).toBe('Cancelled')
    expect(findOthers(OTHERS, 'delta')).toHaveLength(1)
    expect(findOthers(OTHERS, 'x2@example')).toHaveLength(1)
  })

  it('a list from before the field is nobody', () => {
    expect(findOthers(undefined, 'chris')).toEqual([])
  })
})
