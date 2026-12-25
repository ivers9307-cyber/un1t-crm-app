'use client'

// EQUIP-MAINT.2 — the inspection run itself: a Modal that opens (or
// resumes) a draft, walks the inspector through the snapshot's
// checklist, and submits.
//
// Each Pass/Fail choice PATCHes the draft immediately (so a closed tab
// or dropped connection loses at most one tick), and the PATCH
// response — the full updated inspection row — becomes the new local
// source of truth for `draft.results`. Submit posts every result
// together as JSON, inside the same multipart request as the photos
// and the out-of-service flag.

import { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { Button, Field, Loading, Modal } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'

const MAX_PHOTOS = 3

function orderedItems(draft) {
  if (!draft?.items) return []
  return [...draft.items].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
}

export default function InspectionRunner({ equipmentId, equipmentName, onClose, onSubmitted }) {
  const [draft, setDraft] = useState(null)
  const [openError, setOpenError] = useState(null)
  const [opening, setOpening] = useState(true)

  const [editingNoteFor, setEditingNoteFor] = useState(null) // itemId currently showing its note textarea
  const [noteDrafts, setNoteDrafts] = useState({})           // itemId -> in-progress note text
  const [tickingId, setTickingId] = useState(null)
  const [tickErrors, setTickErrors] = useState({})
  const [missingIds, setMissingIds] = useState(new Set())

  const [overallNote, setOverallNote] = useState('')
  const [takeOutOfService, setTakeOutOfService] = useState(false)
  const [photos, setPhotos] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(null)

  useEffect(() => {
    let alive = true
    async function open() {
      setOpening(true)
      setOpenError(null)
      try {
        const res = await fetch(`/api/equipment/${equipmentId}/inspection`, { method: 'POST' })
          .then((r) => r.json())
        if (!alive) return
        if (res.success) setDraft(res.data)
        else setOpenError(res.error || 'Failed to open the inspection.')
      } catch (err) {
        // Without this catch, a network failure never reaches
        // setOpening(false) and the modal spins forever.
        if (alive) setOpenError(err.message || 'Failed to open the inspection.')
      } finally {
        if (alive) setOpening(false)
      }
    }
    open()
    return () => { alive = false }
  }, [equipmentId])

  const results = draft?.results || {}
  const hasAnyFail = Object.values(results).some((r) => r?.state === 'fail')

  // A fail was undone (switched back to pass, or resolved) — the
  // out-of-service flag no longer means anything, so don't leave a
  // stale checked-but-disabled control.
  useEffect(() => {
    if (!hasAnyFail) setTakeOutOfService(false)
  }, [hasAnyFail])

  async function tick(itemId, state, note) {
    setTickingId(itemId)
    setTickErrors((e) => ({ ...e, [itemId]: null }))
    try {
      const res = await fetch(`/api/equipment/inspections/${draft.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemId, state, ...(state === 'fail' ? { note } : {}) }),
      }).then((r) => r.json())
      if (!res.success) {
        setTickErrors((e) => ({ ...e, [itemId]: res.error || 'Failed to save.' }))
        return
      }
      setDraft((d) => ({ ...d, results: res.data.results }))
      setMissingIds((s) => {
        if (!s.has(itemId)) return s
        const next = new Set(s)
        next.delete(itemId)
        return next
      })
      if (editingNoteFor === itemId) setEditingNoteFor(null)
    } catch (err) {
      setTickErrors((e) => ({ ...e, [itemId]: err.message || 'Network error.' }))
    } finally {
      setTickingId(null)
    }
  }

  function markPass(itemId) {
    tick(itemId, 'pass')
  }

  function startFail(itemId) {
    setNoteDrafts((d) => ({ ...d, [itemId]: d[itemId] ?? results[itemId]?.note ?? '' }))
    setEditingNoteFor(itemId)
  }

  function saveFail(itemId) {
    const note = (noteDrafts[itemId] || '').trim()
    if (!note) return
    tick(itemId, 'fail', note)
  }

  function handlePhotoChange(e) {
    const files = Array.from(e.target.files || [])
    setPhotos(files.slice(0, MAX_PHOTOS))
  }

  function removePhoto(idx) {
    setPhotos((p) => p.filter((_, i) => i !== idx))
  }

  async function submit() {
    setSubmitError(null)
    setMissingIds(new Set())
    setSubmitting(true)
    try {
      const form = new FormData()
      form.append('results', JSON.stringify(draft.results || {}))
      form.append('note', overallNote.trim())
      form.append('takeOutOfService', String(takeOutOfService))
      photos.slice(0, MAX_PHOTOS).forEach((file, i) => form.append(`photo_${i}`, file))

      const res = await fetch(`/api/equipment/inspections/${draft.id}/submit`, {
        method: 'POST',
        body: form,
      }).then((r) => r.json())

      if (!res.success) {
        setSubmitError(res.error || 'Failed to submit the inspection.')
        if (Array.isArray(res.missing)) setMissingIds(new Set(res.missing))
        return
      }
      onSubmitted?.()
    } catch (err) {
      setSubmitError(err.message || 'Network error.')
    } finally {
      setSubmitting(false)
    }
  }

  const items = orderedItems(draft)
  const ready = !opening && !openError && draft

  return (
    <Modal
      open
      onClose={onClose}
      title={equipmentName ? `Inspect ${equipmentName}` : 'Inspection'}
      size="lg"
      footer={
        <>
          <Button variant="secondary" className="max-md:h-12" onClick={onClose}>Cancel</Button>
          <Button className="max-md:h-12 max-md:flex-1" onClick={submit} loading={submitting} disabled={!ready}>Submit</Button>
        </>
      }
    >
      {opening && <Loading label="Opening the inspection" />}

      {openError && <NoteStrip>We couldn&rsquo;t open this inspection. {openError} Close this and press Inspect to try again.</NoteStrip>}

      {ready && (
        <div className="space-y-5">
          <p className="text-sm text-un1t-subtle">{items.filter((i) => results[i.id]?.state).length} of {items.length} checks marked. Each one saves as you go.</p>
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {items.map((item) => {
              const result = results[item.id]
              const isPass = result?.state === 'pass'
              const isFail = result?.state === 'fail'
              const editing = editingNoteFor === item.id
              const missing = missingIds.has(item.id)
              const tickError = tickErrors[item.id]

              return (
                <li key={item.id} className="space-y-2 py-3.5">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="min-w-0 break-words text-base font-medium text-un1t-text sm:text-sm green:sm:text-[15px]">{item.label}</p>
                    <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex">
                      <Button
                        className="max-sm:h-12"
                        variant={isPass ? 'primary' : 'secondary'}
                        icon={isPass ? Check : undefined}
                        aria-pressed={isPass}
                        onClick={() => markPass(item.id)}
                        loading={tickingId === item.id && !editing}
                      >
                        Pass
                      </Button>
                      <Button
                        className="max-sm:h-12"
                        variant={isFail ? 'danger' : 'secondary'}
                        icon={isFail ? X : undefined}
                        aria-pressed={isFail}
                        onClick={() => startFail(item.id)}
                      >
                        Fail
                      </Button>
                    </div>
                  </div>

                  {missing && <p className="text-sm font-medium text-tone-apricot-ink">Mark this check before submitting.</p>}
                  {tickError && <p role="alert" className="text-sm text-tone-rose-ink">{tickError}</p>}

                  {editing && (
                    <div className="space-y-2">
                      <textarea
                        autoFocus
                        rows={2}
                        maxLength={500}
                        aria-label={`What is wrong: ${item.label}`}
                        className={`${INPUT} w-full`}
                        placeholder="What's wrong? (required)"
                        value={noteDrafts[item.id] || ''}
                        onChange={(e) => setNoteDrafts((d) => ({ ...d, [item.id]: e.target.value }))}
                      />
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" className="max-md:h-11" onClick={() => setEditingNoteFor(null)}>Cancel</Button>
                        <Button
                          variant="danger"
                          className="max-md:h-11"
                          onClick={() => saveFail(item.id)}
                          disabled={!(noteDrafts[item.id] || '').trim()}
                          loading={tickingId === item.id}
                        >
                          Save fault
                        </Button>
                      </div>
                    </div>
                  )}

                  {isFail && !editing && <p className="break-words text-sm text-un1t-subtle">{result.note}</p>}
                </li>
              )
            })}
          </ul>

          <div className="space-y-4">
            <Field
              id="inspection-photos"
              label="Photos"
              hint={hasAnyFail
                ? `Up to ${MAX_PHOTOS} photos of the fault.`
                : 'You can add photos once a check has failed.'}
            >
              <input
                id="inspection-photos"
                type="file"
                accept="image/*"
                multiple
                disabled={!hasAnyFail}
                onChange={handlePhotoChange}
                className="block min-h-[44px] w-full text-sm text-un1t-text file:mr-3 file:h-11 file:rounded-lg file:border file:border-solid file:border-un1t-border file:bg-un1t-surface file:px-4 file:text-sm file:font-medium file:text-un1t-text disabled:opacity-50"
              />
              {photos.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {photos.map((f, i) => (
                    <li key={`${f.name}-${i}`} className="flex items-center justify-between gap-3 text-sm text-un1t-subtle">
                      <span className="min-w-0 truncate">{f.name}</span>
                      <Button variant="ghost" size="sm" className="max-md:h-11" onClick={() => removePhoto(i)}>Remove</Button>
                    </li>
                  ))}
                </ul>
              )}
            </Field>

            <Field id="inspection-note" label="Overall note" hint="Optional. Included on the fault report, if there is one.">
              <textarea
                id="inspection-note"
                rows={2}
                maxLength={1000}
                className={`${INPUT} w-full`}
                value={overallNote}
                onChange={(e) => setOverallNote(e.target.value)}
              />
            </Field>

            <label className="flex min-h-[44px] items-center gap-3 text-sm text-un1t-text">
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-un1t-accent"
                checked={takeOutOfService}
                disabled={!hasAnyFail}
                onChange={(e) => setTakeOutOfService(e.target.checked)}
              />
              <span>
                Take out of service
                {!hasAnyFail && <span className="text-un1t-subtle"> (only available once a check has failed)</span>}
              </span>
            </label>

            {submitError && <NoteStrip>{submitError}</NoteStrip>}
          </div>
        </div>
      )}
    </Modal>
  )
}
