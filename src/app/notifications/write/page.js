// NOTIFCENTRE.1 — /notifications/write: a manager or owner writes to one person
// or to everyone at a studio where they hold that role.
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { studiosToWriteTo } from '@/lib/staff-notifications/messages'
import WriteMessage from '@/components/notifications/WriteMessage'

export const dynamic = 'force-dynamic'

export default async function WriteMessagePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/notifications/write')
  const studios = studiosToWriteTo(user)
  if (!studios.length) redirect('/notifications')
  const start = studios.some((s) => s.id === user.activeLocation?.id) ? user.activeLocation.id : studios[0].id
  return <WriteMessage studios={studios} startStudioId={start} />
}
