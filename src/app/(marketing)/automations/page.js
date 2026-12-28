// src/app/automations/page.js — Automations home (curated toggles + custom flows).
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Music2, Plug } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { loadRunsNeedingAttention, STOPPED_DAYS } from '@/lib/sequences/runs-needing-attention'
import { logError } from '@/lib/log'
import { zoneOfLocation } from '@/lib/location-time'
import { canCloneSequenceAt } from '@/lib/sequence-access'
import { followupOwnedSequenceIds } from '@/lib/followup-owned-sequences'
import { AUTOMATIONS } from '@/lib/automations/registry'
import { readGlofoxAutomationStatus } from '@/lib/automations/glofox-status'
import { membershipSettingsHref, canManageMembershipSource } from '@/lib/membership/state-for-page'
import { PageHeader } from '@/components/ui'
import LoadProblem from '@/components/LoadProblem'
import NoteStrip from '@/components/NoteStrip'
import MembershipSourceGate from '@/components/MembershipSourceGate'
import AutomationsView from '@/components/automations/AutomationsView'
import AutomationsFlowList from '@/components/automations/AutomationsFlowList'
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

// SEQCOUNTERS.1 — what AutomationsFlowList reads, plus (first read only) the
// enrolment count embedded from sequence_enrollments. Module consts so
// check:select-columns resolves both.
const FLOW_COLUMNS = 'id, name, status, trigger_type, created_at, sequence_steps(id)'
const FLOW_COLUMNS_COUNTED = `${FLOW_COLUMNS}, sequence_enrollments(count)`

export default async function AutomationsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const canCurated = hasPermission(user, 'automations')
  const canFlows = hasPermission(user, 'email') || hasPermission(user, 'whatsapp')
  const canDevices = hasPermission(user, 'device_control')
  if (!canCurated && !canFlows && !canDevices) redirect('/dashboard')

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

  // Custom flows (only when the user has email/whatsapp).
  // SEQCOUNTERS.1 — named columns (AutomationsFlowList reads id, name,
  // status, trigger_type, sequence_steps, enrolled_count), and the enrolled
  // number is COUNTED from sequence_enrollments in the same read: the
  // email_sequences.total_* counters were never maintained (mig 663).
  // The count must not cost the list: if the read with the embed fails, the
  // list is read again without it and renders with no chips. Only if that
  // fails too is it a notice, never "No automations yet".
  let sequences = []
  let flowsLoadFailed = false
  if (canFlows) {
    const flowsLocationId = location?.id || NO_LOCATION
    const scoped = (query) => query
      .eq('location_id', flowsLocationId)
      .order('created_at', { ascending: false })
    // PIPEBUILD.5g — sequences a pipeline board's follow-up owns are managed in
    // Settings → Pipelines, so they are not listed here. A failed ownership read
    // must not blank the page: show the list unfiltered (the routes are the lock
    // and fail closed).
    const owned = await followupOwnedSequenceIds(db, flowsLocationId)
    if (!owned.ok) {
      logError('automations', 'follow-up ownership read failed; the flow list is not filtered', { err: owned.error, locationId: flowsLocationId })
    }
    const hideOwned = (rows) => (owned.ok ? rows.filter((r) => !owned.ids.has(r.id)) : rows)
    const counted = await scoped(db.from('email_sequences').select(FLOW_COLUMNS_COUNTED))
    if (!counted.error) {
      sequences = hideOwned(counted.data || []).map(({ sequence_enrollments: enrolments, ...row }) => ({
        ...row,
        enrolled_count: Number(enrolments?.[0]?.count ?? 0),
      }))
    } else {
      logError('automations', 'enrolment count read failed; the flow list renders without counts', { code: counted.error.code || null, locationId: flowsLocationId })
      const plain = await scoped(db.from('email_sequences').select(FLOW_COLUMNS))
      if (!plain.error) {
        sequences = hideOwned(plain.data || []).map((row) => ({ ...row, enrolled_count: null }))
      } else {
        logError('automations', 'sequences read failed; the flow list shows a notice', { code: plain.error.code || null, locationId: flowsLocationId })
        flowsLoadFailed = true
      }
    }
  }

  // STUCKRUNS.1 — runs that need a person to look; read only.
  // A failure here must never blank the page: no card, and the list renders.
  const attention = canFlows && !flowsLoadFailed
    ? await loadRunsNeedingAttention(db, sequences).catch(() => ({ ok: false, rows: [] }))
    : { ok: true, rows: [] }

  // C123 GATES-4 (b) — the list is the ACTIVE studio's sequences, so the
  // clone route's rule is asked there.
  const canClone = canFlows && canCloneSequenceAt(user, location?.id || null)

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
            <DeviceLink href="/automations/shelly" icon={Plug} title="Smart plugs">
              Shelly plugs and relays: power schedules, live switching, energy use.
            </DeviceLink>
          </ul>
        </section>
      )}
      {canFlows && attention.ok === false && (
        <NoteStrip tone="apricot">Couldn&apos;t check for runs that are overdue or stopped. Reload to try again.</NoteStrip>
      )}
      {canFlows && attention.rows.length > 0 && (
        <section aria-labelledby="runs-to-look-at" className="rounded-xl bg-tone-apricot p-4 text-tone-apricot-ink green:rounded-[16px] sm:p-5">
          <h2 id="runs-to-look-at" className="text-base font-semibold">Runs that need a look</h2>
          <p className="mt-1 max-w-prose text-sm">
            People whose next step is overdue by more than two hours, or whose run stopped on an error in the
            last {STOPPED_DAYS} days. Open an automation and look under Performance to see who.
          </p>
          <ul className="mt-2 divide-y divide-tone-apricot-ink/20">
            {attention.rows.map((r) => (
              <li key={r.sequence_id} className="flex flex-wrap items-center gap-x-4 gap-y-0.5 py-1.5 text-sm">
                <Link href={`/automations/${r.sequence_id}`} className="inline-flex min-h-[44px] min-w-0 items-center break-words font-semibold underline underline-offset-4 md:min-h-[28px]">{r.name}</Link>
                {r.overdue > 0 && <span>{r.overdue} overdue</span>}
                {r.stopped > 0 && <span className="font-semibold text-tone-rose-ink">{r.stopped} stopped on an error</span>}
                {r.sample_error && <span className="min-w-0 break-words">Latest: {r.sample_error}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {canFlows && (
        <AutomationsFlowList sequences={sequences} loadFailed={flowsLoadFailed} canClone={canClone} />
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
