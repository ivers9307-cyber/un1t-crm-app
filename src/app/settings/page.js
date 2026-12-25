import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, getUserLocationIds } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight, Plus } from 'lucide-react'
import { Button, PageHeader, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import LoadProblem from '@/components/LoadProblem'
import { visibleSettingsTree } from '@/lib/settings-tree'
import { excludeNonPeople } from '@/lib/staff-tombstone'
import { Suspense } from 'react'
import XeroCallbackNotice from '@/components/settings/XeroCallbackNotice'
import { groupHref } from '@/components/settings/settings-frame'

// SETTINGS.2g Task 3 — the settings index is now a thin renderer over
// SETTINGS_TREE (src/lib/settings-tree.js): this page's job is (a) the
// page-level auth gate, (b) the two live counts (staff/locations) the
// tree can't know about on its own, and (c) the interactive location
// list, which — per the settings-tree.js header comment — is not a tree
// row at all (there's no single /settings/locations index page to link
// to). Every other row on this page is data-driven; adding a settings
// surface is now "add a row to settings-tree.js", not "hand-edit this
// file's JSX".
//
// SETTINGS.3/.4/.2g history:
//   - Master tools moved to TOP, then folded into the Workspace group's
//     masterOnly rows (SETTINGS.2g Task 3).
//   - Shift Templates + Bank Holidays moved to per-location settings,
//     then Bank Holidays came back as a Workspace row (Task 3).
//   - Team Members inline table replaced with a link card (SETTINGS.4),
//     then became the Team group's `staff` row (Task 3); Add Staff
//     became its own `staff-new` CTA row per the Task 3 spec.
//   - The flat card grid (SETTINGS.3-6) replaced by the 7-group tree
//     (SETTINGS.2g Task 3).
//   - LOOK.7.1: one group at a time, chosen by ?group= (the column on the left,
//     SettingsNav, on a wide screen; the list of groups below `xl`). No group,
//     or one this person does not have, is Workspace.

export const dynamic = 'force-dynamic'

const LINES = 'divide-y divide-un1t-border border-y border-un1t-border'
const ROW = 'flex min-h-[44px] items-center justify-between gap-4 py-3.5'
const ROW_LINK =
  `${ROW} group focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent`

function RowWords({ title, badge, children }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2 font-semibold text-un1t-text group-hover:underline group-hover:decoration-un1t-muted group-hover:underline-offset-4">
        {title}
        {badge}
      </div>
      <p className="mt-0.5 text-sm text-un1t-subtle">{children}</p>
    </div>
  )
}

const chevron = <ChevronRight size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />

/** The staff row carries the head count; a count that did not load says so, never 0. */
function badgeFor(rowId, { staffCount }) {
  if (rowId !== 'staff') return null
  return staffCount == null ? <Tag tone="apricot">Count did not load</Tag> : <Tag>{staffCount}</Tag>
}

function SettingsRow({ row, badge }) {
  if (!row.href) {
    return (
      <div className={ROW}>
        <RowWords title={row.label} badge={badge}>{row.description}</RowWords>
        <Tag className="shrink-0">Coming soon</Tag>
      </div>
    )
  }
  return (
    <Link href={row.href} className={ROW_LINK}>
      <RowWords title={row.label} badge={badge}>{row.description}</RowWords>
      {chevron}
    </Link>
  )
}

function LocationsSection({ isMaster, locations, canEdit }) {
  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-lg font-bold text-un1t-text">
          Locations
          {locations && <Tag>{locations.length}</Tag>}
        </h2>
        {isMaster && <Button as={Link} href="/settings/locations/new" size="sm" icon={Plus} className="max-md:h-11">Add location</Button>}
      </div>
      {locations == null ? (
        <LoadProblem title="The locations could not be loaded." />
      ) : (
        <ul className={LINES}>
          {locations.map((loc) => (
            <li key={loc.id} className={ROW}>
              <RowWords title={loc.name}>{loc.address || loc.slug}</RowWords>
              <div className="flex shrink-0 items-center gap-4">
                <Tag tone={loc.active ? 'mint' : 'neutral'}>{loc.active ? 'Active' : 'Inactive'}</Tag>
                {/* The edit page admits masters and owners at the studio only
                    (guardMasterOrOwner); a manager clicking Edit was bounced home. */}
                {canEdit(loc.id) && (
                  <Link href={`/settings/locations/${loc.id}`} aria-label={`Edit ${loc.name}`} className={`${TEXT_LINK} inline-flex min-h-[44px] items-center text-sm md:min-h-0`}>
                    Edit
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Below `xl`, where the column of groups is not shown: the groups, one a line. */
function GroupList({ groups }) {
  return (
    <ul className={`xl:hidden ${LINES}`}>
      {groups.map((g) => (
        <li key={g.id}>
          <Link href={groupHref(g.id)} className={ROW_LINK}>
            <RowWords title={g.label}>{g.holds.join(', ')}</RowWords>
            {chevron}
          </Link>
        </li>
      ))}
    </ul>
  )
}

const listOf = (res) => (res.error ? null : res.data || [])

/**
 * The hub's two counts, scoped to what the caller may see (SETTINGSSCOPE.1).
 * Exported for the test. Tombstoned staff hold no profile_locations row, so
 * the per-studio count needs no tombstone filter; the master count keeps one.
 * A count or list that could not be read is null, never 0 or empty.
 * @returns {Promise<{ staffCount: number|null, locations: object[]|null }>}
 */
export async function loadSettingsHubCounts(db, { isMaster, myLocationIds }) {
  if (isMaster) {
    const [{ count, error }, locationsRes] = await Promise.all([
      // STAFFDELETE.1 — permanently deleted staff keep a row; they are not staff.
      excludeNonPeople(db.from('profiles').select('id', { count: 'exact', head: true })),
      db.from('locations').select('id, name, slug, address, active').eq('is_host_anchor', false).order('created_at'),
    ])
    return { staffCount: error ? null : count || 0, locations: listOf(locationsRes) }
  }
  if (!myLocationIds.length) return { staffCount: 0, locations: [] }
  const [membersRes, locationsRes] = await Promise.all([
    db.from('profile_locations').select('profile_id').in('location_id', myLocationIds),
    db.from('locations').select('id, name, slug, address, active').in('id', myLocationIds).eq('is_host_anchor', false).order('created_at'),
  ])
  const staffCount = membersRes.error ? null : new Set((membersRes.data || []).map((r) => r.profile_id)).size
  return { staffCount, locations: listOf(locationsRes) }
}

export default async function SettingsPage(props) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'settings')) redirect('/')

  const asked = (await props?.searchParams)?.group
  const db = createServerClient()
  const isMaster = user.profileRole === 'master' || user.role === 'master'
  const myLocationIds = getUserLocationIds(user)
  const { staffCount, locations } = await loadSettingsHubCounts(db, { isMaster, myLocationIds })

  const hasPerm = (key) => hasPermission(user, key)
  const tree = visibleSettingsTree(user, hasPerm)
  // Workspace always shows: it holds the locations.
  const groups = tree.some((g) => g.id === 'workspace') ? tree : [{ id: 'workspace', label: 'Workspace', rows: [] }, ...tree]
  const chosen = groups.find((g) => g.id === asked)
  const group = chosen || groups.find((g) => g.id === 'workspace')

  return (
    <div className="max-w-[824px] px-4 pb-8 pt-4 md:px-8">
      {/* CHANNELREAD.1 — the Xero OAuth callback's fallback landing page (a
          state it could not use carries no location); show its outcome. */}
      <Suspense fallback={null}>
        <XeroCallbackNotice className="mb-6" />
      </Suspense>

      {!chosen && (
        <>
          <PageHeader title="Settings" context="Manage your team, locations, communications, and permissions" className="xl:hidden" />
          <GroupList groups={groups.map((g) => ({ ...g, holds: [...(g.id === 'workspace' ? ['Locations'] : []), ...g.rows.map((r) => r.label)] }))} />
        </>
      )}

      <div className={chosen ? undefined : 'max-xl:hidden'}>
        <PageHeader title={group.label} />
        {group.id === 'workspace' && (
          <LocationsSection isMaster={user.role === 'master'} locations={locations} canEdit={(id) => isMaster || user.rolesByLocation?.[id] === 'owner'} />
        )}
        {group.rows.length > 0 && (
          <div className={LINES}>
            {group.rows.map((row) => (
              <SettingsRow key={row.id} row={row} badge={badgeFor(row.id, { staffCount })} />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
