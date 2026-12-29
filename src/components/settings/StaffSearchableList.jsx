'use client'

// Searchable team-members list. Pulled out of the /settings page in
// SETTINGS.4 because the inline table was dominating the page and an
// operator typically wants to find ONE person, not browse the roster.
// Plain client-side filter over a small dataset (today ~tens of rows;
// scales fine to hundreds before we'd need server-side pagination).

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Search, X } from 'lucide-react'
import { Tag } from '@/components/ui'
import { chipClasses, INPUT, TEXT_LINK } from '../field-classes'
import RecordTable from '../requests/RecordTable'
import NoteStrip from '../NoteStrip'
import ArchiveStaffDialog from './ArchiveStaffDialog'
import LocationPermissionTag from './LocationPermissionTag'
import StudioFilter from './StudioFilter'

export const ROLE_LABELS = {
  master: 'Master',
  owner: 'Owner',
  manager: 'Manager',
  head_coach: 'Head Coach',
  staff: 'Staff',
  reception: 'Reception',
}

// Short relative age for the Device cell — "today" / "6d" / "3mo".
// Reads the clock at render time only for display; the outdated/no-app
// DECISION is made server-side in @/lib/staff-devices and arrives as a
// verdict, so the two can never drift.
function fmtAge(iso) {
  if (!iso) return 'never'
  const ms = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(ms)) return 'never'
  const d = Math.floor(ms / 86400000)
  if (d < 1) return 'today'
  if (d < 30) return `${d}d`
  return `${Math.floor(d / 30)}mo`
}

// `user` is no longer read inside this component — canEditFns is
// pre-computed server-side and passed in keyed by staff id — but
// kept on the prop list as a forward-compat hook in case future
// row-level behaviour wants the caller's role.

// showDevices — C141 ORGROLE.2: the Device column and its "Needs update"
// filter are the staff device fleet, organisation admins only (the page
// decides, and reads no device row for anyone else).
//
// STAFFARCH.1 — `staff` is the people who still work here; leavers are on the
// Archived tab. archivableById: the studios the caller may archive each from.
export default function StaffSearchableList({ staff, user: _user, canEditFns, showDevices = false, verdictsById = {}, permissionsById = {}, targetVersion = null, studios = [], archivableById = {} }) {
  const router = useRouter()
  const [studioId, setStudioId] = useState('')
  const [archiving, setArchiving] = useState(null)
  const [done, setDone] = useState(null)
  const [query, setQuery] = useState('')
  // 'all' | 'needs_update'
  const [statusFilter, setStatusFilter] = useState('all')

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return staff.filter(s => {
      if (studioId && !(s.profile_locations || []).some(pl => pl.location_id === studioId)) return false
      if (statusFilter === 'needs_update') {
        const kind = verdictsById[s.id]?.kind
        if (kind !== 'outdated' && kind !== 'no_device') return false
      }
      if (!q) return true
      const locationsLabel = (s.profile_locations || [])
        .map(pl => pl.locations?.name)
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return (
        (s.full_name || '').toLowerCase().includes(q)
        || (s.email || '').toLowerCase().includes(q)
        || (s.role || '').toLowerCase().includes(q)
        || (ROLE_LABELS[s.role] || '').toLowerCase().includes(q)
        || locationsLabel.includes(q)
      )
    })
  }, [staff, query, statusFilter, studioId, verdictsById])

  const studioNames = (s) => (s.profile_locations || []).map(pl => pl.locations?.name).filter(Boolean).join(', ')
  const columns = [
    {
      key: 'name', header: 'Name', lead: true,
      render: (s) => (
        <>
          <span className="font-medium">{s.full_name}</span>
          <span className="block break-all text-sm font-normal text-un1t-subtle">{s.email}</span>
        </>
      ),
    },
    { key: 'role', header: 'Role', render: (s) => ROLE_LABELS[s.role] || s.role || null },
    { key: 'locations', header: 'Locations', render: (s) => studioNames(s) || null },
    showDevices && {
      key: 'device', label: 'Device',
      header: <span title={targetVersion ? `Latest reported version: ${targetVersion}` : undefined}>Device</span>,
      render: (s) => <DeviceCell verdict={verdictsById[s.id]} permission={permissionsById[s.id]} />,
    },
    {
      key: 'edit', header: <span className="sr-only">Actions</span>, bare: true, align: 'right',
      render: (s) => (
        <span className="inline-flex items-center gap-4">
          {archivableById[s.id]?.length > 0 && (
            <button type="button" onClick={() => setArchiving(s)} aria-label={`Archive ${s.full_name}`} className={`inline-flex min-h-[44px] items-center md:min-h-[32px] ${TEXT_LINK}`}>
              Archive
            </button>
          )}
          {canEditFns[s.id] ? (
            <Link href={`/settings/staff/${s.id}`} aria-label={`Edit ${s.full_name}`} className={`inline-flex min-h-[44px] items-center md:min-h-[32px] ${TEXT_LINK}`}>
              Edit
            </Link>
          ) : (
            <span className="text-sm text-un1t-subtle" title="Master only. Owners can't edit themselves or other owners">Locked</span>
          )}
        </span>
      ),
    },
  ].filter(Boolean)

  return (
    <div className="space-y-4">
      {done && <NoteStrip tone="apricot" onDismiss={() => setDone(null)}>{done}</NoteStrip>}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-[1_1_260px]">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle" aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            aria-label="Search team members"
            placeholder="Search by name, email, role, or location…"
            className={`w-full !pl-9 !pr-11 ${INPUT}`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent"
              title="Clear"
              aria-label="Clear the search"
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <StudioFilter studios={studios} value={studioId} onChange={setStudioId} />
        {showDevices && (
          <button
            type="button"
            aria-pressed={statusFilter === 'needs_update'}
            onClick={() => setStatusFilter(f => (f === 'needs_update' ? 'all' : 'needs_update'))}
            className={chipClasses(statusFilter === 'needs_update')}
          >
            Needs update
          </button>
        )}
        <p aria-live="polite" className="text-sm text-un1t-subtle">
          {filtered.length} of {staff.length}
        </p>
      </div>

      {filtered.length === 0 ? (
        <p className="border-y border-un1t-border py-8 text-center text-sm text-un1t-subtle">
          {staff.length === 0 ? 'No team members yet.' : 'No matches for that search.'}
        </p>
      ) : (
        <RecordTable columns={columns} rows={filtered} rowKey={(s) => s.id} />
      )}
      {archiving && (
        <ArchiveStaffDialog
          person={archiving}
          studios={archivableById[archiving.id]}
          startAt={studioId}
          onClose={() => setArchiving(null)}
          onDone={(message) => { setArchiving(null); setDone(message); router.refresh() }}
        />
      )}
    </div>
  )
}

// The person's NEWEST device: its version and how long since it was seen, so
// an old spare on a newer build can't hide a daily phone that never updated.
function DeviceCell({ verdict, permission }) {
  if (!verdict || verdict.kind === 'no_device') return <Tag>No app</Tag>
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 max-md:justify-end">
      <span>
        {verdict.version || 'unknown'} <span className="text-un1t-subtle">· {fmtAge(verdict.lastSeenAt)}</span>
      </span>
      {verdict.kind === 'outdated' && <Tag tone="apricot">Outdated</Tag>}
      <LocationPermissionTag value={permission} />
    </span>
  )
}
