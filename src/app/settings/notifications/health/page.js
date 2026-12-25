// NOTIF.4 — push delivery health dashboard.
//
// Surfaces the gap audit caught: most staff at most locations have
// no device_tokens registered, so even when the cron fires the
// pushes land nowhere. Per-staff row shows a traffic-light status:
//
//   🟢 ≥1 PUSH TOKEN AND last_seen within 14 days
//   🟡 ≥1 push token BUT last seen >14 days ago (app installed,
//       phone not opened recently — token may be silently stale)
//   🟡 "Visible, no push" — the device REPORTS (platform, version,
//       geofence permission) but holds NO push token, so nothing can
//       reach it. Every Android device is here until FCM credentials
//       exist (mobile/docs/android-fcm-setup.md), plus anyone who
//       declined the iOS notification prompt.
//   🔴 0 devices (app not installed, or the user is fully web-only)
//
// ANDROID-VIS.1b — that fourth state is not cosmetic. Since mig 565 a
// device row no longer implies a push token, and this page called such a
// device 🟢 Healthy and offered a live "Send test push" beside it: a
// confident lie on the one surface whose whole job is answering "would a
// push reach this phone". The verdict now lives in @/lib/staff-devices
// (pure + tested) and carries `canPush`, which is the ONLY thing that
// gates the test-push button.
//
// "Send test push" button per ≥1-token user posts to
// /api/admin/push/test, which fires a CATEGORYLESS push via the shared
// push.js — respects each user's push_notifications master switch and
// the OS device permission, and skips per-category notify_* gating by
// not having a category at all. It used to send category='test' on the
// belief that an unregistered key "fails open"; it fails CLOSED
// (resolvePermission's last tier is `defaults[role][key] === true`), so
// the button silently suppressed itself for every non-master — see
// PUSH-TEST.1 and the route's header. Same delivery path as real
// notifications, so it's still a true end-to-end test.
//
// Auth (C18 ORGROLE.1, Richard 1 Oct 2026): an organisation admin of the
// active org (master or an org_admin grant), the rule of GET /api/staff-devices
// and the nudge this page drives. It used to be `settings` at the active studio.
//
// TENANTSCOPE.1 — the fleet is the ACTIVE organisation's studios and staff
// (loadFleetScope; a master keeps the estate). The target version still
// comes from every active person's devices: one app binary for the estate,
// and only the version string is rendered.
//
// STAFF-DEV.4 — this page is also the fleet view for app versions and
// geofence permission (it already loads every device_tokens row, so a
// second page would only be able to disagree with it). Version verdicts
// come from @/lib/staff-devices, shared with /api/staff-devices and the
// staff list; the clock is injected here so the lib stays pure.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { isActiveOrgAdmin } from '@/lib/org-admin'
import { redirect } from 'next/navigation'
import { Mail } from 'lucide-react'
import { PageHeader, Stat, Tag, buttonClasses } from '@/components/ui'
import BackLink from '@/components/BackLink'
import NoteStrip from '@/components/NoteStrip'
import { PAGE } from '@/components/settings/SettingsPage'
import LocationPermissionTag from '@/components/settings/LocationPermissionTag'
import TestPushButton from '@/components/settings/TestPushButton'
import NudgeUpdateButton from '@/components/settings/NudgeUpdateButton'
import { deriveTargetVersion, deviceVerdict, currentDevice, pushHealthStatus, PUSH_HEALTHY_DAYS } from '@/lib/staff-devices'
import { loadFleetScope, inFleetScope } from '@/lib/staff-fleet-scope'
import { logError, logWarn } from '@/lib/log'

export const dynamic = 'force-dynamic'

function fmtRelative(iso) {
  if (!iso) return 'never'
  const ms = Date.now() - new Date(iso).getTime()
  const m = Math.floor(ms / 60000)
  if (m < 1)   return 'just now'
  if (m < 60)  return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24)  return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 30)  return `${d}d ago`
  const mo = Math.floor(d / 30)
  return `${mo}mo ago`
}

export default async function PushHealthPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!isActiveOrgAdmin(user)) redirect('/')

  const db = createServerClient()

  // A failed scope read throws to the error page: it is never "no staff".
  const scope = await loadFleetScope(db, user)
  // A non-master with no active organisation has no fleet to show.
  if (!scope.all && scope.locationIds.length === 0) redirect('/')

  let locationsQuery = db.from('locations').select('id, name, active').eq('active', true).eq('is_host_anchor', false)
  let linksQuery = db.from('profile_locations').select('profile_id, location_id')
  if (!scope.all) {
    locationsQuery = locationsQuery.in('id', scope.locationIds)
    linksQuery = linksQuery.in('location_id', scope.locationIds)
  }

  // One round-trip per resource. Compose in JS — datasets are small
  // (~30 staff, ~few hundred device tokens at most).
  const [profilesRes, locationsRes, tokensRes, sendsRes, plRes] = await Promise.all([
    db.from('profiles').select('id, full_name, email, role, active').eq('active', true),
    locationsQuery.order('name'),
    // ANDROID-VIS.1b — expo_push_token is SELECTED (never rendered) purely
    // so pushHealthStatus can tell "reports but unreachable" from "healthy".
    // REPSET-PUB.1A — native_build is SELECTED so the Build column can show
    // which BINARY each device is running (mig 567). Display only for now:
    // the old-vs-new classification (classifyBinary) needs the old app's
    // final build number, which is not known until Phase 2.
    db.from('device_tokens').select('id, user_id, platform, device_name, app_version, created_at, last_seen_at, geofence_permission, geofence_permission_at, expo_push_token, native_build'),
    db.from('push_reminder_sends')
      .select('recipient_id, sent_at')
      .gte('sent_at', new Date(Date.now() - 30 * 86400 * 1000).toISOString()),
    linksQuery,
  ])

  // HUBREAD.1 — these four reads ARE the page. A failure in any of them used
  // to render "0 staff", everyone "No app installed" under a Nudge, or
  // everyone under "No active studio". Say we could not load it instead.
  const spineFailed = [
    ['profiles', profilesRes], ['locations', locationsRes],
    ['device_tokens', tokensRes], ['profile_locations', plRes],
  ].filter(([, res]) => res.error)
  if (spineFailed.length) {
    logError('push-health', 'fleet page read failed', {
      tables: spineFailed.map(([t]) => t),
      error: spineFailed[0][1].error,
    })
    return <FleetUnavailable />
  }
  // The 30-day push count is one column: a failed read blanks it, never 0.
  const sendsKnown = !sendsRes.error
  if (!sendsKnown) logWarn('push-health', 'push_reminder_sends read failed — Pushes 30d unknown', { error: sendsRes.error })

  // The whole active fleet feeds the target version (below); only the
  // people in scope are listed, counted or offered a button.
  const fleetProfiles = profilesRes.data || []
  const profiles = fleetProfiles.filter((p) => inFleetScope(scope, p.id))
  const locations = locationsRes.data || []
  const tokens = tokensRes.data || []
  const sends = sendsRes.data || []
  const profileLocations = plRes.data || []

  // Pre-bucket
  const tokensByUser = new Map()
  for (const t of tokens) {
    if (!tokensByUser.has(t.user_id)) tokensByUser.set(t.user_id, [])
    tokensByUser.get(t.user_id).push(t)
  }
  const sendsByUser = new Map()
  for (const s of sends) {
    sendsByUser.set(s.recipient_id, (sendsByUser.get(s.recipient_id) || 0) + 1)
  }
  const profileLocByUser = new Map()
  for (const pl of profileLocations) {
    if (!profileLocByUser.has(pl.profile_id)) profileLocByUser.set(pl.profile_id, new Set())
    profileLocByUser.get(pl.profile_id).add(pl.location_id)
  }

  // Version verdicts (STAFF-DEV). One clock for the whole render, and
  // the target is derived from ACTIVE staff's devices only — a leaver's
  // newer phone must not mark everyone still here as outdated.
  const now = Date.now()
  const activeIds = new Set(fleetProfiles.map(p => p.id))
  const targetVersion = deriveTargetVersion(tokens.filter(t => activeIds.has(t.user_id)), now)

  const toRow = (p) => {
    const ownTokens = tokensByUser.get(p.id) || []
    return {
      ...p,
      tokens: ownTokens,
      pushesLast30d: sendsKnown ? (sendsByUser.get(p.id) || 0) : null,
      verdict: deviceVerdict(ownTokens, targetVersion, now),
      // Permission reads off the CURRENT device only — an old iPad
      // that once granted "always" says nothing about today's phone.
      permission: currentDevice(ownTokens)?.geofence_permission ?? null,
      // REPSET-PUB.1A — same rule for the binary's build number: the
      // question is which app THIS person is using today.
      nativeBuild: currentDevice(ownTokens)?.native_build ?? null,
    }
  }
  const byName = (a, b) => (a.full_name || '').localeCompare(b.full_name || '')

  // Group profiles by location for display. A profile can be at
  // multiple locations — show them under each (rare; only ~3 staff
  // hit this today).
  const groups = locations.map(loc => ({
    location: loc,
    profiles: profiles.filter(p => profileLocByUser.get(p.id)?.has(loc.id)).map(toRow).sort(byName),
  }))

  // TENANTSCOPE.1 — everyone counted in "Total staff" is listed somewhere.
  // An org admin (profile_organizations, no studio membership) is in the
  // fleet — GET /api/staff-devices lists them and the nudge reaches them —
  // but sits under no studio above, and so does anyone whose only
  // membership is an inactive or host-anchor location. They get their own
  // group rather than being counted and never shown.
  const listed = new Set(groups.flatMap(g => g.profiles.map(p => p.id)))
  const unlisted = profiles.filter(p => !listed.has(p.id))
  if (unlisted.length > 0) {
    groups.push({
      location: { id: 'no-active-studio', name: 'No active studio' },
      profiles: unlisted.map(toRow).sort(byName),
    })
  }

  // Rollup counts for the header
  const totals = {
    profiles: profiles.length,
    healthy: 0, stale: 0, no_app: 0, no_push: 0,
    on_latest: 0,
    total_tokens: tokens.filter(t => profiles.some(p => p.id === t.user_id)).length,
  }
  for (const p of profiles) {
    const s = pushHealthStatus(tokensByUser.get(p.id) || [], now)
    if (s.kind === 'green') totals.healthy++
    else if (s.kind === 'amber') totals.stale++
    else if (s.kind === 'nopush') totals.no_push++
    else totals.no_app++
    if (deviceVerdict(tokensByUser.get(p.id) || [], targetVersion, now).kind === 'current') {
      totals.on_latest++
    }
  }

  return (
    <div className={`${PAGE} max-w-7xl`}>
      <Top />
      <p className={`mb-5 max-w-prose ${HINT}`}>
        A push only reaches a phone if the person has the app installed, allowed push notifications, and opened it recently enough that their token is still valid.
      </p>

      {/* Rollup */}
      <div className="mb-6 grid grid-cols-2 gap-x-6 gap-y-5 border-y border-un1t-border py-5 sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Total staff" value={totals.profiles} />
        <Stat label="Healthy" value={totals.healthy} />
        <Stat label="Stale" value={totals.stale} />
        <Stat label="Visible, no push" value={totals.no_push} hint="reports, but cannot be reached" />
        <Stat label="No app installed" value={totals.no_app} danger={totals.no_app > 0} />
        <Stat label="On latest" value={`${totals.on_latest}/${totals.profiles}`} hint={targetVersion ? `v${targetVersion}` : 'no version reported'} />
      </div>

      {!sendsKnown && (
        <NoteStrip tone="apricot" className="mb-5">
          Push counts for the last 30 days could not be loaded just now, so that column shows a dash. Reload the page to try again.
        </NoteStrip>
      )}

      {totals.no_app > 0 && (
        <p className={`mb-6 ${WARN_BOX}`}>
          <strong className="font-semibold">{totals.no_app}</strong> of {totals.profiles} active staff have no device registered.
          They won&apos;t receive any push notifications until they install the mobile app and allow notifications when it first opens.
        </p>
      )}

      {groups.map(({ location, profiles }) => (
        <section key={location.id} aria-label={location.name} className="mb-8">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-un1t-border pb-2">
            <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">
              {location.name} <span className="ml-1 text-sm font-normal text-un1t-subtle">{profiles.length} staff</span>
            </h2>
            {/* STAFF-DEV.8 — recipients here are a PREVIEW. The route
                recomputes who is outdated server-side and intersects,
                so this list can never nominate an up-to-date staffer. */}
            <NudgeUpdateButton
              recipients={profiles
                .filter(p => p.verdict.kind === 'outdated')
                .map(p => ({ id: p.id, name: p.full_name, version: p.verdict.version }))}
            />
          </div>
          {profiles.length === 0 ? (
            <p className={`py-3 ${HINT}`}>No active staff at this location.</p>
          ) : (
            // One table; on a phone and beside a narrow menu each person is a
            // block of labelled lines instead of a row.
            <div className="lg:overflow-x-auto">
            <table className="w-full text-sm max-lg:block">
              <thead className="max-lg:sr-only">
                <tr className="border-b border-un1t-border text-left text-un1t-subtle">
                  <th scope="col" className={HEAD}>Name</th>
                  <th scope="col" className={HEAD}>Status</th>
                  <th scope="col" className={HEAD}>Devices</th>
                  <th scope="col" className={HEAD}>App version</th>
                  {/* REPSET-PUB.1A — the BINARY's build number, which the JS
                      version cannot tell you: an OTA changes App version on
                      every phone and leaves this untouched. */}
                  <th scope="col" className={HEAD}>Build</th>
                  <th scope="col" className={HEAD}>Location permission</th>
                  <th scope="col" className={HEAD}>Last seen</th>
                  <th scope="col" className={HEAD}>Pushes 30d</th>
                  <th scope="col" className={HEAD}><span className="sr-only">Reach them</span></th>
                </tr>
              </thead>
              <tbody className="max-lg:block">
                {profiles.map(p => {
                  const s = pushHealthStatus(p.tokens, now)
                  const newestSeen = p.tokens.reduce((max, t) =>
                    !max || (t.last_seen_at && t.last_seen_at > max) ? t.last_seen_at : max, null)
                  return (
                    <tr key={p.id} className="border-b border-un1t-border max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-4 max-lg:gap-y-2 max-lg:py-4">
                      <td className="py-3 pr-3 max-lg:col-span-2 max-lg:py-0">
                        <div className="font-medium text-un1t-text">{p.full_name}</div>
                        <div className="text-un1t-subtle max-lg:break-all">{p.email}</div>
                        <div className="text-un1t-subtle first-letter:uppercase">{p.role.replace('_', ' ')}</div>
                      </td>
                      <Cell label="Status"><Tag tone={STATUS_TONES[s.kind] || 'neutral'}>{s.label}</Tag></Cell>
                      <Cell label="Devices">
                        {p.tokens.length === 0 ? <None /> : `${p.tokens.length}\u00a0(${[...new Set(p.tokens.map(t => t.platform))].join(', ')})`}
                      </Cell>
                      <Cell label="App version"><VersionCell verdict={p.verdict} /></Cell>
                      <Cell label="Build"><BuildCell value={p.nativeBuild} /></Cell>
                      <Cell label="Location permission"><LocationPermissionTag value={p.permission} /></Cell>
                      <Cell label="Last seen">{fmtRelative(newestSeen)}</Cell>
                      <Cell label="Pushes 30d">{p.pushesLast30d ?? <None />}</Cell>
                      <td className="whitespace-nowrap py-3 text-right max-lg:col-span-2 max-lg:py-0 max-lg:text-left">
                        {/* ANDROID-VIS.1b — gated on canPush, NOT on having
                            a device row: a token-less device has a row and
                            no way to receive anything. */}
                        {s.canPush ? (
                          <TestPushButton recipientId={p.id} recipientName={p.full_name} />
                        ) : (
                          <a
                            href={`mailto:${p.email}?subject=${encodeURIComponent('Install the Repset mobile app')}&body=${encodeURIComponent('Hi ' + (p.full_name?.split(' ')[0] || '') + ',\n\nPlease install the Repset mobile app from TestFlight and grant push notification permission so you can receive task and booking reminders.\n\nThanks')}`}
                            className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'max-md:min-h-[44px]' })}
                          >
                            <Mail size={14} aria-hidden="true" /> Nudge
                          </a>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            </div>
          )}
        </section>
      ))}

      <dl className={`max-w-prose space-y-2 ${HINT}`}>
        <div>
          <dt className="inline font-medium text-un1t-text">Stale: </dt>
          <dd className="inline">the device hasn&apos;t opened the app in {PUSH_HEALTHY_DAYS}+ days. A push may still arrive; a test push tells you for sure.</dd>
        </div>
        <div>
          <dt className="inline font-medium text-un1t-text">Visible, no push: </dt>
          <dd className="inline">
            the device reports its version and permissions but holds no push token, so nothing can reach it. That is Android until FCM credentials are set up
            (mobile/docs/android-fcm-setup.md), or someone who said no to notifications on an iPhone. There is no test push to send.
          </dd>
        </div>
      </dl>
      <p className={`mt-2 ${HINT}`}>A token that comes back as no longer registered is removed by itself.</p>
    </div>
  )
}

// Kept here, not imported from the staff form: a server page cannot read a plain
// value out of a client file.
const HINT = 'text-sm text-un1t-subtle'
const WARN_BOX = 'rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink'
const HEAD = 'py-2 pr-3 font-medium'
const STATUS_TONES = { green: 'mint', amber: 'apricot', nopush: 'apricot', red: 'rose' }

function Top() {
  return (
    <>
      <BackLink href="/settings/notifications">Notifications</BackLink>
      <PageHeader title="Push delivery health" context="Whether a push would reach each person’s phone." />
    </>
  )
}

function FleetUnavailable() {
  return (
    <div className={`${PAGE} max-w-7xl`}>
      <Top />
      <NoteStrip>
        Could not load the staff fleet just now. Nothing is shown rather than a wrong count. Reload the page to try again.
      </NoteStrip>
    </div>
  )
}

/** One fact about a person; its name is written beside it where there are no column heads. */
function Cell({ label, children }) {
  return (
    <td className="py-3 pr-3 align-top text-un1t-subtle max-lg:p-0">
      <span className="block text-xs lg:hidden" aria-hidden="true">{label}</span>
      {children}
    </td>
  )
}

function None() {
  return <span className="text-un1t-subtle">—</span>
}

// Current device's version + an Outdated tag. Never shows a version the
// person isn't actually running: the verdict keys off their newest
// device, not the best build they happen to own.
function VersionCell({ verdict }) {
  if (verdict.kind === 'no_device') return <None />
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span className="text-un1t-text">{verdict.version || '—'}</span>
      {verdict.kind === 'outdated' && <Tag tone="apricot">Outdated</Tag>}
    </span>
  )
}

// REPSET-PUB.1A — the CURRENT device's binary build number (mig 567). A
// null renders "—" and means "never reported": every row written before
// this shipped, plus any device whose host cannot read its own Info.plist
// (a simulator). It is NOT build zero, and nothing here infers a binary
// from it — classifyBinary needs the old app's final build number, which
// arrives at Phase 2.
function BuildCell({ value }) {
  if (!value) return <None />
  return <span className="text-un1t-text">{value}</span>
}
