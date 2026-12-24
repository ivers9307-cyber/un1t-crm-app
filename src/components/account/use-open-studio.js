'use client'

import { useRouter } from 'next/navigation'
import { setActiveLocation } from '@/lib/active-location'

// Drill into a studio the SAME way the location switcher does: set the
// shared active-location cookie, then land on /dashboard with a
// refresh so getCurrentUser() re-reads it (a bare push can be served
// from the client Router Cache under the old cookie, see AccountHome).
export function useOpenStudio() {
  const router = useRouter()
  return (locationId) => {
    if (!locationId) return
    setActiveLocation(locationId)
    router.push('/dashboard')
    router.refresh()
  }
}
