// Relocated from src/app/events/[id]/page.js (E2 of events expansion).
// See src/app/bookings/event-types/page.js header for context.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { todayStrIn, getLocationZone, DEFAULT_TZ } from '@/lib/location-time'
import Link from 'next/link'
import { ArrowLeft, Pencil } from 'lucide-react'
import { Button, EmptyState, PageHeader, Stat, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import BookingRow from '@/components/BookingRow'
import EventActions from '@/components/EventActions'
import { canManageEventType } from '@/lib/event-type-gates'
import BookingStatusToggle from '@/components/BookingStatusToggle'
import { hasPermissionForLocation } from '@/lib/permissions'
import { selectAll } from '@/lib/select-all'
import { summarizeBookingOutcomes } from '@/lib/booking-outcomes'

export const dynamic = 'force-dynamic'

// Named columns (BOOKINGOUTCOME.1): pipeline_stage_slug feeds the "now
// members" count; nothing else of the contact row is needed here.
const BOOKING_COLUMNS =
  'id, status, booking_date, start_time, end_time, customer_name, customer_email, contacts(id, name, email, pipeline_stage_slug)'

export default async function BookingTypeDetailPage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const db = createServerClient()
  const { data: event } = await db.from('event_types').select('*').eq('id', params.id).single()

  // IDOR guard — the booking type must belong to a location the user can
  // access. A foreign row renders the SAME panel as a missing one (so
  // foreign ids aren't enumerable) and its bookings are never fetched.
  if (!event || assertLocationAccess(user, event.location_id)) {
    return (
      <div className="px-4 py-5 md:px-8">
        <EmptyState
          title="Booking type not found."
          action={<Button as={Link} variant="secondary" href="/bookings/event-types">Back to Booking types</Button>}
        />
      </div>
    )
  }

  // Paged under the 1,000-row cap with a stable order, so the counts below
  // are over every booking of this type. A failed read says so on the page.
  let bookings = []
  let bookingsFailed = false
  try {
    bookings = await selectAll((from, to) => db.from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('event_type_id', params.id)
      .order('booking_date', { ascending: true })
      .order('start_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to))
  } catch {
    bookingsFailed = true
  }

  // TZ.7: booking_date is the booking type's studio's calendar day. Display
  // only: an unreadable zone splits on the default zone's day.
  const zone = await getLocationZone(db, event.location_id).catch(() => DEFAULT_TZ)
  const today = todayStrIn(zone)
  const upcoming = bookings.filter(b => b.status === 'confirmed' && b.booking_date >= today)
  // BOOKINGOUTCOME.1 — who showed up. "Awaiting outcome" = still confirmed
  // and its end (a wall clock in the studio zone) has passed.
  const outcomes = summarizeBookingOutcomes(bookings, zone, Date.now())
  // The Needs outcome tab lists the ACTIVE studio's bookings, so link to it
  // only when this booking type is there.
  const outcomeTabHere = user.activeLocation?.id === event.location_id

  // ROLEUI.1 — Edit and Delete show exactly when /api/bookings/event-types/[id]
  // would act: a master, or MANAGER_ROLES at THIS booking type's location.
  const canManage = canManageEventType(user, event.location_id)
  // C134 WEBBOOKINGWRITES.1 — the status pill writes through
  // POST /api/bookings/[id]/status: the WEB `bookings` key at the booking's
  // studio (this booking type's). Without it the pill is a plain label.
  const canEditBookings = hasPermissionForLocation(user, event.location_id, 'bookings')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <Link href="/bookings/event-types" className={`${TEXT_LINK} mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-0`}>
        <ArrowLeft size={16} aria-hidden="true" /> Booking types
      </Link>
      <PageHeader
        title={(
          <span className="flex flex-wrap items-center gap-3">
            <span className="h-7 w-1.5 rounded-full" style={{ backgroundColor: event.color }} />
            {event.name}
            {!event.active && <Tag>Inactive</Tag>}
          </span>
        )}
        context={event.description}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            <EventActions slug={event.slug} eventId={event.id} eventName={event.name} canDelete={canManage} />
            {canManage && (
              <Button as={Link} size="sm" icon={Pencil} href={`/bookings/event-types/${event.id}/edit`}>Edit</Button>
            )}
          </div>
        )}
      />

      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Duration" value={`${event.duration_minutes} min`} />
        <Stat label="Buffer" value={`${event.buffer_minutes} min`} />
        <Stat label="Total bookings" value={bookingsFailed ? null : bookings.length} />
        <Stat label="Upcoming" value={bookingsFailed ? null : upcoming.length} />
      </div>

      {/* Outcomes (BOOKINGOUTCOME.1) */}
      {bookingsFailed ? (
        <div role="alert" className="mb-8 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          Could not load the bookings for this booking type. Reload the page to try again.
        </div>
      ) : (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-bold text-un1t-text">Outcomes</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <div data-outcome="total"><Stat label="Total booked" value={outcomes.total} /></div>
            <div data-outcome="showed">
              <Stat label="Showed" value={outcomes.showed} hint={outcomes.showRate != null ? `${outcomes.showRate}% showed` : undefined} />
            </div>
            <div data-outcome="no_show"><Stat label="No-show" value={outcomes.noShow} /></div>
            <div data-outcome="cancelled"><Stat label="Cancelled" value={outcomes.cancelled} /></div>
            <div data-outcome="awaiting">
              <Stat
                label="Awaiting outcome"
                value={outcomes.awaiting}
                hint={outcomes.awaiting > 0 && outcomeTabHere
                  ? <Link href="/bookings?filter=needs_outcome" className={`relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3.5 max-md:after:content-[''] ${TEXT_LINK}`}>Record outcomes</Link>
                  : undefined}
              />
            </div>
            <div data-outcome="members"><Stat label="Now members" value={outcomes.nowMembers} /></div>
          </div>
        </section>
      )}

      <h2 className="mb-2 text-lg font-bold text-un1t-text">Bookings</h2>
      {bookingsFailed ? (
        <p className="text-sm text-un1t-subtle">Bookings could not be loaded.</p>
      ) : bookings.length === 0 ? (
        <EmptyState title="No bookings yet." description="Share the booking link to start receiving bookings." />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {bookings.map(booking => (
            <BookingRow key={booking.id} booking={booking}>
              <BookingStatusToggle bookingId={booking.id} currentStatus={booking.status} canEdit={canEditBookings} />
            </BookingRow>
          ))}
        </ul>
      )}
    </div>
  )
}
