'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createBrowserClient } from '@/lib/supabase'

// The one sign-out, shared by the studio, account and platform menus.
export function useSignOut(user) {
  const router = useRouter()
  const [signingOut, setSigningOut] = useState(false)

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    // Close any active impersonation session first so its audit row gets
    // a precise ended_at instead of dangling open until the reaper cron
    // catches it. Best-effort: never block sign-out on it.
    if (user?.impersonatingFrom) {
      try {
        await fetch('/api/impersonate/stop', { method: 'POST' })
      } catch {
        // ignore: the close-stale-impersonations cron is the backstop
      }
    }
    // MAIL-DRAFTSCOPE.2: reply drafts are NOT wiped here. Their keys are scoped
    // per user, so another login cannot read them, and a returning operator
    // finds their half-written reply where they left it (14-day TTL).
    const supabase = createBrowserClient()
    // scope:'local' signs out THIS browser only. The supabase-js default
    // (scope:'global') revokes every session the user holds, so signing out
    // of e.g. the kiosk Mac shell also killed their phone + other browsers.
    await supabase.auth.signOut({ scope: 'local' })
    router.push('/login')
    router.refresh()
  }

  return { signOut, signingOut }
}
