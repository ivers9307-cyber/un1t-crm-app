// One write rule for the tables keyed by a bare Glofox id (glofox_invoices,
// glofox_services).
//
// The id is Glofox's and global; the row we keep for it belongs to the studio
// that recorded it. A caller acts for ONE studio (the webhook: the studio whose
// secret verified the delivery), so it may create a row for that studio and
// update a row that studio holds, and nothing else. A row another studio holds
// is never moved or rewritten: the write is refused, loudly, and the caller
// records nothing for the event.
//
// The write itself carries the rule, not only the read before it: an existing
// row is updated only while it is still at the studio it was read at, and a
// new row is inserted only if the id is still free. So a row that appears or
// changes between the read and the write is read again, never overwritten.

import { logError } from '@/lib/log'

const ATTEMPTS = 2

/**
 * Write `row` (which carries its Glofox `id`) to `table` for `locationId`.
 *
 * @param {object} db service-role supabase client
 * @param {'glofox_invoices'|'glofox_services'} table
 * @param {string} locationId the studio the caller acts for
 * @param {object} row the full row to store, `location_id` included
 * @returns {Promise<{ ok: true, row: object } | { ok: false, error: string, heldByAnotherStudio?: true }>}
 */
export async function writeGlofoxRowForStudio(db, table, locationId, row) {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { data: held, error: readErr } = await db
      .from(table)
      .select('id, location_id')
      .eq('id', row.id)
      .maybeSingle()
    if (readErr) return { ok: false, error: readErr.message }

    if (held?.location_id && held.location_id !== locationId) {
      logError('glofox-studio-rows', 'a Glofox id is held by another studio; nothing was written', {
        table, id: row.id, locationId, heldByLocationId: held.location_id,
      })
      return { ok: false, error: 'held by another studio', heldByAnotherStudio: true }
    }

    let write
    if (held) {
      // Only the row as it was read: this studio's, or one with no studio.
      write = db.from(table).update(row).eq('id', row.id)
      write = held.location_id ? write.eq('location_id', locationId) : write.is('location_id', null)
    } else {
      // Only a new row: an id taken since the read is left alone.
      write = db.from(table).upsert(row, { onConflict: 'id', ignoreDuplicates: true })
    }
    const { data, error } = await write.select().maybeSingle()
    if (error) return { ok: false, error: error.message }
    if (data) return { ok: true, row: data }
    // Nothing was written: the row appeared or changed since the read.
  }
  return { ok: false, error: 'the row changed while it was being written' }
}
