'use client'

// EQUIP-MAINT.1 — the equipment register: list + create/edit/retire.
// Structure mirrors TypesTab.jsx: an "Add equipment" button, the list
// (soonest due first, as the API sends it) and a Modal holding the form.

import { useCallback, useEffect, useState } from 'react'
import { Dumbbell } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import { useAsk } from '@/components/use-ask'
import { isDue } from '@/lib/equipment'
import { todayStrIn } from '@/lib/location-time'
import LoadProblem from './LoadProblem'
import OpenRowButton, { OPEN_ROW } from './OpenRowButton'
import { STATUS_LABEL, STATUS_TONE, day } from './helpers'

// Exported (not just inlined in the component) so columns.test.js can
// assert every column resolves a defined cell value via the real
// cellValue() — a column with neither `accessor` nor `render` renders
// blank and nothing else catches that (see styles.js cellValue).
export function buildEquipmentColumns(today) {
  return [
    { key: 'name', header: 'Equipment', lead: true, render: (r) => r.name },
    { key: 'type', header: 'Type', render: (r) => r.equipment_types?.name || null },
    { key: 'zone', header: 'Zone', render: (r) => r.zone || null },
    { key: 'last', header: 'Last inspected', render: (r) => day(r.last_inspected_on) || 'Never' },
    {
      key: 'due',
      header: 'Next due',
      // Use isDue(), NOT a bare `r.next_due_on <= today`. isDue also requires
      // status === 'in_service', so an out-of-service asset does not show an
      // "Due" tag while being correctly absent from the due list.
      // Three definitions of "due" would otherwise ship in one PR.
      render: (r) => (
        <span className="inline-flex flex-wrap items-center gap-2 max-md:justify-end">
          {day(r.next_due_on)}
          {isDue(r, today) && (r.next_due_on < today ? <Tag tone="rose">Overdue</Tag> : <Tag tone="apricot">Due today</Tag>)}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <Tag tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Tag>,
    },
  ]
}

const EMPTY_EQUIPMENT = {
  id: null,
  typeId: '',
  name: '',
  assetTag: '',
  serialNumber: '',
  manufacturer: '',
  zone: '',
  purchaseDate: '',
  notes: '',
  firstDueOn: '',
  status: 'in_service',
}

export default function EquipmentTab({ timeZone } = {}) {
  const [equipment, setEquipment] = useState([])
  const [types, setTypes] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [typesFailed, setTypesFailed] = useState(false)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [retiring, setRetiring] = useState(false)
  const [ask, askDialog] = useAsk()
  // The studio's calendar day, not the browser's — a staff phone/laptop set
  // to another timezone must not shift what counts as "due today". TZ.8b:
  // `timeZone` is the active studio's (the page resolves it; the list is
  // that studio's equipment). todayStrIn is client-safe (Intl only).
  const [today] = useState(() => todayStrIn(timeZone))

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [eRes, tRes] = await Promise.all([
        fetch('/api/equipment').then((r) => r.json()),
        fetch('/api/equipment/types').then((r) => r.json()),
      ])
      if (eRes.success) setEquipment(eRes.data)
      else setLoadError(eRes.error || 'Failed to load equipment.')
      if (tRes.success) setTypes(tRes.data)
      setTypesFailed(!tRes.success)
    } catch (err) {
      // Without this catch, a network failure never reaches
      // setLoading(false) and the table shows "Loading…" forever.
      setLoadError(err.message || 'Failed to load equipment.')
      setTypesFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  function openCreate() {
    setError(null)
    setEditing({ ...EMPTY_EQUIPMENT, typeId: types[0]?.id || '' })
  }

  function openEdit(row) {
    setError(null)
    setEditing({
      id: row.id,
      typeId: row.type_id,
      name: row.name,
      assetTag: row.asset_tag || '',
      serialNumber: row.serial_number || '',
      manufacturer: row.manufacturer || '',
      zone: row.zone || '',
      purchaseDate: row.purchase_date || '',
      notes: row.notes || '',
      firstDueOn: '',
      status: row.status,
    })
  }

  async function saveEquipment(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const body = {
        typeId: editing.typeId,
        name: editing.name,
        assetTag: editing.assetTag.trim() || null,
        serialNumber: editing.serialNumber.trim() || null,
        manufacturer: editing.manufacturer.trim() || null,
        zone: editing.zone.trim() || null,
        purchaseDate: editing.purchaseDate || null,
        notes: editing.notes.trim() || null,
      }
      if (editing.id) {
        body.status = editing.status
      } else {
        body.firstDueOn = editing.firstDueOn || null
      }

      const res = await fetch(
        editing.id ? `/api/equipment/${editing.id}` : '/api/equipment',
        {
          method: editing.id ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      ).then((r) => r.json())

      if (!res.success) { setError(res.error); return }
      setEditing(null)
      load()
    } catch (err) {
      setError(err.message || 'Failed to save equipment.')
    } finally {
      setSaving(false)
    }
  }

  async function retireEquipment() {
    if (!editing?.id) return
    if (!(await ask({ title: `Retire ${editing.name}?`, body: 'This cannot be undone from here.', confirmLabel: 'Retire it', danger: true }))) return
    setRetiring(true)
    setError(null)
    try {
      const res = await fetch(`/api/equipment/${editing.id}`, { method: 'DELETE' }).then((r) => r.json())
      if (!res.success) { setError(res.error); return }
      setEditing(null)
      load()
    } catch (err) {
      setError(err.message || 'Failed to retire equipment.')
    } finally {
      setRetiring(false)
    }
  }

  const columns = buildEquipmentColumns(today).map((c) =>
    c.key === 'name' ? { ...c, render: (r) => <OpenRowButton onClick={() => openEdit(r)}>{r.name}</OpenRowButton> } : c)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Equipment register</h2>
        <Button className="max-md:h-11" onClick={openCreate} disabled={types.length === 0}>Add equipment</Button>
      </div>
      {!loading && types.length === 0 && (typesFailed ? (
        <NoteStrip tone="apricot">We couldn&rsquo;t load the equipment types, so nothing can be added right now. Reload the page to try again.</NoteStrip>
      ) : (
        <p className="text-sm text-un1t-subtle">Add an equipment type on the Types tab before registering assets.</p>
      ))}
      {loadError && !loading && <LoadProblem what="We couldn't load the equipment register." detail={loadError} onRetry={load} />}
      {equipment.length > 0 ? (
        <RecordTable columns={columns} rows={equipment} rowKey={(r) => r.id} rowClassName={OPEN_ROW} />
      ) : loading ? (
        <Loading label="Loading the equipment register" />
      ) : !loadError && (
        <EmptyState icon={<Dumbbell className="h-6 w-6" />} title="No equipment registered yet" description="Add your first asset to get started." />
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? 'Edit equipment' : 'New equipment'}
        footer={editing && (
          <>
            {editing.id && (
              <Button variant="danger" className="mr-auto max-md:h-11" onClick={retireEquipment} loading={retiring}>Retire</Button>
            )}
            <Button variant="secondary" className="max-md:h-11" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" form="equipment-form" className="max-md:h-11" loading={saving}>Save</Button>
          </>
        )}
      >
        {editing && (
          <form id="equipment-form" onSubmit={saveEquipment} className="space-y-4">
            <Field id="equipment-type" label="Type" required>
              <select
                id="equipment-type"
                className={`${INPUT} w-full`}
                value={editing.typeId}
                onChange={(e) => setEditing({ ...editing, typeId: e.target.value })}
                required
              >
                <option value="" disabled>Select a type…</option>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </Field>

            <Field id="equipment-name" label="Name" required>
              <input
                id="equipment-name"
                className={`${INPUT} w-full`}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                maxLength={100}
                required
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="equipment-asset-tag" label="Asset tag">
                <input
                  id="equipment-asset-tag"
                  className={`${INPUT} w-full`}
                  value={editing.assetTag}
                  onChange={(e) => setEditing({ ...editing, assetTag: e.target.value })}
                  maxLength={50}
                />
              </Field>
              <Field id="equipment-serial" label="Serial number">
                <input
                  id="equipment-serial"
                  className={`${INPUT} w-full`}
                  value={editing.serialNumber}
                  onChange={(e) => setEditing({ ...editing, serialNumber: e.target.value })}
                  maxLength={100}
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="equipment-manufacturer" label="Manufacturer">
                <input
                  id="equipment-manufacturer"
                  className={`${INPUT} w-full`}
                  value={editing.manufacturer}
                  onChange={(e) => setEditing({ ...editing, manufacturer: e.target.value })}
                  maxLength={100}
                />
              </Field>
              <Field id="equipment-zone" label="Zone">
                <input
                  id="equipment-zone"
                  className={`${INPUT} w-full`}
                  value={editing.zone}
                  onChange={(e) => setEditing({ ...editing, zone: e.target.value })}
                  maxLength={100}
                />
              </Field>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="equipment-purchase-date" label="Purchase date">
                <input
                  id="equipment-purchase-date"
                  type="date"
                  className={`${INPUT} w-full`}
                  value={editing.purchaseDate}
                  onChange={(e) => setEditing({ ...editing, purchaseDate: e.target.value })}
                />
              </Field>
              {!editing.id && (
                <Field id="equipment-first-due" label="First due" hint="Leave blank to use the studio's next inspection day.">
                  <input
                    id="equipment-first-due"
                    type="date"
                    className={`${INPUT} w-full`}
                    value={editing.firstDueOn}
                    onChange={(e) => setEditing({ ...editing, firstDueOn: e.target.value })}
                  />
                </Field>
              )}
              {editing.id && (
                <Field id="equipment-status" label="Status">
                  <select
                    id="equipment-status"
                    className={`${INPUT} w-full`}
                    value={editing.status}
                    onChange={(e) => setEditing({ ...editing, status: e.target.value })}
                  >
                    <option value="in_service">{STATUS_LABEL.in_service}</option>
                    <option value="out_of_service">{STATUS_LABEL.out_of_service}</option>
                  </select>
                </Field>
              )}
            </div>

            <Field id="equipment-notes" label="Notes">
              <textarea
                id="equipment-notes"
                className={`${INPUT} w-full`}
                rows={3}
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                maxLength={2000}
              />
            </Field>

            {error && <NoteStrip>{error}</NoteStrip>}
          </form>
        )}
      </Modal>
      {askDialog}
    </div>
  )
}
