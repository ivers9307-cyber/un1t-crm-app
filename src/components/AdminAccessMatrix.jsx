'use client'

// Master-only access view: every staff member × every location.
// v2 (mig 080) makes this fully editable in three ways:
//
//   1. Click a user row → opens UserAssignmentsPanel for inline edits
//      (per-location role changes, removals, additions, master toggle).
//   2. Master column is single-click toggle with confirmation modal.
//      The at-least-one-master guard is enforced by the API and DB
//      trigger; the UI also calls it out upfront.
//   3. Multi-select row checkboxes + sticky bulk action bar at the
//      bottom: pick N users, choose target location and role (or
//      'remove'), apply in one API call.
//
// Read-only fallback signals: if `currentMasterCount === 1`, the
// master toggle for that single master shows a warning tooltip on hover.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { Button, ConfirmDialog, Modal } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import { SMALL } from '@/components/admin/parts'
import { changeProblem } from '@/components/money/answers'
import UserAssignmentsPanel from './UserAssignmentsPanel'

const ROLE_LABELS = {
  master: 'Master',
  owner: 'Owner',
  manager: 'Manager',
  head_coach: 'Head Coach',
  staff: 'Staff',
  reception: 'Reception',
}

const PERMISSION_ROLE_OPTIONS = [
  { value: 'owner', label: 'Owner' },
  { value: 'manager', label: 'Manager' },
  { value: 'head_coach', label: 'Head Coach' },
  { value: 'staff', label: 'Staff' },
  { value: 'reception', label: 'Reception' },
]

// Heuristic: a permissions blob is "non-default" if it has any keys at
// all that aren't the role's defaults. We don't have direct access to
// defaultPermissionsByRole inside this client component without
// importing more weight, so a pragmatic proxy: any non-empty permissions
// blob signals "operator has tweaked this from the role default".
// False positives are harmless (worst case shows a ⚙ that says "no
// overrides found" on inspection); false negatives would hide overrides.
function hasPermissionOverrides(link) {
  const p = link?.permissions
  return p && typeof p === 'object' && Object.keys(p).length > 0
}

function RoleCell({ link }) {
  const role = link?.role
  if (!role) return <span className="text-un1t-subtle"><span aria-hidden="true">–</span><span className="sr-only">No role</span></span>
  return (
    <span className="whitespace-nowrap text-un1t-text">
      {ROLE_LABELS[role] || role}
      {hasPermissionOverrides(link) && <span className="block text-sm text-un1t-subtle">own permissions</span>}
    </span>
  )
}

export default function AdminAccessMatrix({ organizations, locationsByOrg, staff }) {
  const router = useRouter()
  const [filter, setFilter] = useState('')
  const [openUserId, setOpenUserId] = useState(null)
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [masterToggleTarget, setMasterToggleTarget] = useState(null) // user object
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkError, setBulkError] = useState(null)

  // Bulk operation form state.
  const [bulkLocationId, setBulkLocationId] = useState('')
  const [bulkRole, setBulkRole] = useState('staff') // or 'remove'

  const visibleStaff = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return staff
    return staff.filter(s =>
      (s.full_name || '').toLowerCase().includes(q) ||
      (s.email || '').toLowerCase().includes(q)
    )
  }, [staff, filter])

  const rolesByStaffByLoc = useMemo(() => {
    const m = {}
    for (const s of staff) {
      m[s.id] = {}
      for (const link of (s.profile_locations || [])) {
        if (link?.location_id) m[s.id][link.location_id] = link
      }
    }
    return m
  }, [staff])

  const currentMasterCount = useMemo(
    () => staff.filter(s => s.role === 'master' && s.active).length,
    [staff]
  )

  function toggleSelected(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function clearSelection() {
    setSelectedIds(new Set())
  }
  function selectAllVisible() {
    setSelectedIds(new Set(visibleStaff.map((s) => s.id)))
  }

  const openUser = staff.find((s) => s.id === openUserId) || null

  // Master toggle handler — triggers a confirmation modal first.
  async function confirmMasterToggle() {
    const target = masterToggleTarget
    if (!target) return
    const action = target.role === 'master' ? 'demote' : 'promote'
    setBulkBusy(true)
    setBulkError(null)
    try {
      const r = await fetch('/api/admin/master-toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, profile_id: target.id }),
      })
      const body = await r.json()
      if (!r.ok || body.success === false) {
        throw new Error(body.error || `${action} failed (${r.status})`)
      }
      setMasterToggleTarget(null)
      router.refresh()
    } catch (e) {
      setBulkError(changeProblem(e))
    } finally {
      setBulkBusy(false)
    }
  }

  // Bulk operation handler.
  async function applyBulk() {
    if (selectedIds.size === 0 || !bulkLocationId) {
      setBulkError('Pick a location and at least one user.')
      return
    }
    setBulkBusy(true)
    setBulkError(null)
    try {
      const pairs = Array.from(selectedIds).map((profile_id) => ({
        profile_id,
        location_id: bulkLocationId,
      }))
      const reqBody = bulkRole === 'remove'
        ? { action: 'delete', pairs }
        : { action: 'upsert', role: bulkRole, pairs }
      const r = await fetch('/api/admin/assignments/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(reqBody),
      })
      const body = await r.json()
      if (!r.ok || body.success === false) {
        throw new Error(body.error || `Bulk failed (${r.status})`)
      }
      // Show summary briefly, then clear.
      const failed = (body.results || []).filter((x) => x.outcome === 'failed')
      if (failed.length > 0) {
        setBulkError(`${failed.length} of ${pairs.length} pairs failed: ${failed.slice(0, 3).map((f) => f.reason).join('; ')}${failed.length > 3 ? '…' : ''}`)
      } else {
        clearSelection()
      }
      if (body.warning) setBulkError((was) => [was, body.warning].filter(Boolean).join(' '))
      router.refresh()
    } catch (e) {
      setBulkError(changeProblem(e))
    } finally {
      setBulkBusy(false)
    }
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          type="search"
          aria-label="Find a person"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter by name or email…"
          className={`${INPUT} w-full sm:w-72`}
        />
        {selectedIds.size > 0 ? (
          <Button type="button" variant="ghost" size="sm" className={SMALL} onClick={clearSelection}>Clear ({selectedIds.size})</Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" className={SMALL} onClick={selectAllVisible}>Select all visible</Button>
        )}
      </div>

      {visibleStaff.length === 0 ? (
        <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">No one matches &ldquo;{filter}&rdquo;.</p>
      ) : (
        <div className="relative overflow-x-auto border-y border-un1t-border">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="text-un1t-subtle">
              <tr>
                <th rowSpan={2} className={`${STICKY} w-10`}><span className="sr-only">Select</span></th>
                <th rowSpan={2} scope="col" className="min-w-[180px] px-2 py-2 align-bottom font-medium">Person</th>
                {organizations.map((org) => {
                  const locs = locationsByOrg[org.id] || []
                  return locs.length === 0 ? null : (
                    <th key={org.id} colSpan={locs.length} scope="colgroup" className="border-l border-un1t-border px-3 pt-2 font-semibold text-un1t-text">{org.name}</th>
                  )
                })}
                <th rowSpan={2} scope="col" className="border-l border-un1t-border px-3 py-2 align-bottom font-medium">Master</th>
              </tr>
              <tr>
                {organizations.map((org) => (locationsByOrg[org.id] || []).map((loc, i) => (
                  <th key={loc.id} scope="col" className={`whitespace-nowrap px-3 py-2 font-medium ${i === 0 ? 'border-l border-un1t-border' : ''}`}>{loc.name}</th>
                )))}
              </tr>
            </thead>
            <tbody className="divide-y divide-un1t-border border-t border-un1t-border">
              {visibleStaff.map((s) => (
                <tr key={s.id}>
                  <td className={STICKY}>
                    <label className="grid h-11 w-10 cursor-pointer place-items-center">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(s.id)}
                        onChange={() => toggleSelected(s.id)}
                        className="h-[18px] w-[18px] cursor-pointer accent-un1t-accent"
                        aria-label={`Select ${s.full_name}`}
                      />
                    </label>
                  </td>
                  <td className="px-2 py-1.5">
                    <button type="button" onClick={() => setOpenUserId(s.id)} className="block min-h-[44px] text-left hover:underline">
                      <span className="block font-medium text-un1t-text">{s.full_name}</span>
                      <span className="block break-all text-un1t-subtle">{s.email}</span>
                    </button>
                  </td>
                  {organizations.map((org) => (locationsByOrg[org.id] || []).map((loc, i) => (
                    <td key={loc.id} className={`px-3 py-1.5 ${i === 0 ? 'border-l border-un1t-border' : ''}`}>
                      <RoleCell link={rolesByStaffByLoc[s.id]?.[loc.id]} />
                    </td>
                  )))}
                  <td className="border-l border-un1t-border px-2 py-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      icon={s.role === 'master' ? ShieldCheck : undefined}
                      className={SMALL}
                      onClick={() => setMasterToggleTarget(s)}
                      aria-label={s.role === 'master' ? `${s.full_name} is a master. Change` : `Make ${s.full_name} a master`}
                    >
                      {s.role === 'master' ? 'Master' : 'No'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-sm text-un1t-subtle">
        Press a name to change that person&apos;s roles, or tick several people to give them one role at one location. There
        is always at least one active master.
      </p>

      {/* Side panel for editing one user */}
      {openUser && (
        <UserAssignmentsPanel
          user={openUser}
          organizations={organizations}
          locationsByOrg={locationsByOrg}
          currentMasterCount={currentMasterCount}
          onClose={() => setOpenUserId(null)}
        />
      )}

      {/* Master toggle confirmation modal */}
      {masterToggleTarget && (
        <MasterToggleConfirm
          target={masterToggleTarget}
          currentMasterCount={currentMasterCount}
          busy={bulkBusy}
          error={bulkError}
          onCancel={() => { setMasterToggleTarget(null); setBulkError(null) }}
          onConfirm={confirmMasterToggle}
        />
      )}

      {/* Sticky bulk action bar */}
      {selectedIds.size > 0 && (
        <BulkActionBar
          selectedCount={selectedIds.size}
          organizations={organizations}
          locationsByOrg={locationsByOrg}
          locationId={bulkLocationId}
          role={bulkRole}
          busy={bulkBusy}
          error={bulkError}
          onLocationChange={setBulkLocationId}
          onRoleChange={setBulkRole}
          onApply={applyBulk}
          onClear={clearSelection}
        />
      )}
    </>
  )
}

const STICKY = 'sticky left-0 z-10 bg-un1t-bg'

function MasterToggleConfirm({ target, currentMasterCount, busy, error, onCancel, onConfirm }) {
  const isPromote = target.role !== 'master'
  const wouldOrphan = !isPromote && currentMasterCount <= 1
  if (wouldOrphan) {
    return (
      <Modal open size="sm" title={`${target.full_name} has to stay a master`} onClose={onCancel}>
        <p className="text-sm text-un1t-text">
          This is the last active master, and there must always be one. Make someone else a master first.
        </p>
      </Modal>
    )
  }
  return (
    <ConfirmDialog
      open
      title={isPromote ? `Make ${target.full_name} a master?` : `Stop ${target.full_name} being a master?`}
      confirmLabel={isPromote ? 'Make master' : 'Remove master'}
      danger={!isPromote}
      busy={busy}
      error={error}
      onConfirm={onConfirm}
      onClose={onCancel}
    >
      <p>{target.email}</p>
      <p className="mt-2">
        {isPromote
          ? 'A master sees and can change everything in every organisation, and can make or remove other masters. Their roles at each location stay as they are.'
          : 'They lose access to the whole platform. Their roles at each location stay as they are.'}
      </p>
    </ConfirmDialog>
  )
}

function BulkActionBar({
  selectedCount, organizations, locationsByOrg,
  locationId, role, busy, error,
  onLocationChange, onRoleChange, onApply, onClear,
}) {
  return (
    <div className="fixed inset-x-4 bottom-[calc(1rem+var(--phone-bar,0px))] z-40 mx-auto max-w-2xl rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg">
      {error && <NoteStrip className="mb-3">{error}</NoteStrip>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-2 whitespace-nowrap text-sm font-semibold text-un1t-text">{selectedCount} selected</span>
        <select aria-label="Location" value={locationId} onChange={(e) => onLocationChange(e.target.value)} disabled={busy} className={`${INPUT} flex-[1_1_160px]`}>
          <option value="">Pick a location…</option>
          {organizations.map((org) => {
            const locs = locationsByOrg[org.id] || []
            if (locs.length === 0) return null
            return (
              <optgroup key={org.id} label={org.name}>
                {locs.map((loc) => (
                  <option key={loc.id} value={loc.id}>{loc.name}</option>
                ))}
              </optgroup>
            )
          })}
        </select>
        <select aria-label="Role" value={role} onChange={(e) => onRoleChange(e.target.value)} disabled={busy} className={`${INPUT} flex-[1_1_160px]`}>
          {PERMISSION_ROLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>Set as {o.label}</option>
          ))}
          <option value="remove">Remove from location</option>
        </select>
        <Button type="button" onClick={onApply} loading={busy} disabled={!locationId}>Apply</Button>
        <Button type="button" variant="ghost" onClick={onClear} disabled={busy}>Clear</Button>
      </div>
    </div>
  )
}
