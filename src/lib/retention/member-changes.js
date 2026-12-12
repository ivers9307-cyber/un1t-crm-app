// @ts-check
// What changed between the daily member rows. A join or a leave is written on the
// second ok day running of the new state, dated the first of the two, and only when
// the last state that held two ok days running (looking back over the days given)
// was the other one: a person gone one day and back the next, or seen one day only,
// is neither. A standing or notice change compares today's row with the person's row
// on the last ok day, or on the ok day before it when they have no row on the last
// (a one-day gap), and is dated today. No standing change is filed across a row that names
// `standing` in its `unknown` (a rebuilt un1t.online day cannot know it), as no end date is.
// Pure: the caller hands over the days and their rows; nothing here reads a
// database or does date arithmetic.

/** @typedef {object} MemberDayRow
 * @property {string} contact_id
 * @property {string} standing
 * @property {string|null} [leaving_on]
 * @property {string|null} [cancel_requested_on]
 * @property {string[]|null} [unknown] */

/** @typedef {{ contact_id: string, occurred_on: string, kind: string }} MemberChange */

/** How many ok days before `day` the writer reads: prev, prev2 and four earlier. */
export const CHANGE_LOOKBACK_OK_DAYS = 6

const KIND_ORDER = ['joined', 'left', 'paused', 'resumed', 'behind', 'cleared', 'notice_given', 'notice_withdrawn']

/** @param {MemberDayRow[]} rows @returns {Map<string, MemberDayRow>} */
const indexById = (rows) => new Map(rows.map((row) => [row.contact_id, row]))

/** @param {MemberDayRow} row */
const hasRequest = (row) => row.cancel_requested_on != null

/** Whether the row holds an end date: true, false, or null when it could not be read. @param {MemberDayRow} row */
const endDate = (row) => ((row.unknown ?? []).includes('leaving_on') ? null : row.leaving_on != null)

/** Whether the row's standing was read. @param {MemberDayRow} row */
const standingKnown = (row) => !(row.unknown ?? []).includes('standing')

/** The one standing change a move makes, or null. @param {string} from @param {string} to */
function standingKind(from, to) {
  const known = ['active', 'paused', 'behind']
  if (from === to || !known.includes(from) || !known.includes(to)) return null
  if (to === 'paused') return 'paused'
  if (to === 'behind') return 'behind'
  return from === 'paused' ? 'resumed' : 'cleared'
}

/**
 * The notice change between the row compared with (`p`) and today's (`t`), or null. A request
 * appearing is notice even while the end date is unknown; an end date counts only when both
 * days' dates were read. Notice that only changes form (a request giving way to an end date,
 * or the other way) is neither given nor withdrawn.
 * @param {MemberDayRow} t @param {MemberDayRow} p
 */
function noticeKind(t, p) {
  const given =
    (hasRequest(t) && !hasRequest(p) && endDate(p) !== true) ||
    (endDate(t) === true && endDate(p) === false && !hasRequest(p))
  if (given) return 'notice_given'
  const withdrawn =
    (hasRequest(p) && !hasRequest(t) && endDate(t) !== true) ||
    (endDate(p) === true && endDate(t) === false && !hasRequest(t))
  return withdrawn ? 'notice_withdrawn' : null
}

/**
 * The look-back diffMemberDays takes, from the ok days before a day (newest first) and their
 * rows: the last ok day and its rows, the ok day before it, and the rest of the look-back. An
 * ok day with no rows in `rowsByDay` is an empty day. The writer and the backfill both build
 * their look-back here.
 * @template {MemberDayRow} R
 * @param {string[]} okDaysNewestFirst
 * @param {Map<string, R[]>} rowsByDay
 * @returns {{ prevDay: string | null, prev: R[] | null, prev2: R[] | null, earlier: R[][] }}
 */
export function lookbackOf(okDaysNewestFirst, rowsByDay) {
  const rowsOf = (/** @type {string} */ d) => rowsByDay.get(d) ?? []
  const [prevDay = null, secondDay = null] = okDaysNewestFirst
  return {
    prevDay,
    prev: prevDay ? rowsOf(prevDay) : null,
    prev2: secondDay ? rowsOf(secondDay) : null,
    earlier: okDaysNewestFirst.slice(2, CHANGE_LOOKBACK_OK_DAYS).map(rowsOf),
  }
}

/**
 * `today`, `prev` and `prev2` are the rows of `day`, of the last ok day before it (`prevDay`),
 * and of the ok day before that (null when there is none). `earlier` holds the rows of the ok
 * days before `prev2`, newest first; only their contact ids are read.
 * @param {{ day: string, today: MemberDayRow[], prevDay: string, prev: MemberDayRow[] | null, prev2: MemberDayRow[] | null, earlier?: MemberDayRow[][] }} input
 * @returns {MemberChange[]}
 */
export function diffMemberDays({ day, today, prevDay, prev, prev2, earlier = [] }) {
  if (!prev) return []
  const now = indexById(today)
  const before = indexById(prev)
  const second = prev2 ? indexById(prev2) : null
  /** Who had a row on each day from prev2 back, newest first. @type {Set<string>[] | null} */
  const history = second
    ? [new Set(second.keys()), ...earlier.map((rows) => new Set(rows.map((row) => row.contact_id)))]
    : null

  /** @type {MemberChange[]} */
  const out = []
  const ids = new Set([...now.keys(), ...before.keys(), ...(second ? second.keys() : [])])
  for (const id of [...ids].sort()) {
    const t = now.get(id)
    const p = before.get(id) ?? second?.get(id)
    /** @type {Map<string, string>} */
    const dated = new Map()
    /** @param {string} kind @param {string} on */
    const add = (kind, on) => dated.set(kind, on)

    if (history) {
      const inNow = now.has(id)
      const inPrev = before.has(id)
      if (inNow === inPrev && history[0].has(id) !== inNow) {
        // The second day running of a new state: what did the person's state last hold two ok days running?
        let was = history[history.length - 1].has(id)
        for (let i = 0; i + 1 < history.length; i++) {
          if (history[i].has(id) === history[i + 1].has(id)) {
            was = history[i].has(id)
            break
          }
        }
        if (was !== inNow) add(inNow ? 'joined' : 'left', prevDay)
      }
    }
    if (t && p) {
      const kind = standingKnown(t) && standingKnown(p) ? standingKind(p.standing, t.standing) : null
      if (kind) add(kind, day)
      const notice = noticeKind(t, p)
      if (notice) add(notice, day)
    }
    for (const kind of KIND_ORDER) {
      const on = dated.get(kind)
      if (on) out.push({ contact_id: id, occurred_on: on, kind })
    }
  }
  return out
}
