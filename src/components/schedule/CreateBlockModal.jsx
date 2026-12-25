'use client'

import { useState } from 'react'
import { Button, Modal } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { TOUCH } from './rota-styles'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'

// ROSTERLOAD.1 — `unavailableReason`: the template list failed to load, so
// the modal says so and cannot submit, instead of an empty dropdown.
export default function CreateBlockModal({ date, templates, unavailableReason = null, onCreate, onClose }) {
  const [templateId, setTemplateId] = useState('')
  const [saving, setSaving] = useState(false)
  const dayLabel = new Date(date + 'T00:00:00').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long' })

  async function handleClick() {
    if (!templateId) return
    setSaving(true)
    await onCreate(templateId)
    setSaving(false)
  }

  return (
    <Modal open onClose={onClose} title={`Add a shift slot, ${dayLabel}`} dismissOnBackdrop={!templateId}>
      <div>
        <p className="mb-3 text-sm text-un1t-subtle">
          Adds a one-off shift for this day. To make it run every week, edit the template and add this weekday to its days.
        </p>
        <div>
          <label htmlFor="create-block-template" className="mb-1 block text-sm font-medium text-un1t-text">Template *</label>
          {unavailableReason && (
            <p className="mb-2 rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">{unavailableReason}</p>
          )}
          <select id="create-block-template" value={templateId} onChange={e => setTemplateId(e.target.value)} disabled={Boolean(unavailableReason)} className={`w-full ${INPUT}`}>
            <option value="">Select template...</option>
            {templates.map(t => (
              <option key={t.id} value={t.id}>{t.name} ({formatTime(t.start_time)}–{formatTime(t.end_time)})</option>
            ))}
          </select>
        </div>
        <Button
          onClick={handleClick}
          disabled={!templateId || saving}
          className={`mt-4 w-full ${TOUCH}`}
        >
          {saving ? 'Adding...' : 'Add slot'}
        </Button>
      </div>
    </Modal>
  )
}
