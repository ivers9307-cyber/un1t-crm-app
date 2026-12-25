'use client'
// How this studio runs its Hyrox classes: the house style, the charter and the
// saved example sessions. The planner holds the values and saves them.

import { useState } from 'react'
import { Check, ChevronRight, X, Plus } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { INPUT } from '@/components/field-classes'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import { MAX_STORED_EXAMPLE_CHARS } from '@/lib/hyrox/constants'

export default function HouseStylePanel({ unreadable, houseStyle, onHouseStyle, charter, onCharter, examples, onAddExample, onRemoveExample, saving, saved, error, onSave }) {
  const [addingExample, setAddingExample] = useState(false)
  const [newExampleLabel, setNewExampleLabel] = useState('')
  const [newExampleText, setNewExampleText] = useState('')

  function closeAdd() {
    setNewExampleLabel('')
    setNewExampleText('')
    setAddingExample(false)
  }
  function add() {
    if (!newExampleText.trim()) return
    onAddExample(newExampleLabel, newExampleText)
    closeAdd()
  }

  return (
    <details className="group mb-6 rounded-xl border border-un1t-border bg-un1t-surface green:rounded-[16px] green:border-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-4 sm:px-5">
        <div className="flex-1 min-w-0">
          <div className="text-base font-semibold text-un1t-text">House style &amp; examples</div>
          <div className="mt-0.5 text-sm text-un1t-subtle">
            Teach the generator how this studio actually runs its classes.
          </div>
        </div>
        <ChevronRight size={18} className="shrink-0 text-un1t-subtle transition-transform group-open:rotate-90" aria-hidden="true" />
      </summary>

      {unreadable ? (
        <div className="border-t border-un1t-border p-4 sm:p-5">
          <ReadFailedNote what="the house style and examples" href="/hyrox" />
        </div>
      ) : (
        <div className="border-t border-un1t-border p-4 sm:p-5 space-y-4">
          <Field
            id="hyrox-house-style"
            label="House style"
            hint="How you run your classes: structure, cue language, favoured formats, equipment, terminology, do's and don'ts."
          >
            {(props) => (
              <textarea
                {...props}
                rows={5}
                maxLength={8000}
                value={houseStyle}
                onChange={(e) => onHouseStyle(e.target.value)}
                placeholder="e.g. Partner relays most weeks, loud counted cueing, always finish with a team effort."
                className={`${INPUT} w-full`}
              />
            )}
          </Field>

          <Field
            id="hyrox-settings-charter"
            label="Charter"
            hint="The hard design rules every session is self-checked against. Blank uses the default charter."
          >
            {(props) => (
              <textarea
                {...props}
                rows={6}
                maxLength={8000}
                value={charter}
                onChange={(e) => onCharter(e.target.value)}
                placeholder="Leave blank to use the default charter."
                className={`${INPUT} w-full`}
              />
            )}
          </Field>

          <div>
            <span className="block text-sm font-medium text-un1t-text mb-1">Example sessions</span>
            {examples.length === 0 ? (
              <p className="mb-2 text-sm text-un1t-subtle">
                No saved examples yet. Add one below, or use &quot;Save as style example&quot; on a session in the review drawer.
              </p>
            ) : (
              <ul className="mb-2 divide-y divide-un1t-border border-y border-un1t-border">
                {examples.map((ex, i) => (
                  <li key={ex.id || i} className="flex items-start justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-un1t-text">{ex.label || 'Example'}</p>
                      <p className="line-clamp-2 text-sm text-un1t-subtle">
                        {ex.text.length > 160 ? `${ex.text.slice(0, 160)}…` : ex.text}
                      </p>
                    </div>
                    <Button variant="ghost" size="icon" icon={X} className="shrink-0 max-md:h-11 max-md:w-11" onClick={() => onRemoveExample(i)} aria-label="Remove example" />
                  </li>
                ))}
              </ul>
            )}

            {addingExample ? (
              <div className="space-y-2">
                <input
                  type="text"
                  value={newExampleLabel}
                  onChange={(e) => setNewExampleLabel(e.target.value)}
                  placeholder="Label (e.g. Wed engine session)"
                  aria-label="Example label"
                  className={`${INPUT} w-full`}
                />
                <textarea
                  rows={4}
                  maxLength={MAX_STORED_EXAMPLE_CHARS}
                  value={newExampleText}
                  onChange={(e) => setNewExampleText(e.target.value)}
                  placeholder="Paste the session text."
                  aria-label="Example session text"
                  className={`${INPUT} w-full`}
                />
                <div className="flex gap-2">
                  <Button type="button" size="sm" className="max-md:h-11" variant="secondary" disabled={!newExampleText.trim()} onClick={add}>
                    Add
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    className="max-md:h-11"
                    variant="ghost"
                    onClick={closeAdd}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <Button type="button" size="sm" className="max-md:h-11" variant="ghost" icon={Plus} onClick={() => setAddingExample(true)}>
                Add example
              </Button>
            )}
          </div>

          {error && (
            <NoteStrip>{error}</NoteStrip>
          )}

          <div className="flex items-center gap-3 pt-1">
            <Button type="button" className="max-md:h-11" loading={saving} onClick={onSave}>
              Save
            </Button>
            {saved && (
              <span className="inline-flex items-center gap-1 text-sm font-medium text-tone-mint-ink">
                <Check size={16} aria-hidden="true" /> Saved
              </span>
            )}
          </div>
        </div>
      )}
    </details>
  )
}
