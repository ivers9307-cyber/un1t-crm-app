// rebook-options.js — MIACARE.1. After a cancellation, the next sessions of
// the same class.
//
// Cancellations outnumber moves about eight to one in the agent's turns, and
// most of them are "I can't make Thursday", not "I'm done with the studio".
// The customer was told "cancelled" and the conversation ended there; a
// person at the desk would have said "there's the same class on Saturday".
//
// A cancellation that WENT THROUGH now carries the next sessions of the same
// class (two at most), with the ids the booking tool takes. It is an offer
// the agent makes once, in a conversation the customer started: nothing is
// booked, held or sent by this, and no message goes out that would not have
// gone anyway. That is why it applies at a un1t.online studio too, where the
// CRM never reminds or pushes for a booking (crmMayActOnClassBooking): this
// is a reply, not a push. The owner's call (7 Dec 2026): both studios.
//
// What it never does:
//   - offer the session that was just cancelled, or a full one;
//   - offer anything when the class cancelled could not be named from the
//     booking system (then there is nothing certain to match on);
//   - fail, slow or change a cancellation: the read behind it is best effort,
//     and a read that fails adds nothing.
//
// Pure except for the reader the caller hands in.

/** How many sessions a cancellation may carry. */
export const MAX_REBOOK_SESSIONS = 2

/**
 * The words that travel with the sessions. Read by the model; no long dashes.
 * The outcome stamp says "use the class and time in this result and no
 * others", so this says first that these are not the class that was cancelled.
 */
export const REBOOK_NOTE =
  'These are OTHER sessions of the same class, not the one cancelled. First tell the customer the cancellation is done. ' +
  'Then, unless they have said they do not want another class, mention these once as other times they could come. ' +
  'Book one only after a clear yes, with book_class and the event_id shown here. ' +
  'If they are already booked into one, the booking tool will say so. Do not press, and do not raise it again if they decline or do not answer.'

const norm = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

/**
 * The next sessions of one class from a class list, earliest first. Pure.
 *
 * @param {Array<object>} classes rows as the class list tool shapes them:
 *   { event_id, name, full, ... }, already sorted earliest first and already
 *   limited to classes that have not started
 * @param {object} of
 * @param {string} of.className the cancelled class's name, read from the booking system
 * @param {string|null} of.cancelledEventId the cancelled session's id, in the same form as `event_id` in `classes`
 * @param {Array<string>} [of.alreadyBooked] event ids the member already holds, same form
 * @returns {Array<object>} at most MAX_REBOOK_SESSIONS rows from `classes`, untouched
 */
export function pickRebookSessions(classes, { className, cancelledEventId = null, alreadyBooked = [] } = {}) {
  const want = norm(className)
  // 'class' is the placeholder a row without a name is given: never a match.
  if (!want || want === 'class') return []
  // Without the cancelled session's id it could be offered straight back.
  if (cancelledEventId == null || String(cancelledEventId) === '') return []
  const skip = new Set([String(cancelledEventId), ...(Array.isArray(alreadyBooked) ? alreadyBooked : []).map(String)])
  const out = []
  for (const row of Array.isArray(classes) ? classes : []) {
    if (!row || typeof row !== 'object' || !row.event_id) continue
    if (row.full === true) continue
    if (norm(row.name) !== want) continue
    if (skip.has(String(row.event_id))) continue
    out.push(row)
    if (out.length >= MAX_REBOOK_SESSIONS) break
  }
  return out
}

/**
 * Add the sessions to a cancellation's result. A result that is not a
 * completed cancellation, or no sessions, comes back as it was. Pure.
 */
export function withRebookOptions(result, sessions) {
  if (!result || result.cancelled !== true) return result
  if (!Array.isArray(sessions) || sessions.length === 0) return result
  return { ...result, other_sessions: { note: REBOOK_NOTE, classes: sessions.slice(0, MAX_REBOOK_SESSIONS) } }
}

/**
 * Read the class list and add the sessions to a completed cancellation.
 * Never throws and never returns anything but `result` or `result` plus
 * `other_sessions`: a failed, slow or odd read adds nothing.
 *
 * @param {object} result the cancel tool's answer
 * @param {object} of see pickRebookSessions
 * @param {() => Promise<Array<object>|null|undefined>} readClasses the class
 *   list for this studio, shaped as the class list tool shapes it
 */
export async function addRebookOptions(result, of, readClasses) {
  if (!result || result.cancelled !== true) return result
  if (typeof readClasses !== 'function') return result
  try {
    const classes = await readClasses()
    return withRebookOptions(result, pickRebookSessions(classes, of))
  } catch {
    return result
  }
}
