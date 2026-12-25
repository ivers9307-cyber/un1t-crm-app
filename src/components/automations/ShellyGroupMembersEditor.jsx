// SHELLYGROUPS.6 — choose which devices a group runs.
//
// PUT /api/shelly/groups/[id]/devices REPLACES the membership, and JOINING
// clears the device's own schedule and its manual switch (the route's rule 2:
// leaving a group must never revive a stale, invisible schedule). That is a
// real loss for a plug that had its own hours, so the editor says it in words
// the moment a device is ticked, BEFORE Save — never after.
//
// A device in another group is listed with that group's name: ticking it moves
// it here (a device is in at most one group), and the operator should see that
// it is leaving somewhere. Leaving commands nothing; the device stays as it is,
// with no schedule of its own — and that, too, is said BEFORE Save
// (LEAVE_WARNING), because a light that silently stops following the group's
// hours reads as a broken schedule a week later.

'use client'

import { useState } from 'react'
import { Button, Tag } from '@/components/ui'
import { fetchJson, errorText, jsonBody } from './shelly-fetch'
import { ResultLine, TICK, TOUCH } from './device-parts'

export const JOIN_WARNING =
  "These devices will follow this group's schedule. Their own schedule and any manual switch are cleared."

export const LEAVE_WARNING =
  'Removed devices stay as they are now, with no schedule, until you switch them.'

const deviceLabel = (d) => d.name || `${d.model || 'Shelly'} · ${String(d.device_id || '').slice(-4)}`

export default function ShellyGroupMembersEditor({ group, devices = [], groups = [], onSaved, onCancel }) {
  const current = Array.isArray(group.device_ids) ? group.device_ids : []
  const [selected, setSelected] = useState(() => new Set(current))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const groupName = new Map(groups.map((g) => [g.id, g.name]))
  const joining = [...selected].filter((id) => !current.includes(id))
  const leaving = current.filter((id) => !selected.has(id))
  const dirty = joining.length > 0 || leaving.length > 0

  function flip(id) {
    setError(null)
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function save() {
    if (!dirty) return
    setBusy(true)
    setError(null)
    // The page's own device order, so the request reads the way the list does.
    const deviceIds = devices.map((d) => d.id).filter((id) => selected.has(id))
    const res = await fetchJson(`/api/shelly/groups/${group.id}/devices`, jsonBody('PUT', { device_ids: deviceIds }))
    setBusy(false)
    if (!res.ok || res.json?.success === false) {
      setError(errorText(res.json, 'Could not save the devices'))
      return
    }
    await onSaved?.(res.json)
  }

  return (
    <div className="space-y-3 rounded-lg bg-un1t-surface p-3">
      <p className="text-sm font-semibold text-un1t-text">Devices in {group.name}</p>
      {devices.length === 0 ? (
        <p className="text-sm text-un1t-subtle">No devices set up here yet.</p>
      ) : (
        <ul className="divide-y divide-un1t-border">
          {devices.map((d) => {
            const elsewhere = d.group_id && d.group_id !== group.id ? groupName.get(d.group_id) : null
            return (
              <li key={d.id}>
                <label className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm text-un1t-text md:min-h-[38px]">
                  <input type="checkbox" className={TICK} checked={selected.has(d.id)} onChange={() => flip(d.id)} />
                  {deviceLabel(d)}
                  {elsewhere && (
                    <Tag>In {elsewhere}</Tag>
                  )}
                </label>
              </li>
            )
          })}
        </ul>
      )}

      {joining.length > 0 && (
        <ResultLine tone="warn">{JOIN_WARNING}</ResultLine>
      )}

      {leaving.length > 0 && (
        <ResultLine tone="warn">{LEAVE_WARNING}</ResultLine>
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" className={TOUCH} loading={busy} disabled={!dirty} onClick={save}>Save devices</Button>
        <Button size="sm" variant="ghost" className={TOUCH} onClick={onCancel}>Cancel</Button>
      </div>

      {error && (
        <ResultLine tone="error" role="alert">{error}</ResultLine>
      )}
    </div>
  )
}
