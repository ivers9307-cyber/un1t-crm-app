// MCPAGENT.3 — the sales brief classifier. One person's snapshot at one
// studio in; the reasons they are worth a conversation, the fact lines and a
// sortable rank out. Pure: no database, no clock (the caller passes `today`),
// no server-only import.
//
// The rule that shapes every branch: unknown is never a reason. A positive
// reason needs a value that is exactly what the rule asks for (`=== true`,
// `=== 0`, a real date); null, undefined and anything else fall through.
import {
  REASON_KEYS, REASON_PRIORITY, TRIAL_ENDING_DAYS, PACK_LOW_MAX_CREDITS, CREDITS_UNKNOWN_FACT, FIRST_CLASS_HERE_FACT,
  TRIAL_KIND_KEYS, TRIAL_LINE_STEM, TRIAL_CLASSES_USED_FACT, NOTHING_BOOKED_AFTER_ALERT, NOTHING_BOOKED_ALERT, NO_CLASS_YET_ALERT,
  reasonLabel, classesAttendedFact, boardFact, lastNoteFact, paidTrialEndedFact,
  trialLineFact, bookedAfterFact, missedFirstClassAlert, lastClassFact,
} from './constants'

const DAY_MS = 24 * 3600 * 1000
const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A 'YYYY-MM-DD' as UTC noon, so a day count never meets a clock change. Null when it is not a real date. */
function noonMs(dateKey) {
  const match = typeof dateKey === 'string' ? DATE_KEY.exec(dateKey) : null
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const ms = Date.UTC(year, month - 1, day, 12)
  const back = new Date(ms)
  // Date.UTC rolls 31 Feb into March: a date that does not round-trip is not a date.
  return back.getUTCFullYear() === year && back.getUTCMonth() === month - 1 && back.getUTCDate() === day ? ms : null
}

/**
 * The trial's reasons. A trial whose last day is before today is over and
 * gives none; `live` says whether the person is on a trial today.
 */
function trialReasons(snapshot, todayMs) {
  const trial = snapshot.trial
  const kindKey = trial?.kind === 'paid' ? REASON_KEYS.TRIAL_PAID
    : trial?.kind === 'free' ? REASON_KEYS.TRIAL_FREE : null
  if (!kindKey) return { live: false, found: [] }
  // SALESBRIEF.2 — a paid class pack bought since the trial began: they have
  // bought, so the trial is no longer what describes them.
  if (snapshot.converted) return { live: false, found: [] }

  // An end date that is missing or unreadable is unknown, never "not ending".
  const endMs = noonMs(trial.ends_on)
  const days = endMs === null ? null : Math.round((endMs - todayMs) / DAY_MS)
  if (days !== null && days < 0) return { live: false, found: [] }

  // The chip is the trial product's own name; reasonLabel falls back by kind.
  const found = [{ key: kindKey, detail: { name: trial.name }, tiebreak: 0 }]
  if (days === null) found.push({ key: REASON_KEYS.TRIAL_END_UNKNOWN, detail: {}, tiebreak: 0 })
  else if (days <= TRIAL_ENDING_DAYS) found.push({ key: REASON_KEYS.TRIAL_ENDING, detail: { days }, tiebreak: days })
  // Credits are taken at booking: today's class is the last one at zero left, not one.
  if (trial.credits_left === 0 && snapshot.has_later_booking === false) {
    found.push({ key: REASON_KEYS.TRIAL_LAST_CLASS, detail: {}, tiebreak: 0 })
  }
  return { live: true, found }
}

/**
 * @param {object} snapshot one person at one studio (the Snapshot shape in the piece 3 plan)
 * @param {{ today: string }} options the studio's local date, 'YYYY-MM-DD'
 * @returns {null | { reasons: Array<{ key: string, label: string }>, facts: string[], rank: number[] }}
 *   null for a member here, a current member of another studio of the organisation, an aggregator
 *   visitor, a class pack holder with credits to spare (more than PACK_LOW_MAX_CREDITS, and not on a
 *   trial today), or a person with no reason.
 *   `rank` is [index of the best reason in REASON_PRIORITY, tiebreak]: days to
 *   the trial's end for trial_ending, credits for pack_low, otherwise 0.
 */
export function classifyTarget(snapshot, { today } = {}) {
  const todayMs = noonMs(today)
  if (todayMs === null) throw new TypeError(`classifyTarget: today must be a 'YYYY-MM-DD' date, got ${JSON.stringify(today)}`)
  if (!snapshot || snapshot.is_member === true || snapshot.is_aggregator === true) return null
  // A current member of a sister studio is a member of the organisation: not a sales lead here.
  if (snapshot.is_member_elsewhere === true) return null

  const trial = trialReasons(snapshot, todayMs)

  // A paid trial is never a pack: a person on a trial today is judged by the
  // trial, whatever credits it shows.
  const credits = snapshot.pack_credits
  const holdsPack = snapshot.is_pack_holder === true && !trial.live

  // SALESBRIEF.5 — a pack holder with credits to spare has bought: a customer,
  // not a sales lead, whatever else is true of them (a first ever class, a
  // lapsed membership, a promo claimed). Credits that could not be read are
  // not "to spare": unknown never takes a person off the brief.
  if (holdsPack && Number.isInteger(credits) && credits > PACK_LOW_MAX_CREDITS) return null

  const found = [...trial.found]

  if (snapshot.never_attended === true) found.push({ key: REASON_KEYS.FIRST_CLASS, detail: {}, tiebreak: 0 })

  if (holdsPack && Number.isInteger(credits) && credits >= 1 && credits <= PACK_LOW_MAX_CREDITS) {
    found.push({ key: REASON_KEYS.PACK_LOW, detail: { credits }, tiebreak: credits })
  }

  for (const promo of Array.isArray(snapshot.promos) ? snapshot.promos : []) {
    found.push({ key: REASON_KEYS.PROMO_CLAIMER, detail: { name: promo?.name }, tiebreak: 0 })
  }

  const lapsed = snapshot.lapsed_member === true && snapshot.is_member === false
  if (lapsed) found.push({ key: REASON_KEYS.LAPSED_MEMBER, detail: {}, tiebreak: 0 })

  // A trial taken before and over, back in the room without a membership. A
  // person on a trial today is described by that trial, and a lapsed member by
  // the membership they held: the stronger description, so this one is left off.
  // SALESBRIEF.2 — nor a pack holder: they are a customer, described by their
  // pack (pack_low when it runs low, no reason while it has credits to spare).
  if (snapshot.past_trialist === true && !trial.live && snapshot.is_member === false && !lapsed
    && snapshot.is_pack_holder !== true && !snapshot.converted) {
    found.push({ key: REASON_KEYS.PAST_TRIALIST, detail: {}, tiebreak: 0 })
  }

  if (found.length === 0) return null

  // A stable sort: several promos keep the order the snapshot gave them.
  const priority = (entry) => REASON_PRIORITY.indexOf(entry.key)
  found.sort((a, b) => priority(a) - priority(b))

  // SALESBRIEF.2 — how many classes are booked after today: a count when the
  // read gave one, else what has_later_booking says, else unknown (null).
  const later = Number.isInteger(snapshot.later_bookings) ? snapshot.later_bookings
    : snapshot.has_later_booking === false ? 0 : null

  const facts = [
    snapshot.first_class_here === true ? FIRST_CLASS_HERE_FACT : null,
    trial.live ? trialLineFact(snapshot.trial, today) : null,
    paidTrialEndedFact(snapshot.paid_trial_ended),
    classesAttendedFact(snapshot.classes_attended),
    bookedAfterFact(later),
    snapshot.is_pack_holder === true && (credits === null || credits === undefined) ? CREDITS_UNKNOWN_FACT : null,
    boardFact(snapshot.board),
    lastNoteFact(snapshot.last_note),
  ].filter(Boolean)

  return {
    reasons: found.map(({ key, detail }) => ({ key, label: reasonLabel(key, detail) })),
    // Unknown is never an alert: only a known zero says "nothing booked". And
    // only for a person on a trial or at their first class, where the next
    // booking is the thing to get before they leave; on everyone it is noise.
    alerts: later === 0 && (trial.live || snapshot.never_attended === true) ? [NOTHING_BOOKED_AFTER_ALERT] : [],
    facts,
    rank: [priority(found[0]), found[0].tiebreak],
  }
}

/**
 * SALESBRIEF.2 — "Chase today": is this person, who is NOT booked into a class
 * today, worth a message? Yes when the ordinary classifier flags them, they
 * have nothing booked later (a known nothing: an unread answer is not one),
 * and they are either on a trial today or have never attended a class.
 *
 * @param {object} snapshot one person at one studio
 * @param {{ today: string, last?: { date: string, time_label?: string | null, name?: string | null,
 *   outcome?: 'came' | 'missed' | null } | null }} options `last` is their most recent class at the studio
 *   before today, when they had one in the look-back window
 * @returns {null | { reasons: Array<{ key: string, label: string }>, alerts: string[], facts: string[], rank: number[] }}
 */
export function classifyChase(snapshot, { today, last = null } = {}) {
  if (!snapshot || snapshot.has_later_booking !== false) return null
  const base = classifyTarget(snapshot, { today })
  if (!base) return null
  const onTrial = base.reasons.some((reason) => TRIAL_KIND_KEYS.includes(reason.key))
  const never = snapshot.never_attended === true
  if (!onTrial && !never) return null

  // "First ever class today" and "Final trial class" are about a class today; they have none.
  const reasons = base.reasons.filter((reason) => reason.key !== REASON_KEYS.FIRST_CLASS && reason.key !== REASON_KEYS.TRIAL_LAST_CLASS)
  const missedFirst = never && last?.outcome === 'missed'
  const alerts = [
    never ? (missedFirst ? missedFirstClassAlert(last.date) : NO_CLASS_YET_ALERT) : null,
    NOTHING_BOOKED_ALERT,
  ].filter(Boolean)

  // The last class goes after the lines that open a card (first class here, the trial line).
  const facts = [...base.facts]
  const opening = facts.findIndex((line) => line !== FIRST_CLASS_HERE_FACT && !line.startsWith(TRIAL_LINE_STEM))
  const extra = [
    lastClassFact(last),
    onTrial && snapshot.trial?.credits_left === 0 ? TRIAL_CLASSES_USED_FACT : null,
  ].filter(Boolean)
  facts.splice(opening === -1 ? facts.length : opening, 0, ...extra)

  // A missed first class first, then the ordinary order (nearest trial end first).
  const firstReason = reasons[0] ? REASON_PRIORITY.indexOf(reasons[0].key) : REASON_PRIORITY.length
  return { reasons, alerts, facts, rank: [missedFirst ? 0 : 1, firstReason, base.rank[1] ?? 0] }
}

/**
 * Sort order inside a class: by rank (best reason first, then nearest trial
 * end or fewest credits), ties by name.
 *
 * @param {{ name: string | null, rank: number[] }} a
 * @param {{ name: string | null, rank: number[] }} b
 * @returns {number}
 */
export function compareTargets(a, b) {
  const length = Math.max(a.rank.length, b.rank.length)
  for (let i = 0; i < length; i += 1) {
    const diff = (a.rank[i] ?? 0) - (b.rank[i] ?? 0)
    if (diff !== 0) return diff
  }
  return String(a.name ?? '').localeCompare(String(b.name ?? ''), 'en', { sensitivity: 'base' })
}
