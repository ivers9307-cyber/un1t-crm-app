// SALESBRIEF.4 — member highlights: the current members booked in today whose
// class today is a milestone ("100th class today"), so a coach can say well
// done at the door. Pure: the roster and the snapshots come from ./targets.js.
//
// This is a separate answer beside the sales lists, never a relaxation of
// them: a member is still never a conversion target or someone to chase.
//
// WHICH STUDIOS. A milestone is a claim about a lifetime count, so it is made
// only where the studio's platform gives one: un1t.online, whose attended
// bookings the CRM mirrors from the studio's first class. At a Glofox studio
// the CRM holds attended classes only since June 2026 (the count is a floor),
// so "100th class" could be the 400th: no highlight is made there, and the
// answer is null ("not known"), never an empty list ("nobody today").
//
// UNKNOWN IS NEVER A MILESTONE. A member whose count could not be read, or is
// a floor, is left out. A booking that came through an aggregator is not
// listed (it still counts as a class of theirs).
//
// WHICH CLASS. The count is of classes attended at this studio. Today's class
// is number (attended before today) + 1; a second class today is the one
// after. A class today they are already marked into is counted where it fell;
// one whose register is taken without them is skipped: they did not come.

/** The class counts worth a word at the door (Richard, 2 Dec 2026): these, then every 100 after the last. */
export const MILESTONES = Object.freeze([10, 25, 50, 100, 150, 200])
export const MILESTONE_STEP_AFTER = 100
/** The most highlights one answer lists; the rest are counted. */
export const MAX_HIGHLIGHTS = 20
/** The platforms whose attended-class count is a lifetime count at the studio. */
export const LIFETIME_COUNT_PLATFORMS = Object.freeze(['un1t_online'])

const LAST_MILESTONE = MILESTONES[MILESTONES.length - 1]

/** Is `n` a milestone number of classes? Pure. */
export function isMilestone(n) {
  if (!Number.isInteger(n) || n <= 0) return false
  return MILESTONES.includes(n) || (n > LAST_MILESTONE && n % MILESTONE_STEP_AFTER === 0)
}

/** `100th`, `101st`, `112th`. */
export function ordinal(n) {
  const tens = n % 100
  if (tens >= 11 && tens <= 13) return `${n}th`
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
}

/** Does this studio's platform give a lifetime class count? */
export const hasLifetimeCount = (platform) => LIFETIME_COUNT_PLATFORMS.includes(platform)

/**
 * @param {{ roster: Array<{ id: string, name: string | null, time_label: string, recorded: boolean,
 *     bookings: Array<{ contact_id: string, attended: boolean }> }>,
 *   byContact: Map<string, object>, aggregatorBookings: Set<string> }} args
 *   `roster` is today's classes in start order (./roster.js); `byContact` the snapshots (./snapshots.js);
 *   `aggregatorBookings` the `<class id>:<contact id>` keys of bookings that came through an aggregator.
 * @returns {{ people: Array<{ contact_id: string, name: string | null, milestone: number, class_id: string,
 *   class_name: string | null, time_label: string }>, more: number }}
 *   in class order, then by name; at most MAX_HIGHLIGHTS, `more` counts the rest.
 */
export function memberHighlights({ roster, byContact, aggregatorBookings }) {
  // How many of today's classes each person is already marked into: the count includes those.
  const attendedToday = new Map()
  for (const cls of roster) {
    for (const b of cls.bookings) if (b.attended) attendedToday.set(b.contact_id, (attendedToday.get(b.contact_id) ?? 0) + 1)
  }

  const reached = new Map()
  const found = []
  for (const cls of roster) {
    const here = []
    for (const booking of cls.bookings) {
      const snapshot = byContact.get(booking.contact_id)
      if (!snapshot || snapshot.is_member !== true || !hasLifetimeCount(snapshot.platform)) continue
      const attended = snapshot.classes_attended
      if (!attended || attended.floor !== false || !Number.isInteger(attended.count)) continue
      const before = attended.count - (attendedToday.get(booking.contact_id) ?? 0)
      if (before < 0) continue
      // The register is taken and they are not on it: this class is not one of theirs.
      if (!booking.attended && cls.recorded) continue
      const nth = (reached.get(booking.contact_id) ?? before) + 1
      reached.set(booking.contact_id, nth)
      if (!isMilestone(nth)) continue
      // Through an aggregator: counted above as a class of theirs, never listed.
      if (aggregatorBookings.has(`${cls.id}:${booking.contact_id}`)) continue
      here.push({
        contact_id: snapshot.contact_id, name: snapshot.name ?? null, milestone: nth,
        class_id: cls.id, class_name: cls.name ?? null, time_label: cls.time_label,
      })
    }
    here.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'en', { sensitivity: 'base' }))
    found.push(...here)
  }
  return { people: found.slice(0, MAX_HIGHLIGHTS), more: Math.max(0, found.length - MAX_HIGHLIGHTS) }
}
