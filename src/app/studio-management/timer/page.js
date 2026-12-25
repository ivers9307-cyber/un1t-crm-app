// /studio-management/timer — coach control for the class interval timer shown
// on the studio TV. Gated by the dedicated `class_timer` permission
// (CLASS-TIMER-PERM.1 — split off `studio_management` so coaches on shift can
// run the timer without holding door unlock). CLASS-TIMER PR1.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import TimerControlClient from '@/components/TimerControlClient'

export const dynamic = 'force-dynamic'

export default async function StudioTimerPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'class_timer')) redirect('/')

  const locationId = user.activeLocation?.id
  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Class timer"
        context={`Start an interval timer on the studio TV for ${user.activeLocation?.name || 'your active location'}.`}
      />
      {locationId
        ? <TimerControlClient locationId={locationId} />
        : <p className="text-sm text-un1t-subtle">No studio is selected. Choose one in the menu to run its timer.</p>}
    </div>
  )
}
