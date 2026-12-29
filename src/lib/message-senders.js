// LIVECHAT.1 — who sent each staff message in a WhatsApp thread.
//
// Every message a person here sent used to read "You" to everybody, so a
// colleague's reply looked like one's own. `sender_name` is 'You' for the
// reader's own message, the colleague's first name for theirs, and null where
// no person is recorded (an automatic message, one typed in the WhatsApp
// Business app, a removed profile): the screen then says "Studio". Best effort:
// a failed name read gives nulls and is logged, never a failed thread load.
import { excludeTombstones } from '@/lib/staff-tombstone'
import { firstNameOf } from '@/lib/handled-by-name'
import { logWarn } from '@/lib/log'

/**
 * @param {object} db  service-role client
 * @param {object[]} messages  whatsapp_messages rows of ONE thread the reader may open
 * @param {string} readerId  the signed-in person
 */
export async function withSenderNames(db, messages, readerId) {
  const fromPerson = (m) => m.direction === 'outbound' && m.source !== 'agent' && m.sent_by
  const others = [...new Set(messages.filter(fromPerson).map((m) => m.sent_by))].filter((id) => id !== readerId)
  const names = new Map()
  if (others.length) {
    try {
      const { data, error } = await excludeTombstones(db.from('profiles').select('id, full_name').in('id', others))
      if (error) logWarn('message-senders', 'profile read failed', { error: error.message })
      for (const p of data || []) names.set(p.id, firstNameOf(p.full_name))
    } catch (err) {
      logWarn('message-senders', 'name lookup threw', { error: err?.message })
    }
  }
  return messages.map((m) => ({
    ...m,
    sender_name: !fromPerson(m) ? null : m.sent_by === readerId ? 'You' : names.get(m.sent_by) || null,
  }))
}
