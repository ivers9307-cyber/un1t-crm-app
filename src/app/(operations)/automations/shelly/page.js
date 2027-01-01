// SHELLY-UI.6 — smart plugs. Same gate as the Sonos surface next door:
// `device_control`, which the role templates and the nav union already carry.
//
// Everything below the header is client-side, because the page is a live
// control surface (a 30 s poll, toggles, discovery) rather than a rendered
// snapshot. The server contributes exactly three facts the client cannot work
// out for itself:
//
//   locationName          — whose plugs these are, in the header.
//   locationTz            — the zone an override's expiry is rendered in. The
//                           toggle route computes the default `until` as the
//                           LOCATION's next local midnight, so a card that
//                           formatted it in the browser's zone would print a
//                           time the engine will not act on.
//   glofoxConnected       — whether class-linked schedules are even offerable
//                           (the timetable is the trigger source), read by id
//                           with the service role (PROFILESPREAD.1); unknown on
//                           a failed read, which the page says in a notice
//                           and passes down as `glofoxUnknown`, so no card
//                           says "Connect Glofox" over a status it never read.
//   canManageConnection   — whether to show the Connect form at all. This is
//                           an AFFORDANCE, not the enforcement: PUT/DELETE
//                           /api/shelly/connection run guardMasterOrOwner
//                           themselves, and the client replaces this with the
//                           server's own `can_manage` the moment GET
//                           /api/shelly/connection lands.
//
// No location = no page. Every Shelly query is scoped by the session's active
// location and no route takes one from the request, so a page with no active
// location has nothing it could possibly be about.

import { redirect } from 'next/navigation'
import { getCurrentUser, guardMasterOrOwner } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { readGlofoxAutomationStatus } from '@/lib/automations/glofox-status'
import { zoneOfLocation } from '@/lib/location-time'
import { PageHeader } from '@/components/ui'
import ShellyDevicesClient from '@/components/automations/ShellyDevicesClient'

export const dynamic = 'force-dynamic'

export default async function ShellyPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'device_control')) redirect('/automations')

  const location = user.activeLocation
  if (!location?.id) redirect('/automations')

  // PROFILESPREAD.1 — read by id; a failed read is unknown, never "not connected".
  const glofox = await readGlofoxAutomationStatus(createServerClient(), location.id)

  return (
    <div className="max-w-7xl px-4 pb-8 md:px-8">
      <PageHeader
        title={`Lighting control · ${location.name || 'your studio'}`}
        context="Shelly plugs and relays — power schedules, live switching and energy use."
      />
      {glofox.known === false && (
        <p role="alert" className="mb-6 rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">
          Couldn&apos;t check whether Glofox is connected, so class-linked schedules are unavailable until you reload.
        </p>
      )}
      <ShellyDevicesClient
        locationName={location.name || ''}
        // TZ.10 — the active location's zone, canonicalised (an invalid value
        // falls back to the platform zone with one logged warning).
        locationTz={zoneOfLocation(location)}
        glofoxConnected={glofox.connected === true}
        // Unknown (a failed read): class mode stays off either way, but the
        // editor says the check failed instead of "Connect Glofox".
        glofoxUnknown={glofox.known === false}
        // guardMasterOrOwner returns a 403 response or null; null is "allowed".
        canManageConnection={guardMasterOrOwner(user, location.id) === null}
      />
    </div>
  )
}
