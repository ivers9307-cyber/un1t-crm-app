'use client'

import { useState } from 'react'
import { Button, EmptyState } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'

const CATEGORIES = ['cardio', 'strength', 'conditioning']

export default function ClassCategoriesManager({ locationId, initialSeen }) {
  const [rows, setRows] = useState(initialSeen || [])
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState(null)
  const [error, setError] = useState(null)

  function setCategory(className, category) {
    setSavedAt(null)
    setRows((prev) => prev.map((r) => (r.class_name === className ? { ...r, category: category || null } : r)))
  }

  async function save() {
    setSaving(true); setError(null)
    try {
      const res = await fetch('/api/settings/class-categories', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, entries: rows.map((r) => ({ class_name: r.class_name, category: r.category })) }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'Save failed')
      setSavedAt(Date.now())
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (rows.length === 0) {
    return <EmptyState title="No classes detected yet" description="Once the bridge sees classes (or Glofox occurrences sync), they'll appear here to tag." />
  }

  return (
    <div className="space-y-4">
      <ul className={LIST}>
        {rows.map((r) => (
          <li key={r.class_name} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <span className="min-w-0 flex-[1_1_180px] break-words font-medium text-un1t-text">{r.class_name}</span>
            <div role="group" aria-label={r.class_name} className="flex flex-wrap items-center gap-2">
              {CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={r.category === c}
                  onClick={() => setCategory(r.class_name, r.category === c ? null : c)}
                  className={`${chipClasses(r.category === c)} capitalize`}
                >
                  {c}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>

      {error && <NoteStrip>{error}</NoteStrip>}

      <div className="flex items-center gap-3">
        <Button onClick={save} loading={saving} className="max-md:h-11">{saving ? 'Saving…' : 'Save categories'}</Button>
        <span role="status" className="text-sm font-medium text-tone-mint-ink">{savedAt && !saving ? 'Saved' : ''}</span>
      </div>
    </div>
  )
}
