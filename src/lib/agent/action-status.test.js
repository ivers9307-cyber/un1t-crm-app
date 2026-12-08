// MIARESULT.1: the outcome stamp. The rule, shape by shape, with the shapes
// the tools really return; that every tool is classified; and that the two
// doors (the live turn, the replay runner) both stamp.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  ACTION_OUTCOMES, ACTION_TOOLS, OUTCOME_MEANS, UNSTAMPED_TOOLS, actionOutcome, withActionOutcome,
} from './action-status'
import { ACCOUNT_TOOLS } from './account-tools'
import { BOOKING_TOOLS } from './booking-tools'
import { EVENT_TOOLS } from './event-tools'
import { EVENT_MOVE_TOOLS } from './event-move-tools'
import { OFFER_TOOLS } from './offer-tools'
import { CARD_TOOLS } from './card-tools'
import { PURCHASE_TOOLS } from './purchase-tools'
import { MOVE_CLASS_BOOKING_TOOL, REQUEST_REFUND_TOOL } from './tool-blocks'

describe('the four outcomes', () => {
  it('each has its sentence, and no sentence has a long dash', () => {
    expect(Object.keys(OUTCOME_MEANS).sort()).toEqual([...ACTION_OUTCOMES].sort())
    for (const text of Object.values(OUTCOME_MEANS)) {
      expect(text.length).toBeGreaterThan(20)
      expect(text).not.toMatch(/[–—]/)
    }
  })

  it('only done lets her say it happened', () => {
    for (const k of ['queued', 'failed']) expect(OUTCOME_MEANS[k]).toMatch(/Never say it is/)
    expect(OUTCOME_MEANS.refused).toMatch(/Nothing was changed/)
    expect(OUTCOME_MEANS.done).toMatch(/went through/)
  })
})

describe('actionOutcome: done', () => {
  it.each([
    ['book_class', { booked: true, class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15' }],
    ['book_class', { booked: true, already_booked: true, class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15' }],
    ['book_consultation', { booked: true }],
    ['book_event', { booked: true, event_name: 'Open Day', event_date: 'Sat 20 Jun' }],
    ['cancel_class_booking', { cancelled: true, class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15' }],
    ['cancel_event_registration', { cancelled: true, message: 'Cancelled.' }],
    ['move_class_booking', { moved: true, class_name: 'ARENA', class_time: 'Mon 15 Jun, 18:00', from_class_name: 'SWEAT45', from_class_time: 'Sun 14 Jun, 07:15' }],
    ['reschedule_event_wave', { rescheduled: true, event_name: 'Race', new_wave_time: '10:20' }],
  ])('%s %j', (tool, result) => {
    expect(actionOutcome(tool, result)).toBe('done')
  })
})

describe('actionOutcome: queued (with the team, never "done")', () => {
  it.each([
    ['book_class', { requested: true, message: 'Queued for the team to confirm.' }],
    ['book_class', { booked: false, pending_approval: true, message: 'Queued for the team to confirm.' }],
    ['book_class', { booked: false, no_credits: true, message: 'The team has been alerted.' }],
    ['book_class', { booked: false, account_conflict: true, message: 'Two accounts.' }],
    // Booked nothing, and a request for the team was filed in its place.
    ['book_class', { requested: true, booked: false, reason: 'CLASS_FULL', message: 'Filed for the team.' }],
    ['book_class', { booked: false, handoff: true, reason: 'un1t_outcome_unknown', message: 'The team has been asked to check.' }],
    ['cancel_class_booking', { cancelled: false, pending_approval: true, message: 'Queued.' }],
    ['cancel_class_booking', { cancelled: false, needs_staff: true, message: 'The team will sort it.' }],
    ['move_class_booking', { moved: false, pending_approval: true, message: 'Queued.' }],
    ['move_event_entry', { requested: true, new_event: 'Race', new_date: 'Sat 20 Jun', message: 'With the team.' }],
    ['move_event_entry', { requested: true, already_requested: true, message: 'Already with the team.' }],
    ['cancel_event_registration', { requested: true, message: 'The team will confirm.' }],
    ['request_cancellation', { requested: true, kind: 'cancellation' }],
    ['request_pause', { requested: true, kind: 'pause', message: 'Filed.' }],
    ['request_refund', { requested: true, kind: 'refund' }],
    ['request_refund', { filed: true, text: 'The team will look at it.' }],
    ['request_membership_purchase', { requested: true, kind: 'purchase' }],
  ])('%s %j', (tool, result) => {
    expect(actionOutcome(tool, result)).toBe('queued')
  })
})

describe('actionOutcome: failed (not completed, or not confirmed)', () => {
  it.each([
    ['book_class', { booked: false, try_again: true, message: 'Could not be made just now.' }],
    ['book_class', { booked: false, reason: 'BOOKING_FAILED', message: 'Did not go through.' }],
    ['book_class', { error: 'no_booking_system', message: 'Not connected.' }],
    ['book_consultation', { error: 'booking_failed', message: 'Did not go through.' }],
    ['cancel_class_booking', { cancelled: false, reason: 'CANCELLATION_UNCERTAIN', message: 'Could not check.' }],
    ['cancel_class_booking', { cancelled: false, reason: 'CANCELLATION_FAILED', message: 'Did not go through.' }],
    ['cancel_class_booking', { cancelled: false, error: 'CANCELLATION_UNCERTAIN', message: 'Could not check.' }],
    ['cancel_class_booking', { cancelled: false, refused: 'late_move_unreadable', message: 'Could not check.' }],
    ['move_class_booking', { moved: false, error: 'MOVE_UNCERTAIN', message: 'Could not check.' }],
    ['move_class_booking', { error: true }],
    ['book_event', { booked: false, reason: 'payment_unknown', message: 'Could not check the payment.' }],
    ['move_event_entry', { requested: false, error: 'load_failed', message: 'Could not read it.' }],
  ])('%s %j', (tool, result) => {
    expect(actionOutcome(tool, result)).toBe('failed')
  })
})

describe('actionOutcome: refused (a rule or a check said no)', () => {
  it.each([
    ['book_class', { error: 'not_verified', message: 'Verify first.' }],
    ['book_class', { booked: false, error: 'class_mismatch', class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15', message: 'Not the class you passed.' }],
    ['book_class', { booked: false, reason: 'class_full', message: 'Full.' }],
    ['book_class', { booked: false, reason: 'CLASS_FULL', message: 'Relay the reason.' }],
    ['book_class', { booked: false, needs_purchase: true, offers: [], trial_available: false, wording: '' }],
    ['book_class', { booked: false, not_linked: true, booking_url: 'https://example.com', message: 'No account.' }],
    ['book_event', { booked: false, requires_payment: true, price: '10', signup_url: 'https://example.com', message: 'Paid event.' }],
    ['cancel_class_booking', { cancelled: false, needs_confirmation: 'late_cancel_fee', class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15', message: 'Ask first.' }],
    ['cancel_class_booking', { cancelled: false, refused: 'late_cancel', message: 'Too late.' }],
    ['cancel_class_booking', { cancelled: false, reason: 'TOO_LATE_TO_CANCEL', message: 'Relay the reason.' }],
    ['cancel_event_registration', { cancelled: false, message: 'Nothing to cancel.' }],
    ['move_class_booking', { moved: false, refused: 'moved_late', message: 'Already moved once.' }],
    ['move_class_booking', { moved: false, reason: 'same_class', message: 'Same class.' }],
    ['reschedule_event_wave', { rescheduled: false, reason: 'wave_full', message: 'Full.' }],
    ['reschedule_event_wave', { error: 'bad_wave', message: 'Pick a listed wave.' }],
    ['move_event_entry', { error: 'not_an_option', message: 'Not offered.' }],
    ['request_refund', { error: 'not_verified', message: 'Verify first.' }],
  ])('%s %j', (tool, result) => {
    expect(actionOutcome(tool, result)).toBe('refused')
  })
})

describe('actionOutcome: nothing to say', () => {
  it('a tool that is not an action', () => {
    expect(actionOutcome('list_upcoming_classes', { classes: [] })).toBeNull()
    expect(actionOutcome('send_purchase_link', { link_sent: true })).toBeNull()
    expect(actionOutcome('verify_identity', { verified: false, error: 'no_match' })).toBeNull()
    expect(actionOutcome('toString', { booked: true })).toBeNull()
  })

  it('a shape with none of the signals is left alone, never guessed "failed"', () => {
    expect(actionOutcome('book_class', { note: 'something new' })).toBeNull()
    expect(actionOutcome('request_pause', { kind: 'pause' })).toBeNull()
    expect(actionOutcome('book_class', {})).toBeNull()
  })

  it('not an object', () => {
    for (const v of [null, undefined, 'booked', 1, true, ['booked']]) expect(actionOutcome('book_class', v)).toBeNull()
  })

  it('another tool\'s flag does not make this one done', () => {
    expect(actionOutcome('cancel_class_booking', { booked: true })).toBeNull()
  })
})

describe('withActionOutcome', () => {
  it('puts the outcome and its sentence first, and keeps every field', () => {
    const result = { booked: true, class_name: 'SWEAT45', class_time: 'Sun 14 Jun, 07:15', day: 'tomorrow' }
    const shown = withActionOutcome('book_class', result)
    expect(Object.keys(shown)).toEqual(['outcome', 'outcome_means', 'booked', 'class_name', 'class_time', 'day'])
    expect(shown).toEqual({ outcome: 'done', outcome_means: OUTCOME_MEANS.done, ...result })
    expect(JSON.stringify(shown).startsWith('{"outcome":"done"')).toBe(true)
  })

  it('never mutates: a frozen result is copied', () => {
    const frozen = Object.freeze({ booked: false, pending_approval: true, message: 'Queued.' })
    const shown = withActionOutcome('book_class', frozen)
    expect(shown).not.toBe(frozen)
    expect(shown.outcome).toBe('queued')
    expect(frozen).toEqual({ booked: false, pending_approval: true, message: 'Queued.' })
  })

  it('returns the same object when there is nothing to add', () => {
    const read = { classes: [] }
    expect(withActionOutcome('list_upcoming_classes', read)).toBe(read)
    const odd = { note: 'x' }
    expect(withActionOutcome('book_class', odd)).toBe(odd)
    expect(withActionOutcome('book_class', null)).toBeNull()
  })

  it('never writes over an outcome the tool set itself', () => {
    const own = { booked: true, outcome: 'needs_staff' }
    expect(withActionOutcome('book_class', own)).toBe(own)
  })
})

describe('every tool is classified', () => {
  const sent = new Set([
    ...ACCOUNT_TOOLS, ...BOOKING_TOOLS, ...EVENT_TOOLS, ...EVENT_MOVE_TOOLS, ...OFFER_TOOLS, ...CARD_TOOLS,
    ...PURCHASE_TOOLS, MOVE_CLASS_BOOKING_TOOL, REQUEST_REFUND_TOOL,
  ].map((t) => t.name))

  it('a tool the agent can be sent is an action or is listed as unstamped, never both', () => {
    expect(sent.size).toBeGreaterThan(25)
    for (const name of sent) {
      const action = Object.hasOwn(ACTION_TOOLS, name)
      const unstamped = UNSTAMPED_TOOLS.has(name)
      expect({ name, classified: action !== unstamped }).toEqual({ name, classified: true })
    }
  })

  it('no list names a tool that does not exist', () => {
    const extra = new Set(['choose_studio', 'send_booking_flow']) // built in auto-reply.js and booking-flow.js
    for (const name of [...Object.keys(ACTION_TOOLS), ...UNSTAMPED_TOOLS]) {
      expect({ name, exists: sent.has(name) || extra.has(name) }).toEqual({ name, exists: true })
    }
  })

  it('the flag agrees with the one the voice reply reads (reply-rules.js)', () => {
    const src = readFileSync('src/lib/wa-voice/reply-rules.js', 'utf8')
    const block = src.slice(src.indexOf('const SUCCESS_FIELD = {'), src.indexOf('}', src.indexOf('const SUCCESS_FIELD = {')))
    const pairs = [...block.matchAll(/(\w+): '(\w+)'/g)].map((m) => [m[1], m[2]])
    expect(pairs.length).toBeGreaterThanOrEqual(7)
    for (const [tool, flag] of pairs) expect({ tool, flag: ACTION_TOOLS[tool] }).toEqual({ tool, flag })
  })
})

describe('both doors stamp', () => {
  it('the live turn and the replay runner hand the model the stamped result', () => {
    for (const file of ['src/lib/agent/auto-reply.js', 'evals/agent/runner.js']) {
      const src = readFileSync(file, 'utf8')
      expect({ file, stamps: src.includes('JSON.stringify(withActionOutcome(block.name, result))') }).toEqual({ file, stamps: true })
    }
  })
})
