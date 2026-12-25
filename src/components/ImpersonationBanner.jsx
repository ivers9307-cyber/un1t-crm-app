'use client'

// Persistent banner shown across the entire app whenever a master is
// impersonating another user. Coloured + always in view so it's impossible to
// forget you're not "really" logged in as the user whose data you're
// looking at.

import { useState } from 'react'
import { Button } from '@/components/ui'
import { roleLabel } from './menu/role-label'

export default function ImpersonationBanner({ user }) {
  const [stopping, setStopping] = useState(false)
  const masterName = user?.impersonatingFrom?.masterName || 'Master'
  const targetName = user?.full_name || 'user'
  const targetRole = roleLabel(user?.role)

  async function stop() {
    setStopping(true)
    try {
      await fetch('/api/impersonate/stop', { method: 'POST' })
      // Hard reload so EVERY server component re-fetches getCurrentUser
      // without the cookie. router.refresh() alone leaves cached
      // RSC bundles in place and the banner sometimes lingers.
      window.location.assign('/')
    } catch {
      setStopping(false)
    }
  }

  return (
    <div role="status" className="flex min-h-[60px] shrink-0 flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-un1t-border bg-tone-apricot px-4 py-2 text-sm text-tone-apricot-ink sm:px-7 green:border-b-0 green:text-[15px] print:hidden">
      <p className="min-w-0 flex-[1_1_220px]">
        <strong className="font-bold">
          You’re viewing the CRM as {targetName}{targetRole && ` (${targetRole})`}.
        </strong>{' '}
        Signed in as {masterName}.
      </p>
      <Button variant="secondary" onClick={stop} disabled={stopping}>
        {stopping ? 'Going back…' : `Go back to ${masterName.split(' ')[0]}`}
      </Button>
    </div>
  )
}
