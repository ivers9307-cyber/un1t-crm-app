// @ts-check
// What changed between the daily member rows. A join or a leave is believed only
// after two days running, so one bad read neither loses nor invents a member.
// Pure: the caller hands over the days and their rows; nothing here reads a
// database or does date arithmetic.

/** @typedef {object} MemberDayRow
 * @property {string} contact_id
 * @property {string} standing
 * @property {string|null} [leaving_on]
 * @property {string|null} [cancel_requested_on]
 * @property {string[]|null} [unknown] */

/** @typedef {{ contact_id: string, occurred_on: string, kind: string }} MemberChange */

const KIND_ORDER = ['joined', 'left', 'paused', 'resumed', 'behind', 'cleared', 'notice_given', 'notice_withdrawn']

/** @param {MemberDayRow[]} rows @returns {Map<string, MemberDayRow>} */
const indexById = (rows) => new Map(rows.map((row) => [row.contact_id, row]))

/** @param {MemberDayRow} row */
const hasNotice = (row) => row.leaving_on != null || row.cancel_requested_on != null

/** @param {MemberDayRow} row */
const endDateUnknown = (row) => (row.unknown ?? []).includes('leaving_on')

/** The one standing change a move makes, or null. @param {string} from @param {string} to */
function standingKind(from, to) {
  const known = ['active', 'paused', 'behind']
  if (from === to || !known.includes(from) || !known.includes(to)) return null
  if (to === 'paused') return 'paused'
  if (to === 'behind') return 'behind'
  return from === 'paused' ? 'resumed' : 'cleared'
}

/**
 * `today`, `prev` and `prev2` are the rows of `day`, of the last ok day before it (`prevDay`),
 * and of the ok day before that (null when there is none).
 * @param {{ day: string, today: MemberDayRow[], prevDay: string, prev: MemberDayRow[] | null, prev2: MemberDayRow[] | null }} input
 * @returns {MemberChange[]}
 */
export function diffMemberDays({ day, today, prevDay, prev, prev2 }) {
  if (!prev) return []
  const now = indexById(today)
  const before = indexById(prev)
  const earlier = prev2 ? indexById(prev2) : null

  /** @type {MemberChange[]} */
  const out = []
  const ids = new Set([...now.keys(), ...before.keys(), ...(earlier ? earlier.keys() : [])])
  for (const id of [...ids].sort()) {
    const t = now.get(id)
    const p = before.get(id)
    /** @type {Map<string, string>} */
    const dated = new Map()
    /** @param {string} kind @param {string} on */
    const add = (kind, on) => dated.set(kind, on)

    if (earlier) {
      if (t && p && !earlier.has(id)) add('joined', prevDay)
      if (!t && !p && earlier.has(id)) add('left', prevDay)
    }
    if (t && p) {
      const kind = standingKind(p.standing, t.standing)
      if (kind) add(kind, day)
      if (!endDateUnknown(t) && !endDateUnknown(p)) {
        if (hasNotice(t) && !hasNotice(p)) add('notice_given', day)
        if (hasNotice(p) && !hasNotice(t)) add('notice_withdrawn', day)
      }
    }
    for (const kind of KIND_ORDER) {
      const on = dated.get(kind)
      if (on) out.push({ contact_id: id, occurred_on: on, kind })
    }
  }
  return out
}
