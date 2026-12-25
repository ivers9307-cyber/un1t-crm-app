'use client'

// ROSTERVIS.1 / CHANGELOG.1 — the schedule header's publication chip, in its
// own file so the header can be rearranged without rewriting it. The calendar
// owns the state (which period is published, whether the change-log drawer is
// open); this only draws the chip and reports a click.

import { Clock, EyeOff, AlertTriangle, Check } from 'lucide-react'
import { tagClasses } from '@/components/ui/styles'
import { PUBLICATION_LABELS } from '@/lib/roster-staffing'
import { FOCUS } from './rota-styles'

// ROSTERVIS.1 — the header chip's look per publication status. Text and icon
// carry the meaning; colour is the at-a-glance cue.
const PUBLICATION_CHIP = {
  published: { tone: 'mint', Icon: Check },
  pending: { tone: 'plum', Icon: Clock },
  partial: { tone: 'apricot', Icon: AlertTriangle },
  unpublished: { tone: 'neutral', Icon: EyeOff },
}

/**
 * @param {object} props
 * @param {{status:string, draftPending?:boolean, publishedCount?:number, blockCount?:number}|null} props.publication
 *   null (or status 'none') = nothing to say right now: loading, or a period
 *   with no shifts. The live region stays; only its contents go.
 * @param {'week'|'month'} props.viewType
 * @param {()=>void} props.onOpenChangeLog
 * @param {React.RefObject<HTMLButtonElement>} [props.triggerRef]  set on the
 *   button, so the drawer can hand focus back to it on close.
 */
export default function PublicationStatusChip({ publication, viewType, onOpenChangeLog, triggerRef }) {
  // The role=status wrapper is ALWAYS mounted. A live region that is inserted
  // already populated is often skipped by screen readers; one that is already
  // there and then changes is announced. It used to unmount on every load.
  // React leaves the DOM alone when a re-render produces the same text, so a
  // plain re-render announces nothing.
  const chip = publication ? PUBLICATION_CHIP[publication.status] : null
  // ROSTERLOOK.1 — the wrapper is an inline <span>: the chip sits in the
  // toolbar's left group now, not centred on a row of its own under the
  // navigator. It is still the live region, and still always mounted.
  if (!chip) return <span className="inline-flex" role="status" />
  const Icon = chip.Icon
  const periodWord = viewType === 'month' ? 'Month' : 'Week'
  const label = PUBLICATION_LABELS[publication.status]
  const extra = publication.status === 'published' && publication.draftPending
    ? ', changes awaiting approval'
    : publication.status === 'partial'
      ? ` (${publication.publishedCount} of ${publication.blockCount} shifts)`
      : ''
  // CHANGELOG.1 — a published (or partly published) period can have
  // post-publish edits, so its chip opens the change log. The TEXT is
  // identical either way; only the element differs. The live region
  // sits on the wrapper so the button carries no conflicting role.
  const canOpenLog = publication.status === 'published' || publication.status === 'partial'
  const chipCls = tagClasses({ tone: chip.tone })
  const chipBody = (
    <>
      <Icon size={14} aria-hidden="true" />
      <span className="sr-only">{periodWord} status: </span>
      {label}{extra}
    </>
  )
  return (
    <span className="inline-flex" role="status">
      {canOpenLog ? (
        <button
          ref={triggerRef}
          type="button"
          data-testid="publication-status"
          // The content alone names it "Week status: Published", which says
          // nothing about what pressing it does, and a title never reaches a
          // touch user. The visible text is unchanged.
          aria-label={`${label}${extra}. View changes since publish`}
          aria-haspopup="dialog"
          title="See changes since publish"
          onClick={onOpenChangeLog}
          className={`${chipCls} cursor-pointer underline decoration-current/40 underline-offset-2 hover:decoration-current max-md:min-h-[44px] ${FOCUS}`}
        >
          {chipBody}
        </button>
      ) : (
        <span data-testid="publication-status" className={chipCls}>
          {chipBody}
        </span>
      )}
    </span>
  )
}
