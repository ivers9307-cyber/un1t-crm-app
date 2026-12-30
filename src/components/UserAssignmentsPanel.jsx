'use client'

// UserAssignmentsPanel — slide-in side panel that opens when a row in
// the AdminAccessMatrix is clicked. Edits one user's assignments in
// place: per-location role changes, removals, additions, and the
// master toggle.
//
// Save model: explicit Save button (this is destructive enough to want
// intent confirmation). Diffs the in-panel state against the snapshot
// loaded on open and dispatches the minimal set of API calls:
//   - per-cell role change      → POST /api/admin/assignments action=update
//   - per-cell removal          → POST /api/admin/assignments action=delete
//   - per-cell addition         → POST /api/admin/assignments action=create
//   - master toggle             → POST /api/admin/master-toggle
//
// Each API call lands sequentially so a failure mid-save halts the rest
// (avoids leaving a partial state when the cause is operational, e.g.
// the at-least-one-master guard tripping). The user sees the failed
// operation called out, and the matrix re-renders from server state on
// close so partial successes are visible.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2 } from 'lucide-react'
import { Button, SidePanel } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import { Done, ROWS, SMALL } from '@/components/admin/parts'
import { SwitchRow } from '@/components/staff-form/parts'
import { changeProblem } from '@/components/money/answers'

const ROLE_OPTIONS = [
  { value: 'owner', label: 'Owner' },
  { value: 'manager', label: 'Manager' },
  { value: 'head_coach', label: 'Head Coach' },
  { value: 'staff', label: 'Staff' },
  { value: 'reception', label: 'Reception' },
]

export default function UserAssignmentsPanel({
  user,                  // { id, full_name, email, role, profile_locations: [...] }
  organizations,
  locationsByOrg,
  currentMasterCount,    // for the master toggle UX (warn when demoting last master before the API does)
  onClose,
}) {
  const router = useRouter()

  // Snapshot of the ON-OPEN state, used to compute the save diff.
  const initialAssignments = useMemo(() => {
    const m = {}
    for (const link of (user.profile_locations || [])) {
      if (link?.location_id) {
        m[link.location_id] = link.role
      }
    }
    return m
  }, [user])
  const initialIsMaster = user.role === 'master'

  const [assignments, setAssignments] = useState(initialAssignments)
  const [isMaster, setIsMaster] = useState(initialIsMaster)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [savedSummary, setSavedSummary] = useState(null)

  function setRoleAt(locationId, role) {
    setAssignments((prev) => ({ ...prev, [locationId]: role }))
  }
  function removeAt(locationId) {
    setAssignments((prev) => {
      const next = { ...prev }
      delete next[locationId]
      return next
    })
  }
  function addAt(locationId, role = 'staff') {
    setRoleAt(locationId, role)
  }

  // Build the diff against the initial snapshot.
  const diff = useMemo(() => {
    const ops = []
    // Removed: was in initial, not in current.
    for (const locId of Object.keys(initialAssignments)) {
      if (!(locId in assignments)) {
        ops.push({ kind: 'delete', location_id: locId })
      }
    }
    // Added: in current, not in initial.
    for (const locId of Object.keys(assignments)) {
      if (!(locId in initialAssignments)) {
        ops.push({ kind: 'create', location_id: locId, role: assignments[locId] })
      } else if (initialAssignments[locId] !== assignments[locId]) {
        ops.push({ kind: 'update', location_id: locId, role: assignments[locId] })
      }
    }
    const masterChanged = isMaster !== initialIsMaster
    return { assignments: ops, masterToggle: masterChanged ? (isMaster ? 'promote' : 'demote') : null }
  }, [assignments, initialAssignments, isMaster, initialIsMaster])

  const hasChanges = diff.assignments.length > 0 || diff.masterToggle !== null

  // Surface a heads-up before the user tries to demote the last master.
  // The API enforces this regardless; this is just a friendlier upfront
  // signal so they don't click Save and then bounce.
  const wouldDemoteLastMaster = (
    diff.masterToggle === 'demote' &&
    initialIsMaster &&
    currentMasterCount <= 1
  )

  async function handleSave() {
    if (!hasChanges) return
    if (wouldDemoteLastMaster) {
      setError('Cannot demote the last active master. Promote another user to master first.')
      return
    }

    setBusy(true)
    setError(null)
    setSavedSummary(null)

    const warnings = new Set() // doors that did not go off
    const summary = { created: 0, updated: 0, deleted: 0, master: null }

    try {
      // Process master toggle FIRST when promoting (so subsequent assignment
      // operations on a now-master target are unrestricted), and LAST when
      // demoting (so the user remains master until their last assignment-
      // related operation completes — minimises the window where the matrix
      // looks half-edited if a guard trips mid-save).
      if (diff.masterToggle === 'promote') {
        const r = await fetch('/api/admin/master-toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'promote', profile_id: user.id }),
        })
        const body = await r.json()
        if (!r.ok || body.success === false) {
          throw new Error(body.error || `Promote failed (${r.status})`)
        }
        summary.master = 'promoted'
      }

      for (const op of diff.assignments) {
        const r = await fetch('/api/admin/assignments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: op.kind,
            profile_id: user.id,
            location_id: op.location_id,
            ...(op.role ? { role: op.role } : {}),
          }),
        })
        const body = await r.json()
        if (!r.ok || body.success === false) {
          throw new Error(body.error || `${op.kind} at ${op.location_id} failed (${r.status})`)
        }
        if (body.warning) warnings.add(body.warning)
        if (op.kind === 'create') summary.created++
        else if (op.kind === 'update') summary.updated++
        else if (op.kind === 'delete') summary.deleted++
      }

      if (diff.masterToggle === 'demote') {
        const r = await fetch('/api/admin/master-toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'demote', profile_id: user.id }),
        })
        const body = await r.json()
        if (!r.ok || body.success === false) {
          throw new Error(body.error || `Demote failed (${r.status})`)
        }
        summary.master = 'demoted'
      }

      setSavedSummary(summary)
      router.refresh()
      if (warnings.size > 0) {
        setError(`Saved. ${[...warnings].join(' ')}`)
        return // stays open, so it is read
      }
      // Auto-close after a brief moment so the user sees the success state.
      setTimeout(onClose, 750)
    } catch (e) {
      setError(changeProblem(e))
      // Don't close — let them retry or undo.
    } finally {
      setBusy(false)
    }
  }

  const changes = diff.assignments.length + (diff.masterToggle ? 1 : 0)
  return (
    <SidePanel
      open
      onClose={onClose}
      title={user.full_name}
      dismissable={!busy}
      dismissOnBackdrop={!hasChanges}
      footer={(
        <>
          {error && <NoteStrip>{error}</NoteStrip>}
          {savedSummary && !error && (
            <Done>
              Saved: {savedSummary.created} added, {savedSummary.updated} updated, {savedSummary.deleted} removed
              {savedSummary.master && `, ${savedSummary.master === 'promoted' ? 'now a master' : 'no longer a master'}`}.
            </Done>
          )}
          <Button type="button" onClick={handleSave} loading={busy} disabled={!hasChanges || wouldDemoteLastMaster}>
            {`Save${hasChanges ? ` (${changes})` : ''}`}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        </>
      )}
    >
      <p className="mb-4 break-all text-sm text-un1t-subtle">{user.email}</p>
      <div className="space-y-6">
        <SwitchRow
          label="Master"
          hint="Sees and can change everything in every organisation. The roles below stay as they are."
          warning={wouldDemoteLastMaster ? 'This is the only active master. Make someone else a master first.' : undefined}
          checked={isMaster}
          onChange={setIsMaster}
          disabled={busy}
        />

        {organizations.map((org) => {
          const locs = locationsByOrg[org.id] || []
          if (locs.length === 0) return null
          return (
            <section key={org.id}>
              <h3 className="mb-2 font-semibold text-un1t-text">{org.name}</h3>
              <ul className={ROWS}>
                {locs.map((loc) => (
                  <li key={loc.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 flex-1 text-un1t-text">{loc.name}</span>
                    {assignments[loc.id] ? (
                      <span className="flex items-center gap-1">
                        <select
                          aria-label={`Role at ${loc.name}`}
                          value={assignments[loc.id]}
                          onChange={(e) => setRoleAt(loc.id, e.target.value)}
                          disabled={busy}
                          className={INPUT}
                        >
                          {ROLE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                        <Button type="button" variant="ghost" size="icon" icon={Trash2} onClick={() => removeAt(loc.id)} disabled={busy} aria-label={`Remove from ${loc.name}`} title="Remove from this location" />
                      </span>
                    ) : (
                      <Button type="button" variant="ghost" size="sm" icon={Plus} className={SMALL} onClick={() => addAt(loc.id)} disabled={busy}>Add as Staff</Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
      </div>
    </SidePanel>
  )
}
