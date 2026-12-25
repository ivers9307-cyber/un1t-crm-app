import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { todayStrIn, zoneOfLocation } from '@/lib/location-time'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Calendar } from 'lucide-react'
import { EmptyState, PageHeader } from '@/components/ui'
import { TEXT_LINK, chipClasses } from '@/components/field-classes'
import BookingRow from '@/components/BookingRow'
import BookingStatusToggle from '@/components/BookingStatusToggle'
import BookingSkipReminderToggle from '@/components/BookingSkipReminderToggle'
import BookingOutcomeButtons from '@/components/BookingOutcomeButtons'
import BookingOutcomeBulk from '@/components/BookingOutcomeBulk'
import CalendlyTabs from '@/components/CalendlyTabs'
import { listNeedsOutcome } from '@/lib/booking-outcomes'
import { logError } from '@/lib/log'

export const dynamic = 'force-dynamic'

// TZ.7: booking_date is the studio's calendar day, so "today" is its clock.
async function getBookings(db, filter, locationId, today) {
  let query = db.from('bookings')
    .select('*, event_types(name, color, slug), contacts(id, name, email)')
    .eq('location_id', locationId)
    .order('booking_date', { ascending: filter === 'upcoming' })
    .order('start_time', { ascending: true })

  if (filter === 'upcoming') {
    query = query.gte('booking_date', today).eq('status', 'confirmed')
  } else if (filter === 'past') {
    query = query.lt('booking_date', today)
  } else if (filter === 'cancelled') {
    query = query.in('status', ['cancelled', 'no_show'])
  }

  const { data, error } = await query.limit(100)
  if (error) return null // the page says so, rather than "no bookings"
  return data || []
}

// How many of the bookings that need an outcome the front page shows.
const FIRST_NEEDS = 5

function needsLine({ bookings, truncated }) {
  const n = bookings.length
  return `${n === 1 ? '1 booking has' : `${n}${truncated ? '+' : ''} bookings have`} ended without an outcome. Record who showed up.`
}

export default async function BookingsPage(props) {
  const searchParams = await props.searchParams;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'bookings')) redirect('/')

  const filter = searchParams.filter || 'upcoming'
  // The list is one studio's (location_id = the active location), so its zone
  // is the active location's (timezone is on CLIENT_LOCATION_COLUMNS).
  const zone = zoneOfLocation(user.activeLocation)
  const nowMs = Date.now()
  const today = todayStrIn(zone, nowMs)
  const locationId = user.activeLocation?.id
  const db = createServerClient()

  // BOOKINGOUTCOME.1 — confirmed bookings here whose end has passed. Read on
  // every filter for the tab's count; a failed read shows no count and, on
  // its own tab, says so (never "nothing to record").
  let needs = { bookings: [], truncated: false }
  let needsFailed = false
  try {
    needs = await listNeedsOutcome(db, locationId, zone, { nowMs })
  } catch (err) {
    needsFailed = true
    logError('bookings-page', 'needs-outcome read failed', { message: err?.message })
  }
  const isNeedsOutcome = filter === 'needs_outcome'
  const listed = isNeedsOutcome ? needs.bookings : await getBookings(db, filter, locationId, today)
  const listFailed = isNeedsOutcome ? needsFailed : listed === null
  const bookings = listed || []
  // What needs an answer comes first on the page staff land on.
  const showNeedsFirst = filter === 'upcoming' && !needsFailed && needs.bookings.length > 0
  const needsCount = needsFailed ? null : needs.bookings.length

  const filters = [
    { key: 'upcoming', label: 'Upcoming' },
    { key: 'needs_outcome', label: 'Needs outcome', count: needsCount ? `${needsCount}${needs.truncated ? '+' : ''}` : null },
    { key: 'all', label: 'All' },
    { key: 'past', label: 'Past' },
    { key: 'cancelled', label: 'Cancelled' },
  ]

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader title="Bookings" context="Confirmed reservations across every event type at this location.">
        <CalendlyTabs />
      </PageHeader>

      {needsFailed && (isNeedsOutcome || filter === 'upcoming') && (
        <div role="alert" className="mb-5 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          Could not load the bookings that need an outcome. Reload the page to try again.
        </div>
      )}

      {showNeedsFirst && (
        <section className="mb-8" aria-labelledby="needs-outcome">
          <div className="mb-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
            <div>
              <h2 id="needs-outcome" className="text-lg font-bold text-un1t-text">Did they come?</h2>
              <p className="text-sm text-un1t-subtle">{needsLine(needs)}</p>
            </div>
            {needs.bookings.length > FIRST_NEEDS && (
              <Link href="/bookings?filter=needs_outcome" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>
                See all {needs.bookings.length}{needs.truncated ? '+' : ''}
              </Link>
            )}
          </div>
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {needs.bookings.slice(0, FIRST_NEEDS).map(booking => (
              <BookingRow key={booking.id} booking={booking} today={today} showType>
                <BookingOutcomeButtons bookingId={booking.id} />
              </BookingRow>
            ))}
          </ul>
        </section>
      )}

      <nav aria-label="Which bookings to show" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0">
        {filters.map(f => (
          <Link
            key={f.key}
            href={`/bookings?filter=${f.key}`}
            aria-current={filter === f.key ? 'page' : undefined}
            className={chipClasses(filter === f.key)}
          >
            {f.label}
            {f.count && (
              <span className="font-semibold tabular-nums">{f.count}</span>
            )}
          </Link>
        ))}
      </nav>

      {isNeedsOutcome && bookings.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-un1t-subtle">{needsLine(needs)}</p>
          <BookingOutcomeBulk bookingIds={bookings.map(b => b.id)} />
        </div>
      )}

      {listFailed ? (
        !isNeedsOutcome && (
          <div role="alert" className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
            Could not load the bookings. Reload the page to try again.
          </div>
        )
      ) : bookings.length === 0 ? (
        <EmptyState
          icon={<Calendar size={28} aria-hidden="true" />}
          title="No bookings found"
          description={filter === 'upcoming'
            ? 'No upcoming bookings. Share your event links to start receiving bookings.'
            : isNeedsOutcome
              ? 'Every past booking has an outcome.'
              : 'No bookings match this filter.'}
        />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {bookings.map(booking => (
            <BookingRow key={booking.id} booking={booking} today={today} showType>
              {isNeedsOutcome ? (
                <BookingOutcomeButtons bookingId={booking.id} />
              ) : (
                <>
                  <BookingSkipReminderToggle
                    bookingId={booking.id}
                    skipReminder={booking.skip_reminder}
                    reminderSentAt={booking.reminder_sent_at}
                    bookingDate={booking.booking_date}
                    zone={zone}
                  />
                  <BookingStatusToggle bookingId={booking.id} currentStatus={booking.status} />
                </>
              )}
            </BookingRow>
          ))}
        </ul>
      )}
    </div>
  )
}
