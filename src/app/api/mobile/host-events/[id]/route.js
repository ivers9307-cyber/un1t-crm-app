// GET /api/mobile/host-events/[id] — one of the host's OWN events for the staff
// app's event page and form (HOSTAPP.1; 404 for any other event). The row in
// the names the staff event read uses, plus how many are booked in each session
// (counts only: no name leaves here), where it may be held, and what the server
// alone can say: the booking window, the page's address, the host's own day.
import { NextResponse } from 'next/server'
import { withHostAuth } from '@/lib/with-host-auth'
import { uuidLike } from '@/lib/schemas'
import { loadHostEvent } from '@/lib/host-portal'
import { bookingWindow } from '@/lib/event-booking-window'
import { eventToday, eventZone } from '@/lib/event-day'
import { eventCanonicalUrl } from '@/lib/event-share'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { listVenueStudios } from '@/lib/event-venue-studio'
import { readStudioLock } from '@/lib/host-hire-fee-lock'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const COLUMNS = `id, host_id, location_id, status, active, kind, name, slug, description, race_date, start_time, capacity, capacity_mode,
  registration_opens_at, registration_closes_at, allowed_team_sizes, non_member_fee_cents, hero_image_url,
  venue_name, venue_address, venue_location_id, confirmation_email_subject, confirmation_email_intro,
  reminder_email_subject, reminder_email_intro, rating_email_subject, rating_email_intro,
  locations:location_id ( id, timezone ),
  waves:race_waves ( id, start_time, capacity, label, display_order ),
  registrations:race_registrations ( id, status, wave_id )`

export const GET = withHostAuth(async ({ host, db, params }) => {
  const row = uuidLike.safeParse(params?.id).success ? await loadHostEvent(db, host.id, params.id, COLUMNS) : null
  if (!row) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  const [base, studios, lock] = await Promise.all([
    resolveCustomerBaseUrl(db, row.location_id),
    listVenueStudios(db, host.organization_id),
    readStudioLock(db, row),
  ])
  const { locations: _studio, ...event } = row
  return NextResponse.json({
    success: true,
    data: {
      ...event,
      booking_state: bookingWindow(row, { zone: eventZone(row) }).state,
      public_url: eventCanonicalUrl(base, row.slug),
      today: eventToday(row),
      studios,
      // A lock that could not be read counts as locked: the save would refuse too.
      studio_locked: !lock.ok || lock.locked,
    },
  })
}, { app: true })
