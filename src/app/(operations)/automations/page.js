// /automations — the studio's own automations: the curated toggle cards
// (climate, screens, event hold, renewal price, lead provisioning) and the
// studio devices. OPSAUTO.1 moved it from the Marketing hub to Operations; the
// email and WhatsApp flows that used to share this page are at /sequences.
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Music2, Plug } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { logError } from '@/lib/log'
import { zoneOfLocation } from '@/lib/location-time'
import { AUTOMATIONS } from '@/lib/automations/registry'
import { readGlofoxAutomationStatus } from '@/lib/automations/glofox-status'
import { membershipSettingsHref, canManageMembershipSource } from '@/lib/membership/state-for-page'
import { PageHeader } from '@/components/ui'
import LoadProblem from '@/components/LoadProblem'
import MembershipSourceGate from '@/components/MembershipSourceGate'
import AutomationsView from '@/components/automations/AutomationsView'
import ClassClimateCard from '@/components/automations/ClassClimateCard'
import BathroomClimateCard from '@/components/automations/BathroomClimateCard'
import ScreenModeCard from '@/components/automations/ScreenModeCard'
import EventHoldCard from '@/components/automations/EventHoldCard'
import RenewalPriceCard from '@/components/automations/RenewalPriceCard'
import { EVENT_HOLD_KEY } from '@/lib/event-hold'
import { RENEWAL_PRICE_KEY } from '@/lib/renewal-price-rules'
import { loadRenewalPriceCard } from '@/lib/renewal-price-card'
import { hasRoleAtLocation } from '@/lib/role-at-location'
import { ADMIN_ROLES } from '@/lib/schemas'

export const dynamic = 'force-dynamic'

const NO_LOCATION = '00000000-0000-0000-0000-000000000000'

export default async function AutomationsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const canCurated = hasPermission(user, 'automations')
  const canDevices = hasPermission(user, 'device_control')
  if (!canCurated && !canDevices) {
    // OPSAUTO.1 — an old link or bookmark to the flows, which lived here.
    redirect(hasPermission(user, 'email') || hasPermission(user, 'whatsapp') ? '/sequences' : '/dashboard')
  }

  const location = user.activeLocation
  const db = createServerClient()

  // Curated toggle cards (only when the user has the automations perm).
  // class_climate, bathroom_climate + screen_mode are rendered by their own
  // cards (they need config), so they're filtered out of the generic toggle list.
  let cards = []
  let climate = null
  let bathroom = null
  let climateDevices = []
  // A read that failed is said, never drawn as "off" or "none here": saving a
  // card drawn from settings we could not read would replace the real ones.
  let settingsUnread = false
  let devicesUnread = false
  let glofox = null
  // SCREENMODE.12 — the class-screens card sits OUTSIDE the membership-source
  // gate (Hatch's source, un1t.online, declares no schedule capability, so
  // every gated card is hidden there), so it gates itself on what is read here.
  let screens = []
  let hasTimetable = false
  let screenMode = null
  // SHELLYEVENTS.3 — the studio's event hold setting (its own card, outside the gate).
  let eventHoldConfig = null
  // RENEWPRICE.1 — null at a studio that is not on un1t.online (no card).
  let renewal = null
  let renewalEnabled = false
  if (canCurated) {
    // PROFILESPREAD.1 — Glofox presence read by id (the user object no
    // longer carries settings). Booleans only reach the client; a failed
    // read is `known: false` and the page says so. The reader never throws
    // (it logs and answers unknown), so running it alongside the
    // location_automations read changes neither read's failure handling.
    let rows
    let rowsError
    ;[glofox, { data: rows, error: rowsError }] = await Promise.all([
      readGlofoxAutomationStatus(db, location?.id || null),
      db
        .from('location_automations')
        .select('automation_key, enabled, config')
        .eq('location_id', location?.id || NO_LOCATION),
    ])
    if (rowsError) {
      logError('automations', 'automation settings read failed; the cards are not shown', { code: rowsError.code || null, locationId: location?.id || NO_LOCATION })
      settingsUnread = true
    }
    const byKey = Object.fromEntries((rows || []).map((r) => [r.automation_key, r]))

    cards = AUTOMATIONS
      .filter((a) => a.key !== 'class_climate' && a.key !== 'bathroom_climate' && a.key !== 'screen_mode' && a.key !== EVENT_HOLD_KEY && a.key !== RENEWAL_PRICE_KEY)
      .map((a) => ({
        key: a.key, label: a.label, description: a.description,
        supportsBackfill: a.supportsBackfill, reviewBase: a.reviewBase,
        enabled: Boolean(byKey[a.key]?.enabled),
        status: glofox.statuses[a.key],
      }))

    const { data: devices, error: devicesError } = await db
      .from('ac_devices')
      .select('id, label, provider, enabled')
      .eq('location_id', location?.id || NO_LOCATION)
      .order('label', { ascending: true })
    if (devicesError) {
      logError('automations', 'AC units read failed', { code: devicesError.code || null, locationId: location?.id || NO_LOCATION })
      devicesUnread = true
    }
    climateDevices = devices || []
    const row = byKey['class_climate']
    climate = { enabled: Boolean(row?.enabled), config: row?.config || {} }
    eventHoldConfig = byKey[EVENT_HOLD_KEY]?.config || null
    const bathroomRow = byKey['bathroom_climate']
    bathroom = { enabled: Boolean(bathroomRow?.enabled), config: bathroomRow?.config || {} }

    const screenLocationId = location?.id || NO_LOCATION
    const [screensRes, timetableRes] = await Promise.all([
      db
        .from('fleet_devices')
        .select('device_name, label')
        .eq('location_id', screenLocationId)
        .eq('role', 'screen')
        .order('device_name'),
      db
        .from('class_occurrences')
        .select('id')
        .eq('location_id', screenLocationId)
        .is('cancelled_at', null)
        .gte('starts_at', new Date().toISOString())
        .limit(1),
    ])
    if (screensRes.error) {
      // No card rather than a card that offers screens we could not list.
      logError('automations', 'screens read failed; the class screens card is not shown', { code: screensRes.error.code || null, locationId: screenLocationId })
    } else {
      screens = screensRes.data || []
    }
    if (timetableRes.error) {
      // Treated as "no timetable": the card then cannot be enabled, which is
      // the safe side of an unreadable answer.
      logError('automations', 'timetable read failed; treated as no timetable', { code: timetableRes.error.code || null, locationId: screenLocationId })
    } else {
      hasTimetable = (timetableRes.data || []).length > 0
    }
    const screenRow = byKey['screen_mode']
    screenMode = { enabled: Boolean(screenRow?.enabled), config: screenRow?.config || {} }

    if (location?.id && !settingsUnread) {
      const setting = byKey[RENEWAL_PRICE_KEY] || null
      renewalEnabled = Boolean(setting?.enabled)
      renewal = await loadRenewalPriceCard(db, {
        locationId: location.id, zone: zoneOfLocation(location), setting, canSeeNames: hasPermission(user, 'contacts'),
      })
    }
  }

  return (
    <div className="max-w-7xl space-y-10 px-4 pb-8 md:px-8">
      <PageHeader title="Automations" context={`Things that run by themselves for ${location?.name || 'your studio'}`} />
      {/* W1.M3a — every curated card needs the membership source (Glofox
          accounts for lead provisioning, its class schedule for the climate
          cards), so the cards render only behind the gate: a studio with no
          source sees "No membership source connected" instead of three
          disabled toggles; a failed state read sees the gate's retry copy.
          Inside the gate, a failed SETTINGS read (trial config) keeps the
          PROFILESPREAD.1 notice and the unknown cards. */}
      {settingsUnread && (
        <LoadProblem
          title="The quick automations couldn't be loaded"
          description="They keep running as they were set. Nothing has been changed."
        />
      )}
      {canCurated && !settingsUnread && (
        <MembershipSourceGate
          state={glofox?.membership}
          capability="schedule"
          settingsHref={membershipSettingsHref(location?.id || null)}
          canManage={canManageMembershipSource(user, location?.id || null)}
          padding="md"
          className="rounded-xl border border-un1t-border bg-un1t-bg green:rounded-[16px]"
        >
          {glofox?.known === false && (
            <p role="alert" className="mb-4 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
              Couldn&apos;t check whether Glofox is connected at this location. The automation cards below can&apos;t be changed until it can. Reload to try again.
            </p>
          )}
          <div className="space-y-4">
            <AutomationsView locationId={location?.id || null} locationName={location?.name || ''} cards={cards} />
            <ClassClimateCard
              locationId={location?.id || null}
              timezone={zoneOfLocation(location)}
              glofoxConnected={glofox?.connected === true}
              glofoxUnknown={glofox?.known === false}
              devices={climateDevices}
              devicesUnread={devicesUnread}
              initialEnabled={climate?.enabled}
              initialConfig={climate?.config}
            />
            <BathroomClimateCard
              locationId={location?.id || null}
              timezone={zoneOfLocation(location)}
              glofoxConnected={glofox?.connected === true}
              glofoxUnknown={glofox?.known === false}
              devices={climateDevices}
              devicesUnread={devicesUnread}
              initialEnabled={bathroom?.enabled}
              initialConfig={bathroom?.config}
            />
          </div>
        </MembershipSourceGate>
      )}
      {/* RENEWPRICE.1 — outside the gate: un1t.online declares no schedule. */}
      {renewal?.unread && (
        <LoadProblem title="Change price after first payment couldn't be loaded" description="It keeps running as it was set. Nothing has been changed." />
      )}
      {renewal && !renewal.unread && (
        <RenewalPriceCard
          key={location.id}
          locationId={location.id}
          canEdit={hasRoleAtLocation(user, location.id, ADMIN_ROLES)}
          writesOn={renewal.writesOn}
          initialEnabled={renewalEnabled}
          initialBuyersTold={renewal.buyersTold}
          initialRules={renewal.rules}
          memberships={renewal.memberships}
          recent={renewal.recent}
          recentUnread={renewal.recentUnread}
        />
      )}
      {/* SHELLYEVENTS.3 — outside the gate on purpose: events count at every
          studio, whatever its membership source (Hatch's declares no schedule). */}
      {canCurated && !settingsUnread && location?.id && (
        <div className="space-y-4">
          <EventHoldCard locationId={location.id} locationName={location.name || ''} initialConfig={eventHoldConfig} />
        </div>
      )}
      {/* SCREENMODE.12 — outside the gate on purpose; see the reads above. */}
      {canCurated && !settingsUnread && screens.length > 0 && (
        <div className="space-y-4">
          <ScreenModeCard
            locationId={location?.id || null}
            timezone={zoneOfLocation(location)}
            screens={screens}
            hasTimetable={hasTimetable}
            initialEnabled={screenMode?.enabled}
            initialConfig={screenMode?.config}
          />
        </div>
      )}
      {canDevices && (
        <section aria-labelledby="studio-devices">
          <h2 id="studio-devices" className="mb-2 text-lg font-bold text-un1t-text">Studio devices</h2>
          {/* SHELLY-UI.6 — same `device_control` gate on both: the two surfaces
              are the same permission, one page each. */}
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            <DeviceLink href="/automations/sonos" icon={Music2} title="Studio music">
              Scheduled Sonos playback: when the music starts, what plays, and how loud.
            </DeviceLink>
            <DeviceLink href="/automations/shelly" icon={Plug} title="Lighting control">
              Shelly plugs and relays: power schedules, live switching, energy use.
            </DeviceLink>
          </ul>
        </section>
      )}
    </div>
  )
}

function DeviceLink({ href, icon: Icon, title, children }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 py-3 hover:bg-un1t-control md:px-2">
        <Icon size={20} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-un1t-text">{title}</span>
          <span className="block text-sm text-un1t-subtle">{children}</span>
        </span>
        <ChevronRight size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      </Link>
    </li>
  )
}
