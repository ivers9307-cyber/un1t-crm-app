// WAREPLIES.1 — what people did after a WhatsApp broadcast reached them: how
// many wrote back, and how many opted out. Counted when the results page is
// opened, from rows the app already keeps (whatsapp_messages, consent_log).
// Nothing is stored, and no message text, name or number is read.
//
// It copies the shape of whatsapp-broadcast-stats.js on purpose: a load*
// function that answers { ok, counts, error }, over a pure function that does
// the counting. A count that could not be read is "not counted", never a zero.
//
// THE TWO DEFINITIONS
//
// Replied. The person sent a message within WA_REPLY_WINDOW_HOURS of the
// broadcast reaching them, while the broadcast was still the last thing the
// studio had sent them. Members write to the studio all week; without the
// second half, an invitation sent on Saturday would be credited with every
// "can I move my Monday class?" that followed a reminder. A reaction is not a
// reply.
//
// Opted out. The person stopped WhatsApp marketing IN WHATSAPP inside the same
// window: the STOP keyword or a tapped Stop button, Meta's own in-app control,
// or a sentence the agent acted on. It is read from consent_log, by source
// (WA_OPT_OUT_SOURCES), at this studio or with no studio on the row, and it
// goes by the last such row in the window, so someone who replied START
// afterwards is not counted.
//
// The source list is the point. consent_log also holds a `whatsapp_marketing`
// opt-out for every form submitted with the box left unticked, for automatic
// ClassPass handling, and for an email unsubscribe link. Measured live over 30
// days: 29 keyword rows against about 140 from those other routes. Counting
// "any opt-out row" would credit a broadcast with every member who booked an
// event that week.
//
// A person is counted once: someone who opted out is under Opted out only,
// whatever else they wrote.

import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { isConsentOptOut } from '@/lib/consent-actions'
import { logError } from '@/lib/log'

/** How long after a broadcast reaches someone their message counts as a reply. */
export const WA_REPLY_WINDOW_HOURS = 72

/**
 * Above this many recipients the page does not count. Each 300 recipients is
 * two more reads on a page load, so a very large drip would make the results
 * page slow for a figure that an aggregate in the database should give.
 */
export const WA_REPLY_COUNT_MAX_RECIPIENTS = 5000

const WA_MARKETING_CHANNEL = 'whatsapp_marketing'

/**
 * The consent_log sources that mean "this person stopped WhatsApp marketing
 * from inside WhatsApp". `whatsapp_message` is an opt-out the customer agent
 * applied from a sentence; until that source is written anywhere it matches
 * no row.
 */
export const WA_OPT_OUT_SOURCES = Object.freeze(['whatsapp_keyword', 'meta_user_preferences', 'whatsapp_message'])
const ms = (iso) => Date.parse(iso)

function groupBy(rows, key) {
  const out = new Map()
  for (const row of rows || []) {
    const k = row?.[key]
    if (!k) continue
    if (!out.has(k)) out.set(k, [])
    out.get(k).push(row)
  }
  return out
}

const byTime = (a, b) => ms(a.created_at) - ms(b.created_at)

/**
 * Count, per recipient, what followed the broadcast. Pure.
 *
 * @param {object} input
 * @param {string} input.broadcastId
 * @param {string|null} input.locationId  the broadcast's studio
 * @param {number} input.windowMs
 * @param {Array<{conversation_id, contact_id, status, created_at}>} input.sends
 *   the broadcast's own message rows, one per send
 * @param {Array<{conversation_id, direction, message_type, broadcast_id, created_at}>} input.messages
 *   every message in those conversations around the window
 * @param {Array<{contact_id, action, source, location_id, created_at}>} input.consentRows
 *   WhatsApp marketing consent changes for those contacts around the window;
 *   rows from a source outside WA_OPT_OUT_SOURCES are ignored
 * @returns {{ measured: number, replied: number, optedOut: number }}
 */
export function countBroadcastReplies({ broadcastId, locationId = null, windowMs, sends, messages, consentRows }) {
  // One recipient per conversation, measured from the FIRST time the
  // broadcast reached them (a parked send that was retried leaves two rows).
  const firstSend = new Map()
  for (const row of sends || []) {
    if (!row?.conversation_id || !Number.isFinite(ms(row.created_at))) continue
    // A send that failed never reached them, so nothing can answer it.
    if (row.status === 'failed') continue
    const seen = firstSend.get(row.conversation_id)
    if (!seen || ms(row.created_at) < ms(seen.created_at)) firstSend.set(row.conversation_id, row)
  }

  const messagesByConversation = groupBy(messages, 'conversation_id')
  const consentByContact = groupBy(
    (consentRows || []).filter((row) => WA_OPT_OUT_SOURCES.includes(row.source)
      && (row.location_id == null || row.location_id === locationId)),
    'contact_id',
  )

  let replied = 0
  let optedOut = 0
  for (const sent of firstSend.values()) {
    const from = ms(sent.created_at)
    const until = from + windowMs
    const inWindow = (row) => ms(row.created_at) > from && ms(row.created_at) <= until

    const changes = sent.contact_id
      ? (consentByContact.get(sent.contact_id) || []).filter(inWindow).sort(byTime)
      : []
    if (changes.length > 0 && isConsentOptOut(changes[changes.length - 1].action)) {
      optedOut += 1
      continue
    }

    const after = (messagesByConversation.get(sent.conversation_id) || []).filter(inWindow).sort(byTime)
    for (const message of after) {
      if (message.direction === 'inbound') {
        if (message.message_type === 'reaction') continue
        replied += 1
        break
      }
      // The same broadcast again (a retry) changes nothing. Anything else the
      // studio sent means a later message answers that, not the broadcast.
      if (message.broadcast_id && message.broadcast_id === broadcastId) continue
      break
    }
  }

  return { measured: firstSend.size, replied, optedOut }
}

const notCounted = (error, tooLarge = false) => ({ ok: false, tooLarge, counts: null, error })

/**
 * Read and count one broadcast's replies and opt-outs.
 *
 * @param {object} db  service-role supabase client
 * @param {{ id: string, location_id: string|null }} broadcast  already resolved
 *   through assertLocationAccess by the caller (this applies no tenant filter:
 *   every read hangs off the broadcast's own message rows)
 * @param {object} [opts]
 * @param {Date} [opts.now]
 * @param {number} [opts.maxRecipients]
 * @returns {Promise<{ ok: boolean, tooLarge: boolean, error: string|null,
 *   counts: null | { measured: number, replied: number, optedOut: number, windowHours: number, stillCounting: boolean } }>}
 */
export async function loadWhatsappBroadcastReplyCounts(db, broadcast, { now = new Date(), maxRecipients = WA_REPLY_COUNT_MAX_RECIPIENTS } = {}) {
  if (!broadcast?.id) return notCounted('no broadcast id')
  const windowMs = WA_REPLY_WINDOW_HOURS * 60 * 60 * 1000

  try {
    // One row past the ceiling is enough to know the send is too large.
    const sends = await selectAll((from, to) => db.from('whatsapp_messages')
      .select('id, conversation_id, contact_id, status, created_at')
      .eq('broadcast_id', broadcast.id)
      .eq('direction', 'outbound')
      .order('id')
      .range(from, to), { hardCap: maxRecipients + 1 })
    if (sends.length > maxRecipients) return notCounted('too many recipients', true)

    const times = sends.map((row) => ms(row.created_at)).filter(Number.isFinite)
    if (times.length === 0) {
      return { ok: true, tooLarge: false, error: null, counts: { measured: 0, replied: 0, optedOut: 0, windowHours: WA_REPLY_WINDOW_HOURS, stillCounting: false } }
    }
    const firstAt = Math.min(...times)
    const lastAt = Math.max(...times)
    const fromIso = new Date(firstAt).toISOString()
    const untilIso = new Date(lastAt + windowMs).toISOString()

    const conversationIds = [...new Set(sends.map((row) => row.conversation_id).filter(Boolean))]
    const contactIds = [...new Set(sends.map((row) => row.contact_id).filter(Boolean))]

    const [messages, consentRows] = await Promise.all([
      selectAllByKeys(conversationIds, (keys, from, to) => db.from('whatsapp_messages')
        .select('id, conversation_id, direction, message_type, broadcast_id, created_at')
        .in('conversation_id', keys)
        .gt('created_at', fromIso)
        .lte('created_at', untilIso)
        .order('id')
        .range(from, to)),
      selectAllByKeys(contactIds, (keys, from, to) => db.from('consent_log')
        .select('id, contact_id, action, source, location_id, created_at')
        .eq('channel', WA_MARKETING_CHANNEL)
        .in('source', WA_OPT_OUT_SOURCES)
        .in('contact_id', keys)
        .gt('created_at', fromIso)
        .lte('created_at', untilIso)
        .order('id')
        .range(from, to)),
    ])

    const counted = countBroadcastReplies({
      broadcastId: broadcast.id, locationId: broadcast.location_id ?? null, windowMs, sends, messages, consentRows,
    })
    return {
      ok: true, tooLarge: false, error: null,
      counts: { ...counted, windowHours: WA_REPLY_WINDOW_HOURS, stillCounting: now.getTime() < lastAt + windowMs },
    }
  } catch (e) {
    logError('wa-broadcast-replies', 'reply and opt-out counts failed', { broadcastId: broadcast.id, err: e?.message || String(e) })
    return notCounted(e?.message || 'reply counts failed')
  }
}
