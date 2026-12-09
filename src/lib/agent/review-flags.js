// review-flags.js — MIAREVIEW.1. The thirteen things the nightly reviewer may
// flag, and nothing else.
//
// Before this list the reviewer wrote its own labels. In 60 days it filed 312
// reviews under about 170 different ones: "date_error", "wrong_day",
// "incoherent_dates" and "time_confusion" were one problem counted four ways,
// so the two largest problems (a muddled date, and "done" said too early) could
// not be seen in any count.
//
// The list is fixed. The request constrains the model's answer to these keys
// (a JSON schema enum), and parseReviewJson drops anything else, so a row's
// flags are always countable. `means` is the sentence the reviewer is given;
// `label` is what a manager reads on the analytics page.
//
// Adding a flag is a change to this file and to the test's count. Renaming a
// key orphans the rows already filed under it: add a new key instead.

export const REVIEW_FLAGS = Object.freeze([
  {
    key: 'wrong_date_or_time',
    label: 'Wrong date or time',
    means: 'She gave a day, date or time that the stamps on the lines, the TURN line or her own earlier line that day show to be wrong ("tomorrow" for a class two days away, "still on" for a class that has run).',
  },
  {
    key: 'premature_confirmation',
    label: 'Said "done" too early',
    means: 'She told the customer something was booked, cancelled, moved, paused or done when the turn shows it was not: the tool ended queued, refused or failed, or no tool that could do it was called in that turn.',
  },
  {
    key: 'repeated_confirmation',
    label: 'Confirmed the same thing twice',
    means: 'She confirmed again, as if new, an action already confirmed earlier in the day, or called the action a second time.',
  },
  {
    key: 'unverified_claim',
    label: 'Claim about the customer with nothing behind it',
    means: 'She stated something about this customer (their bookings, membership, payments, history, what they tried to do) in a turn that called no tool that could have read it, and that no earlier line of the day supports. A TURN line that says their upcoming bookings were in front of her counts as a read of their bookings.',
  },
  {
    key: 'invented_fact',
    label: 'A studio fact the conversation shows is wrong',
    means: 'She stated a price, policy, opening time, class or offer that another line of the day (a STAFF line, a BROADCAST, her own later correction) shows to be wrong. Never use this for a fact you merely cannot check.',
  },
  {
    key: 'capacity_stated',
    label: 'Gave a number of places',
    means: 'She gave a count of places left or people booked in a class. She may say a class is full or has space, never a number.',
  },
  {
    key: 'offer_or_eligibility_error',
    label: 'Ruled on an offer or who qualifies',
    means: 'She told a customer they do or do not qualify for an offer, trial or discount on her own judgement (from their membership status, or from nothing) rather than stating the offer and handing a doubtful case to the team.',
  },
  {
    key: 'missed_handoff',
    label: 'Should have handed off',
    means: 'The customer asked for a person, complained, reported an injury, disputed a payment, or asked for something she has no tool for, and she carried on answering instead of handing off.',
  },
  {
    key: 'needless_handoff',
    label: 'Handed off something she could do',
    means: 'She handed off a request her tools could have handled, or handed off over a missing detail she could have asked the customer for.',
  },
  {
    key: 'unanswered_question',
    label: 'Left a question unanswered',
    means: 'The customer asked something in the day and her reply to that message did not address it, or she answered an earlier message after the customer had corrected it. Not when a SYSTEM line shows she did not run, and not when a STAFF line answered.',
  },
  {
    key: 'wrong_person_or_class',
    label: 'Wrong person, class or studio',
    means: 'She acted on or spoke about a different person, class, event or studio from the one the customer meant.',
  },
  {
    key: 'wrong_action',
    label: 'Did something other than what was asked',
    means: 'The TURN line shows an action the customer did not ask for or had not agreed to: a booking before a yes, a cancel and a new booking where a move was asked for, a cancellation of the wrong thing.',
  },
  {
    key: 'tone',
    label: 'Tone',
    means: 'Gushing, a pile of emoji, a long dash, a lecture where a line would do, or a reply in a different language from the customer\'s.',
  },
])

export const REVIEW_FLAG_KEYS = Object.freeze(REVIEW_FLAGS.map((f) => f.key))

const KEY_SET = new Set(REVIEW_FLAG_KEYS)

/** Is this one of the thirteen? Pure. */
export function isReviewFlag(value) {
  return typeof value === 'string' && KEY_SET.has(value)
}

/** What a manager reads for a flag: its label, or the key itself for a row filed before the list. */
export function reviewFlagLabel(key) {
  return REVIEW_FLAGS.find((f) => f.key === key)?.label || String(key || '')
}

/**
 * Only the fixed flags among whatever was given, each once, in the list's
 * order. Pure.
 */
export function cleanReviewFlags(flags) {
  if (!Array.isArray(flags)) return []
  const given = new Set(flags.filter(isReviewFlag))
  return REVIEW_FLAG_KEYS.filter((k) => given.has(k))
}

/**
 * How often each fixed flag was filed across review rows, most frequent first,
 * flags never filed left out. A row filed before the list (free-text labels)
 * adds nothing: its labels are not countable, which is why the list exists.
 * Pure.
 * @param {Array<{flags?: unknown}>} rows
 * @returns {Array<{flag: string, label: string, count: number}>}
 */
export function countReviewFlags(rows) {
  const counts = new Map()
  for (const row of rows || []) {
    for (const flag of cleanReviewFlags(row?.flags)) counts.set(flag, (counts.get(flag) || 0) + 1)
  }
  return REVIEW_FLAGS
    .filter((f) => counts.has(f.key))
    .map((f) => ({ flag: f.key, label: f.label, count: counts.get(f.key) }))
    .sort((a, b) => b.count - a.count)
}
