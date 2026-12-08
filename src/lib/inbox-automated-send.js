// WAITFLAG.1 — an automated send never answers a waiting customer.
//
// The inbox's "Needs reply" queue is the thread's last_message_direction:
// 'inbound' means a customer is waiting for a person. Code that writes to a
// thread on its own (the consent acknowledgement, the greeting, a booking
// outcome) used to do one of two wrong things with that field. The consent
// acknowledgement set it to 'outbound' whatever was there, so a customer who
// asked a question and then sent STOP dropped out of the queue with the
// question unanswered. The others wrote nothing, so the inbox went on showing
// the message before as the last one.
//
// One rule for all of them: the send shows as the thread's last message
// (time, direction, preview) ONLY when no customer is waiting. A waiting
// thread is left exactly as it is: its place in the queue, the customer's
// own message as the preview, and customer_waiting_since. Nothing here ever
// clears a wait; only a person's reply, Mia's reply or "resolve" does that
// (src/lib/inbox-state.js).
//
// Never throws: a lost stamp costs an inbox line, not the message.
import { logError } from '@/lib/log'

const PREVIEW_CHARS = 100

/**
 * @param {object} db service-role client
 * @param {object} args
 * @param {string} args.conversationId
 * @param {string} args.text what was sent
 * @param {string} [args.nowIso]
 * @returns {Promise<{ stamped: boolean, reason?: string }>} stamped is false
 *   when a customer is waiting (reason 'customer_waiting') or the write failed
 */
export async function stampAutomatedSend(db, { conversationId, text, nowIso = new Date().toISOString() } = {}) {
  if (!conversationId) return { stamped: false, reason: 'no_conversation' }
  try {
    const { data, error } = await db.from('whatsapp_conversations')
      .update({
        last_message_at: nowIso,
        last_message_direction: 'outbound',
        last_message_preview: String(text || '').substring(0, PREVIEW_CHARS),
      })
      .eq('id', conversationId)
      // Not `neq.inbound` alone: a thread nobody has written in yet holds NULL,
      // and NULL <> 'inbound' is not true in SQL.
      .or('last_message_direction.is.null,last_message_direction.eq.outbound')
      .select('id')
    if (error) {
      logError('inbox', 'automated send not shown as the last message', { conversationId, error: error.message })
      return { stamped: false, reason: 'write_failed' }
    }
    return (data || []).length > 0 ? { stamped: true } : { stamped: false, reason: 'customer_waiting' }
  } catch (err) {
    logError('inbox', 'automated send stamp threw', { conversationId, err })
    return { stamped: false, reason: 'write_failed' }
  }
}
