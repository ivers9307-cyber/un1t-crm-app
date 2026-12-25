'use client'

// Heart-rate device registry on a contact's profile.
// Operator (owner/manager/head_coach) can register a chest strap
// for a member by typing the strap MAC + a label. Removes via the
// trash icon. The strap auto-routes the member's HR samples to
// their in-progress booking the next time they wear it in studio.
//
// Customer self-service goes through champ-app /account/devices —
// also writes to the same contact_devices table via RLS.

import { useEffect, useState } from 'react'
import { Plus, Trash2, Watch, Heart } from 'lucide-react'
import { Button, Card, ConfirmDialog, Field, Loading, Tag } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { FIELD, Notice, PANEL, ROW, TOUCH } from '@/components/contact/profile-ui'

const MANUFACTURERS = ['polar', 'wahoo', 'coospo', 'garmin', 'apple', 'whoop', 'unknown']

export default function ContactDevicesCard({ contactId, canEdit }) {
  const [devices, setDevices] = useState(null)
  const [error, setError] = useState(null)
  const [adding, setAdding] = useState(false)
  const [removingId, setRemovingId] = useState(null) // the device the question is about

  async function load() {
    setError(null)
    const res = await fetch(`/api/contacts/${contactId}/devices`)
    const data = await res.json()
    if (!res.ok || !data.ok) {
      setError(data.error || 'Failed to load devices')
      setDevices([])
      return
    }
    setDevices(data.devices)
  }

  useEffect(() => { load() }, [contactId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleAdd(input) {
    const res = await fetch(`/api/contacts/${contactId}/devices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    })
    const data = await res.json()
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Failed to add device')
    }
    setAdding(false)
    await load()
  }

  async function handleDelete(deviceId) {
    const res = await fetch(`/api/contacts/${contactId}/devices/${deviceId}`, { method: 'DELETE' })
    const data = await res.json()
    if (!res.ok || !data.ok) {
      setError(data.error || 'Failed to delete')
      return
    }
    await load()
  }

  return (
    <Card
      title="Heart rate devices"
      actions={canEdit && !adding && (
        <Button type="button" variant="secondary" size="sm" icon={Plus} className={TOUCH} onClick={() => setAdding(true)}>Add</Button>
      )}
    >

      {devices === null && (
        <Loading size="sm" inline />
      )}

      {error && (
        <Notice className="mb-3">{error}</Notice>
      )}

      {devices && devices.length === 0 && !adding && (
        <p className="text-sm text-un1t-subtle">
          No devices registered. The member&apos;s HR won&apos;t auto-route at the
          studio until a chest strap MAC is added here, or by the member
          via their app account.
        </p>
      )}

      {devices && devices.length > 0 && (
        <ul>
          {devices.map((d) => (
            <li
              key={d.id}
              className={`flex items-center gap-3 ${ROW}`}
            >
              <DeviceIcon type={d.device_type} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">
                  {d.label || d.identifier}
                  {!d.is_active && (
                    <Tag className="ml-2">Inactive</Tag>
                  )}
                </p>
                <p className="break-words text-sm text-un1t-subtle">
                  {d.identifier}
                  {d.manufacturer && ` · ${d.manufacturer}`}
                  {d.added_by_contact && ' · self-added'}
                  {d.owner_name && (
                    <span className="ml-1">on {d.owner_name}</span>
                  )}
                </p>
              </div>
              {canEdit && (
                <Button type="button" variant="ghost" size="icon" className={TOUCH} title="Remove device" aria-label="Remove device" onClick={() => setRemovingId(d.id)}>
                  <Trash2 size={16} aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {adding && (
        <AddDeviceForm
          onCancel={() => setAdding(false)}
          onSubmit={handleAdd}
        />
      )}

      <ConfirmDialog
        open={Boolean(removingId)}
        title="Remove this device?"
        confirmLabel="Remove device"
        danger
        onClose={() => setRemovingId(null)}
        onConfirm={() => { const id = removingId; setRemovingId(null); handleDelete(id) }}
      >
        Their HR will no longer auto-route at the studio.
      </ConfirmDialog>
    </Card>
  )
}

function DeviceIcon({ type }) {
  if (type === 'watch') return <Watch size={16} className="shrink-0 text-un1t-subtle" />
  return <Heart size={16} className="shrink-0 text-un1t-subtle" />
}

function AddDeviceForm({ onSubmit, onCancel }) {
  const [protocol, setProtocol] = useState('ble')
  const [identifier, setIdentifier] = useState('')
  const [label, setLabel] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await onSubmit({
        device_type: 'chest_strap', // v1: only straps are addable from the operator UI
        protocol,
        identifier: identifier.trim(),
        label: label.trim() || null,
        manufacturer: manufacturer || null,
      })
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const isAnt = protocol === 'ant'

  return (
    <form onSubmit={submit} className={`mt-4 space-y-3 ${PANEL}`}>
      <div role="group" aria-label="Protocol">
        <p className="mb-1 text-sm font-medium text-un1t-text">Protocol</p>
        <div className="flex gap-2">
          {[['ble', 'Bluetooth'], ['ant', 'ANT+']].map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              aria-pressed={protocol === val}
              onClick={() => setProtocol(val)}
              className={chipClasses(protocol === val)}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>
      <Field id="device-identifier" label={isAnt ? 'ANT+ device number' : 'Strap MAC'}>
        {(p) => (
          <input
            {...p}
            type="text"
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={isAnt ? '12345' : 'AA:BB:CC:DD:EE:FF'}
            className={`${FIELD} font-mono`}
          />
        )}
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field id="device-label" label="Label">
          {(p) => (
            <input
              {...p}
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Polar H10"
              className={FIELD}
            />
          )}
        </Field>
        <Field id="device-manufacturer" label="Manufacturer">
          {(p) => (
            <select {...p} value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} className={FIELD}>
              <option value="">—</option>
              {MANUFACTURERS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {err && <Notice>{err}</Notice>}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" className={TOUCH} disabled={busy || !identifier.trim()}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button type="button" variant="ghost" size="sm" className={TOUCH} onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
