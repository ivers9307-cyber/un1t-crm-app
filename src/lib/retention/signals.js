// @ts-check
// The candidate warning signs for the retention list, as pure rules over one
// `member_days` row. No database, clock or zone: every date is compared with the
// row's own `day`. A value that is unknown (a null count, a missing or invalid
// date) trips nothing. `judgeableSignals` says, for the same row, which signs it holds
// enough to answer yes or no: every sign `signalsFor` trips is one of them.

export const SIGNAL_KEYS = Object.freeze(['leaving', 'absent', 'renewal_due', 'no_show', 'new_not_settling', 'low_use', 'dropped'])

export const DEFAULT_THRESHOLDS = Object.freeze({
  leavingWithinDays: 45, absentMinMemberDays: 30, renewalWithinDays: 30, renewalMaxAttended: 3,
  noShowMin: 3, newMinDays: 14, newMaxDays: 42, lowUseMin: 1, lowUseMax: 3, droppedPrevMin: 6,
})

/**
 * @typedef {object} MemberDayRow the `member_days` columns the signs read
 * @property {string} day
 * @property {string} standing
 * @property {string|null} [leaving_on]
 * @property {string|null} [cancel_requested_on]
 * @property {number|null} [cycle_months]
 * @property {string|null} [period_end]
 * @property {string|null} [member_since]
 * @property {boolean|null} [member_since_exact]
 * @property {number|null} [attended_30d]
 * @property {number|null} [attended_prev_30d]
 * @property {number|null} [noshow_30d]
 * @property {string|null} [next_booking_on]
 * @property {string[]|null} [unknown]
 */

/**
 * @typedef {object} Thresholds
 * @property {number} leavingWithinDays
 * @property {number} absentMinMemberDays
 * @property {number} renewalWithinDays
 * @property {number} renewalMaxAttended
 * @property {number} noShowMin
 * @property {number} newMinDays
 * @property {number} newMaxDays
 * @property {number} lowUseMin
 * @property {number} lowUseMax
 * @property {number} droppedPrevMin
 */

const DAY_MS = 86400000

/**
 * Milliseconds (UTC midnight) of a real 'YYYY-MM-DD' day, or null for anything else.
 * @param {unknown} s
 * @returns {number|null}
 */
function dayMs(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const ms = Date.parse(`${s}T00:00:00Z`)
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== s) return null
  return ms
}

/**
 * Whole calendar days from day string a to day string b (b minus a); null when either is not a valid day.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number|null}
 */
function daysFrom(a, b) {
  const from = dayMs(a)
  const to = dayMs(b)
  if (from === null || to === null) return null
  return Math.round((to - from) / DAY_MS)
}

/** @param {unknown} n @returns {n is number} */
const isCount = (n) => typeof n === 'number' && Number.isFinite(n)

/** @param {unknown} v @returns {boolean} */
const isPlainObject = (v) => v !== null && typeof v === 'object' && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)

/**
 * DEFAULT_THRESHOLDS with the overrides laid over them, frozen. Throws (message starting
 * `thresholds:`) for overrides that are not a plain object, a key that is not a threshold, or a
 * value that is not a whole number of 0 or more: a bad threshold must never change a rule in silence.
 * @param {Partial<Thresholds>|null|undefined} overrides
 * @returns {Readonly<Thresholds>}
 */
export function resolveThresholds(overrides) {
  if (overrides === undefined || overrides === null) return DEFAULT_THRESHOLDS
  if (!isPlainObject(overrides)) throw new Error('thresholds: must be a plain object of threshold names and values')
  for (const [key, value] of Object.entries(overrides)) {
    if (!Object.hasOwn(DEFAULT_THRESHOLDS, key)) throw new Error(`thresholds: ${key} is not a threshold`)
    if (!Number.isInteger(value) || /** @type {number} */ (value) < 0) throw new Error(`thresholds: ${key} must be a whole number of 0 or more`)
  }
  return Object.freeze({ ...DEFAULT_THRESHOLDS, ...overrides })
}

/** @param {MemberDayRow} row @param {string} column */
const namedUnknown = (row, column) => Array.isArray(row.unknown) && row.unknown.includes(column)

/**
 * The keys that match this member_days row, in SIGNAL_KEYS order. Empty unless standing is 'active'.
 * @param {MemberDayRow} row
 * @param {Partial<Thresholds>|null} [thresholds] laid over DEFAULT_THRESHOLDS by resolveThresholds
 * @returns {string[]}
 */
export function signalsFor(row, thresholds = DEFAULT_THRESHOLDS) {
  const t = resolveThresholds(thresholds)
  if (!row || row.standing !== 'active') return []
  const { day } = row
  const a30 = row.attended_30d
  const prev30 = row.attended_prev_30d
  const noShows = row.noshow_30d
  const memberDays = row.member_since ? daysFrom(row.member_since, day) : null

  /** @type {Record<string, () => boolean>} */
  const rules = {
    leaving: () => {
      if (row.cancel_requested_on) return true
      const out = row.leaving_on ? daysFrom(day, row.leaving_on) : null
      return out !== null && out >= 0 && out <= t.leavingWithinDays
    },
    absent: () => {
      if (a30 !== 0) return false
      if (memberDays === null || memberDays < t.absentMinMemberDays) return false
      const bookingUnreadable = namedUnknown(row, 'next_booking_on')
      return bookingUnreadable || row.next_booking_on == null
    },
    renewal_due: () => {
      if (!isCount(row.cycle_months) || row.cycle_months <= 1) return false
      const due = row.period_end ? daysFrom(day, row.period_end) : null
      if (due === null || due < 0 || due > t.renewalWithinDays) return false
      return isCount(a30) && a30 <= t.renewalMaxAttended
    },
    no_show: () => isCount(noShows) && isCount(a30) && noShows >= t.noShowMin && noShows > a30,
    new_not_settling: () => {
      if (row.member_since_exact !== true || memberDays === null) return false
      if (memberDays < t.newMinDays || memberDays > t.newMaxDays) return false
      // Up to 30 days attended_30d covers the whole membership; past it, the two 30-day counts do.
      const classes = memberDays <= 30 ? a30 : isCount(a30) && isCount(prev30) ? a30 + prev30 : null
      return isCount(classes) && classes < Math.floor(memberDays / 7)
    },
    low_use: () => isCount(a30) && a30 >= t.lowUseMin && a30 <= t.lowUseMax,
    dropped: () => isCount(prev30) && isCount(a30) && prev30 >= t.droppedPrevMin && a30 <= prev30 / 2,
  }

  return SIGNAL_KEYS.filter((key) => rules[key]())
}

/**
 * The keys, in SIGNAL_KEYS order, for which this row holds what the rule needs to answer yes or
 * no. Empty unless standing is 'active'. Every key signalsFor returns for the row is among them.
 * @param {MemberDayRow} row
 * @param {Partial<Thresholds>|null} [thresholds] laid over DEFAULT_THRESHOLDS by resolveThresholds
 * @returns {string[]}
 */
export function judgeableSignals(row, thresholds = DEFAULT_THRESHOLDS) {
  const t = resolveThresholds(thresholds)
  if (!row || row.standing !== 'active') return []
  const a30 = isCount(row.attended_30d)
  const prev30 = isCount(row.attended_prev_30d)
  const memberDays = row.member_since ? daysFrom(row.member_since, row.day) : null
  const exact = row.member_since_exact === true

  /** @type {Record<string, () => boolean>} */
  const can = {
    leaving: () => !namedUnknown(row, 'leaving_on') || Boolean(row.leaving_on) || Boolean(row.cancel_requested_on),
    // A "since at least" date younger than the minimum cannot say whether the member is old enough.
    absent: () => a30 && memberDays !== null && (exact || memberDays >= t.absentMinMemberDays),
    renewal_due: () => (!namedUnknown(row, 'period_end') || Boolean(row.period_end)) && a30,
    no_show: () => isCount(row.noshow_30d) && a30,
    new_not_settling: () => {
      if (memberDays === null) return false
      if (!exact) return memberDays > t.newMaxDays // known not to be new
      if (memberDays < t.newMinDays || memberDays > t.newMaxDays) return true
      return memberDays <= 30 ? a30 : a30 && prev30
    },
    low_use: () => a30,
    dropped: () => prev30 && a30,
  }

  return SIGNAL_KEYS.filter((key) => can[key]())
}
