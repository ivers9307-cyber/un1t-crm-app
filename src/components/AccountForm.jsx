'use client'

// Client-side form for /account preferences. Currently a single
// choice (landing preference) — additional self-service prefs
// would slot in here as additional sections.
//
// On save: PATCH /api/me/preferences with { landing_preference }.
// The choices are disabled while the request is in flight; success
// shows a brief confirmation, error shows the server message.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import NoteStrip from '@/components/NoteStrip'
import { Button, Tag } from '@/components/ui'
import { changeProblem } from '@/components/money/answers'
import { HINT, LABEL, Panel, SavedTag } from './account/parts'
import { LANDING_PREFERENCE_OPTIONS } from '@shared/permissions'

export default function AccountForm({ initialPreference, allowed }) {
  const router = useRouter()
  const [preference, setPreference] = useState(initialPreference || 'auto')
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null) // 'saved' | 'error'
  const [error, setError] = useState(null)

  // Dirty flag — we only show the Save button when something changed.
  const dirty = preference !== (initialPreference || 'auto')

  async function handleSave() {
    setSaving(true); setStatus(null); setError(null)
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ landing_preference: preference }),
      })
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Failed to save')
      setStatus('saved')
      // Refresh server-rendered pages so the new preference takes
      // effect immediately on the next visit to /dashboard.
      router.refresh()
      setTimeout(() => setStatus(null), 2500)
    } catch (e) {
      setStatus('error')
      setError(changeProblem(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Panel
      title="Default landing page"
      hint="The page you see first when you open the CRM on web. On mobile this picks which dashboard the Dashboard tab opens on."
    >
      <div role="radiogroup" aria-label="Default landing page" className="space-y-2">
        {LANDING_PREFERENCE_OPTIONS.map((opt) => {
          const isAllowed = allowed[opt.value]
          const selected = preference === opt.value
          return (
            <label
              key={opt.value}
              className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${
                isAllowed ? 'cursor-pointer hover:border-un1t-muted' : 'cursor-not-allowed'
              } ${selected && isAllowed ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-un1t-bg'}`}
            >
              <input
                type="radio"
                name="landing_preference"
                value={opt.value}
                checked={selected}
                disabled={!isAllowed || saving}
                onChange={() => isAllowed && setPreference(opt.value)}
                className="mt-1 h-4 w-4 shrink-0 accent-un1t-accent"
              />
              <span className="min-w-0">
                <span className={`flex flex-wrap items-center gap-2 ${LABEL} ${isAllowed ? '' : 'text-un1t-subtle'}`}>
                  {opt.label}
                  {!isAllowed && opt.value !== 'auto' && <Tag>Not available at this studio</Tag>}
                </span>
                <span className={`mt-0.5 block ${HINT}`}>{opt.hint}</span>
              </span>
            </label>
          )
        })}
      </div>
      {status === 'error' && <NoteStrip>{error}</NoteStrip>}
      <div className="flex items-center gap-3">
        <Button type="button" onClick={handleSave} loading={saving} disabled={!dirty}>{saving ? 'Saving…' : 'Save'}</Button>
        <SavedTag show={status === 'saved'} />
      </div>
    </Panel>
  )
}
