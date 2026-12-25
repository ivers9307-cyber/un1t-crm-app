'use client'

// EQUIP-MAINT.1 — equipment types: the checklist + interval assets inherit.
// Also hosts the location's inspection weekday + feature switch.

import { useCallback, useEffect, useState } from 'react'
import { ClipboardList } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import LoadProblem from './LoadProblem'
import OpenRowButton, { OPEN_ROW } from './OpenRowButton'
import { formatInterval, INTERVAL_OPTIONS, WEEKDAYS } from './helpers'

const EMPTY_TYPE = { id: null, name: '', intervalWeeks: 4, items: [] }

// Exported (not just inlined in the component) so columns.test.js can
// assert every column resolves a defined cell value via the real
// cellValue() — a column with neither `accessor` nor `render` renders
// blank and nothing else catches that (see styles.js cellValue).
export function buildTypeColumns() {
  return [
    { key: 'name', header: 'Type', lead: true, render: (r) => r.name },
    { key: 'interval', header: 'Interval', render: (r) => formatInterval(r.interval_weeks) },
    { key: 'items', header: 'Checks', render: (r) => (r.items || []).length },
    {
      key: 'enabled',
      header: 'Status',
      render: (r) => <Tag tone={r.enabled ? 'mint' : 'neutral'}>{r.enabled ? 'Active' : 'Disabled'}</Tag>,
    },
  ]
}

export default function TypesTab() {
  const [types, setTypes] = useState([])
  const [settings, setSettings] = useState({ inspection_day_of_week: 2, enabled: false })
  // The defaults above are a guess until the studio's own settings are read.
  const [settingsRead, setSettingsRead] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [editing, setEditing] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [settingsError, setSettingsError] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const [tRes, sRes] = await Promise.all([
        fetch('/api/equipment/types?includeDisabled=1').then((r) => r.json()),
        fetch('/api/equipment/settings').then((r) => r.json()),
      ])
      if (tRes.success) setTypes(tRes.data)
      else setLoadError(tRes.error || 'Failed to load equipment types.')
      if (sRes.success && sRes.data) setSettings(sRes.data)
      if (sRes.success) setSettingsRead(true)
    } catch (err) {
      // Without this catch, a network failure never reaches
      // setLoading(false) and the table shows "Loading…" forever.
      setLoadError(err.message || 'Failed to load equipment types.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function saveSettings(patch) {
    const previous = settings
    const next = { ...settings, ...patch }
    setSettings(next)
    setSettingsError(null)
    try {
      const res = await fetch('/api/equipment/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inspectionDayOfWeek: next.inspection_day_of_week,
          enabled: next.enabled,
        }),
      }).then((r) => r.json())
      if (!res.success) {
        // Revert the optimistic update — otherwise a 403 or validation
        // failure leaves the checkbox reading "enabled" while the
        // studio is actually still dormant server-side.
        setSettings(previous)
        setSettingsError(res.error || 'Failed to save settings.')
      }
    } catch (err) {
      setSettings(previous)
      setSettingsError(err.message || 'Failed to save settings.')
    }
  }

  async function saveType(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const body = {
        name: editing.name,
        intervalWeeks: editing.intervalWeeks,
        items: editing.items,
      }
      const res = await fetch(
        editing.id ? `/api/equipment/types/${editing.id}` : '/api/equipment/types',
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
      setError(err.message || 'Failed to save equipment type.')
    } finally {
      setSaving(false)
    }
  }

  // Disable (soft — DELETE, refused 409 if in-use assets remain) or
  // re-enable (PATCH { enabled: true }) the type being edited. Only
  // reachable from the edit modal, never on create.
  async function toggleEnabled() {
    if (!editing?.id) return
    setToggling(true)
    setError(null)
    try {
      const res = await (
        editing.enabled
          ? fetch(`/api/equipment/types/${editing.id}`, { method: 'DELETE' })
          : fetch(`/api/equipment/types/${editing.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ enabled: true }),
            })
      ).then((r) => r.json())
      // DELETE 409s with a specific "N assets still use this type"
      // message when non-retired equipment still points at it —
      // surface it rather than failing silently.
      if (!res.success) { setError(res.error); return }
      setEditing(null)
      load()
    } catch (err) {
      setError(err.message || 'Failed to update equipment type status.')
    } finally {
      setToggling(false)
    }
  }

  // A fresh uuid per item, generated ONCE on add and never regenerated
  // on edit — stable ids are what preserve inspection history across a
  // label rename.
  function addItem() {
    setEditing((t) => ({ ...t, items: [...t.items, { id: crypto.randomUUID(), label: '' }] }))
  }
  function setItemLabel(idx, label) {
    setEditing((t) => ({ ...t, items: t.items.map((it, i) => (i === idx ? { ...it, label } : it)) }))
  }
  function removeItem(idx) {
    setEditing((t) => ({ ...t, items: t.items.filter((_, i) => i !== idx) }))
  }

  const openEdit = (r) => {
    setError(null)
    setEditing({ id: r.id, name: r.name, intervalWeeks: r.interval_weeks, items: r.items || [], enabled: r.enabled })
  }
  const columns = buildTypeColumns().map((c) =>
    c.key === 'name' ? { ...c, render: (r) => <OpenRowButton onClick={() => openEdit(r)}>{r.name}</OpenRowButton> } : c)

  return (
    <div className="flex flex-col gap-8">
      <FormSection title="Inspections at this studio">
        {settingsRead ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="inspection-day" label="Inspection day" hint="The weekday inspections are due and reminders are sent.">
              <select
                id="inspection-day"
                className={`${INPUT} w-full`}
                value={settings.inspection_day_of_week}
                onChange={(e) => saveSettings({ inspection_day_of_week: Number(e.target.value) })}
              >
                {WEEKDAYS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
              </select>
            </Field>
            <Field id="enabled" label="Feature enabled" hint="Off means no due lists and no reminders at this studio.">
              <span className="flex min-h-[44px] items-center">
                <input
                  id="enabled"
                  type="checkbox"
                  className="h-5 w-5 accent-un1t-accent"
                  checked={settings.enabled}
                  onChange={(e) => saveSettings({ enabled: e.target.checked })}
                />
              </span>
            </Field>
          </div>
        ) : loading ? (
          <Loading inline label="Loading the inspection settings" />
        ) : (
          <LoadProblem what="We couldn't read whether inspections are on, or which day they fall on." onRetry={load} />
        )}
        {settingsError && <NoteStrip>{settingsError}</NoteStrip>}
      </FormSection>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Equipment types</h2>
          <Button className="max-md:h-11" onClick={() => { setError(null); setEditing({ ...EMPTY_TYPE }) }}>Add type</Button>
        </div>
        {loadError && !loading && <LoadProblem what="We couldn't load the equipment types." detail={loadError} onRetry={load} />}
        {types.length > 0 ? (
          <RecordTable columns={columns} rows={types} rowKey={(r) => r.id} rowClassName={OPEN_ROW} />
        ) : loading ? (
          <Loading label="Loading the equipment types" />
        ) : !loadError && (
          <EmptyState icon={<ClipboardList className="h-6 w-6" />} title="No equipment types yet" description="Add one to get started." />
        )}
      </section>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing?.id ? 'Edit equipment type' : 'New equipment type'}
        footer={editing && (
          <>
            {editing.id && (
              <Button variant={editing.enabled ? 'danger' : 'secondary'} className="mr-auto max-md:h-11" onClick={toggleEnabled} loading={toggling}>
                {editing.enabled ? 'Disable' : 'Enable'}
              </Button>
            )}
            <Button variant="secondary" className="max-md:h-11" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" form="equipment-type-form" className="max-md:h-11" loading={saving}>Save</Button>
          </>
        )}
      >
        {editing && (
          <form id="equipment-type-form" onSubmit={saveType} className="space-y-4">
            <Field id="type-name" label="Name" required>
              <input
                id="type-name"
                className={`${INPUT} w-full`}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                maxLength={100}
                required
              />
            </Field>

            <Field id="type-interval" label="Inspect every">
              <select
                id="type-interval"
                className={`${INPUT} w-full`}
                value={editing.intervalWeeks}
                onChange={(e) => setEditing({ ...editing, intervalWeeks: Number(e.target.value) })}
              >
                {INTERVAL_OPTIONS.map((w) => (
                  <option key={w} value={w}>{formatInterval(w)}</option>
                ))}
              </select>
            </Field>

            <div className="space-y-2">
              <p className="text-sm font-medium text-un1t-text">Checklist</p>
              {editing.items.map((item, idx) => (
                <div key={item.id} className="flex gap-2">
                  <input
                    className={`${INPUT} flex-1`}
                    aria-label={`Check ${idx + 1}`}
                    value={item.label}
                    onChange={(e) => setItemLabel(idx, e.target.value)}
                    placeholder="e.g. Emergency stop works"
                    maxLength={200}
                  />
                  <Button variant="ghost" className="max-md:h-11" onClick={() => removeItem(idx)}>Remove</Button>
                </div>
              ))}
              <Button variant="secondary" className="max-md:h-11" onClick={addItem}>Add check</Button>
            </div>

            {error && <NoteStrip>{error}</NoteStrip>}
          </form>
        )}
      </Modal>
    </div>
  )
}
