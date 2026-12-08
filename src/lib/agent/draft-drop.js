// MIABURST.1: one answer to a burst of messages.
//
// A customer who writes "can I book tomorrow" and then "sorry, I mean
// Thursday" sends two webhooks. The second finds the first's turn in flight
// and stands down; the first turn replied to the message it had read, and a
// rerun then answered the second. Two answers, the first of them to a
// question the customer had already taken back (21 messages in 30 days).
//
// Now a pass checks for a newer message just before it sends. When there is
// one, and the pass changed nothing, the reply it wrote is not sent: the turn
// runs again on the whole history and answers once.
//
// This file is the rule for "may this draft be dropped?". Pure, no imports.

// Tools a pass may have called and still be redone from the start: they read
// and change nothing a second call would not find the same. Anything else
// (a booking, a request, a link or a card sent, an identity check, a saved
// detail, a studio choice, check_my_purchase, which can settle a paid
// booking) means the customer may already have seen or been given something,
// so the reply that goes with it is sent.
export const REDOABLE_TOOLS = Object.freeze(new Set([
  'get_my_event_registrations', 'get_my_membership', 'get_my_next_class', 'get_my_payment_reminder',
  'get_my_recent_attendance', 'list_consultation_slots', 'list_current_offers', 'list_event_move_options',
  'list_my_upcoming_bookings', 'list_purchase_options', 'list_upcoming_classes', 'list_upcoming_events',
]))

/**
 * May a written reply be held back so the turn can answer a newer message
 * with it? Only when all of these hold:
 *   - the turn has not already dropped one (`keepDraft`): a customer who keeps
 *     typing is answered after one wait, never starved;
 *   - the pass saw a customer message to compare against (`seenIso`);
 *   - every tool the pass called is in REDOABLE_TOOLS;
 *   - there is time left to run again (`minLeftMs` before the turn's deadline).
 * The caller still has to find a newer message; this says whether to look.
 * Pure.
 */
export function mayDropDraft({ keepDraft = false, seenIso = null, toolNames = [], deadlineMs = null, nowMs = Date.now(), minLeftMs = 0 } = {}) {
  if (keepDraft === true || !seenIso) return false
  if (!Array.isArray(toolNames) || !toolNames.every((n) => REDOABLE_TOOLS.has(n))) return false
  if (deadlineMs != null && !(Number.isFinite(deadlineMs) && nowMs <= deadlineMs - minLeftMs)) return false
  return true
}
