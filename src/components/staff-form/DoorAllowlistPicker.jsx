'use client'

import { useState } from 'react'
import { Button } from '@/components/ui'
import { PickerBox, PickerNote, PickerOption, TOUCH, WARN_BOX } from './parts'

// ── DoorAllowlistPicker ─────────────────────────────────────────────
//
// UNIFI-DOORS-SCOPE — per-location door allowlist for the iOS Studio
// Management remote-unlock screen (mig 182). Operator ticks the doors
// this user is allowed to remote-unlock. Persisted to
// profile_locations.unifi_door_ids on save.
//
// Distinct from UnifiUserPicker (which controls physical card-tap
// access via the user's UniFi policy assignment): this only affects
// the in-app UI. The unlock endpoint independently verifies the
// allowlist before forwarding to the controller.
//
// `value` null = no list was ever stored (the older "every door" setting for
// managers, mig 182). The form saves an empty list for it, so it says so.
//
// Lazy-fetches /api/locations/[id]/unifi-doors on first expand, same
// caching pattern as UnifiUserPicker.
export default function DoorAllowlistPicker({ locationId, locationName, value, onChange }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [doors, setDoors] = useState(null) // null = unfetched

  const selected = Array.isArray(value) ? value : []
  const selectedSet = new Set(selected)

  const currentLabel = (() => {
    if (value === null) return 'No list saved yet'
    if (selected.length === 0) return 'No doors selected'
    if (!doors) {
      return `${selected.length} door${selected.length === 1 ? '' : 's'} selected`
    }
    const names = selected
      .map((id) => doors.find((d) => d.id === id)?.name || id)
      .slice(0, 3)
    const more = selected.length - names.length
    return more > 0 ? `${names.join(', ')} +${more} more` : names.join(', ')
  })()

  async function fetchDoors() {
    if (loading) return
    setLoading(true); setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/unifi-doors`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.message || json.error || 'Fetch failed')
      setDoors(json.doors || [])
    } catch (e) {
      setError(e.message || 'Could not load doors')
    } finally {
      setLoading(false)
    }
  }

  function handleToggle() {
    const next = !open
    setOpen(next)
    if (next && doors === null) fetchDoors()
  }

  function toggleDoor(doorId) {
    if (selectedSet.has(doorId)) {
      onChange(selected.filter((id) => id !== doorId))
    } else {
      onChange([...selected, doorId])
    }
  }

  function selectAll() {
    if (!doors) return
    onChange(doors.map((d) => d.id))
  }
  function selectNone() {
    onChange([])
  }

  // Doors ticked here that the controller no longer lists (removed in UniFi).
  const gone = doors ? selected.filter((id) => !doors.find((d) => d.id === id)) : []

  return (
    <div className="space-y-1.5">
      <PickerBox
        label="Studio Management doors"
        current={currentLabel}
        open={open}
        onToggle={handleToggle}
        help={`Doors this user can remote-unlock from the Studio Management screen at ${locationName}. UniFi card-tap access is controlled separately by the user's policy.`}
      >
        {loading && <PickerNote>Loading doors from {locationName}…</PickerNote>}
        {error && <PickerNote bad>{error}</PickerNote>}
        {!loading && !error && doors && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-un1t-border pb-1 pl-2">
              <span className="text-sm text-un1t-subtle">{selected.length} of {doors.length} selected</span>
              <span className="flex">
                <Button size="sm" variant="ghost" className={TOUCH} onClick={selectAll}>Select all</Button>
                <Button size="sm" variant="ghost" className={TOUCH} onClick={selectNone}>Clear</Button>
              </span>
            </div>
            <div className="max-h-64 overflow-y-auto pt-1">
              {doors.length === 0 && <PickerNote>No doors registered at this controller.</PickerNote>}
              {doors.map((d) => (
                <PickerOption key={d.id} ticked on={selectedSet.has(d.id)} onClick={() => toggleDoor(d.id)}>{d.name}</PickerOption>
              ))}
            </div>
            {gone.length > 0 && (
              <div className="mt-1 border-t border-un1t-border pt-1">
                <PickerNote>Unknown or removed doors still on this user&apos;s list:</PickerNote>
                {gone.map((id) => (
                  <PickerOption key={id} ticked on onClick={() => toggleDoor(id)}><span className="font-mono">{id}</span></PickerOption>
                ))}
              </div>
            )}
          </>
        )}
      </PickerBox>
      {value === null && (
        <p className={WARN_BOX}>
          No door list is saved for this person yet, which lets a manager or owner see every door. Saving this form gives them only the doors ticked here.
        </p>
      )}
    </div>
  )
}
