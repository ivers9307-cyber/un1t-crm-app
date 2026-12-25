'use client'

import { useEffect, useState } from 'react'
import { Button, Modal, Tag } from '@/components/ui'
import { TOUCH } from './rota-styles'
import { liveAssignments } from '@/lib/roster'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
import { replacePickerCopy } from '@/lib/shift-replace'
import { untimedShiftsLabel } from '@shared/working-time'
import {
  parseCandidatesAnswer, candidateBadges, candidateMeta, candidatesUncheckedNote,
  CANDIDATES_RANKING_NOTE, CANDIDATES_UNRANKED_NOTE,
} from '@shared/candidates'

// CANDIDATES.1 — badge tones from shared/candidates candidateBadges().
const BADGE_TONE = { bad: 'rose', warn: 'apricot', muted: 'neutral' }

// SCHEDULE-MULTI-COACH.1 — the operator picks any number of coaches
// in one shot (checkbox list) rather than re-opening the modal once
// per coach. The handler bundles every pick into a single
// /assignments POST whose response shape lists per-coach outcomes
// so 'one of these is already assigned' becomes a footnote in the
// confirmation rather than an interruption.
//
// ROSTERLOAD.1 — `unavailableReason`: the coach list failed to load, so the
// picker says so and cannot submit, instead of showing an empty list that reads
// as "everyone is already assigned".
//
// CANDIDATES.1 — the list comes from GET /api/schedule/blocks/[id]/candidates:
// every rosterable coach of the block's studio, RANKED (free, on site and a
// lighter week first; on leave or already working then, at ANY studio of the
// organisation, last), with the badges and an hours line. That answer is the
// ONE source of the picker's warnings: it replaced ROSTER-FIX.6c's clash and
// leave badges (this studio's visible range only, block times only), AVAIL.1b's
// availability badge (block times only) and WORKTIME.1's per-open ask, which
// read the same week of shifts for the same rule. One ask per open. Advisory
// everywhere: every row stays tickable. Until the answer lands, or when it
// fails or is not understood (an older server), the picker is this studio's
// staff A–Z with NO warnings, and a note says so, so an unbadged row never
// reads as an all-clear.
//
// REPLACE.1a — mode 'replace' sits on top of this picker: one pick (radio),
// titled for the coach going off (`replacing`), no capacity line (a replace
// keeps the count). The ranked answer's badges are its warnings too.
export default function AssignCoachModal({
  block, staff, unavailableReason = null, onAssign, onClose, restoreFocusRef,
  mode = 'assign', replacing = null,
}) {
  const isReplace = mode === 'replace'
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [saving, setSaving] = useState(false)
  const tmpl = block.shift_templates || {}
  const assignedIds = new Set(liveAssignments(block.shift_assignments).map((a) => a.profile_id))
  const available = staff.filter((s) => !assignedIds.has(s.id))
  const dayLabel = new Date(block.block_date + 'T00:00:00').toLocaleDateString('en-IE', { weekday: 'long', day: 'numeric', month: 'long' })
  const currentCount = liveAssignments(block.shift_assignments).length
  const slotsLeft = Math.max(0, (block.max_coaches || 0) - currentCount)

  // `pending` until the answer lands, so the A–Z list is labelled "Ranking
  // coaches…" rather than read as the ranking. No list (the coach list
  // failed) = nothing to ask, as before.
  const [ranking, setRanking] = useState({ answer: null, pending: true })
  useEffect(() => {
    if (unavailableReason) return undefined
    let cancelled = false
    async function loadCandidates() {
      let json = null
      try {
        const res = await fetch(`/api/schedule/blocks/${encodeURIComponent(block.id)}/candidates`)
        json = res.ok ? await res.json() : null
      } catch {
        json = null
      }
      if (cancelled) return
      setRanking({ answer: parseCandidatesAnswer(json), pending: false })
    }
    loadCandidates()
    return () => { cancelled = true }
  }, [block.id, unavailableReason])
  const ranked = ranking.answer?.ok ? ranking.answer : null
  // Failed and unrecognised read the same here: either way nothing was
  // checked, and the note must say so.
  const rankNote = ranked
    ? candidatesUncheckedNote(ranked.checked, { withQualifications: true }) // QUALS.1: the web shows the badge
    : ranking.pending ? CANDIDATES_RANKING_NOTE : CANDIDATES_UNRANKED_NOTE

  function toggle(id) {
    // REPLACE.1a — replace takes exactly one coach.
    if (isReplace) { setSelectedIds(new Set([id])); return }
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleClick() {
    if (selectedIds.size === 0) return
    setSaving(true)
    await onAssign(Array.from(selectedIds))
    setSaving(false)
  }

  // The server's list when it answered; otherwise the studio's staff A–Z.
  const rows = ranked
    ? ranked.candidates.map((c) => ({ id: c.profile_id, full_name: c.full_name || 'Coach', role: c.role, candidate: c }))
    : available.map((s) => ({ id: s.id, full_name: s.full_name, role: s.role, candidate: null }))

  const pickedName = isReplace ? rows.find((r) => selectedIds.has(r.id))?.full_name : null
  const replaceCopy = isReplace ? replacePickerCopy({ fromName: replacing?.profiles?.full_name, pickedName, saving }) : null
  const overCapacity = !isReplace && selectedIds.size > slotsLeft
  const submitLabel = isReplace
    ? replaceCopy.submit
    : saving
      ? 'Assigning…'
      : selectedIds.size === 0
        ? 'Assign coaches'
        : `Assign ${selectedIds.size} coach${selectedIds.size === 1 ? '' : 'es'}`

  return (
    // ROSTER-FIX.6b — dismissOnBackdrop goes false the moment a coach is
    // ticked: the operator has made a selection they would have to redo.
    <Modal open onClose={onClose} title={isReplace ? replaceCopy.title : 'Assign coaches'} dismissOnBackdrop={selectedIds.size === 0} restoreFocusRef={restoreFocusRef}>
      <div>
        <div className="mb-4 rounded-xl bg-un1t-surface px-4 py-3 text-sm text-un1t-text">
          <div className="font-semibold">{tmpl.name || 'Shift'}, {dayLabel}</div>
          <div className="mt-0.5 text-un1t-subtle">
            {formatTime(block.start_time)}–{formatTime(block.end_time)}
            {!isReplace && <> · {currentCount}/{block.max_coaches} assigned · {slotsLeft} slot{slotsLeft === 1 ? '' : 's'} open</>}
          </div>
        </div>
        <div>
          <p id="assign-coach-label" className="mb-1 text-sm font-semibold text-un1t-text">{isReplace ? replaceCopy.label : 'Pick one or more coaches'}</p>
          {!unavailableReason && rankNote && (
            <p className="mb-2 text-xs text-un1t-subtle" role="status">{rankNote}</p>
          )}
          {!unavailableReason && ranked?.untimed > 0 && (
            <p className="mb-2 text-xs text-un1t-subtle">{untimedShiftsLabel(ranked.untimed)}</p>
          )}
          {unavailableReason ? (
            <p className="rounded-lg bg-tone-apricot px-3 py-2 text-sm text-tone-apricot-ink">{unavailableReason}</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-un1t-subtle">All staff already assigned to this slot.</p>
          ) : (
            <ul aria-labelledby="assign-coach-label" className="max-h-72 divide-y divide-un1t-border overflow-y-auto border-y border-un1t-border">
              {rows.map((row) => {
                const checked = selectedIds.has(row.id)
                const c = row.candidate
                // "Free here" when the other studios could not be read.
                const meta = c ? candidateMeta(c, { crossStudioChecked: ranked.checked?.cross_studio !== false }) : null
                return (
                  <li key={row.id}>
                    <label className="flex min-h-[44px] cursor-pointer items-center gap-3 px-2 py-2 hover:bg-un1t-surface">
                      <input
                        type={isReplace ? 'radio' : 'checkbox'}
                        name={isReplace ? 'replace-coach' : undefined}
                        checked={checked}
                        onChange={() => toggle(row.id)}
                        className="h-4 w-4 shrink-0 accent-un1t-accent"
                      />
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-un1t-text">
                        <span className="font-medium">{row.full_name}</span>
                        {/* Advisory, never a block: the row stays tickable. A
                            coach really does cover two adjacent slots
                            sometimes, and the manager staffing the studio is
                            the judge (ROSTER-FIX.6c). */}
                        {c && candidateBadges(c).map((b) => (
                          <Tag key={b.key} tone={BADGE_TONE[b.tone]} title={b.title || undefined}>{b.text}</Tag>
                        ))}
                        {meta && <span className="basis-full text-xs text-un1t-subtle">{meta}</span>}
                      </span>
                      <span className="shrink-0 text-xs capitalize text-un1t-subtle">{row.role?.replace('_', ' ')}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        {overCapacity && (
          <p className="mt-2 text-sm text-tone-apricot-ink">
            {selectedIds.size} selected but only {slotsLeft} slot{slotsLeft === 1 ? '' : 's'} left. The extras will be skipped.
          </p>
        )}
        <Button
          onClick={handleClick}
          disabled={selectedIds.size === 0 || saving || rows.length === 0 || Boolean(unavailableReason)}
          className={`mt-4 w-full ${TOUCH}`}
        >
          {submitLabel}
        </Button>
      </div>
    </Modal>
  )
}
