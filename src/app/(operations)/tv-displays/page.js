// /admin/tv-displays — TV management surface.
//
// Server-side: pulls the location's TVs + their current content.
// Client component handles register/push/clear interactions.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { redirect } from 'next/navigation'
import { logError } from '@/lib/log'
import { readScheduledTodayByDisplay } from '@/lib/tv-schedule'
import { TV_DISPLAY_COLUMNS, TV_CONTENT_COLUMNS, TV_TEMPLATE_COLUMNS } from '@/lib/tv-admin'
import { zoneOfLocation } from '@/lib/location-time'
import TVAdmin from './TVAdmin'

export const dynamic = 'force-dynamic'

export default async function TVDisplaysAdmin() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // STUDIO-GROUP.1 — was role-gated to master/owner/manager; now
  // uses the `tv_displays` permission. Role defaults preserve the
  // old behaviour (ON for those three, OFF for staff + head_coach).
  if (!hasPermission(user, 'tv_displays')) {
    return (
      <div className="px-4 py-5 md:px-8">
        <p className="text-sm text-un1t-subtle">You don&apos;t have access to TV management.</p>
      </div>
    )
  }

  const locationId = user.activeLocation?.id
  if (!locationId) redirect('/')

  const db = createServerClient()
  const [{ data: displays, error: displaysError }, { data: templates, error: templatesError }] = await Promise.all([
    db.from('tv_displays')
      // Named columns: the rows reach a client component (TVAdmin reads these).
      .select(`${TV_DISPLAY_COLUMNS}, tv_content(${TV_CONTENT_COLUMNS})`)
      .eq('location_id', locationId)
      .order('created_at', { ascending: true }),
    // TV-TEMPLATE.1 — reusable base-image templates for this location.
    db.from('tv_templates')
      .select(TV_TEMPLATE_COLUMNS)
      .eq('location_id', locationId)
      .order('name', { ascending: true }),
  ])

  // A read that failed is not an empty list: the page says so.
  if (displaysError) logError('tv-displays', 'Could not read the TVs', { locationId, err: displaysError })
  if (templatesError) logError('tv-displays', 'Could not read the templates', { locationId, err: templatesError })

  // TVDATE.1 — the same "dated image for today" the list route answers, so the
  // first paint says the same as a refresh. A read that fails is logged and the
  // cards show the content as before; the next refresh asks again.
  const list = displays || []
  const { byDisplay, error: scheduledError } = list.length
    ? await readScheduledTodayByDisplay(db, locationId, list.map((d) => d.id))
    : { byDisplay: new Map(), error: null }
  if (scheduledError) logError('tv-displays', 'Could not read the dated images for today', { locationId, err: scheduledError })
  const initialDisplays = list.map((d) => ({ ...d, scheduled_today: byDisplay.get(d.id) ?? null }))

  return (
    <TVAdmin
      initialDisplays={initialDisplays}
      initialTemplates={templates || []}
      locationId={locationId}
      timeZone={zoneOfLocation(user.activeLocation)}
      displaysUnread={Boolean(displaysError)}
      templatesUnread={Boolean(templatesError)}
      scheduledUnread={Boolean(scheduledError)}
    />
  )
}
