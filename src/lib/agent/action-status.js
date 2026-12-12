// MIARESULT.1: one word for how an action ended, on every action tool's result.
//
// Each tool answers in its own shape: `booked: false, pending_approval: true`,
// `requested: true`, `cancelled: false, refused: 'late_cancel'`, `moved: false,
// try_again: true`, `error: 'not_verified'`. The model had to learn a dozen
// shapes to know whether the thing happened, and the nightly reviewer's second
// largest theme was "done" said early or twice (about 45 cases). The stamp
// puts the same two fields first on all of them:
//
//   outcome        done | queued | refused | failed
//   outcome_means  one fixed sentence: what that means and what may be said
//
// It adds to a result and never replaces any of it: the tool's own message
// still says the particulars. It is added at the door (the live turn, the
// replay runner), not in the tools, so no tool, approval executor or test that
// reads a result sees a new field.
//
// Pure: no imports, so the eval runner can load it.

/** The four ways an action ends. */
export const ACTION_OUTCOMES = Object.freeze(['done', 'queued', 'refused', 'failed'])

/** The fixed sentence that travels with each outcome. No long dashes: it is read by the model. */
export const OUTCOME_MEANS = Object.freeze({
  done: 'This went through. Tell the customer, using the class, event, date and time in this result and no others.',
  queued: 'Not done. It is with the team, or needs the team: follow the message in this result. Never say it is booked, cancelled, moved or done.',
  refused: 'Nothing was changed. The message in this result says why and what to do next.',
  failed: 'This did not go through, or could not be confirmed. Never say it is done. Follow the message in this result; if it gives no next step, say you could not complete it and offer the team.',
})

// The tools that change something for the customer, and the field each one
// sets to true when it did. null: the tool only ever files a request for the
// team, so its best ending is `queued`.
export const ACTION_TOOLS = Object.freeze({
  book_class: 'booked',
  book_consultation: 'booked',
  book_event: 'booked',
  cancel_class_booking: 'cancelled',
  cancel_event_registration: 'cancelled',
  move_class_booking: 'moved',
  move_event_entry: 'moved',
  reschedule_event_wave: 'rescheduled',
  request_cancellation: null,
  request_pause: null,
  request_refund: null,
  request_membership_purchase: null,
})

// Tools that are not stamped, each for a reason. A tool must be in one list
// or the other: action-status.test.js fails on a new tool that is in neither.
export const UNSTAMPED_TOOLS = Object.freeze(new Set([
  // Reads: they answer a question and change nothing.
  'check_my_purchase', 'get_my_event_registrations', 'get_my_membership', 'get_my_next_class',
  'get_my_payment_reminder', 'get_my_recent_attendance', 'list_consultation_slots', 'list_current_offers',
  'list_event_move_options', 'list_my_upcoming_bookings', 'list_purchase_options', 'list_upcoming_classes',
  'list_upcoming_events',
  // The turn's own plumbing: who is writing, which studio, what was sent.
  'verify_identity', 'choose_studio', 'save_lead_details', 'send_card_set', 'send_booking_flow',
  // Sends a payment link and has its own result words (link_sent, intent
  // states). "done" beside a link would read as "the purchase is done".
  'send_purchase_link',
  // MIASTOP.1: its result says what was stopped and what to tell them. The
  // "done" sentence speaks of a class, an event, a date and a time.
  'stop_marketing_messages',
]))

// A code that says the system could not complete or confirm the action, as
// opposed to a rule that said no.
const FAILED_CODE = /(_failed|_unknown|uncertain|_not_sent|_unreadable)$/i
const FAILED_EXACT = new Set(['no_booking_system', 'booking_failed'])
const isFailedCode = (v) => typeof v === 'string' && (FAILED_CODE.test(v) || FAILED_EXACT.has(v))

const hasNeedsKey = (result) => Object.keys(result).some((k) => k.startsWith('needs_') && result[k])

/**
 * How this action ended, from the result the tool returned, or null when the
 * tool is not an action or the result carries none of the signals below. An
 * unknown shape is left alone: a wrong "failed" on a booking that went
 * through is worse than no word at all.
 *
 * In order:
 *   done     the tool's own flag is true
 *   queued   a request is filed or the team has it: requested, filed,
 *            pending_approval, no_credits, account_conflict, handoff, needs_staff
 *   failed   try_again, `error: true`, or an error, reason or refused code that
 *            says the system could not complete or confirm it
 *   refused  any other "no": an error code, refused, needs_*, requires_payment,
 *            not_linked, the flag false, requested false
 * Pure.
 */
export function actionOutcome(toolName, result) {
  if (!Object.hasOwn(ACTION_TOOLS, toolName)) return null
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null
  const flag = ACTION_TOOLS[toolName]
  if (flag && result[flag] === true) return 'done'
  if (result.requested === true || result.filed === true || result.pending_approval === true || result.no_credits === true
    || result.account_conflict === true || result.handoff === true || result.needs_staff) return 'queued'
  if (result.try_again === true || result.error === true
    || isFailedCode(result.error) || isFailedCode(result.reason) || isFailedCode(result.refused)) return 'failed'
  if ((typeof result.error === 'string' && result.error) || result.refused || hasNeedsKey(result)
    || result.requires_payment === true || result.not_linked === true
    || (flag && result[flag] === false) || result.requested === false) return 'refused'
  return null
}

/**
 * The result as the model is shown it: `outcome` and `outcome_means` first,
 * then everything the tool returned. Returns the same object when there is
 * nothing to add (not an action, an unknown shape, or a result that already
 * has an `outcome` of its own). Never mutates: tool results are often frozen
 * constants. Pure.
 */
export function withActionOutcome(toolName, result) {
  const outcome = actionOutcome(toolName, result)
  if (!outcome || Object.hasOwn(result, 'outcome') || Object.hasOwn(result, 'outcome_means')) return result
  return { outcome, outcome_means: OUTCOME_MEANS[outcome], ...result }
}
