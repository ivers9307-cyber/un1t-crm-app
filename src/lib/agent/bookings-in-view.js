// bookings-in-view.js — MIAVIEW.1. What a verified member is booked into,
// in front of the agent when the turn starts.
//
// In a month the agent replied 299 times and called list_my_upcoming_bookings
// in 142 of those turns. Each call is a whole extra round trip to the model:
// she asks for the list, waits, reads it, then answers. For a member who is
// already verified when their message arrives, the list is now read once
// before the first model call and placed in the prompt's uncached suffix.
//
// It is the tool's own executor and the tool's own result, byte for byte
// what a call would have returned: same studios, same linked accounts, same
// booking ids. Nothing here reads a booking system or decides whose bookings
// to show; the caller hands in a reader that goes through the turn's one
// tool door, so every refusal that door makes (not verified, a member of
// another studio, a studio with no booking system) is a refusal here too.
//
// Shown only when the answer is certain. A list that could not be read, is
// marked incomplete or possibly stale, or belongs to a person with no account
// at the studio is left out, and she calls the tool as she always has: that
// result carries its own words for what to tell the customer, and a block in
// the prompt is the wrong place to learn "I may not be seeing everything".
// A read slower than BOOKINGS_IN_VIEW_TIMEOUT_MS is abandoned the same way.
//
// The list is read once. A booking, cancellation or move made later in the
// same turn does not change it, so the rule under it says a tool result
// always wins.
import { logWarn } from '@/lib/log'

const LOG = 'agent-bookings-in-view'

/** The one tool this stands in for. */
export const BOOKINGS_IN_VIEW_TOOL = 'list_my_upcoming_bookings'
/** How long the turn waits for the list before going on without it. */
export const BOOKINGS_IN_VIEW_TIMEOUT_MS = 2500

const HEADING = '## What this member is booked into, read when this message arrived'

/** What is said under the list. No long dashes: it is read by the model. */
export const BOOKINGS_IN_VIEW_RULE =
  'This is the result of list_my_upcoming_bookings for the member you are verified as, read when their message arrived. ' +
  'Read it exactly as you would read that tool\'s result: answer what they are booked into from it, and take a booking_id from it. ' +
  'Where your instructions say to call list_my_upcoming_bookings first, this counts as that call, so do not call it again just to see the same list. ' +
  'It is not read again during this message. Once you book, cancel or move a class, that tool\'s result is the truth for that class and this list is out of date for it. ' +
  'A tool result in this message always wins over this list.'

// One studio's answer is certain when it is a list, with nothing saying the
// list may be short or old, for a person who has an account there.
const certain = (section) => !!section && typeof section === 'object' && !Array.isArray(section)
  && !('error' in section)
  && Array.isArray(section.bookings)
  && section.incomplete !== true
  && section.may_be_stale !== true
  && section.account_found !== false

/**
 * The tool's result when it may be shown, else null. One studio: its own
 * shape. More than one: `{ studios: [...] }`, shown only when every studio's
 * answer is certain (half a picture would read as the whole one). Pure.
 */
export function showableBookings(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null
  if ('studios' in result) {
    return Array.isArray(result.studios) && result.studios.length > 0 && result.studios.every(certain) ? result : null
  }
  return certain(result) ? result : null
}

/** The prompt block for this result, or null when it may not be shown. Pure. */
export function bookingsInViewBlock(result) {
  const shown = showableBookings(result)
  if (!shown) return null
  let json
  try { json = JSON.stringify(shown) } catch { return null }
  return `${HEADING}\n${json}\n${BOOKINGS_IN_VIEW_RULE}`
}

const TIMED_OUT = Symbol('timed_out')

/**
 * Read the list through the caller's reader and render the block. Null when
 * the person is not verified, the turn does not offer the tool, the reader
 * refuses (returns null), the read fails, throws or is slow, or the answer is
 * not certain. Never throws; the turn goes on exactly as it did before this
 * existed.
 *
 * @param {object} o
 * @param {boolean} o.verified the member is verified as the turn starts
 * @param {boolean} o.offered this turn's tools include list_my_upcoming_bookings
 * @param {() => Promise<object|null>} o.read the tool, run through the turn's own door
 * @param {number} [o.timeoutMs]
 * @param {string|null} [o.locationId] for the log line only
 * @returns {Promise<string|null>}
 */
export async function bookingsInViewBlockFor({ verified, offered, read, timeoutMs = BOOKINGS_IN_VIEW_TIMEOUT_MS, locationId = null } = {}) {
  if (verified !== true || offered !== true || typeof read !== 'function') return null
  let timer = null
  try {
    // Started inside a promise so a reader that throws synchronously is a
    // rejection, and caught for good so a read that fails after the wait was
    // given up on is never an unhandled rejection.
    const reading = Promise.resolve().then(read)
    reading.catch(() => {})
    const waited = new Promise((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), Math.max(0, Number(timeoutMs) || 0)) })
    const result = await Promise.race([reading, waited])
    if (result === TIMED_OUT) {
      logWarn(LOG, 'bookings read was slow; turn goes on without the list', { locationId })
      return null
    }
    return bookingsInViewBlock(result)
  } catch (err) {
    logWarn(LOG, 'bookings read failed; turn goes on without the list', { locationId, errClass: err?.name })
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}
