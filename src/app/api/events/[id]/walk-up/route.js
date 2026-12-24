// /api/events/[id]/walk-up — W19b
//
// Someone turns up at the door without a ticket. A manager types their name,
// email, time and party size on the phone; the customer pays on their own
// phone from a link the app shows as a QR code.
//
// GET  — what the door form asks: the event's times and the party sizes it
//        takes. No money, no counts, no names.
// POST — make the UNPAID entry the public event page would make (same price,
//        same booking fee on a host's event, same rail, same payment row) and
//        answer its pay link. Nothing is charged here and nothing is sent to
//        the customer: they pay on /event-pay/<payment>, and what payment
//        starts (the ticket email, the sale alert) is the online booking's.
//        Every rule is src/lib/walk-up-entry.js.
//
// Gate, both methods, as the staff "Add team" POST beside it: an event
// outside the caller's studios is 404 (never 403, so ids cannot be
// enumerated); `races` and a manager role AT THE EVENT'S studio, else 403.
//
// POST answers:
//   200 { registration_id, payment_id, pay_url, qr_data_url, amount_label,
//         hold_note, over_capacity, duplicate }
//   409 over_capacity (with spots_left): only `confirm_over_capacity: true`
//       adds anyway. 503 capacity_unknown when the count could not be read.
//   409 free_event: "This event is free. Add them from Teams on the web."
//   409 event_not_live | event_over | signup_off | already_registered
//   429 for more than WALK_UP_STAFF_LIMIT from one person.
// The same person, event, email, name, time and party size inside two minutes
// gets the first entry and link back (`duplicate: true`), never a second row.
//
// Not registered in the OpenAPI spec: there is no API-key path to it.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { assertLocationAccessOr404, hasRoleAtLocation } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { MANAGER_ROLES, uuidLike, email } from '@/lib/schemas'
import { addWalkUpEntry, walkUpEventRefusal, walkUpFormOptions, WALK_UP_EVENT_COLUMNS, WALK_UP_STAFF_LIMIT } from '@/lib/walk-up-entry'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const WalkUpBody = z.object({
  name: z.string().trim().min(1).max(200),
  email,
  phone: z.string().trim().max(50).nullable().optional(),
  party_size: z.number().int().positive().max(50).optional(),
  wave_id: uuidLike.nullable().optional(),
  confirm_over_capacity: z.boolean().optional(),
})

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
const forbidden = () => NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
const unavailable = () => NextResponse.json({ success: false, error: 'load_failed', message: 'The event could not be read. Try again.' }, { status: 503 })

// `message` as well as `error`: the phone reads a 5xx that carries the route's
// own `message` as a certain refusal (nothing was made), and a 5xx without one
// (a throw) as "no answer".
const refused = (r) => NextResponse.json({
  success: false,
  code: r.code,
  error: r.message,
  message: r.message,
  ...(r.spots_left !== undefined ? { spots_left: r.spots_left } : {}),
}, { status: r.status })

const GATE = { permission: null, location: false, allow: (user) => hasPermissionAtAnyLocation(user, 'races'), forbiddenMessage: 'Forbidden' }

/** The event, judged at its own studio: `{ race }` or `{ response }`. */
async function resolveWalkUpEvent(db, user, id) {
  if (!uuidLike.safeParse(id).success) return { response: notFound() }
  const { data: race, error } = await db
    .from('race_events')
    .select(WALK_UP_EVENT_COLUMNS)
    .eq('id', id)
    .maybeSingle()
  if (error) {
    logError('walk-up', 'event read failed', { err: error, eventId: id })
    return { response: unavailable() }
  }
  if (!race?.location_id) return { response: notFound() }
  const guard = assertLocationAccessOr404(user, race.location_id)
  if (guard) return { response: guard }
  if (!hasPermissionForLocation(user, race.location_id, 'races') || !hasRoleAtLocation(user, race.location_id, MANAGER_ROLES)) {
    return { response: forbidden() }
  }
  return { race }
}

export const GET = withAuth(GATE, async ({ user, db, params }) => {
  const ctx = await resolveWalkUpEvent(db, user, params?.id)
  if (ctx.response) return ctx.response
  // The POST's own event refusals (not on sale, over, free, no entries), so the
  // phone shows why instead of a form that can only be refused.
  const refusal = walkUpEventRefusal(ctx.race)
  if (refusal) return refused(refusal)
  return NextResponse.json({ success: true, data: walkUpFormOptions(ctx.race) })
})

export const POST = withAuth({ ...GATE, schema: WalkUpBody }, async ({ user, db, params, input }) => {
  const ctx = await resolveWalkUpEvent(db, user, params?.id)
  if (ctx.response) return ctx.response
  const { race } = ctx

  // Each walk-up opens an order with the payment provider: a per-person
  // budget, checked after the gate. (It fails open, as every limit here does.)
  const limit = await checkRateLimit(db, `walk-up:${user.id}`, WALK_UP_STAFF_LIMIT)
  if (!limit.allowed) return rateLimitResponse(limit, 'Too many walk-ups in a short time. Wait a few minutes and try again.')

  let result
  try {
    result = await addWalkUpEntry(db, { staffId: user.id, race, input })
  } catch (err) {
    logError('walk-up', 'walk-up failed', { err, eventId: race.id })
    return NextResponse.json({ success: false, code: 'not_added', error: 'The entry could not be made. Check Entries before trying again.' }, { status: 500 })
  }
  if (!result.ok) return refused(result)
  return NextResponse.json({ success: true, data: result.data })
})
