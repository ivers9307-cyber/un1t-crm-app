// MCPAGENT.3 — the morning sales brief: thresholds, reason keys and the exact
// copy. Every label and fact line is built here and nowhere else, so the
// classifier, the tool, the job kind and the tests never retype a string.
// Pure: no database, no clock, no server-only import.

/** A trial ending today or within this many days is "ending". */
export const TRIAL_ENDING_DAYS = 3
/** A class pack with this many credits or fewer (and at least one) is "low". */
export const PACK_LOW_MAX_CREDITS = 2
/** A note's text is cut to this many characters on the brief. */
export const NOTE_MAX_CHARS = 140
/** More flagged people than this in one class are counted, not listed. */
export const MAX_PEOPLE_PER_CLASS = 15
/**
 * Glofox's `trial` status is lifetime. With nothing better to go on, a free
 * trial claimed, or a contact created, within this many days is a current one.
 */
export const FREE_TRIAL_RECENT_DAYS = 30
/**
 * At a Glofox studio a paid trial's unused credits stay on the balance after
 * it ends. For this many days after the end they are the trial's leftovers:
 * never a free trial, never a class pack.
 */
export const PAID_TRIAL_LEFTOVER_DAYS = 60
/**
 * A purchase of a product on the studio's Trial products list whose end date
 * cannot be read counts as a trial the person is on for this many days after
 * it started; after that it says nothing. It is also the longest a listed
 * Glofox plan with NO known length (no Days on the entry, none in the
 * catalogue) is a trial for, whatever expiry Glofox shows, and the length a
 * purchase seen only by a sync is measured against when it has no other.
 */
export const LISTED_TRIAL_UNKNOWN_END_DAYS = 60
/** A trial's own name is cut to this many characters on the chip. */
export const TRIAL_NAME_MAX_CHARS = 60

/** SALESBRIEF.2 — how far back a booking or a trial purchase makes a person a candidate for "Chase today". */
export const CHASE_LOOKBACK_DAYS = 14
/** More people to chase than this are counted, not listed. */
export const MAX_CHASE_PEOPLE = 15
/** At most this many names on a line of the last brief's outcomes. */
export const OUTCOME_NAMES_MAX = 8

export const REASON_KEYS = Object.freeze({
  FIRST_CLASS: 'first_class',
  TRIAL_PAID: 'trial_paid',
  TRIAL_FREE: 'trial_free',
  TRIAL_ENDING: 'trial_ending',
  TRIAL_LAST_CLASS: 'trial_last_class',
  TRIAL_END_UNKNOWN: 'trial_end_unknown',
  PROMO_CLAIMER: 'promo_claimer',
  PACK_LOW: 'pack_low',
  LAPSED_MEMBER: 'lapsed_member',
  PAST_TRIALIST: 'past_trialist',
})

/**
 * Priority inside a class: a person is ranked by the first of these they
 * hold. The same order is the order of a person's own reasons.
 */
export const REASON_PRIORITY = Object.freeze([
  REASON_KEYS.TRIAL_LAST_CLASS,
  REASON_KEYS.TRIAL_ENDING,
  REASON_KEYS.FIRST_CLASS,
  REASON_KEYS.TRIAL_PAID,
  REASON_KEYS.TRIAL_FREE,
  REASON_KEYS.TRIAL_END_UNKNOWN,
  REASON_KEYS.PACK_LOW,
  REASON_KEYS.PROMO_CLAIMER,
  REASON_KEYS.LAPSED_MEMBER,
  REASON_KEYS.PAST_TRIALIST,
])

/** SALESBRIEF.2 — the reasons shown as alerts (amber), not as neutral chips. */
export const URGENT_REASON_KEYS = Object.freeze([REASON_KEYS.TRIAL_LAST_CLASS, REASON_KEYS.TRIAL_ENDING])
/** The reasons that say a person is on a trial today. */
export const TRIAL_KIND_KEYS = Object.freeze([REASON_KEYS.TRIAL_PAID, REASON_KEYS.TRIAL_FREE])

// ── Reason copy ─────────────────────────────────────────────────────────────

export const FIRST_CLASS_LABEL = 'First ever class today'
// A trial is named by the product the person bought. These stand in only when
// the product's name could not be read: no trial is named in this code.
export const TRIAL_PAID_FALLBACK_LABEL = 'Paid trial'
export const TRIAL_FREE_FALLBACK_LABEL = 'Free trial'
export const TRIAL_ENDS_TODAY_LABEL = 'Trial ends today'
export const TRIAL_ENDS_TOMORROW_LABEL = 'Trial ends tomorrow'
export const TRIAL_LAST_CLASS_LABEL = 'Final trial class'
export const TRIAL_END_UNKNOWN_LABEL = 'Trial, end date unknown'
export const LAPSED_MEMBER_LABEL = 'Lapsed member, back in the room'
export const PAST_TRIALIST_LABEL = 'Tried a trial before, back in the room'
export const PROMO_FALLBACK_NAME = 'Promo'
export const PROMO_NOTHING_BOUGHT_SUFFIX = ', nothing bought'
/** What follows a note or a name that was cut short. */
export const NOTE_CUT_MARK = '...'

/** Any text shown on one line: line breaks and runs of space become one space. */
export function oneLine(value) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

/** A line cut to `max` characters, with the cut mark after it when cut. */
function cutTo(text, max) {
  return text.length > max ? `${text.slice(0, max).trimEnd()}${NOTE_CUT_MARK}` : text
}

/** A trial's own name as the brief prints it: one line, cut to TRIAL_NAME_MAX_CHARS. '' when there is none. */
export function trialNameLabel(name) {
  return cutTo(oneLine(name), TRIAL_NAME_MAX_CHARS)
}

/** @param {number} days whole days from today to the trial's last day (0 = today) */
export function trialEndingLabel(days) {
  if (days === 0) return TRIAL_ENDS_TODAY_LABEL
  if (days === 1) return TRIAL_ENDS_TOMORROW_LABEL
  return `Trial ends in ${days} days`
}

/** @param {number} credits */
export function packLowLabel(credits) {
  return `Class pack, ${credits} ${credits === 1 ? 'credit' : 'credits'} left`
}

/** @param {string} name the promo's own display name, whatever it is */
export function promoClaimerLabel(name) {
  return `${oneLine(name) || PROMO_FALLBACK_NAME}${PROMO_NOTHING_BOUGHT_SUFFIX}`
}

/**
 * The label of a reason. `detail` carries what the variable labels need:
 * `{ days }` for trial_ending, `{ credits }` for pack_low, `{ name }` for
 * promo_claimer and for trial_paid / trial_free (the trial product's own
 * name; without one the label is the fallback for its kind). An unknown key
 * throws: a reason with no copy is a bug.
 *
 * @param {string} key one of REASON_KEYS
 * @param {{ days?: number, credits?: number, name?: string }} [detail]
 * @returns {string}
 */
export function reasonLabel(key, detail = {}) {
  switch (key) {
    case REASON_KEYS.FIRST_CLASS: return FIRST_CLASS_LABEL
    case REASON_KEYS.TRIAL_PAID: return trialNameLabel(detail.name) || TRIAL_PAID_FALLBACK_LABEL
    case REASON_KEYS.TRIAL_FREE: return trialNameLabel(detail.name) || TRIAL_FREE_FALLBACK_LABEL
    case REASON_KEYS.TRIAL_ENDING: return trialEndingLabel(detail.days)
    case REASON_KEYS.TRIAL_LAST_CLASS: return TRIAL_LAST_CLASS_LABEL
    case REASON_KEYS.TRIAL_END_UNKNOWN: return TRIAL_END_UNKNOWN_LABEL
    case REASON_KEYS.PROMO_CLAIMER: return promoClaimerLabel(detail.name)
    case REASON_KEYS.PACK_LOW: return packLowLabel(detail.credits)
    case REASON_KEYS.LAPSED_MEMBER: return LAPSED_MEMBER_LABEL
    case REASON_KEYS.PAST_TRIALIST: return PAST_TRIALIST_LABEL
    default: throw new Error(`sales brief: no label for reason "${key}"`)
  }
}

// ── Fact copy ───────────────────────────────────────────────────────────────

/** Attended at another studio of the organisation, never at this one. First among the facts. */
export const FIRST_CLASS_HERE_FACT = 'First class at this studio'
/** The ended-trial line for a trial with no readable name: `Trial ended 29 Jun`. */
export const TRIAL_ENDED_FALLBACK_STEM = 'Trial ended'
export const CLASSES_ATTENDED_STEM = 'Classes attended: '
/** Where a studio's attendance history only goes back so far, the count is a floor. */
export const CLASSES_ATTENDED_FLOOR_SINCE = 'June 2026'
export const CLASSES_ATTENDED_UNKNOWN_FACT = `${CLASSES_ATTENDED_STEM}unknown`
export const CREDITS_UNKNOWN_FACT = 'Credits: unknown'
export const BOARD_STEM = 'Board: '
export const LAST_NOTE_STEM = 'Last note'

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'])
const WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
const DAY_KEY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A 'YYYY-MM-DD' as UTC noon in ms; null when it is not a real date. */
function dayMs(dateKey) {
  const match = typeof dateKey === 'string' ? DAY_KEY.exec(dateKey) : null
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const ms = Date.UTC(year, month - 1, day, 12)
  const back = new Date(ms)
  return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day ? ms : null
}

/** `Fri 4 Dec` from a 'YYYY-MM-DD' (a calendar day, never moved through a timezone); null when it is not a date. */
export function dayLabel(dateKey) {
  const ms = dayMs(dateKey)
  if (ms === null) return null
  const date = new Date(ms)
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`
}

// ── SALESBRIEF.2 copy ───────────────────────────────────────────────────────

export const TRIAL_LINE_STEM = 'Trial: '
export const BOOKED_AFTER_STEM = 'Booked after today: '
export const LAST_CLASS_STEM = 'Last class: '
export const TRIAL_CLASSES_USED_FACT = 'Trial classes: all used'
/** In the room today, with no class booked after today. */
export const NOTHING_BOOKED_AFTER_ALERT = 'Nothing booked after today'
/** Not booked in today or later. */
export const NOTHING_BOOKED_ALERT = 'Nothing booked'
export const NO_CLASS_YET_ALERT = 'No class attended yet'
export const MISSED_FIRST_CLASS_STEM = 'Missed first class'

/**
 * `Trial: day 11, ends Fri 4 Dec`; either half alone when the other is not
 * known; null when neither is. Day 1 is the day the trial started. A start
 * after today, or an end that is not a date, is left out, never guessed.
 *
 * @param {{ started_on?: string | null, ends_on?: string | null } | null | undefined} trial
 * @param {string} today 'YYYY-MM-DD'
 * @returns {string | null}
 */
export function trialLineFact(trial, today) {
  const todayMs = dayMs(today)
  const startMs = dayMs(trial?.started_on)
  const day = todayMs !== null && startMs !== null && startMs <= todayMs
    ? Math.round((todayMs - startMs) / (24 * 3600 * 1000)) + 1 : null
  const ends = dayLabel(trial?.ends_on)
  const parts = [day !== null ? `day ${day}` : null, ends ? `ends ${ends}` : null].filter(Boolean)
  return parts.length ? `${TRIAL_LINE_STEM}${parts.join(', ')}` : null
}

/** `Booked after today: 3 classes`; null for none or an unknown count. */
export function bookedAfterFact(count) {
  if (!Number.isInteger(count) || count < 1) return null
  return `${BOOKED_AFTER_STEM}${count} ${count === 1 ? 'class' : 'classes'}`
}

/** `Missed first class, Tue 1 Dec`, or without the day when it cannot be read. */
export function missedFirstClassAlert(dateKey) {
  const day = dayLabel(dateKey)
  return day ? `${MISSED_FIRST_CLASS_STEM}, ${day}` : MISSED_FIRST_CLASS_STEM
}

/**
 * `Last class: Tue 1 Dec 07:00 HAUL, came` (or `, missed`; nothing after the
 * class when its attendance was not recorded). Null without a readable day.
 *
 * @param {{ date: string, time_label?: string | null, name?: string | null, outcome?: 'came' | 'missed' | null } | null | undefined} last
 * @returns {string | null}
 */
export function lastClassFact(last) {
  const day = dayLabel(last?.date)
  if (!day) return null
  const what = [day, oneLine(last.time_label), oneLine(last.name)].filter(Boolean).join(' ')
  const outcome = last.outcome === 'came' || last.outcome === 'missed' ? `, ${last.outcome}` : ''
  return `${LAST_CLASS_STEM}${what}${outcome}`
}

/**
 * The classes line, or null when there is nothing true to say: a floor of
 * zero ("at least 0") says nothing, so it is left out.
 *
 * @param {{ count: number | null, floor: boolean } | null | undefined} attended
 * @returns {string | null}
 */
export function classesAttendedFact(attended) {
  const count = attended?.count
  if (typeof count !== 'number' || !Number.isFinite(count)) return CLASSES_ATTENDED_UNKNOWN_FACT
  if (attended.floor === true) {
    return count > 0 ? `${CLASSES_ATTENDED_STEM}at least ${count} since ${CLASSES_ATTENDED_FLOOR_SINCE}` : null
  }
  return `${CLASSES_ATTENDED_STEM}${count}`
}

/** @returns {string | null} `Board: <pipeline> / <stage>`, or null without both names */
export function boardFact(board) {
  const pipeline = oneLine(board?.pipeline)
  const stage = oneLine(board?.stage)
  return pipeline && stage ? `${BOARD_STEM}${pipeline} / ${stage}` : null
}

/** `28 Nov` from the date part of an ISO string; null when it has none. */
export function noteDateLabel(iso) {
  const match = typeof iso === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  if (!match) return null
  const month = MONTHS[Number(match[2]) - 1]
  const day = Number(match[3])
  return month && day >= 1 && day <= 31 ? `${day} ${month}` : null
}

/**
 * `<name> ended 29 Jun` from an ended trial's name and last day, or
 * `Trial ended 29 Jun` when it has no readable name; null when there is no
 * ended trial or its day cannot be read as a date.
 *
 * @param {{ name: string | null, on: string } | null | undefined} ended `on` is 'YYYY-MM-DD'
 * @returns {string | null}
 */
export function paidTrialEndedFact(ended) {
  const date = noteDateLabel(ended?.on)
  if (!date) return null
  const name = trialNameLabel(ended.name)
  return name ? `${name} ended ${date}` : `${TRIAL_ENDED_FALLBACK_STEM} ${date}`
}

/**
 * `Last note, 28 Nov: <text>`: the text on one line, cut to NOTE_MAX_CHARS
 * with `...` after it when cut. Null when the note has no text. A note whose
 * date cannot be read keeps its text and drops the date.
 *
 * @param {{ at: string, text: string } | null | undefined} note
 * @returns {string | null}
 */
export function lastNoteFact(note) {
  const text = oneLine(note?.text)
  if (!text) return null
  const shown = cutTo(text, NOTE_MAX_CHARS)
  const date = noteDateLabel(note.at)
  return date ? `${LAST_NOTE_STEM}, ${date}: ${shown}` : `${LAST_NOTE_STEM}: ${shown}`
}
