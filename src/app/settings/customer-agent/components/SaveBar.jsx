'use client'

// MIASETTINGS.2d — the one save bar for Mia's studio settings. It shows how
// many unsaved changes there are, Discard and Save, any holds (each a button
// that opens the section to fix), the save error, and "Saved" for four
// seconds after a save.
// With nothing to say it is a quiet strip ("No unsaved changes") and Save
// stays enabled, so saving with no edits keeps working.
//   count     unsaved changes (dirty.js changedFieldCount)
//   holds     [{ section, message }]
//   savedAt   ms epoch of the last good save, or null
//   onCard    the bar sits inside a grey card, so it takes the card's colour
//   saveLabel the Save button's text (default "Save")

import { useEffect, useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Tag } from '@/components/ui'
import { TOUCH } from '@/components/staff-form/parts'
import { SECTIONS } from '../sections'

const SAVED_MS = 4000
const FIX_LINK = 'text-left font-medium underline underline-offset-4 max-md:min-h-[44px]'
const LABELS = Object.fromEntries(SECTIONS.map((s) => [s.key, s.label]))

export default function SaveBar({
  count, holds = [], saving = false, savedAt = null, error = null,
  onSave, onDiscard, onGoTo, saveLabel = 'Save', errorLink = null, onCard = false,
}) {
  const [showSaved, setShowSaved] = useState(false)
  useEffect(() => {
    if (!savedAt) { setShowSaved(false); return undefined }
    const left = SAVED_MS - (Date.now() - savedAt)
    if (left <= 0) { setShowSaved(false); return undefined }
    setShowSaved(true)
    const t = setTimeout(() => setShowSaved(false), left)
    return () => clearTimeout(t)
  }, [savedAt])

  const idle = count === 0 && !showSaved
  return (
    <div role="region" aria-label="Save settings"
      className={`sticky bottom-0 z-10 mt-6 space-y-3 border-t border-un1t-border py-3 ${onCard ? 'bg-un1t-surface' : 'bg-un1t-bg'}`}>
      {error && (
        <NoteStrip>
          <p>{error}</p>
          {errorLink && (
            <button type="button" onClick={() => onGoTo?.(errorLink.section)} className={FIX_LINK}>
              {`${errorLink.message} in ${LABELS[errorLink.section] || errorLink.section}`}
            </button>
          )}
        </NoteStrip>
      )}
      {holds.length > 0 && (
        <NoteStrip tone="apricot">
          <p>Fix this before you save:</p>
          <ul>
            {holds.map((h) => (
              <li key={`${h.section}:${h.message}`}>
                <button type="button" onClick={() => onGoTo?.(h.section)} className={FIX_LINK}>
                  {`${h.message} in ${LABELS[h.section] || h.section}`}
                </button>
              </li>
            ))}
          </ul>
        </NoteStrip>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {count > 0 && (
          <span className="text-sm font-medium text-un1t-text">{count === 1 ? '1 unsaved change' : `${count} unsaved changes`}</span>
        )}
        {idle && <span className="text-sm text-un1t-subtle">No unsaved changes</span>}
        {count === 0 && showSaved && <Tag tone="mint">Saved</Tag>}
        <span className="flex-1" />
        {count > 0 && (
          <Button variant="secondary" className={TOUCH} onClick={onDiscard} disabled={saving}>Discard</Button>
        )}
        <Button className={TOUCH} onClick={onSave} loading={saving} disabled={holds.length > 0}>
          {saving ? 'Saving…' : saveLabel}
        </Button>
      </div>
    </div>
  )
}
