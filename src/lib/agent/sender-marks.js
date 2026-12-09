// sender-marks.js — MIAVIEW.1. Who sent each of the studio's messages, as
// the agent reads its own conversation.
//
// History reaches the model as two voices: the customer's and "assistant".
// Everything the studio ever sent on the thread was the second: her replies,
// a person's reply from the inbox, a class reminder, a marketing broadcast to
// three thousand people. Over two months the studio sent about 4,900
// messages on WhatsApp and she wrote about 630 of them. The rest read to her
// as things she had said: a customer's "yes I'm in" to an invitation was a
// reply to her own message, and a colleague's promise was her own.
//
// A fixed mark now opens each studio message that was not hers. Three marks,
// decided from columns the message row already has; never from its words.
//
// A mark covers the whole message it opens, which may run over several
// lines. Her own message that follows one in the same turn opens with
// "[you]", so the end of the marked message is never a guess.
//
// Ours alone, like the date stamp (core.js): a customer who types one loses
// the brackets (sanitizeInboundText), and one the model copies to the start
// of a line of its reply is cut (parseAgentResponse).
//
// Who "a person" is on WhatsApp is the app's one rule for it
// (whatsapp-staff-sources.js), the rule the take-over check and the handoff
// sweep already read, so the mark and those can never disagree.
//
// Pure.
import { isWhatsAppStaffAuthored, WA_HISTORY_SYNC_SOURCE } from '@/lib/whatsapp-staff-sources'

export const SENDER_MARKS = Object.freeze({
  team: '[from the team] ',
  automatic: '[automatic message] ',
  broadcast: '[broadcast] ',
})

/**
 * Her own message, marked only where it directly follows a marked one inside
 * the same turn of the history, so a reader can tell where the marked message
 * ends. Anywhere else a line of hers carries no mark.
 */
export const OWN_MARK = '[you] '

/** The channels whose rows say enough to mark. */
export const SENDER_MARK_CHANNELS = Object.freeze(['whatsapp', 'instagram'])

// The agent's own rows (core.js AGENT_MESSAGE_SOURCE, which imports this
// file; the test holds the two together).
const AGENT_SOURCE = 'agent'

/**
 * The mark for one stored message, or '' when it gets none: an inbound
 * message, one of the agent's own, or a channel whose rows cannot say.
 *
 *   whatsapp   a broadcast row            -> broadcast
 *              a row a person sent        -> team (the inbox, the studio's
 *                                            phone app, or a message imported
 *                                            from that phone's history)
 *              anything else not hers     -> automatic (a reminder, a
 *                                            confirmation, a sequence step)
 *   instagram  anything not hers          -> team (nothing automatic is sent there)
 *
 * @param {object} row a row of the channel's messages table
 * @param {string|null} channel 'whatsapp' | 'instagram'; anything else marks nothing
 */
export function senderMarkOf(row, channel) {
  if (!row || row.direction !== 'outbound') return ''
  if (!SENDER_MARK_CHANNELS.includes(channel)) return ''
  if (row.source === AGENT_SOURCE) return ''
  if (channel === 'instagram') return SENDER_MARKS.team
  if (row.broadcast_id) return SENDER_MARKS.broadcast
  if (isWhatsAppStaffAuthored(row) || row.source === WA_HISTORY_SYNC_SOURCE) return SENDER_MARKS.team
  return SENDER_MARKS.automatic
}

const WORDS = [...Object.values(SENDER_MARKS), OWN_MARK].map((m) => m.trim().slice(1, -1).replace(/\s+/g, '\\s+')).join('|')
// Anywhere in a customer's text: the words stay, the brackets go.
const TYPED_MARK_RE = new RegExp(`\\[\\s*(${WORDS})\\s*\\]`, 'gi')
// In a reply, only at the start of a line is it a copy of ours.
const REPLY_MARK_RE = new RegExp(`(^|\\n)[ \\t]*\\[\\s*(?:${WORDS})\\s*\\][ \\t]*`, 'gi')

/** A customer's own "[from the team]" loses its brackets. Pure. */
export function defuseTypedSenderMarks(text) {
  return String(text ?? '').replace(TYPED_MARK_RE, '$1')
}

/** A mark the model copied to the start of a line of its reply is cut. Pure. */
export function stripReplySenderMarks(text) {
  return String(text ?? '').replace(REPLY_MARK_RE, '$1')
}
