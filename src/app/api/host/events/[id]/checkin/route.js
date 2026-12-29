// POST / DELETE /api/host/events/[id]/checkin — HOSTCHECKIN.1
//
// A host checks people in at the door of one of their OWN events (404
// otherwise), the twin of the staff route /api/events/[id]/checkin:
//   POST   { team_member_id, race_registration_id }  → mark present (idempotent)
//   POST   { code }  → the same, for a ticket QR the door scanned (DOORMODE.1):
//          untrusted text; anything but a ticket signed for THIS event is 404
//          not_a_ticket, and a ticket for another host's event is 404 too
//   DELETE ?team_member_id=…&race_registration_id=…  → undo
//   GET    the door list, for the door's refresh: the names and emails people
//          gave THIS host on this event, a payment label (no amounts), and
//          nothing from the organisation's contact records
// An admin viewing as the host may read the list; every write is refused
// (403 view_as), as on the other host routes that change something.
// Same resolution (a placed solo entry follows to its team), same rows in
// race_checkins (checked_in_by stays empty: a host is not a staff profile),
// same race.checked_in contact event. A cancelled or unpaid entry is refused.
import { z } from 'zod'
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { checkinStatusRefusal } from '@/lib/placed-checkin'
import { resolveCheckinTarget, readDoorCode, writeCheckin, checkinAnswer, loadCheckinRoster, doorListAnswer, NOT_A_TICKET } from '@/lib/event-checkin-write'
import { DOOR_CODE_MAX } from '@/lib/door-code'
import { loadHostEvent } from '@/lib/host-portal'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const Schema = z.union([
  z.object({ team_member_id: uuidLike, race_registration_id: uuidLike }),
  z.object({ code: z.string().min(1).max(DOOR_CODE_MAX) }),
])
const viewAs = () => NextResponse.json({ success: false, code: 'view_as', error: 'Check-in is not available while viewing as a host. Check people in from the event in the CRM.' }, { status: 403 })
const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

// The person, on a registration of this event, of an event this host owns.
async function resolveForHost(db, host, eventId, registrationId, memberId) {
  if (!uuidLike.safeParse(eventId).success) return { response: notFound() }
  const r = await resolveCheckinTarget(db, eventId, registrationId, memberId)
  if (r.error) {
    if (r.status === 404) return { response: notFound() }
    return { response: NextResponse.json({ success: false, error: r.error }, { status: r.status }) }
  }
  if (r.hostId !== host.id) return { response: notFound() }
  return { r }
}

// Written out, not built from DOOR_EVENT_COLUMNS: tests/host-event-columns-guard reads a
// loadHostEvent column list only as a literal. Keep it the same as that constant.
const DOOR_COLUMNS = `id, host_id, kind,
  waves:race_waves ( id, start_time, label, display_order, capacity ),
  registrations:race_registrations (
    id, status, wave_id, contact_id, placed_into_registration_id,
    teams ( id, name, team_members ( id, name, email, contact_id ) )
  )`

export const GET = withHostAuth(async ({ host, db, params }) => {
  if (!uuidLike.safeParse(params?.id).success) return notFound()
  const race = await loadHostEvent(db, host.id, params.id, DOOR_COLUMNS)
  if (!race) return notFound()
  const roster = await loadCheckinRoster(db, race)
  if (roster.error) {
    logError('host-checkin', 'door list read failed', { err: roster.error, eventId: params.id })
    return NextResponse.json({ success: false, error: 'Could not load the list. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: doorListAnswer(roster) })
}, { app: true })

export const POST = withHostAuth(async ({ session, host, db, request, params }) => {
  if (session.impersonatedBy) return viewAs()
  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  let { team_member_id, race_registration_id } = validation.data
  const scanned = typeof validation.data.code === 'string'
  if (scanned) {
    const named = uuidLike.safeParse(params?.id).success ? readDoorCode(validation.data.code, params.id) : null
    if (!named) return NextResponse.json(NOT_A_TICKET, { status: 404 })
    team_member_id = named.memberId
    race_registration_id = named.registrationId
  }

  const { r, response } = await resolveForHost(db, host, params?.id, race_registration_id, team_member_id)
  if (response) return response

  const refusal = checkinStatusRefusal(r.registrationStatus)
  if (refusal) return NextResponse.json({ success: false, error: refusal, code: 'not_checkable', status: r.registrationStatus }, { status: 409 })

  const written = await writeCheckin(db, r, { eventId: params.id, via: scanned ? 'host_scan' : 'host' })
  if (written.error) {
    logError('host-checkin', 'check-in insert failed', { err: written.error, eventId: params.id, registrationId: r.registrationId })
    return NextResponse.json({ success: false, error: 'Could not check them in. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: checkinAnswer(r, written) })
}, { app: true })

export const DELETE = withHostAuth(async ({ session, host, db, request, params }) => {
  if (session.impersonatedBy) return viewAs()
  const url = new URL(request.url)
  const memberId = url.searchParams.get('team_member_id') || ''
  const registrationId = url.searchParams.get('race_registration_id') || ''
  if (!uuidLike.safeParse(memberId).success || !uuidLike.safeParse(registrationId).success) {
    return NextResponse.json({ success: false, error: 'team_member_id and race_registration_id are required' }, { status: 400 })
  }
  const { r, response } = await resolveForHost(db, host, params?.id, registrationId, memberId)
  if (response) return response

  const { error } = await db
    .from('race_checkins')
    .delete()
    .eq('race_registration_id', r.registrationId)
    .eq('team_member_id', r.member.id)
  if (error) {
    logError('host-checkin', 'undo failed', { err: error, eventId: params.id, registrationId: r.registrationId })
    return NextResponse.json({ success: false, error: 'Could not undo that. Try again.' }, { status: 500 })
  }
  return NextResponse.json({ success: true, data: { checked_in: false } })
}, { app: true })
