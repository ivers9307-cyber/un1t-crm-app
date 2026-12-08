// Pure patch builders for the inbox follow-up state columns (INBOXFOLLOW.1).
// Each returns an object to spread into an existing conversation update.
// Reading these columns lives in shared/inbox-queues.js.

const SNOOZE_CLEARED = { snoozed_until: null, snoozed_by: null, snooze_note: null }

// WAITFLAG.1 — which customer messages start a wait. Four kinds ask nothing
// of a person, and used to put the thread in "Needs reply" all the same:
//   - a reaction (a thumbs-up on our last message);
//   - an opened chat (no message typed; the greeting goes out by itself);
//   - a booking Flow that was taken AND acknowledged (booked or queued by
//     code; the outcome reaches the customer by itself);
//   - a STOP or START (applied and acknowledged by code). The webhook marks
//     the thread waiting after all when the keyword could not be applied.
// For these the webhook leaves the thread's direction, preview, wait and
// resolved state exactly as they were: if the customer was already waiting on
// an earlier question they still are, and from the same moment.
const NO_REPLY_TYPES = new Set(['reaction', 'request_welcome'])

export function inboundStartsWait({ messageType, flowTaken = false, consentKeyword = false } = {}) {
  if (NO_REPLY_TYPES.has(messageType)) return false
  return !flowTaken && !consentKeyword
}

// A customer message arrived: they are waiting, staff are no longer.
// The wait runs from the FIRST unanswered message, so an existing stamp is
// kept. WAITFLAG.1 — but only while the thread is still waiting: a stamp on a
// thread whose last message is ours was left behind by a send that forgot to
// clear it, and keeping it made the next message look weeks old. Pass
// `last_message_direction` to get that check; without it the stamp is kept.
export function inboundPatch(existing, nowIso) {
  const stale = !!existing?.last_message_direction && existing.last_message_direction !== 'inbound'
  return {
    customer_waiting_since: (!stale && existing?.customer_waiting_since) || nowIso,
    staff_waiting_since: null,
    staff_nudged_at: null,
    staff_nudge_outcome: null,
    ...SNOOZE_CLEARED,
  }
}

// A coach replied from the thread: they own it until someone completes it.
export function staffReplyPatch(existing, nowIso) {
  return {
    staff_owned_since: existing?.staff_owned_since || nowIso,
    staff_waiting_since: nowIso,
    customer_waiting_since: null,
    staff_nudged_at: null,
    staff_nudge_outcome: null,
    handoff_requested_at: null,
    ...SNOOZE_CLEARED,
  }
}

// Mia answered: the customer is no longer waiting. Touches nothing else.
export function agentReplyPatch() {
  return { customer_waiting_since: null }
}

export function handoffRequestPatch(nowIso) {
  return { handoff_requested_at: nowIso }
}

export function completePatch() {
  return {
    customer_waiting_since: null,
    staff_owned_since: null,
    staff_waiting_since: null,
    staff_nudged_at: null,
    staff_nudge_outcome: null,
    handoff_requested_at: null,
    ...SNOOZE_CLEARED,
  }
}

export function handBackPatch() {
  return { ...completePatch(), agent_active: true, agent_handed_off_at: null, handoff_escalated_at: null }
}

export function snoozePatch({ untilIso, userId, note }) {
  return { snoozed_until: untilIso, snoozed_by: userId, snooze_note: note ?? null }
}

export function unsnoozePatch() {
  return { ...SNOOZE_CLEARED }
}
