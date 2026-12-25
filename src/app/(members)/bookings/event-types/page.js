// Relocated from src/app/events/page.js (E2 of events expansion).
// The /events URL space was freed for the new multi-kind events
// feature (race + workshop + seminar + open_day + masterclass);
// Calendly's bookable templates moved here, alongside the
// /bookings hub they already belong to. See next.config.js for
// the back-compat rewrite from old /events/* URLs.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Plus, Calendar } from 'lucide-react'
import { Button, EmptyState, PageHeader, Tag } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import EventActions from '@/components/EventActions'
import { canManageEventType, canCreateEventType } from '@/lib/event-type-gates'
import CalendlyTabs from '@/components/CalendlyTabs'
import { dayHasWindows } from '@/lib/booking-windows'

export const dynamic = 'force-dynamic'

async function getEvents(locationId) {
  const db = createServerClient()
  const { data: events, error } = await db.from('event_types').select('*').eq('location_id', locationId).order('created_at', { ascending: false })

  if (error) return null // the page says so, rather than "no booking types"

  // Get booking counts per event
  const eventIds = (events || []).map(e => e.id)
  let bookingCounts = {}
  if (eventIds.length > 0) {
    const { data: bookings } = await db.from('bookings')
      .select('event_type_id')
      .in('event_type_id', eventIds)
      .eq('status', 'confirmed')

    for (const b of (bookings || [])) {
      bookingCounts[b.event_type_id] = (bookingCounts[b.event_type_id] || 0) + 1
    }
  }

  return (events || []).map(e => ({ ...e, booking_count: bookingCounts[e.id] || 0 }))
}

function getAvailableDays(availability) {
  if (!availability) return 'Not set'
  const days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  return days.map((d, i) => dayHasWindows(availability, d) ? labels[i] : null).filter(Boolean).join(', ') || 'None'
}

export default async function BookingTypesPage(props) {
  const searchParams = await props.searchParams;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const loaded = await getEvents(user.activeLocation?.id)
  const events = loaded || []
  // EVENTTYPERLS.1 — New shows only where POST /api/bookings/event-types
  // would create (a master, or MANAGER_ROLES at the active studio).
  const canCreate = canCreateEventType(user)

  // Active / inactive split. Defaults to active so operators land on
  // what's actually bookable; inactive (soft-deleted via the Delete
  // button in EventActions, or disabled via edit) is one click away
  // for re-enabling.
  const rawTab = searchParams?.tab
  const tab = rawTab === 'inactive' ? 'inactive' : 'active'
  const activeEvents   = events.filter((e) => e.active !== false)
  const inactiveEvents = events.filter((e) => e.active === false)
  const visible = tab === 'inactive' ? inactiveEvents : activeEvents
  const tabs = [
    { id: 'active',   label: 'Active',   count: activeEvents.length,   href: '/bookings/event-types' },
    { id: 'inactive', label: 'Inactive', count: inactiveEvents.length, href: '/bookings/event-types?tab=inactive' },
  ]

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Booking types"
        context="Bookable templates customers reserve from. Configure once, reuse on every booking page."
        action={canCreate && <Button as={Link} icon={Plus} href="/bookings/event-types/new">New booking type</Button>}
      >
        <CalendlyTabs />
      </PageHeader>

      {/* Active / Inactive, server-rendered via ?tab=. Inactive booking types
          stay hidden from the public booking page (active=true filter on
          /api/public/bookings/[slug]) but are kept for historical bookings
          reporting context. */}
      <nav aria-label="Which booking types to show" className="mb-4 flex gap-2">
        {tabs.map((t) => (
          <Link key={t.id} href={t.href} aria-current={tab === t.id ? 'page' : undefined} className={chipClasses(tab === t.id)}>
            {t.label}
            {loaded && <span className="font-semibold tabular-nums">{t.count}</span>}
          </Link>
        ))}
      </nav>

      {!loaded ? (
        <div role="alert" className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          Could not load the booking types. Reload the page to try again.
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={<Calendar size={28} aria-hidden="true" />}
          title={tab === 'inactive' ? 'No inactive booking types' : 'No booking types yet'}
          description={tab === 'inactive'
            ? 'Deleted or disabled types will appear here so you can re-enable them.'
            : 'Create your first bookable template to start accepting bookings'}
          action={tab === 'active' && canCreate && (
            <Button as={Link} variant="secondary" icon={Plus} href="/bookings/event-types/new">Create booking type</Button>
          )}
        />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {visible.map(event => (
            <li key={event.id} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
              <div className="flex min-w-0 gap-3.5">
                <div className="w-1.5 shrink-0 self-stretch rounded-full" style={{ backgroundColor: event.color }} />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/bookings/event-types/${event.id}`} className="relative max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3 max-md:after:content-[''] break-words text-base font-semibold text-un1t-text hover:underline">
                      {event.name}
                    </Link>
                    {!event.active && <Tag>Inactive</Tag>}
                  </div>
                  {event.description && (
                    <p className="mt-0.5 break-words text-sm text-un1t-subtle">{event.description}</p>
                  )}
                  <p className="mt-1.5 text-sm text-un1t-subtle">
                    {[
                      `${event.duration_minutes} min`,
                      getAvailableDays(event.availability),
                      `${event.booking_count} booking${event.booking_count !== 1 ? 's' : ''}`,
                      event.custom_fields?.length > 0 && `${event.custom_fields.length} custom field${event.custom_fields.length !== 1 ? 's' : ''}`,
                    ].filter(Boolean).join(' · ')}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2 pl-5 lg:pl-0">
                <Button as={Link} variant="secondary" size="sm" href={`/bookings/event-types/${event.id}`}>Manage</Button>
                {/* ROLEUI.1 — Delete only where the route would act. */}
                <EventActions slug={event.slug} eventId={event.id} eventName={event.name} canDelete={canManageEventType(user, event.location_id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
