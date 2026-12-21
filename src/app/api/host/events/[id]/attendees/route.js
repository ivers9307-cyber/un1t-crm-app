// POST /api/host/events/[id]/attendees — HOSTTOOLS.1
//
// A host adds an attendee to one of their OWN events by hand, with no payment:
// a comp ticket, someone who paid cash, a sponsor's guest. The rules live in
// src/lib/host-manual-entry.js (which calls the same core the staff "Add team"
// route does, src/lib/manual-entry.js).
//
// Body: { name, email, phone?, party_size?, team_name?, wave_id?, guests?,
//         reason, send_email? (default true), confirm_over_capacity? }
//
// Status codes: 401 not a host session; 403 view_as (an admin viewing as the
// host: add from the CRM's Teams page); 404 an event that is missing or
// another host's (ids cannot be enumerated across hosts), before the body is
// read; 400 a bad body, time, party size or phone; 409 over_capacity (with
// spots_left; send confirm_over_capacity to add anyway), event_inactive,
// already_registered or in_progress; 429 too many in an hour; 503
// capacity_unknown; 500 a write that failed.
//
// A second press for the same email inside two minutes answers 200 with the
// FIRST entry and `duplicate: true`.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withHostAuth } from '@/lib/with-host-auth'
import { validateBody } from '@/lib/validate'
import { uuidLike } from '@/lib/schemas'
import { loadHostEvent } from '@/lib/host-portal'
import { addHostManualEntry, MANUAL_ENTRY_REASON_MAX } from '@/lib/host-manual-entry'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// What addHostManualEntry reads off the event (its times ride along). Written
// here, where host-event-columns-guard checks each loadHostEvent column list.
const EVENT_COLUMNS =
  'id, host_id, location_id, name, slug, active, status, submitted_at, reviewed_at, kind, capacity_mode, allowed_team_sizes, ' +
  'payment_currency, entry_policy, phone_required, locations:location_id ( is_host_anchor ), ' +
  'waves:race_waves ( id, start_time, capacity, label, display_order )'

const Body = z.object({
  name: z.string().trim().min(1, 'Give their name.').max(200),
  email: z.string().trim().email('Enter a valid email address.').max(320),
  phone: z.string().trim().max(40).nullable().optional(),
  party_size: z.number().int().positive().max(50).optional(),
  team_name: z.string().trim().max(200).nullable().optional(),
  wave_id: uuidLike.nullable().optional(),
  guests: z.array(z.object({
    name: z.string().trim().max(200).optional(),
    email: z.union([z.string().trim().email().max(320), z.literal('')]).nullable().optional(),
  })).max(49).optional(),
  reason: z.string().trim().min(1, 'Say why they are being added, for your own records.').max(MANUAL_ENTRY_REASON_MAX),
  send_email: z.boolean().optional(),
  confirm_over_capacity: z.boolean().optional(),
})

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

export const POST = withHostAuth(async ({ session, host, db, request, params }) => {
  if (session.impersonatedBy) {
    return NextResponse.json({ success: false, code: 'view_as', error: 'Adding attendees is not available while viewing as a host. Add them from the Teams page in the CRM.' }, { status: 403 })
  }
  // The event, judged from the stored row: the host's own, or 404.
  if (!uuidLike.safeParse(params?.id).success) return notFound()
  const race = await loadHostEvent(db, host.id, params.id, EVENT_COLUMNS)
  if (!race) return notFound()

  const validation = await validateBody(request, Body)
  if (!validation.ok) return validation.response

  // An abuse brake, not a control: a busy door still gets through.
  const limit = await checkRateLimit(db, `host-manual-entry:${host.id}`, { max: 100, windowMs: 3_600_000 })
  if (!limit.allowed) return rateLimitResponse(limit, 'That is a lot of attendees added in one hour. Try again later.')

  const result = await addHostManualEntry(db, { host, race, input: validation.data })
  if (!result.ok) {
    return NextResponse.json({
      success: false,
      error: result.message,
      code: result.code,
      ...(result.spots_left !== undefined ? { spots_left: result.spots_left } : {}),
    }, { status: result.status })
  }
  return NextResponse.json({ success: true, data: result.data })
})
