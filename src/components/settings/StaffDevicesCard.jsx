'use client'

// STAFF-DEV.6 — per-staff Devices card on the staff profile. Answers
// "why isn't this person's attendance stamping?": every registered
// device with its version, last-seen and background-location permission.
//
// TRADEOFF: this fetches the whole fleet from /api/staff-devices and
// renders only this profile's entry. At ~22 staff / ~11 devices that is
// a few KB, and it keeps ONE endpoint and ONE set of verdict rules for
// all three surfaces — a per-profile endpoint would be a second thing to
// keep in agreement. Revisit if the estate grows an order of magnitude.
//
// Loading and error states render inline; this card must never take the
// staff form down with it.

import { useEffect, useState } from 'react'
import { Tag } from '@/components/ui'
import FormSection from '../FormSection'
import LocationPermissionTag from './LocationPermissionTag'

function fmtWhen(iso) {
  if (!iso) return 'never'
  const ms = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(ms)) return 'never'
  const d = Math.floor(ms / 86400000)
  if (d < 1) return 'today'
  if (d === 1) return 'yesterday'
  if (d < 30) return `${d} days ago`
  return `${Math.floor(d / 30)}mo ago`
}

export default function StaffDevicesCard({ profileId }) {
  const [state, setState] = useState({ status: 'loading', entry: null, target: null, error: null })

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch('/api/staff-devices')
        const json = await res.json()
        if (cancelled) return
        if (!res.ok || !json.success) {
          setState({ status: 'error', entry: null, target: null, error: json.error || 'Failed to load devices' })
          return
        }
        const entry = (json.data.staff || []).find(s => s.id === profileId) || null
        setState({ status: 'ready', entry, target: json.data.target_version, error: null })
      } catch {
        if (!cancelled) {
          setState({ status: 'error', entry: null, target: null, error: 'Failed to load devices' })
        }
      }
    }
    load()
    return () => { cancelled = true }
  }, [profileId])

  const devices = state.entry?.devices || []
  const verdict = state.entry?.verdict

  return (
    <FormSection
      title="Devices"
      hint={`Registered app installs, their version and background-location permission.${state.target ? ` Latest version in use: ${state.target}.` : ''}`}
      action={verdict?.kind === 'outdated' && <Tag tone="apricot">Outdated</Tag>}
    >
      {state.status === 'loading' && <p className="text-sm text-un1t-subtle">Loading devices…</p>}

      {state.status === 'error' && <p role="alert" className="text-sm text-un1t-danger">{state.error}</p>}

      {state.status === 'ready' && devices.length === 0 && (
        <p className="text-sm text-un1t-subtle">
          No app installed. This staff member has never registered a device.
        </p>
      )}

      {state.status === 'ready' && devices.length > 0 && (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {devices.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5 text-sm">
              <div className="min-w-0">
                <p className="break-words text-un1t-text">
                  <span className="font-medium">{d.device_name || 'Unnamed device'}</span>
                  <span className="text-un1t-subtle"> · {d.platform || '—'}</span>
                  {/* "Current" is whichever row the verdict keyed off, read
                      from the server's decision, not re-derived. */}
                  {d.id === verdict?.deviceId && <Tag tone="mint" className="ml-2">Current</Tag>}
                </p>
                <p className="text-un1t-subtle">
                  {d.app_version || 'version unknown'} · last seen {fmtWhen(d.last_seen_at)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {d.stale && <Tag>Stale</Tag>}
                <LocationPermissionTag value={d.geofence_permission} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  )
}
