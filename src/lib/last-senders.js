// MSGLIST.1 — who on our side wrote the last message of each inbox row, so the
// list can say "Sam: …" or "Mia: …" instead of leaving it to be guessed.
//
// `last_sender` is 'You' for the reader, a colleague's first name, 'Mia', or
// 'Studio' where no person is recorded (an automatic message; any staff message
// on Instagram, which stores no sender). A row whose last message is the
// customer's gets none. Best effort: a failed read is logged and leaves the
// names off, never the list. One row per chat is read (a limit on the embed).
import { withSenderNames } from '@/lib/message-senders'
import { logWarn } from '@/lib/log'

const CHUNK = 100
const SOURCES = {
  wa: { table: 'whatsapp_conversations', messages: 'whatsapp_messages', select: 'id, whatsapp_messages(direction, source, sent_by)' },
  ig: { table: 'instagram_conversations', messages: 'instagram_messages', select: 'id, instagram_messages(direction, source)' },
}

/**
 * @param {object} db  service-role client
 * @param {'wa'|'ig'} channel
 * @param {object[]} rows  conversations the reader may open; changed in place
 * @param {string} readerId
 */
export async function attachLastSenders(db, channel, rows, readerId) {
  const { table, messages, select } = SOURCES[channel]
  const ids = rows.filter((c) => c.last_message_direction === 'outbound').map((c) => c.id)
  if (!ids.length) return
  try {
    const chunks = []
    for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK))
    const results = await Promise.all(chunks.map((chunk) => db.from(table)
      .select(select)
      .in('id', chunk)
      .eq(`${messages}.direction`, 'outbound')
      .order('created_at', { referencedTable: messages, ascending: false })
      .limit(1, { referencedTable: messages })))
    const last = []
    for (const { data, error } of results) {
      if (error) { logWarn('last-senders', 'read failed', { channel, error: error.message }); continue }
      for (const c of data || []) if (c[messages]?.[0]) last.push({ ...c[messages][0], conversation_id: c.id })
    }
    const named = await withSenderNames(db, last, readerId)
    const byId = new Map(named.map((m) => [m.conversation_id, m.source === 'agent' ? 'Mia' : m.sender_name || 'Studio']))
    for (const c of rows) if (byId.has(c.id)) c.last_sender = byId.get(c.id)
  } catch (err) {
    logWarn('last-senders', 'lookup threw', { channel, error: err?.message })
  }
}
