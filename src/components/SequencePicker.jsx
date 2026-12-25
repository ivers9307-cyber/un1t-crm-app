'use client'

// Reusable sequence picker — used by every "Add to sequence" affordance:
//   - ContactActions  (single contact, popover)
//   - DealCard menu   (single contact via the deal's contact_id, popover)
//   - ContactsTable   (bulk select, modal)
//
// Props:
//   contactIds : string[]   — one or more contact UUIDs to enrol
//   locationId : string     — the active location's UUID (for filtering sequences)
//   variant    : 'popover' | 'modal'  — controls width + max-height. Default popover.
//   onClose    : () => void — called when user dismisses or after success
//   onSuccess  : ({ enrolled, skipped, ignored_invalid, sequence }) => void — optional toast hook
//
// Behaviour:
//   - Fetches /api/sequences?location_id=X on mount (no caching — sequence list
//     changes infrequently but is cheap enough to refetch each open).
//   - Lists every sequence with status='active', regardless of trigger_type, with
//     a small badge telling the operator what the trigger usually is. Manual
//     sequences are the obvious enrol target; the others are still usable when
//     you need to push someone into an automated flow ad-hoc.
//   - On click, POSTs to /api/sequences/[id]/enrol. The endpoint dedupes
//     already-enrolled contacts (UNIQUE partial idx on (sequence_id, contact_id)
//     where status='active') so this is idempotent.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronLeft, Loader2, X } from 'lucide-react'
import { Button, Loading, Stat, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'

// How an automation usually starts, in a word or two.
const TRIGGER_WORDS = {
  manual: 'Manual',
  booking_created: 'Booking',
  status_change: 'Status change',
  event_reminder: 'Event reminder',
  tag_added: 'Tag',
  audience_match: 'Audience',
  contact_created: 'New lead',
  un1t_account_created: 'New account',
}

const triggerWord = (t) => {
  const words = TRIGGER_WORDS[t] || String(t || 'manual').replace(/_/g, ' ')
  return words[0].toUpperCase() + words.slice(1)
}

// SEQPAGEGATE.1: the enrol route answers a missing sequence and another
// studio's with the same 404 'Not found'. To the operator that means the
// automation was deleted (or moved) since the list loaded; say so, in plain
// words (no em-dash). Checked before parsing, so a non-JSON 404 reads the same.
export const SEQUENCE_GONE_MESSAGE = 'This automation no longer exists.'

export default function SequencePicker({ contactIds, locationId, variant = 'popover', onClose, onSuccess }) {
  const [sequences, setSequences] = useState(null)
  const [loadError, setLoadError] = useState(null)
  // Two-step flow:
  //   step='picking'  — list of sequences, click one to fetch preview
  //   step='preview'  — preview screen with Confirm / Back
  //   step='done'     — success state showing the enrol summary
  const [step, setStep] = useState('picking')
  const [busy, setBusy] = useState(false)
  const [selectedSequence, setSelectedSequence] = useState(null)
  const [preview, setPreview] = useState(null)
  const [result, setResult] = useState(null)

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/sequences?location_id=${encodeURIComponent(locationId)}`)
        const json = await res.json()
        if (cancelled) return
        if (!json.success) {
          setLoadError(json.error || 'Failed to load sequences')
          return
        }
        // Show only active sequences. Drafts/paused/archived shouldn't be
        // enrol targets — there's no live runner to pick them up.
        const active = (json.sequences || []).filter(s => s.status === 'active')
        // Order: manual first (the most common enrol target), then by name.
        active.sort((a, b) => {
          if (a.trigger_type === 'manual' && b.trigger_type !== 'manual') return -1
          if (b.trigger_type === 'manual' && a.trigger_type !== 'manual') return 1
          return a.name.localeCompare(b.name)
        })
        setSequences(active)
      } catch (e) {
        if (!cancelled) setLoadError(e.message || 'Network error')
      }
    }
    load()
    return () => { cancelled = true }
  }, [locationId])

  // Step 1 → 2: Click a sequence in the picker, fetch the dry-run
  // preview from the API, transition to the preview screen.
  async function loadPreview(sequence) {
    setBusy(true)
    setSelectedSequence(sequence)
    setPreview(null)
    setResult(null)
    try {
      const res = await fetch(`/api/sequences/${sequence.id}/enrol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_ids: contactIds, source_ref: 'ui', dry_run: true }),
      })
      if (res.status === 404) {
        setResult({ error: SEQUENCE_GONE_MESSAGE })
        return
      }
      const json = await res.json()
      if (!json.success) {
        setResult({ error: json.error || 'Preview failed' })
        return
      }
      setPreview(json)
      setStep('preview')
    } catch (e) {
      setResult({ error: e.message || 'Network error' })
    } finally {
      setBusy(false)
    }
  }

  // Step 2 → 3: User confirmed on the preview screen, fire the real
  // enrol call and show the success summary.
  async function confirmEnrol() {
    if (!selectedSequence) return
    setBusy(true)
    setResult(null)
    try {
      const res = await fetch(`/api/sequences/${selectedSequence.id}/enrol`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_ids: contactIds, source_ref: 'ui' }),
      })
      if (res.status === 404) {
        setResult({ error: SEQUENCE_GONE_MESSAGE })
        return
      }
      const json = await res.json()
      if (!json.success) {
        setResult({ error: json.error || 'Enrol failed' })
        return
      }
      const summary = {
        enrolled: json.enrolled ?? 0,
        skipped: json.skipped ?? 0,
        ignored_invalid: json.ignored_invalid ?? 0,
        sequence: selectedSequence,
      }
      setResult(summary)
      setStep('done')
      onSuccess?.(summary)
    } catch (e) {
      setResult({ error: e.message || 'Network error' })
    } finally {
      setBusy(false)
    }
  }

  function backToPicker() {
    setStep('picking')
    setPreview(null)
    setSelectedSequence(null)
    setResult(null)
  }

  const widthCls = variant === 'modal' ? 'w-[min(32rem,calc(100vw-2rem))]' : 'w-80'
  const maxHCls = variant === 'modal' ? 'max-h-[60vh]' : 'max-h-96'

  return (
    <div className={`rounded-xl border border-un1t-border bg-un1t-bg p-4 text-left shadow-lg green:rounded-[16px] ${widthCls}`}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base font-semibold text-un1t-text">Add to sequence</p>
          <p className="text-sm text-un1t-subtle">{contactIds.length} contact{contactIds.length === 1 ? '' : 's'}</p>
        </div>
        {onClose && (
          <Button variant="ghost" size="icon" icon={X} onClick={onClose} aria-label="Close" className="-mr-2 -mt-1 max-md:h-11 max-md:w-11" />
        )}
      </div>

      {/* Step 3: Success summary after a real enrol. */}
      {step === 'done' && result && !result.error && (
        <div role="status" className="flex items-start gap-2 rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">
          <Check size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 break-words">
            Added to <span className="font-semibold">{result.sequence.name}</span>:
            {' '}{result.enrolled} enrolled
            {result.skipped > 0 && `, ${result.skipped} already active`}
            {result.ignored_invalid > 0 && `, ${result.ignored_invalid} not at this location`}.
          </div>
        </div>
      )}

      {/* Errors at any step. */}
      {result?.error && <NoteStrip className="mb-3">{result.error}</NoteStrip>}

      {/* Step 2: Preview screen with confirm/back. */}
      {step === 'preview' && preview && (
        <PreviewPanel
          preview={preview}
          sequence={selectedSequence}
          contactCount={contactIds.length}
          // Shorter in the window, which does not scroll, so Enrol stays on screen.
          maxHCls={variant === 'modal' ? 'max-h-[min(35vh,calc(100vh-31rem))]' : maxHCls}
          busy={busy}
          onConfirm={confirmEnrol}
          onBack={backToPicker}
        />
      )}

      {/* Step 1: Sequence list. Shown when not previewing or done. */}
      {step === 'picking' && (
        <>
          {loadError && <NoteStrip>{loadError}</NoteStrip>}

          {!loadError && sequences === null && <Loading inline size="sm" label="Loading sequences…" />}

          {sequences && sequences.length === 0 && (
            <p className="text-sm text-un1t-subtle">
              No active sequences at this location.{' '}
              <Link href="/automations" className={TEXT_LINK}>Create one</Link>
            </p>
          )}

          {sequences && sequences.length > 0 && (
            <ul className={`divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border ${maxHCls}`}>
              {sequences.map(s => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => loadPreview(s)}
                    disabled={busy}
                    className="min-h-[44px] w-full px-1 py-2.5 text-left transition-colors hover:bg-un1t-control disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="min-w-0 break-words text-sm font-semibold text-un1t-text">{s.name}</span>
                      <Tag tone="plum">{triggerWord(s.trigger_type)}</Tag>
                    </span>
                    {s.description && <span className="mt-0.5 line-clamp-2 text-sm text-un1t-subtle">{s.description}</span>}
                    {busy && selectedSequence?.id === s.id && (
                      <span className="mt-1 flex items-center gap-1.5 text-sm text-un1t-subtle">
                        <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Building preview…
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}

const STATUS_TONE = { eligible: 'mint', already_active: 'apricot', wrong_location: 'neutral' }
const STATUS_LABEL = {
  eligible:        'Eligible',
  already_active:  'Already enrolled',
  wrong_location:  'Not at this studio',
}

// Preview screen — what the operator sees between clicking a sequence
// and committing the enrol. Counts up top, sample list below, sticky
// footer with Confirm / Back. Confirm is disabled when nothing would
// actually be enrolled (everyone already enrolled or invalid).
function PreviewPanel({ preview, sequence, contactCount, maxHCls, busy, onConfirm, onBack }) {
  const nothingToDo = preview.would_enrol === 0

  return (
    <div className="space-y-3">
      <Button variant="ghost" size="sm" icon={ChevronLeft} onClick={onBack} disabled={busy} className="-ml-3 max-md:h-11">Back to sequences</Button>

      <div>
        <p className="break-words text-sm font-semibold text-un1t-text">{sequence.name}</p>
        <p className="text-sm text-un1t-subtle">
          Preview of what will happen when you enrol {contactCount} contact{contactCount === 1 ? '' : 's'}.
        </p>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Will enrol" value={preview.would_enrol} />
        <Stat label="Already in" value={preview.already_active} />
        <Stat label="Not at this studio" value={preview.ignored_invalid} />
      </div>

      {preview.sample && preview.sample.length > 0 && (
        <div>
          <p className="mb-1 text-sm text-un1t-subtle">Showing {preview.sample.length} of {preview.total_requested}</p>
          <ul className={`divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border ${maxHCls}`}>
            {preview.sample.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="break-words font-medium text-un1t-text">{c.name}</div>
                  {c.email && <div className="break-words text-un1t-subtle">{c.email}</div>}
                </div>
                <Tag tone={STATUS_TONE[c.status]} className="shrink-0">{STATUS_LABEL[c.status] || c.status}</Tag>
              </li>
            ))}
          </ul>
        </div>
      )}

      {nothingToDo && (
        <NoteStrip tone="apricot">
          Nothing to enrol. Every selected contact is either already in this sequence or not at this location.
        </NoteStrip>
      )}

      <Button onClick={onConfirm} loading={busy} disabled={busy || nothingToDo} icon={Check} className="w-full max-md:h-11">
        {busy ? 'Enrolling…' : `Enrol ${preview.would_enrol} contact${preview.would_enrol === 1 ? '' : 's'}`}
      </Button>
    </div>
  )
}
