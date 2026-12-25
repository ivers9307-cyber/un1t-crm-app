'use client'

// AC-ROLE.1 — AC device allowlist picker, shared by StaffForm (per-user
// override) and RolePermissions (per-role default). Tri-state value:
//   null  → inherit (StaffForm: inherit the role default;
//                     RolePermissions: inherit the code default)
//   []    → explicit none
//   [ids] → exactly those device ids
// `inheritLabel` names the inherit option for the surface.

import { useState } from 'react'
import { Button, Tag } from '@/components/ui'
import { PickerBox, PickerNote, PickerOption, TOUCH } from './staff-form/parts'

export default function AcDeviceAllowlistPicker({ locationId, locationName, value, onChange, inheritLabel = 'Inherit default' }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [devices, setDevices] = useState(null)

  const inheriting = value === null || value === undefined
  const selected = Array.isArray(value) ? value : []
  const selectedSet = new Set(selected)

  const currentLabel = (() => {
    if (inheriting) return inheritLabel
    if (selected.length === 0) return 'No AC units (explicit none)'
    if (!devices) return `${selected.length} AC unit${selected.length === 1 ? '' : 's'} selected`
    const names = selected.map((id) => devices.find((d) => d.id === id)?.label || id).slice(0, 3)
    const more = selected.length - names.length
    return more > 0 ? `${names.join(', ')} +${more} more` : names.join(', ')
  })()

  async function fetchDevices() {
    if (loading) return
    setLoading(true); setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/ac-devices`, { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.message || json.error || 'Fetch failed')
      setDevices(json.devices || json.data || [])
    } catch (e) {
      setError(e.message || 'Could not load AC devices')
    } finally {
      setLoading(false)
    }
  }

  function handleToggle() {
    const next = !open
    setOpen(next)
    if (next && devices === null) fetchDevices()
  }
  function toggleDevice(deviceId) {
    const base = inheriting ? [] : selected
    if (selectedSet.has(deviceId)) onChange(base.filter((id) => id !== deviceId))
    else onChange([...base, deviceId])
  }
  function selectAll() { if (devices) onChange(devices.map((d) => d.id)) }
  function selectNone() { onChange([]) }
  function setInherit() { onChange(null) }

  return (
    <PickerBox label="Studio Management AC units" current={currentLabel} open={open} onToggle={handleToggle}>
      <div className="flex flex-wrap items-center gap-x-1 border-b border-un1t-border pb-1">
        <Button size="sm" variant="ghost" className={TOUCH} aria-pressed={inheriting} onClick={setInherit}>
          {inheriting ? '✓ ' : ''}{inheritLabel}
        </Button>
        <Button size="sm" variant="ghost" className={TOUCH} onClick={selectAll}>All</Button>
        <Button size="sm" variant="ghost" className={TOUCH} onClick={selectNone}>None</Button>
      </div>
      {loading && <PickerNote>Loading AC devices from {locationName}…</PickerNote>}
      {error && <PickerNote bad>{error}</PickerNote>}
      {!loading && !error && devices && (
        <div className="max-h-64 overflow-y-auto pt-1">
          {devices.length === 0 && (
            <PickerNote>No AC devices configured at this location. Add devices under Settings → Integrations → Climate devices first.</PickerNote>
          )}
          {devices.map((d) => (
            <PickerOption key={d.id} ticked on={!inheriting && selectedSet.has(d.id)} onClick={() => toggleDevice(d.id)}>
              {d.label} <Tag className="ml-1">{d.provider === 'thinq' ? 'LG ThinQ' : 'Sensibo'}</Tag>
            </PickerOption>
          ))}
        </div>
      )}
    </PickerBox>
  )
}
