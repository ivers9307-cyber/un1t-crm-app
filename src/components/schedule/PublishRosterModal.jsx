'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { OVERLAP_ERROR, overlapMessage } from '@/lib/roster-overlap-message'
import { publishedSummaryLine } from '@/lib/publish-summary'
import { PublishStaffingGaps, PublishRosterClashes, PublishWorkingTime } from './PublishAdvisories'
import { SWITCH, switchButton, TOUCH } from './rota-styles'

// Roster v2 phase 5 — publish modal with budget impact preview
// + owner-confirm-over-budget retry flow.
//
// Open lifecycle:
//   1. Component mounts with the period (Mon-Sun by default).
//      It fetches the budget impact via a "dry run" — POST to
//      /api/schedule/rosters with force_over_budget=false; the
//      server may return 409 with an `impact` payload, which we
//      render verbatim. (Avoids replicating the cost math
//      client-side.)
//      We do this lazily on a hook in render so the user sees
//      a "calculating…" state.
//   2. Operator clicks Publish:
//      - Under budget OR owner-confirms-over → submitPublish
//        with force=true → roster created, modal closes.
//      - Manager clicks "Request approval" → submitPublish
//        with force=false → status='draft', modal shows
//        approval-pending message, owner is emailed.
export default function PublishRosterModal({ locationId, isOwner, period, onSubmit, onClose, publishing }) {
  // Week / month scope toggle. The active range drives both the budget
  // preview and the publish. Re-publishing a period only re-notifies the
  // coaches whose shifts changed since the last publish (server-side
  // change-log), so "month" doubles as "push my changes for the month".
  const [scope, setScope] = useState(period.defaultScope || 'week')
  const active = period[scope]
  const [impact, setImpact] = useState(null)
  const [loading, setLoading] = useState(true)
  const [submitResult, setSubmitResult] = useState(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setImpact(null)
    setSubmitResult(null)
    async function loadPreview() {
      try {
        const res = await fetch('/api/schedule/rosters', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            location_id: locationId,
            period_start: active.start,
            period_end: active.end,
            dry_run: true,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (cancelled) return
        if (!res.ok || !data.success) {
          setSubmitResult({
            error: data.error === OVERLAP_ERROR
              ? overlapMessage(data)
              : (data.error || 'Failed to load preview'),
          })
        } else {
          setImpact(data.impact)
        }
      } catch {
        // ROSTER-FIX.6a — this used to print e.message, so a dropped
        // connection reached the operator as "Failed to fetch".
        if (!cancelled) setSubmitResult({ error: 'Network error, could not load the budget preview.' })
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    loadPreview()
    return () => { cancelled = true }
  }, [locationId, active.start, active.end])

  // PUBLISH-CONFIRM.1 — every outcome lands in `submitResult`, including the
  // happy one. Before this only `needsApproval` was recorded, and the parent
  // closed the modal on success anyway, so neither panel could ever be seen.
  async function handleConfirm() {
    const result = await onSubmit({
      periodStart: active.start,
      periodEnd: active.end,
      periodLabel: active.label,
      forceOverBudget: true,
    })
    if (result?.needsApproval) {
      setSubmitResult({ needsApproval: true })
    } else if (result?.published) {
      setSubmitResult({ published: true, summary: result.summary })
    } else if (result?.error) {
      // The parent toasts it too; the banner keeps it in front of the
      // operator who is still looking at the modal.
      setSubmitResult({ error: result.error })
    }
  }

  const overBudget = impact?.overBudget
  const fmtEur = n => n == null
    ? '—'
    : new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n)

  return (
    // ROSTER-FIX.6b — no backdrop dismiss mid-publish: the click would close
    // the modal over a request that is still going to land.
    <Modal open onClose={onClose} title="Publish roster" dismissOnBackdrop={!publishing}>
      <div>
        {/* Scope toggle — publish the visible week or the whole month. */}
        <div className="mb-3">
          <div role="group" aria-label="Publish" className={SWITCH}>
            {[
              { key: 'week', label: 'This week' },
              { key: 'month', label: 'This month' },
            ].map(opt => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setScope(opt.key)}
                disabled={publishing}
                aria-pressed={scope === opt.key}
                className={switchButton(scope === opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="mt-2 text-sm font-semibold text-un1t-text">{active.label}</div>
          {scope === 'month' && (
            <p className="mt-1 text-sm text-un1t-subtle">
              Already published this month? Only coaches whose shifts changed since the last publish are re-notified.
            </p>
          )}
        </div>

        {loading && (
          <div className="text-center py-6 text-sm text-un1t-subtle">Calculating budget impact…</div>
        )}

        {!loading && submitResult?.published && (
          <div
            className="rounded-xl bg-tone-mint px-4 py-3 text-sm text-tone-mint-ink"
            data-testid="publish-success"
            role="status"
          >
            <div className="mb-1 flex items-center gap-1.5 font-semibold">
              <Check size={14} aria-hidden="true" /> Roster published
            </div>
            <p>
              {publishedSummaryLine(submitResult.summary, active.label)}
            </p>
          </div>
        )}

        {!loading && submitResult?.needsApproval && (
          <div
            className="rounded-xl bg-tone-apricot px-4 py-3 text-sm text-tone-apricot-ink"
            data-testid="publish-approval-requested"
            role="status"
          >
            <div className="mb-1 font-semibold">Approval requested</div>
            <p>
              The roster is held in draft. Owners at this location have been emailed and can approve it from <span className="font-medium">Schedule → Approvals</span>. Staff won&apos;t see their shifts until an owner signs off.
            </p>
          </div>
        )}

        {/* PUBLISH-CONFIRM.1 — the modal no longer closes itself, so it needs
            a way out. One button under whichever outcome panel is showing. */}
        {!loading && (submitResult?.published || submitResult?.needsApproval) && (
          <div className="flex justify-end mt-4">
            <Button className={TOUCH} onClick={onClose}>Done</Button>
          </div>
        )}

        {!loading && submitResult?.error && (
          <div role="alert" className="rounded-xl bg-tone-rose px-4 py-3 text-sm text-tone-rose-ink">
            {submitResult.error}
          </div>
        )}

        {!loading && impact && !submitResult && (
          <>
            {/* ROSTERVIS.1 — the preview showed budget figures only, so a
                week could be published with shifts at 1 of 2 coaches and
                nobody told. Listed ABOVE the cost, and information only: it
                never blocks the publish. */}
            <PublishStaffingGaps gaps={impact.staffingGaps} />
            {/* COPYLEAVE.1 — who is rostered on approved leave, and who is
                double-booked (another studio included). Information only. */}
            <PublishRosterClashes
              leaveClashes={impact.leaveClashes}
              doubleBookings={impact.doubleBookings}
              crossLocationChecked={impact.crossLocationChecked}
            />
            {/* WORKTIME.1 — employees over 48 hours in a week, or under 11
                hours between working days, every studio counted. Information
                only. */}
            <PublishWorkingTime workingTime={impact.workingTime} />
            <dl className="mb-4 divide-y divide-un1t-border border-y border-un1t-border text-sm">
              <div className="flex items-baseline justify-between gap-3 py-2">
                <dt className="text-un1t-subtle">Shifts in this period</dt>
                <dd className="font-semibold tabular-nums text-un1t-text">{impact.blockCount}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 py-2">
                <dt className="text-un1t-subtle">Contractor cost for this period</dt>
                <dd className="font-semibold tabular-nums text-un1t-text">{fmtEur(impact.periodProjectedEur)}</dd>
              </div>
              <div className="py-2">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-un1t-subtle">Month total after publishing</dt>
                  <dd className={`font-semibold tabular-nums ${overBudget ? 'text-tone-rose-ink' : 'text-un1t-text'}`}>
                    {fmtEur(impact.monthProjectedTotalEur)}
                    <span className="ml-1.5 font-normal text-un1t-subtle">
                      of {fmtEur(impact.monthlyBudgetEur)}
                    </span>
                  </dd>
                </div>
                {overBudget && (
                  <div className="mt-1 text-sm font-medium text-tone-rose-ink">
                    {fmtEur(impact.overrunEur)} over the monthly contractor budget.
                  </div>
                )}
              </div>
            </dl>

            {overBudget && !isOwner && (
              <div className="mb-4 rounded-xl bg-tone-apricot px-4 py-3 text-sm text-tone-apricot-ink">
                Publishing this will exceed the monthly contractor budget. As a manager, you can&apos;t publish over budget directly. Clicking below will create a draft and email the owners for approval.
              </div>
            )}

            {overBudget && isOwner && (
              <div className="mb-4 rounded-xl bg-tone-apricot px-4 py-3 text-sm text-tone-apricot-ink">
                As an owner, you can publish over budget. Your approval will be recorded against the roster row.
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" className={TOUCH} onClick={onClose}>Cancel</Button>
              <Button
                variant={overBudget && isOwner ? 'danger' : 'primary'}
                className={TOUCH}
                onClick={handleConfirm}
                disabled={publishing}
              >
                {publishing
                  ? 'Working…'
                  : overBudget && isOwner
                    ? `Publish €${Math.round(impact.overrunEur)} over budget`
                    : overBudget
                      ? 'Request owner approval'
                      : 'Publish'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
