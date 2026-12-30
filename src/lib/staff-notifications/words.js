// NOTIFCENTRE.1 — the words a person's list keeps for an automatic push.
//
// A push may name a customer or carry their message; the kept copy never does
// (it stays 90 days, and anybody holding the phone can scroll it). So each push
// type is on one of two lists:
//   AS_SENT  staff matters only: the words are kept as they were pushed.
//   FIXED    everything that can hold a customer's or a stranger's words: these
//            sentences are kept instead, and the row still opens the right page.
// A type on neither list keeps UNLISTED and its link is dropped: a new push has
// to be put on a list on purpose (tests/staff-notification-words.test.js).
//
// A sender that knows its words are safe may hand them over as `payload.list`
// ({ title, body }): a sale's product, a task that is about no customer. Those
// words are the caller's promise that no customer is in them.

export const AS_SENT = new Set([
  'swap_inbound', 'swap_open', 'swap_open_pool', 'swap_claimed', 'swap_accepted', 'swap_withdrawn', 'swap_declined',
  'swap_awaiting', 'swap_decision',
  'shift_offer', 'shift_offer_taken', 'shift_clash', 'shift_adjusted', 'shift_reminder',
  'schedule_published', 'schedule_updated', 'roster_rejected', 'roster_runway', 'roster_gap',
  'time_off_inbound', 'time_off_decision', 'time_off_cancel_request',
  'availability_changed', 'availability_moved',
  'location_excuse', 'location_excuse_answer',
  'expense_submitted', 'expense_approved', 'expense_declined', 'invoice_approved', 'invoice_declined',
  'contract_issued', 'qualification_digest',
  'checklist_overdue', 'checklist_compliance', 'equipment_inspection', 'equipment_inspection_overdue',
  'shelly_alert', 'fleet_health', 'stale_job', 'app_update', 'admin_test_push',
  'coex_link', 'number_health', 'flow_health', 'template_status', 'wa_token', 'wa_quality',
  'brief_ready', 'hyrox_class',
])

const CHAT = 'A customer is waiting. Open the chat to read it.'
export const FIXED = Object.freeze({
  whatsapp_inbound: { title: 'New WhatsApp message', body: 'A customer wrote to the studio. Open the chat to read it.' },
  instagram_inbound: { title: 'New Instagram message', body: 'A customer wrote to the studio. Open the chat to read it.' },
  email_inbound: { title: 'New email', body: 'Open it to read it.' },
  whatsapp_agent_handoff: { title: 'WhatsApp chat needs a person', body: CHAT },
  instagram_agent_handoff: { title: 'Instagram chat needs a person', body: CHAT },
  agent_activity: { title: 'Mia is in a chat', body: 'Open the chat to follow it.' },
  agent_request: { title: 'Approval needed', body: 'Something is waiting for a decision in Approvals.' },
  agent_request_expired: { title: 'Booking request ran out of time', body: 'It was not decided before the class. Follow up with the customer.' },
  agent_request_stale: { title: 'Approval still waiting', body: 'Something is waiting for a decision in Approvals.' },
  agent_review_digest: { title: 'Mia weekly review', body: 'The review of last week’s chats is ready.' },
  lead_new: { title: 'New lead', body: 'Open the contact to see who it is.' },
  // The same type carries a trial that got stuck; only the `sale` category is a sale.
  sale_new: { title: 'A trial needs a hand', body: 'Open it to see what happened.' },
  booking_reminder: { title: 'Booking coming up', body: 'Open it to see who and when.' },
  task_reminder: { title: 'Task due soon', body: 'Open it to see what to do.' },
  issue_submitted: { title: 'Issue reported', body: 'Open it to read the report.' },
  issue_resolved: { title: 'Your report has been resolved', body: 'Open it to read the answer.' },
  issue: { title: 'Equipment fault reported', body: 'Something failed its inspection. Open Issues to see it.' },
  host_event_review: { title: 'Host event to review', body: 'Open Approvals to look at it.' },
  host_event_published: { title: 'Host event published', body: 'A host put an event on sale.' },
  host_event_studio_change: { title: 'Host event studio change', body: 'A host changed where an event takes place.' },
  broadcast_aborted: { title: 'WhatsApp broadcast stopped', body: 'It stopped before everyone was sent it. Open Messages to see why.' },
  broadcast_schedule_failed: { title: 'WhatsApp broadcast did not go out', body: 'Open Messages to see why.' },
  dispute: { title: 'Payment dispute', body: 'A customer disputed a payment. The email has the details.' },
  stripe_dispute: { title: 'Payment dispute', body: 'A customer disputed a payment. The email has the details.' },
  revolut_dispute: { title: 'Payment dispute', body: 'A customer disputed a payment. The email has the details.' },
})
export const UNLISTED = Object.freeze({ title: 'New notification', body: 'Open the app to see what is new.' })

const SAFE_KEY = /^[a-z][a-z0-9_]{0,39}$/
const SAFE_VALUE = /^[A-Za-z0-9_:-]{1,64}$/ // an id, a day or a short code; never an address or a sentence
const PHONE = /^\d{9,}$/
const line = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** The push's `data` with only ids, days and short codes left: what the row needs to open a page. */
export function safeData(data) {
  const out = {}
  for (const [key, value] of Object.entries(data && typeof data === 'object' ? data : {})) {
    if (!SAFE_KEY.test(key)) continue
    if (typeof value === 'string' && SAFE_VALUE.test(value) && !PHONE.test(value)) out[key] = value
    else if (key === 'lead_minutes' && Number.isFinite(value)) out[key] = value
  }
  return out
}

/**
 * What the list keeps for a push.
 * @param {{ title?: string, body?: string, category?: string, data?: object, list?: { title?: string, body?: string } }} payload
 * @returns {{ type: string|null, title: string, body: string, data: object }}
 */
export function wordsFor(payload) {
  // The Hyrox reminder is the one push with no type of its own.
  const type = typeof payload?.data?.type === 'string' ? payload.data.type
    : payload?.data?.screen === 'hyrox' ? 'hyrox_class' : null
  const listed = type !== null && (AS_SENT.has(type) || Object.hasOwn(FIXED, type))
  const words = !listed ? UNLISTED : AS_SENT.has(type) ? payload : FIXED[type]
  return {
    type,
    title: line(payload.list?.title || words.title, 160) || UNLISTED.title,
    body: line(payload.list ? payload.list.body : words.body, 600),
    data: listed ? safeData(payload.data) : {},
  }
}
