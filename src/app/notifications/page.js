// NOTIFCENTRE.1 — /notifications: the signed-in person's own notifications, and
// for managers and owners a second tab with what was sent to staff at the
// active studio (?tab=sent). Everybody has a list, so the page has no key.
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { listMine } from '@/lib/staff-notifications/mine'
import { listSent, sendRefusal, studiosToWriteTo } from '@/lib/staff-notifications/messages'
import MyNotifications from '@/components/notifications/MyNotifications'
import SentMessages from '@/components/notifications/SentMessages'

export const dynamic = 'force-dynamic'

export default async function NotificationsPage({ searchParams }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=/notifications')
  const db = createServerClient()
  const studio = user.activeLocation
  const canSeeSent = !!studio && !sendRefusal(user, studio.id)

  if ((await searchParams)?.tab === 'sent') {
    if (!canSeeSent) redirect('/notifications')
    const first = await listSent(db, user, studio.id)
    return <SentMessages key={studio.id} studio={{ id: studio.id, name: studio.name }} first={first} nowMs={Date.now()} />
  }
  const first = await listMine(db, user)
  return <MyNotifications first={first} canSeeSent={canSeeSent} canWrite={studiosToWriteTo(user).length > 0} nowMs={Date.now()} />
}
