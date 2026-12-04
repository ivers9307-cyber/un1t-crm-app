// Once an event has a host_hire_fees row, the host may not move it to another
// studio (the fee belongs to where it is held). Staff routes are unaffected.
import { studioIsLockedForHost } from '@/lib/host-hire-fee'

export const STUDIO_LOCKED_MESSAGE = 'The studio for this event is fixed. Ask the studio to change it.'

/** @returns {Promise<{ ok: true, locked: boolean } | { ok: false }>} A failed read is { ok: false }; callers fail closed. */
export async function readStudioLock(db, event) {
  const { data, error } = await db
    .from('host_hire_fees')
    .select('id')
    .eq('race_event_id', event.id)
    .maybeSingle()
  if (error) return { ok: false }
  return { ok: true, locked: studioIsLockedForHost(event, Boolean(data)) }
}

// A fee row records nothing only when it is `pending` or `skipped` AND was
// never attempted (attempts = 0) AND holds no PaymentIntent id. Every other
// row is money taken, owed, in flight or the history of an attempt, and must
// outlive the event and the host. Migration 896's trigger refuses deleting a
// row outside pending/skipped (SQLSTATE HF001). Since migration 900 the keys
// from host_hire_fees to race_events and event_hosts are ON DELETE RESTRICT,
// so no delete of an event or host takes any fee row with it: the routes ask
// first (readFeeDeleteBlock, the same test as the removal) and answer 409 for
// any row the removal would keep, remove the rows that record nothing
// themselves (removeUnrecordedFees), then delete the parent. A row the removal
// leaves (one made or changed after the check) makes the parent delete hit
// the RESTRICT key, and a refusal from the database (isFeeDeleteRefusal:
// HF001, or the key's 23503) maps to the same 409.
const DELETABLE_FEE_STATUSES = ['pending', 'skipped']

/** PostgREST or=(…) for a row the removal keeps: the negation of "records nothing". */
const KEPT_FEE_FILTER = `status.not.in.(${DELETABLE_FEE_STATUSES.join(',')}),attempts.neq.0,stripe_payment_intent_id.not.is.null`

/** @param {{ status?: string|null, attempts?: number|null, stripe_payment_intent_id?: string|null }} r */
const recordsNothing = (r) => DELETABLE_FEE_STATUSES.includes(r.status ?? '') && r.attempts === 0 && !r.stripe_payment_intent_id

/** SQLSTATE raised by migration 896's trigger when a delete would take a money row. */
export const FEE_ON_RECORD_SQLSTATE = 'HF001'

/** Postgres foreign_key_violation: migration 900's RESTRICT keys refusing a parent delete. */
const FOREIGN_KEY_VIOLATION = '23503'

/**
 * Is this error from deleting an event or host the database keeping a fee
 * row: trigger 896 (HF001), or a host_hire_fees RESTRICT key (23503 naming
 * the table)? A 23503 from any other table is not.
 * @param {{ code?: string|null, message?: string|null, details?: string|null } | null | undefined} error
 */
export function isFeeDeleteRefusal(error) {
  if (!error) return false
  if (error.code === FEE_ON_RECORD_SQLSTATE) return true
  return error.code === FOREIGN_KEY_VIOLATION && /host_hire_fees/.test(`${error.message ?? ''} ${error.details ?? ''}`)
}

/**
 * Remove an event's (`{ raceEventId }`) or a host's (`{ hostId }`) fee rows
 * that record nothing (pending or skipped, never attempted, no PaymentIntent),
 * so the parent can be deleted under migration 900's RESTRICT keys. Call only
 * after readFeeDeleteBlock passed. Any other row is never touched (the
 * filters, and trigger 896 behind them): it stays, and the parent delete then
 * hits the foreign key (a 409 through isFeeDeleteRefusal).
 * @returns {Promise<{ ok: true } | { ok: false, error: any }>} the caller fails the request on { ok: false }
 */
export async function removeUnrecordedFees(db, { raceEventId, hostId }) {
  const [column, value] = raceEventId ? ['race_event_id', raceEventId] : ['host_id', hostId]
  if (!value) return { ok: false, error: { message: 'no event or host id' } }
  const { error } = await db
    .from('host_hire_fees')
    .delete()
    .eq(column, value)
    .in('status', DELETABLE_FEE_STATUSES)
    .eq('attempts', 0)
    .is('stripe_payment_intent_id', null)
  return error ? { ok: false, error } : { ok: true }
}

export const EVENT_FEE_ON_RECORD_MESSAGE = 'This event has a venue hire fee on record and cannot be deleted.'
export const HOST_FEE_ON_RECORD_MESSAGE = 'This host has a venue hire fee on record and cannot be deleted.'

/**
 * Whether an event (`{ raceEventId }`) or a host (`{ hostId }`) has a fee row
 * that removeUnrecordedFees would keep (so the hard delete must be refused).
 * @returns {Promise<{ ok: true, blocked: boolean } | { ok: false }>} A failed read is { ok: false }; callers refuse the delete.
 */
export async function readFeeDeleteBlock(db, { raceEventId, hostId }) {
  const [column, value] = raceEventId ? ['race_event_id', raceEventId] : ['host_id', hostId]
  if (!value) return { ok: false }
  const { data, error } = await db
    .from('host_hire_fees')
    .select('id, status, attempts, stripe_payment_intent_id')
    .eq(column, value)
    .or(KEPT_FEE_FILTER)
    .limit(1)
  if (error) return { ok: false }
  const blocked = (data || []).some((r) => !recordsNothing(r))
  return { ok: true, blocked }
}
