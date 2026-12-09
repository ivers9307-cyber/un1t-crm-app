// MIAFIRST.1 — which saved customer messages nobody has dealt with.
//
// The WhatsApp webhook answers Meta once a message is saved and does the rest
// (Mia's turn, the staff push) after the response. If that work never starts,
// or the function is stopped part-way, the message sits in the inbox with no
// reply, no record and no alert. The five-minute check
// (/api/cron/mia-unanswered) reads the last half hour and uses this rule to
// find those messages.
//
// A conversation's newest customer message is DEALT WITH when, after it,
//   - a message that is not stamped as the agent's went out (a person in the
//     inbox, a template, a broadcast), or
//   - a turn finished and left its record (agent_decisions). Three records do
//     not count: one that says another turn had the thread (in_flight,
//     claim_lost), this check's own "trying again" mark, and one whose turn
//     read no further than an EARLIER message (measure.answered_through,
//     MIAMEASURE.1), which is how a message that arrived mid-turn and was
//     never picked up is told apart from one that was answered.
// A message that is not dealt with is tried again once. If the second try
// leaves no record either, staff are told.
//
// What the webhook keeps from Mia, the check keeps from her too. A booking
// Flow that was taken is acknowledged by code and never reaches her
// (FLOWACK.1): it is not chased here. A thread still waiting on the studio
// question (WASTUDIOPICK.1) is the caller's to leave alone, because that is
// the conversation's state, not the message's. The automatic sends (the Flow
// receipt, the studio question, the greeting) are stamped as the agent's and
// prove nothing either way.
//
// Known gap, accepted: a broadcast or a reminder that happens to reach the
// same customer in the minutes after an orphaned message reads as "someone
// wrote to them", and that message is not swept.
//
// Pure: no reads, and the clock is passed in.
import { AGENT_MESSAGE_SOURCE } from './core'
import { tooLateForAgent } from '@/lib/whatsapp-inbound-keep'
import { FLOW_SUBMISSION_BODY } from '@/lib/whatsapp-flow/booking-notice'

/**
 * A message younger than this may still have its turn running: a turn has 150
 * seconds (TURN_DEADLINE_MS) and the function 300. Also how long a second try
 * is given before staff are told.
 */
export const UNANSWERED_MIN_AGE_MS = 4 * 60_000
/** How far back the check reads. An older message is the inbox's, not this check's. */
export const UNANSWERED_MAX_AGE_MS = 30 * 60_000

/** The check's own records on agent_decisions. */
export const UNANSWERED_RETRY_REASON = 'unanswered_retry'
export const UNANSWERED_ALERT_REASON = 'unanswered_alert'

// A record that does not mean "a turn dealt with this message".
const NOT_A_RECORD = new Set(['in_flight', 'claim_lost', UNANSWERED_RETRY_REASON])

// A reaction is never answered and an opened chat gets the greeting; neither
// starts a turn worth chasing.
const NEVER_SWEPT_TYPES = new Set(['reaction', 'request_welcome'])

// A booking Flow the webhook booked or queued: stored as an `interactive`
// message with this body, and deliberately not given to Mia. One it could NOT
// take is stored with another body and does go to her, so it is chased.
const isTakenFlow = (row) => row?.message_type === 'interactive' && row.body === FLOW_SUBMISSION_BODY

const ms = (iso) => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

/**
 * What the check should do, one entry per conversation at most.
 *
 * @param {object} args
 * @param {Array<{conversation_id:string, created_at:string, sent_at?:string|null, message_type?:string|null, body?:string|null}>} args.inbound
 *   customer messages of the last UNANSWERED_MAX_AGE_MS, any order
 * @param {Array<{conversation_id:string, created_at:string, source?:string|null}>} args.outbound
 *   the studio's messages to those conversations in the same window
 * @param {Array<{conversation_id:string, created_at:string, reason?:string|null, meta?:object|null}>} args.decisions
 *   agent_decisions rows for those conversations in the same window
 * @param {number} args.nowMs
 * @returns {Array<{ conversationId: string, message: object, action: 'retry'|'alert' }>}
 *   oldest message first. `message` is the inbound row as given.
 */
export function planUnanswered({ inbound = [], outbound = [], decisions = [], nowMs } = {}) {
  if (!Number.isFinite(nowMs)) return []

  // The newest customer message of each conversation.
  const newest = new Map()
  for (const row of inbound || []) {
    const at = ms(row?.created_at)
    if (!row?.conversation_id || at === null) continue
    if (NEVER_SWEPT_TYPES.has(row.message_type || 'text') || isTakenFlow(row)) continue
    const held = newest.get(row.conversation_id)
    if (!held || at > held.at) newest.set(row.conversation_id, { row, at })
  }

  const plan = []
  for (const [conversationId, { row, at }] of newest) {
    const age = nowMs - at
    // Too new: its own turn may still be running, and that turn reads every
    // earlier message too. Too old: outside what this check looks after.
    if (age < UNANSWERED_MIN_AGE_MS || age > UNANSWERED_MAX_AGE_MS) continue

    const someoneElseWrote = (outbound || []).some((o) =>
      o?.conversation_id === conversationId && o.source !== AGENT_MESSAGE_SOURCE && (ms(o.created_at) ?? -Infinity) > at)
    if (someoneElseWrote) continue

    let dealtWith = false
    let retriedAt = null
    for (const d of decisions || []) {
      if (d?.conversation_id !== conversationId) continue
      const decidedAt = ms(d.created_at)
      if (decidedAt === null || decidedAt < at) continue
      if (d.reason === UNANSWERED_RETRY_REASON) {
        if (retriedAt === null || decidedAt > retriedAt) retriedAt = decidedAt
        continue
      }
      if (NOT_A_RECORD.has(d.reason)) continue
      const through = ms(d.meta?.measure?.answered_through)
      if (through !== null && through < at) continue
      dealtWith = true
      break
    }
    if (dealtWith) continue

    if (retriedAt === null) {
      // Mia's answer to a message sent a quarter of an hour ago would land in
      // a conversation the customer has left (the replay's rule): a person.
      const late = tooLateForAgent(row.sent_at || row.created_at, nowMs)
      plan.push({ conversationId, message: row, action: late ? 'alert' : 'retry', at })
    } else if (nowMs - retriedAt >= UNANSWERED_MIN_AGE_MS) {
      plan.push({ conversationId, message: row, action: 'alert', at })
    }
    // else: the second try is still inside its time. Look again next run.
  }

  return plan.sort((a, b) => a.at - b.at).map(({ at: _at, ...rest }) => rest)
}
