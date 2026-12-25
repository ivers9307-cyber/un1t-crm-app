'use client'

import { useState } from 'react'
import { PickerBox, PickerNote, PickerOption } from './parts'

// ── UnifiUserPicker ─────────────────────────────────────────────────
//
// Per-location dropdown that lets the operator pick which UniFi Access
// user this CRM profile is linked to (mig 120 attendance). The link
// drives the staff_attendance webhook's actor → profile resolution:
// without it, real card taps land as match_outcome='unknown_user' and
// shifts never auto-stamp.
//
// Lazy-fetches /api/locations/[id]/unifi-users on first expand so the
// staff edit page stays snappy even with multiple locations attached.
// Caches the result on the component so reopening doesn't refetch.
export default function UnifiUserPicker({ locationId, locationName, value, onChange }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [users, setUsers] = useState(null) // null = unfetched

  // The pretty label shown on the closed picker — pulls from the
  // fetched user list when available, falls back to the raw id.
  const currentLabel = (() => {
    if (!value) return 'Auto (link on first email match)'
    const found = users?.find((u) => u.id === value)
    if (found) {
      return found.full_name + (found.user_email ? ` · ${found.user_email}` : '')
    }
    return value.length > 12 ? `Linked: ${value.slice(0, 8)}…` : `Linked: ${value}`
  })()

  async function fetchUsers() {
    if (loading) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/unifi-users`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.message || json.error || 'Fetch failed')
      setUsers(json.users || [])
    } catch (e) {
      setError(e.message || 'Could not load UniFi users')
    } finally {
      setLoading(false)
    }
  }

  function handleToggle() {
    const next = !open
    setOpen(next)
    if (next && users === null) fetchUsers()
  }

  return (
    <PickerBox
      label="UniFi Access user"
      current={currentLabel}
      open={open}
      onToggle={handleToggle}
      help={value ? `When this person taps a door at ${locationName}, attendance auto-stamps their shift.` : null}
    >
      {loading && <PickerNote>Loading users from {locationName}…</PickerNote>}
      {error && <PickerNote bad>{error}</PickerNote>}
      {!loading && !error && users && (
        <>
          <PickerOption on={!value} note="Let the system match by email when door access is enabled" onClick={() => { onChange(null); setOpen(false) }}>
            Auto / clear link
          </PickerOption>
          <div className="mt-1 max-h-64 overflow-y-auto border-t border-un1t-border pt-1">
            {users.length === 0 && <PickerNote>No UniFi users registered at this controller.</PickerNote>}
            {users.map((u) => (
              <PickerOption
                key={u.id}
                on={value === u.id}
                note={`${u.user_email || 'no email'}${u.nfc_count > 0 ? ` · ${u.nfc_count} NFC card${u.nfc_count === 1 ? '' : 's'}` : ''}`}
                onClick={() => { onChange(u.id); setOpen(false) }}
              >
                {u.full_name}
              </PickerOption>
            ))}
          </div>
        </>
      )}
    </PickerBox>
  )
}
