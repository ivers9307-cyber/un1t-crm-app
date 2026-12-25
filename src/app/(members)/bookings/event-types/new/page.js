// Relocated from src/app/events/new/page.js (E2 of events expansion).
// See src/app/bookings/event-types/page.js header for context.

import { getCurrentUser } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Button, EmptyState, PageHeader } from '@/components/ui'
import EventForm from '@/components/EventForm'
import { canCreateEventType } from '@/lib/event-type-gates'

export const dynamic = 'force-dynamic'

export default async function NewBookingTypePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // EVENTTYPERLS.1 — POST /api/bookings/event-types creates only for a master
  // or MANAGER_ROLES at the studio it creates in (the active one, which the
  // form sends). Anyone else gets this panel, not a form the route refuses.
  if (!canCreateEventType(user)) {
    return (
      <div className="px-4 py-5 md:px-8">
        <EmptyState
          title="Only a manager at this studio can create booking types."
          action={<Button as={Link} variant="secondary" href="/bookings/event-types">Back to Booking types</Button>}
        />
      </div>
    )
  }

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <PageHeader title="Create booking type" context="Define a new bookable template that customers can reserve from the public booking page." />
      <EventForm locationId={user.activeLocation.id} />
    </div>
  )
}
