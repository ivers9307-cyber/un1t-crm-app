// Relocated from src/app/events/[id]/edit/page.js (E2 of events expansion).
// See src/app/bookings/event-types/page.js header for context.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess } from '@/lib/auth'
import { redirect } from 'next/navigation'
import EventForm from '@/components/EventForm'
import Link from 'next/link'
import { Button, EmptyState, PageHeader } from '@/components/ui'
import { canManageEventType } from '@/lib/event-type-gates'

export const dynamic = 'force-dynamic'

export default async function EditBookingTypePage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const db = createServerClient()
  const { data: event } = await db.from('event_types').select('*').eq('id', params.id).single()

  // IDOR guard — a foreign-location row renders the SAME panel as a
  // missing one, so foreign ids aren't enumerable. Sibling of the detail
  // page's guard (found by the PAGE-SCOPE.1 scan).
  //
  // ROLEUI.1 — and a caller who may not manage this booking type (not a
  // master, not MANAGER_ROLES at its location) gets the same panel: the form
  // saves through PUT /api/bookings/event-types/[id] and syncs reminders
  // through /reminders (EVENTTYPERLS.1), and both judge exactly this.
  if (!event || assertLocationAccess(user, event.location_id) || !canManageEventType(user, event.location_id)) {
    return (
      <div className="px-4 py-5 md:px-8">
        <EmptyState
          title="Booking type not found."
          action={<Button as={Link} variant="secondary" href="/bookings/event-types">Back to Booking types</Button>}
        />
      </div>
    )
  }

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <PageHeader title="Edit booking type" context={`Update ${event.name}`} />
      <EventForm event={event} locationId={user.activeLocation?.id} />
    </div>
  )
}
