// IGECHO.1 — a message the CRM sends on Instagram, and its echo.
//
// Meta sends every outbound message back to the webhook (an echo), often in
// under a second, so the echo and the CRM's own save race. An echo saved first
// was filed as a reply typed in the Instagram app: the sender's save then hit
// the unique idx_ig_msg_mid, staff were told the message was not saved, and a
// reply of Mia's would have read as a person taking the thread over from her.
//
// So the webhook gives the CRM's save a moment before it believes an echo is a
// person (isOwnInstagramSend), and a save that still comes second corrects the
// row (recordOwnInstagramSend).

import { INSTAGRAM_TEXT_LIMIT } from './message-split'

const OWN_SOURCES = ['operator', 'agent']
export const ECHO_WAIT_MS = 3000
const ECHO_POLL_MS = 500
// A message over INSTAGRAM_TEXT_LIMIT goes out in parts but is saved whole,
// under its last part's id. Every earlier part is at least half the limit long
// (splitMessageText), so only a long echo is matched by its words.
const MIN_PART_LENGTH = INSTAGRAM_TEXT_LIMIT / 2 - 1
const PART_WINDOW_MS = 2 * 60 * 1000

/**
 * Save a message the CRM or Mia has just sent. When its echo was saved first,
 * that row is given the real sender and words instead. Resolves { error }:
 * null whenever the thread holds the message under its real sender.
 */
export async function recordOwnInstagramSend(db, row) {
  const { error } = await db.from('instagram_messages').insert(row)
  if (!error) return { error: null }
  if (error.code !== '23505' || !row.ig_message_id) return { error }

  const { data, error: claimError } = await db.from('instagram_messages')
    .update({ source: row.source, body: row.body })
    .eq('ig_message_id', row.ig_message_id)
    .eq('location_id', row.location_id)
    .eq('direction', 'outbound')
    .eq('source', 'instagram_app')
    .select('id')
  if (claimError) return { error: claimError }
  return { error: data?.length ? null : error }
}

/**
 * Is this echo a message the CRM or Mia sent? Looks again until waitMs has
 * passed. A failed read answers no for that look, so a real reply from the
 * Instagram app is never lost.
 */
export async function isOwnInstagramSend(db, { locationId, messageId, text }, { waitMs = ECHO_WAIT_MS } = {}) {
  if (!messageId) return false
  for (let waited = 0; ; waited += ECHO_POLL_MS) {
    if (await findOwnSend(db, { locationId, messageId, text })) return true
    if (waited >= waitMs) return false
    await new Promise((resolve) => setTimeout(resolve, ECHO_POLL_MS))
  }
}

async function findOwnSend(db, { locationId, messageId, text }) {
  const { data: saved, error } = await db.from('instagram_messages')
    .select('id').eq('ig_message_id', messageId).limit(1).maybeSingle()
  if (error) console.error('[instagram echo] own-send lookup failed:', error.message)
  if (saved) return true
  if (!text || text.length < MIN_PART_LENGTH) return false

  const { data: recent, error: recentError } = await db.from('instagram_messages')
    .select('body')
    .eq('location_id', locationId)
    .eq('direction', 'outbound')
    .in('source', OWN_SOURCES)
    .gte('created_at', new Date(Date.now() - PART_WINDOW_MS).toISOString())
    .order('created_at', { ascending: false })
    .limit(20)
  if (recentError) console.error('[instagram echo] own-send part lookup failed:', recentError.message)
  return (recent || []).some((m) => m.body?.includes(text))
}
