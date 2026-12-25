'use client'

import { useState } from 'react'
import { Clock, Pencil, Plus, X } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { liveAssignments } from '@/lib/roster'
import { formatTime12h as formatTime } from '@/lib/schedule-overlap'
import { briefingOf } from '@shared/shift-briefing'
import AssignmentRow from './AssignmentRow'
import BlockEditForm from './BlockEditForm'
import OfferToTeamControl from './OfferToTeamControl'
import { TOUCH } from './rota-styles'

// BlockDetailModal — opens when an operator clicks a block card.
//
// Replaces the old inline pencil + cramped buttons on the block
// card. One pop-out, plenty of room, all the relevant actions:
//   - Add a coach (manager + below capacity)
//   - For each assigned coach: their effective times + per-row
//     partial-shift override editor + remove button
//   - Self-only "Request swap" if the operator is on this block
//   - Manager-only "Delete this slot" at the bottom
//
// We re-fetch on every save (parent's fetchData) and the parent
// useEffect keeps `block` here in sync with the latest data. So the
// modal updates live as overrides are saved without a re-mount.
export default function BlockDetailModal({
  block, user, isManager, busy,
  onClose, onAddCoach, onUnassign, onReplace = null, onPartialSave, onDeleteBlock, onSwapRequest, onEditBlock,
  offer = null, todayIso, onOffer, onWithdrawOffer,
}) {
  const tmpl = block.shift_templates || {}
  const assignments = liveAssignments(block.shift_assignments)
  const max = block.max_coaches || 15
  const atCapacity = assignments.length >= max
  const dateLabel = new Date(block.block_date + 'T00:00:00').toLocaleDateString('en-IE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })

  // ROSTER-FIX.6b-7 — this was the ONE converted dialog left dismissing on a
  // backdrop click while it could be holding a half-filled form. The inline
  // times-and-reason editor lives one component down in AssignmentRow, so the
  // flag is lifted here as the set of rows currently editing: a stray click
  // outside must not throw away times a manager has just typed. Escape and the
  // close button still work, which is why this is not `dismissable={false}`.
  const [editingRowIds, setEditingRowIds] = useState(() => new Set())
  const anyRowEditing = editingRowIds.size > 0
  // BLOCKEDIT.1 — the shift editor is a half-filled form too.
  const [editingBlock, setEditingBlock] = useState(false)
  const briefing = briefingOf(block)

  return (
    <Modal open onClose={onClose} title={tmpl.name || 'Shift'} dismissOnBackdrop={!anyRowEditing && !editingBlock}>
      <div>
        {/* Sub-header — the template name is the dialog's accessible title. */}
        <div className="mb-4">
          <div className="min-w-0">
            <p className="text-sm text-un1t-text">{dateLabel}</p>
            <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-un1t-subtle">
              <Clock size={14} aria-hidden="true" />
              {formatTime(block.start_time)}–{formatTime(block.end_time)}
              {/* ROSTER-FIX.2 — capacity stays manager-only here too; coaches
                  reach this modal for their own shift. */}
              {isManager && (
                <>
                  <span className="mx-1">·</span>
                  {assignments.length}/{max} assigned
                </>
              )}
            </p>
          </div>
        </div>

        {/* BLOCKEDIT.1 — the briefing, for everyone who can open this shift
            (a coach reaches this dialog for their own shift). */}
        {isManager && editingBlock ? (
          <BlockEditForm block={block} onSave={(payload) => onEditBlock(block.id, payload)} onDone={() => setEditingBlock(false)} />
        ) : briefing ? (
          <div data-testid="block-briefing" className="mb-4 rounded-xl bg-un1t-surface px-4 py-3">
            <div className="text-sm font-semibold text-un1t-text">Briefing</div>
            <p className="mt-1 whitespace-pre-line text-sm text-un1t-text">{briefing}</p>
          </div>
        ) : null}

        {/* Assigned coaches */}
        <div className="mb-4">
          <div className="border-b border-un1t-border pb-1.5 text-sm font-semibold text-un1t-text">
            Coaches
          </div>
          {assignments.length === 0 ? (
            <p className="py-3 text-sm text-un1t-subtle">No coaches assigned yet.</p>
          ) : (
            assignments.map((a) => (
              // ROSTER-FIX.3 (D2, D3) — canEdit is managers only. A coach could
              // adjust their own times and remove themselves from the block here;
              // both are manager-only on PUT/DELETE /api/schedule/assignments/[id]
              // now, so the affordance goes with them. The swap button below is a
              // coach's route out of a shift, and the amber "Adjusted" badge in
              // AssignmentRow keeps a manager's change visible to them.
              <AssignmentRow
                key={a.id}
                assignment={a}
                block={block}
                isMe={a.profile_id === user.id}
                canEdit={isManager}
                busy={busy}
                onUnassign={() => onUnassign(a.id)}
                onReplace={onReplace ? () => onReplace(a) : null}
                onSave={(payload) => onPartialSave(a.id, payload)}
                onSwapRequest={
                  a.profile_id === user.id
                    ? () => onSwapRequest(a.id)
                    : null
                }
                onEditingChange={(on) => setEditingRowIds((prev) => {
                  const next = new Set(prev)
                  if (on) next.add(a.id)
                  else next.delete(a.id)
                  return next
                })}
              />
            ))
          )}
        </div>

        {/* REPLACE.1b — Offer to team (managers). The shared rule decides whether it shows. */}
        {isManager && onOffer && (
          <div className="mb-4">
            <OfferToTeamControl block={block} offer={offer} todayIso={todayIso} busy={busy}
              onOffer={onOffer} onWithdraw={() => offer && onWithdrawOffer?.(offer)} />
          </div>
        )}

        {/* Action footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-un1t-border pt-4">
          {isManager && !atCapacity ? (
            <Button size="sm" className={TOUCH} icon={Plus} onClick={onAddCoach}>Add coach</Button>
          ) : <span />}
          {/* BLOCKEDIT.1 — Edit and Delete share the right-hand group, so
              justify-between keeps "Add coach" on the left. */}
          <div className="flex flex-wrap items-center gap-2">
            {isManager && !editingBlock && (
              <Button variant="secondary" size="sm" className={TOUCH} icon={Pencil} onClick={() => setEditingBlock(true)}>Edit shift</Button>
            )}
            {isManager && (
              <Button
                variant="ghost"
                size="sm"
                className={`${TOUCH} !text-un1t-danger`}
                icon={X}
                onClick={onDeleteBlock}
                disabled={busy}
                title="Delete this entire shift slot"
              >
                {busy ? 'Working…' : 'Delete this slot'}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
