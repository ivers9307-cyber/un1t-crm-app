'use client'

// CONTACTTAGS.1 — the profile's Tags card.
//
// Two stores, shown apart on purpose:
//   • Manual tags (contacts.tags): removable chips plus an inline "Add tag"
//     box, for viewers who may edit the contact (the page's
//     contactActionGates(...).admin.canEdit, the same gate as the Edit button).
//     Saved through PUT /api/contacts/[id] with the whole new array, exactly
//     like the edit form, so the route's tag_added sequence triggers fire.
//   • Automatic tags (active contact_tags rows): read-only, dashed outline,
//     each with a title saying where it came from. The page passes only named
//     fields (tag, addedAt, description), never the rows.
import { useState } from 'react'
import { X } from 'lucide-react'
import { Button, Card, tagClasses } from '@/components/ui'
import { normaliseManualTag, manualTagProblem, applyManualTagChange } from '@/lib/contact-manual-tags'
import { FIELD, TOUCH } from './profile-ui'

const AUTO_TITLE = 'Set automatically by the CRM from what this person has done (bookings, payments, sign-ups). It cannot be edited here.'

export default function ContactTagsCard({ contactId, initialTags = [], machineTags = [], canEdit = false }) {
  const [tags, setTags] = useState(() => (Array.isArray(initialTags) ? initialTags : []))
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function save(nextTags) {
    setSaving(true)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/${contactId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags: nextTags }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) {
        setError(j.error || `Could not save the tags (${r.status})`)
        return false
      }
      setTags(Array.isArray(j.data?.tags) ? j.data.tags : nextTags)
      return true
    } catch {
      setError('Could not save the tags. Check your connection and try again.')
      return false
    } finally {
      setSaving(false)
    }
  }

  async function add(e) {
    e.preventDefault()
    const tag = normaliseManualTag(draft)
    const problem = manualTagProblem(tag)
    if (problem) { setError(problem); return }
    const change = applyManualTagChange(tags, tag, 'add')
    if (change.tooMany) { setError('A contact can carry at most 50 tags.'); return }
    if (!change.changed) { setDraft(''); setError(null); return }
    if (await save(change.next)) setDraft('')
  }

  async function remove(tag) {
    const change = applyManualTagChange(tags, tag, 'remove')
    if (change.changed) await save(change.next)
  }

  const hasAny = tags.length > 0 || machineTags.length > 0

  return (
    <Card title="Tags" data-testid="contact-tags-card">
      <div className="space-y-4">

      {!hasAny && !canEdit && <p className="text-sm text-un1t-subtle">No tags</p>}

      {(tags.length > 0 || canEdit) && (
        <div>
          <p className="mb-1.5 text-sm text-un1t-subtle">Added by staff</p>
          <ul className="flex flex-wrap gap-1.5" aria-label="Manual tags">
            {tags.length === 0 && <li className="text-sm text-un1t-subtle">None yet</li>}
            {tags.map((t) => (
              <li key={t} className={tagClasses({ className: 'max-w-full max-md:min-h-[36px]' })}>
                <span className="truncate">{t}</span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => remove(t)}
                    disabled={saving}
                    className="-mr-1.5 grid h-6 w-6 shrink-0 place-items-center rounded hover:bg-un1t-control-hover hover:text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent disabled:opacity-50 max-md:h-9 max-md:w-9"
                    aria-label={`Remove tag ${t}`}
                    title="Remove tag"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          {canEdit && (
            <form onSubmit={add} className="mt-3 flex items-center gap-2">
              <label htmlFor={`add-tag-${contactId}`} className="sr-only">Add tag</label>
              <input
                id={`add-tag-${contactId}`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Add tag"
                maxLength={64}
                disabled={saving}
                className={FIELD}
              />
              <Button type="submit" variant="secondary" disabled={saving || !draft.trim()} className={TOUCH}>
                Add
              </Button>
            </form>
          )}
        </div>
      )}

      {machineTags.length > 0 && (
        <div>
          <p className="mb-1.5 text-sm text-un1t-subtle" title={AUTO_TITLE}>Set automatically</p>
          <ul className="flex flex-wrap gap-1.5" aria-label="Automatic tags">
            {machineTags.map((m) => (
              <li
                key={m.tag}
                className="max-w-full break-words rounded-[7px] border border-dashed border-un1t-border px-2 py-0.5 text-sm text-un1t-subtle"
                title={m.description ? `${m.description} Set automatically; not editable here.` : AUTO_TITLE}
              >
                {m.tag}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p role="alert" className="text-sm text-un1t-danger">{error}</p>}
      </div>
    </Card>
  )
}
