// CHECKLIST.1 — interactive grid + drawer editor for checklist
// templates. Fetches the location's templates on mount, lays them
// out in a (role × day) grid, and lets master / owner click into
// any cell to edit (or create) the template for that pairing.
//
// All writes go through /api/checklists/templates[?id]. The grid
// re-fetches after each successful mutation so optimism stays
// honest.

'use client'

import { useEffect, useMemo, useState } from 'react'
import { ArrowUp, Plus, Trash2 } from 'lucide-react'
import { Button, Field, Loading, Modal } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'

const ROLES = ['staff', 'head_coach', 'manager', 'owner']
const ROLE_LABELS = {
  staff:      'Staff',
  head_coach: 'Head coach',
  manager:    'Manager',
  owner:      'Owner',
}
// Mon..Sun in display order (more natural for a weekday roster).
// Postgres dow values stay the same — we just visit them in a
// different order on screen.
const DOW_DISPLAY_ORDER = [1, 2, 3, 4, 5, 6, 0]
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export default function ChecklistTemplatesEditor({ canEdit }) {
  const [rows, setRows] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [editing, setEditing] = useState(null)   // { mode: 'edit'|'create', role, dow, template? }

  async function load() {
    try {
      const r = await fetch('/api/checklists/templates', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setLoadError(j.error || `Failed (${r.status})`)
        return
      }
      setLoadError(null)
      setRows(j.data || [])
    } catch (e) {
      setLoadError(e.message || 'Network error')
    }
  }

  useEffect(() => { load() }, [])

  // index[role][dow] → template row | undefined.
  const index = useMemo(() => {
    const idx = {}
    for (const role of ROLES) idx[role] = {}
    for (const row of rows || []) {
      if (!row.enabled) continue
      idx[row.role][row.day_of_week] = row
    }
    return idx
  }, [rows])

  if (loadError) {
    return (
      <NoteStrip>
        <p>We couldn&rsquo;t load the checklists. {loadError}</p>
        <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
      </NoteStrip>
    )
  }
  if (rows === null) return <Loading label="Loading the checklists" />

  return (
    <>
      {!canEdit && (
        <p className="mb-6 text-sm text-un1t-subtle">Read-only. Ask a master or owner to add new templates or edit items.</p>
      )}

      {/* One row of seven days per role; on a phone the days are a list. */}
      <div className="space-y-8">
        {ROLES.map((role) => (
          <section key={role}>
            <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">{ROLE_LABELS[role]}</h2>
            <ul className="grid gap-2 lg:grid-cols-7">
              {DOW_DISPLAY_ORDER.map((dow) => (
                <li key={dow} className="flex">
                  <DayCell
                    role={role}
                    dow={dow}
                    template={index[role][dow]}
                    canEdit={canEdit}
                    onOpen={(template) => setEditing(template ? { mode: 'edit', role, dow, template } : { mode: 'create', role, dow })}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {/* Editor drawer */}
      {editing && (
        <TemplateDrawer
          editing={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => { setEditing(null); await load() }}
        />
      )}
    </>
  )
}

const CELL = 'flex w-full min-w-0 items-center gap-3 rounded-lg border px-3 py-2.5 text-left lg:min-h-[96px] lg:flex-col lg:items-start lg:gap-1'
const CELL_BUTTON = 'hover:border-un1t-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent'

function DayCell({ role, dow, template, canEdit, onOpen }) {
  const day = <span className="w-10 shrink-0 text-sm text-un1t-subtle">{DAY_LABELS[dow]}</span>
  if (!template) {
    return canEdit ? (
      <button
        type="button"
        onClick={() => onOpen()}
        aria-label={`Add a checklist for ${ROLE_LABELS[role]}, ${DAY_LABELS[dow]}`}
        className={`${CELL} ${CELL_BUTTON} min-h-[44px] border-dashed border-un1t-border text-un1t-subtle hover:text-un1t-text`}
      >
        {day}
        <span className="inline-flex items-center gap-1 text-sm"><Plus className="h-4 w-4" aria-hidden="true" /> Add</span>
      </button>
    ) : (
      <div className={`${CELL} min-h-[44px] border-dashed border-un1t-border`}>
        {day}
        <span className="text-sm text-un1t-subtle">None</span>
      </div>
    )
  }
  const count = template.items?.length || 0
  const words = (
    <>
      {day}
      <span className="min-w-0 flex-1 break-words text-sm font-semibold text-un1t-text max-lg:min-w-0 lg:w-full">{template.name}</span>
      <span className="shrink-0 text-sm text-un1t-subtle">{count} item{count === 1 ? '' : 's'}</span>
    </>
  )
  return canEdit
    ? <button type="button" onClick={() => onOpen(template)} className={`${CELL} ${CELL_BUTTON} min-h-[44px] border-un1t-border bg-un1t-control`}>{words}</button>
    : <div className={`${CELL} min-h-[44px] border-un1t-border bg-un1t-control`}>{words}</div>
}

// ──────────────────────────────────────────────────────────────
// Drawer — create or edit a single template
// ──────────────────────────────────────────────────────────────

function TemplateDrawer({ editing, onClose, onSaved }) {
  const isEdit = editing.mode === 'edit'
  const [name, setName] = useState(editing.template?.name || '')
  const [items, setItems] = useState(
    (editing.template?.items || []).map((i) => ({ id: i.id, label: i.label }))
  )
  const [saving, setSaving] = useState(false)
  const [disabling, setDisabling] = useState(false)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  function setItem(idx, label) {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, label } : it)))
  }
  function addItem() {
    setItems((prev) => [...prev, { label: '' }])
  }
  function removeItem(idx) {
    setItems((prev) => prev.filter((_, i) => i !== idx))
  }
  function moveItem(idx, delta) {
    setItems((prev) => {
      const target = idx + delta
      if (target < 0 || target >= prev.length) return prev
      const next = prev.slice()
      const tmp = next[idx]
      next[idx] = next[target]
      next[target] = tmp
      return next
    })
  }

  async function save() {
    setError(null)
    setSaving(true)
    try {
      const cleanedItems = items
        .map((i) => ({ ...i, label: (i.label || '').trim() }))
        .filter((i) => i.label.length > 0)

      const body = isEdit
        ? { name: name.trim(), items: cleanedItems }
        : {
            role:        editing.role,
            day_of_week: editing.dow,
            name:        name.trim(),
            items:       cleanedItems,
          }

      const url = isEdit
        ? `/api/checklists/templates/${editing.template.id}`
        : '/api/checklists/templates'
      const method = isEdit ? 'PATCH' : 'POST'
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Save failed (${r.status})`)
        return
      }
      await onSaved()
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setSaving(false)
    }
  }

  async function disableTemplate() {
    if (!editing.template?.id) return
    if (!(await ask({
      title: 'Remove this template?',
      body: "Coaches won't see it from their next shift onward.",
      confirmLabel: 'Remove it',
      danger: true,
    }))) return
    setDisabling(true)
    try {
      const r = await fetch(`/api/checklists/templates/${editing.template.id}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Delete failed (${r.status})`)
        return
      }
      await onSaved()
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setDisabling(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${isEdit ? 'Edit checklist' : 'New checklist'}: ${ROLE_LABELS[editing.role]}, ${DAY_LABELS[editing.dow]}`}
      footer={
        <>
          {isEdit && (
            <Button variant="danger" className="mr-auto max-md:h-11" onClick={disableTemplate} loading={disabling} disabled={saving}>Remove</Button>
          )}
          <Button variant="secondary" className="max-md:h-11" onClick={onClose}>Cancel</Button>
          <Button className="max-md:h-11" onClick={save} loading={saving} disabled={name.trim().length === 0}>
            {isEdit ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field id="checklist-name" label="Name">
          {(props) => (
            <input
              {...props}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={`e.g. ${DAY_LABELS[editing.dow]} ${ROLE_LABELS[editing.role].toLowerCase()} closer`}
              maxLength={100}
              className={`${INPUT} w-full`}
            />
          )}
        </Field>

        <div>
          <h3 className="mb-2 text-sm font-medium text-un1t-text">Items</h3>
          {items.length === 0 ? (
            <p className="mb-3 text-sm text-un1t-subtle">No items yet. Add one to get started.</p>
          ) : (
            <ul className="mb-3 space-y-2">
              {items.map((it, idx) => (
                <li key={it.id || idx} className="flex items-center gap-1">
                  <Button variant="ghost" size="icon" className="max-md:h-11 max-md:w-11" onClick={() => moveItem(idx, -1)} disabled={idx === 0} aria-label={`Move item ${idx + 1} up`}>
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <input
                    type="text"
                    value={it.label}
                    onChange={(e) => setItem(idx, e.target.value)}
                    placeholder={`Item ${idx + 1}`}
                    aria-label={`Item ${idx + 1}`}
                    maxLength={200}
                    className={`${INPUT} flex-1`}
                  />
                  <Button variant="ghost" size="icon" className="max-md:h-11 max-md:w-11" onClick={() => removeItem(idx)} aria-label={`Remove item ${idx + 1}`}>
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button variant="secondary" size="sm" className="max-md:h-11" onClick={addItem} icon={Plus}>Add item</Button>
        </div>

        {error && <NoteStrip>{error}</NoteStrip>}
      </div>
      {askDialog}
    </Modal>
  )
}
