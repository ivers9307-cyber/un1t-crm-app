// EVENTFORM.APP — who may change an event's photo from the app: `races` at the
// event's OWN studio. An event outside the caller's studios is 404, never 403,
// so an id cannot be tested. A host's event sits on the host's own location and
// is changed on the website.
import { NextResponse } from 'next/server'
import { assertLocationAccessOr404 } from '@/lib/auth'
import { hasPermissionAtAnyLocation, hasPermissionForLocation } from '@/lib/permissions'
import { uuidLike } from '@/lib/schemas'
import { logError } from '@/lib/log'

/** withAuth options for both photo steps. */
export const HERO_GATE = { permission: null, location: false, allow: (user) => hasPermissionAtAnyLocation(user, 'races'), forbiddenMessage: 'Forbidden' }

const answer = (error, status) => ({ response: NextResponse.json({ success: false, error }, { status }) })

/** `{ event }` or `{ response }`. */
export async function resolveHeroEvent(db, user, id) {
  if (!uuidLike.safeParse(id).success) return answer('Not found', 404)
  const { data: event, error } = await db.from('race_events').select('id, location_id').eq('id', id).maybeSingle()
  if (error) {
    logError('event-hero', 'event read failed', { err: error, eventId: id })
    return answer('The event could not be read. Try again.', 503)
  }
  if (!event?.location_id) return answer('Not found', 404)
  const guard = assertLocationAccessOr404(user, event.location_id)
  if (guard) return { response: guard }
  if (!hasPermissionForLocation(user, event.location_id, 'races')) return answer('Forbidden', 403)
  return { event }
}
