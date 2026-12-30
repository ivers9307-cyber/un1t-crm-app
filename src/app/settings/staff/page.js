// /settings/staff — team-members index page with search.
//
// SETTINGS.4 split this out of the inline table on /settings so the
// settings page stops being dominated by a 50-row roster table.
// Search + filters happen client-side via StaffSearchableList.
// Server fetches the full list (today small enough that pagination
// isn't worth the complexity).

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { canEditStaffMember } from '@/lib/staff-access'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import LoadProblem from '@/components/LoadProblem'
import NoteStrip from '@/components/NoteStrip'
import SettingsPage from '@/components/settings/SettingsPage'
import { Tabs, buttonClasses } from '@/components/ui'
import StaffNeedsYou from '@/components/settings/StaffNeedsYou'
import StaffSearchableList from '@/components/settings/StaffSearchableList'
import ArchivedStaffList from '@/components/settings/ArchivedStaffList'
import { archiveStudioIds, canArchiveStaffAt, listArchivedStaff } from '@/lib/staff-archive'
import { loadStaffNeeds } from '@/lib/staff-start-leave'
import { loadAskable, loadStaffSetups, setupsWaitingOnYou } from '@/lib/staff-setup'
import { loadStaffOverview } from '@/lib/staff-overview'
import StaffSetupList from '@/components/settings/StaffSetupList'
import StaffOverview from '@/components/settings/StaffOverview'
import { logError } from '@/lib/log'
import { deriveTargetVersion, deviceVerdict, currentDevice } from '@/lib/staff-devices'
import { excludeNonPeople } from '@/lib/staff-tombstone'
import { isActiveOrgAdmin } from '@/lib/org-admin'

export const dynamic = 'force-dynamic'

const TABS = [
  { id: 'active', label: 'Active', href: '/settings/staff' },
  { id: 'setup', label: 'Setup', href: '/settings/staff?tab=setup' },
  { id: 'archived', label: 'Archived', href: '/settings/staff?tab=archived' },
]

const addStaff = <Link href="/settings/staff/new" className={buttonClasses({ className: 'max-md:min-h-[44px]' })}>Add staff</Link>

export default async function StaffIndexPage(props) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'settings')) redirect('/')

  const db = createServerClient()

  // STAFFARCH.1 — the archive is for owners and managers of a studio (and
  // masters), and lists only the studios they run.
  const archiveStudios = user.isMaster ? (user.locations || []).map(l => l.id) : archiveStudioIds(user)
  const canSeeArchive = user.isMaster || archiveStudios.length > 0
  const studios = (user.locations || []).map(({ id, name }) => ({ id, name }))
  // ONBOARD.3 — people being set up: for whoever may add them.
  const canSeeSetup = user.isMaster || Object.values(user.rolesByLocation || {}).includes('owner')
  const shown = TABS.filter(t => t.id === 'active' || (t.id === 'setup' ? canSeeSetup : canSeeArchive))
  const asked = (await props?.searchParams)?.tab
  const tab = shown.some(t => t.id === asked) ? asked : 'active'
  const [setups, needs] = tab === 'archived' ? [[], []] : await Promise.all([
    canSeeSetup ? loadStaffSetups({ db, user }).catch((err) => {
      logError('settings-staff', 'the Setup list could not be read', { err })
      return null
    }) : [],
    // ONBOARD.2 — doors ready to turn on, and people leaving. Owners and masters.
    canSeeArchive ? loadStaffNeeds({ db, user }).catch((err) => {
      logError('settings-staff', 'the "Needs you" list could not be read', { err })
      return null
    }) : [],
  ])
  const waiting = setups ? setupsWaitingOnYou(setups) : 0
  const tabs = shown.length > 1 && <Tabs tabs={shown.map(t => (t.id === 'setup' && waiting ? { ...t, badge: waiting } : t))} activeId={tab} label="Team members" className="mb-4" />
  const needsYou = needs === null
    ? <NoteStrip className="mb-4">Couldn&apos;t check who is starting or leaving. Reload to try again.</NoteStrip>
    : <StaffNeedsYou rows={needs} />

  if (tab === 'archived') {
    const archive = await listArchivedStaff({ db, user })
    return (
      <SettingsPage wide title="Team members" context="People who no longer work at a studio. Their past shifts, pay and leave are kept." action={addStaff}>
        {tabs}
        {archive.ok ? (
          <ArchivedStaffList rows={archive.data} studios={studios.filter(s => archiveStudios.includes(s.id))} canOpenProfiles={!!user.isMaster} />
        ) : <LoadProblem title="The archive could not be loaded." />}
      </SettingsPage>
    )
  }

  if (tab === 'setup') {
    // ONEASK.1 — who can be asked for one step. Unread, the offer is left out.
    // TEAMSTEPS.1 — and where everybody stands, asked or not.
    const [askable, team] = await Promise.all([
      loadAskable({ db, user }).catch((err) => {
        logError('settings-staff', 'who can be asked could not be read', { err })
        return []
      }),
      loadStaffOverview({ db, user }).catch((err) => {
        logError('settings-staff', 'the team table could not be read', { err })
        return null
      }),
    ])
    return (
      <SettingsPage wide title="Team members" context="Who is still to finish something, and what you need to do." action={addStaff}>
        {tabs}
        {needsYou}
        {setups === null ? <LoadProblem title="The setup list could not be loaded." /> : <StaffSetupList rows={setups} askable={askable.map(({ profile_id, full_name, location_name }) => ({ profile_id, full_name, location_name }))} />}
        {team ? <StaffOverview rows={team} /> : <div className="mt-8"><LoadProblem title="The team table could not be loaded." /></div>}
      </SettingsPage>
    )
  }

  // 🔴 STAFF-LIST-SCOPE.1 — WHOSE roster is this, and WHAT of it may leave
  // the server?
  //
  // (1) COLUMNS. This used to `select('*')` and hand the rows straight to a
  // CLIENT component, so every field on `profiles` was serialised into the
  // page. `profiles` still carries annual_salary, hourly_rate,
  // contracted_hours_per_week, annual_leave_entitlement and overtime_rate,
  // and mig 153 REVOKED those columns from authenticated+anon precisely so
  // they cannot be read from the browser — "only service_role can read",
  // says the column comment. This page reads with the service-role client,
  // which walks around that revoke, and `settings` is held by manager, owner
  // AND master, so every manager's browser received the whole estate's pay.
  // The list is now an explicit column list holding exactly what the table
  // renders. Narrowing is safe HERE (unlike the editor's deliberate `*`,
  // whose comment records columns being dropped and then saved back as
  // defaults) because nothing on this page writes.
  //
  // (2) ROWS. The roster was every profile in the estate — another
  // organisation's staff included — for anyone with `settings`. A caller now
  // sees the people they actually work with: master everyone, otherwise
  // anyone assigned to a location the caller is assigned to.
  const STAFF_COLUMNS = 'id, full_name, email, role, active, profile_locations(location_id, role, locations(name))'

  let visibleIds = null // null = unrestricted (master)
  if (!user.isMaster) {
    const myLocationIds = (user.locations || []).map(l => l.id)
    if (myLocationIds.length === 0) redirect('/')
    const { data: peers, error: peersErr } = await db
      .from('profile_locations')
      .select('profile_id')
      .in('location_id', myLocationIds)
    // An unreadable answer is not a licence to show everybody.
    if (peersErr) redirect('/')
    visibleIds = [...new Set((peers || []).map(r => r.profile_id))]
  }

  // STAFF-DEV.5 — devices ride along with the roster so the list can show
  // who is behind. Both sets are staff-sized; one round-trip each.
  //
  // C141 ORGROLE.2 — the Device column is the staff device fleet, which is
  // organisation-level since C18 (GET /api/staff-devices and the StaffForm
  // devices card: organisation admins only). Everyone else who holds
  // `settings` gets the roster without it, and no device row is read.
  //
  // The app-version baseline stays ESTATE-WIDE on purpose: "is this phone
  // behind?" is a question about releases, not about who you manage, and
  // deriving it from one studio would call a whole studio up to date merely
  // because nobody there has updated. It needs no personal data — id and
  // active only.
  // STAFFDELETE.1 — a permanently deleted staff member keeps a profiles row (a
  // tombstone). The scoped branch cannot contain one (its ids come from
  // profile_locations, which the delete empties); the two unscoped reads can.
  const showDevices = isActiveOrgAdmin(user)
  const rosterQuery = visibleIds === null
    ? excludeNonPeople(db.from('profiles').select(STAFF_COLUMNS)).order('created_at')
    : db.from('profiles').select(STAFF_COLUMNS).in('id', visibleIds).order('created_at')
  const [staffRes, devicesRes, activeRes] = await Promise.all([
    rosterQuery,
    showDevices
      ? db.from('device_tokens').select('id, user_id, app_version, last_seen_at, geofence_permission')
      : { data: [] },
    showDevices
      ? excludeNonPeople(db.from('profiles').select('id, active'))
      : { data: [] },
  ])
  // Leavers are on the Archived tab.
  const staff = (staffRes.data || []).filter(s => s.active !== false)
  const devices = devicesRes.data || []

  // Verdicts computed server-side (one clock, shared lib) so the client
  // component renders a decision rather than making one. The target comes
  // from ACTIVE staff's devices only — a leaver's newer phone must not
  // mark everyone still here as outdated.
  let targetVersion = null
  let verdictsById = {}
  let permissionsById = {}
  if (showDevices) {
    const now = Date.now()
    const devicesByUser = new Map()
    for (const d of devices) {
      if (!d.user_id) continue
      if (!devicesByUser.has(d.user_id)) devicesByUser.set(d.user_id, [])
      devicesByUser.get(d.user_id).push(d)
    }
    const activeIds = new Set((activeRes.data || []).filter(s => s.active).map(s => s.id))
    targetVersion = deriveTargetVersion(devices.filter(d => activeIds.has(d.user_id)), now)
    verdictsById = Object.fromEntries(
      staff.map(s => [s.id, deviceVerdict(devicesByUser.get(s.id) || [], targetVersion, now)]),
    )
    // Background-location state for the CURRENT device only — an old iPad
    // that once granted "always" says nothing about today's phone. NULL
    // means never reported and renders as "—", never as "denied".
    permissionsById = Object.fromEntries(
      staff.map(s => [s.id, currentDevice(devicesByUser.get(s.id) || [])?.geofence_permission ?? null]),
    )
  }

  // Pre-compute the canEdit boolean per row server-side so the client
  // component doesn't need to know about the master/owner peer rules.
  const canEditFns = Object.fromEntries(
    staff.map(s => [
      s.id,
      canEditStaffMember(
        { id: user.id, role: user.role, isMaster: user.isMaster, rolesByLocation: user.rolesByLocation },
        // STAFF-EDIT-RULE.1 — the rule needs the target's locations: an
        // owner may only edit staff at a studio THEY own.
        { id: s.id, role: s.role, locationIds: (s.profile_locations || []).map(l => l.location_id) },
      ),
    ])
  )

  // Where the caller may archive each person from. The routes judge it again.
  const studioNames = new Map(studios.map(s => [s.id, s.name]))
  const archivableById = Object.fromEntries(staff.map(s => [
    s.id,
    (s.profile_locations || [])
      .filter(l => canArchiveStaffAt(user, s, l.location_id, l.role))
      .map(l => ({ id: l.location_id, name: l.locations?.name || studioNames.get(l.location_id) || 'this studio' })),
  ]))

  // A failed read is never shown as "nobody", or as "No app" for everyone.
  const devicesFailed = !!(devicesRes.error || activeRes.error)

  return (
    <SettingsPage
      wide
      title="Team members"
      context={staffRes.error ? null : (
        <>
          {staff.length} {staff.length === 1 ? 'member' : 'members'}{' '}
          {user.isMaster ? 'across all locations.' : 'at your locations.'}
        </>
      )}
      action={addStaff}
    >
      {tabs}
      {needsYou}
      {devicesFailed && !staffRes.error && (
        <NoteStrip tone="apricot" className="mb-4">Couldn&apos;t load the phones people use, so the Device column is left out. Reload to try again.</NoteStrip>
      )}
      {staffRes.error ? (
        <LoadProblem title="The team list could not be loaded." />
      ) : (
        <StaffSearchableList
          staff={staff}
          user={user}
          canEditFns={canEditFns}
          showDevices={showDevices && !devicesFailed}
          verdictsById={verdictsById}
          permissionsById={permissionsById}
          targetVersion={targetVersion}
          studios={studios}
          archivableById={archivableById}
        />
      )}
    </SettingsPage>
  )
}
