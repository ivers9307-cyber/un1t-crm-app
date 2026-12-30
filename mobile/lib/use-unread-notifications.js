// NOTIFCENTRE.1 — the unread count, read again each time the screen comes up
// and when a push arrives while it is up. A failed read keeps the last number.
import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import * as Notifications from 'expo-notifications'
import { useAuth } from './auth-context'
import { unreadCount } from './notifications-api'

export function useUnreadNotifications() {
  const { profile } = useAuth()
  const [seen, setSeen] = useState({ profileId: null, count: 0 })
  const profileId = profile?.id || null
  useFocusEffect(useCallback(() => {
    if (!profileId) return undefined
    let alive = true
    const load = () => unreadCount()
      .then((count) => { if (alive && count !== null) setSeen({ profileId, count }) })
      .catch(() => {})
    load()
    const sub = Notifications.addNotificationReceivedListener(load)
    return () => { alive = false; sub.remove() }
  }, [profileId]))
  return seen.profileId === profileId ? seen.count : 0 // never the last person's number
}
