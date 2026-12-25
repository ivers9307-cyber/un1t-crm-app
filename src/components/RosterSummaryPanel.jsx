// Roster v2 phase 4 — week + month summary panel rendered below
// the schedule calendar. Read-only / advisory: no enforcement,
// just shows the operator what they're staffing toward. Phase 5
// will wire the publish gate that actually stops over-budget
// rosters from going live.
//
// Visible to managers + master only (caller controls render).
//
// ROSTER-FIX.6c — the "pay data missing for X" footnote is gone with the
// `canSeePay` prop that gated it. It read hourly_rate / annual_salary off the
// staff list, and the calendar now loads that list as the pay-free picker
// shape, so the check would have flagged every single coach. The budget it
// warned about is computed on the server (contractorSpend) either way.
//
// Two halves:
//   - Per-coach FTE utilisation bars (allocated / contracted)
//   - Contractor euro spend for the focused month vs the
//     location's monthly_contractor_budget_eur: PUBLISHED shifts as the
//     headline, anything not yet published on one line beside it
//     (CONTRACTORSPEND.1)
//
// CONTRACTVIS.1 — `contractVisible` (owner / manager / master at this studio;
// the calendar decides) switches the FTE half between utilisation against the
// contract and a plain list of rostered hours. It defaults to FALSE: a caller
// that forgets to say gets hours only. The staff rows a head coach's calendar
// receives carry no contract anyway; this keeps the panel from labelling every
// one of them "No contract".
//
// FTECOSTVIS.1 (Richard, 28 Sep 2026: "keep the cost hidden") — the month
// half's "FTE labour (sunk cost)" is salary-derived. The server sends it to
// owner / manager / master at the studio only, and the line renders only when
// it came: a head coach sees the contractor figures and no FTE line (never a €0).
//
// RSC-AUDIT.2: no own state / events / refs / browser APIs —
// pure data transformation via summarizeWeek / summarizeMonth +
// JSX render. Intl.NumberFormat + new Date(y, m, 1) are universal
// (not browser-only). Parent ScheduleCalendar is a Client
// Component, so this gets implicit-client-bundled with the same
// end result. Drops one explicit boundary directive.

import { Stat, Tag } from '@/components/ui'
import { summarizeWeek } from '@/lib/roster-summary'

// Each status is also said in words beside its bar.
const STATUS_STYLES = {
  // Rostered during fully-approved leave — a roster bug, not a workload signal.
  on_leave:    { bar: 'bg-tone-rose-ink',    label: 'Rostered on leave', text: 'text-tone-rose-ink' },
  overtime:    { bar: 'bg-tone-rose-ink',    label: 'Over hours',        text: 'text-tone-rose-ink' },
  on_target:   { bar: 'bg-tone-mint-ink',    label: 'On target',         text: 'text-tone-mint-ink' },
  underused:   { bar: 'bg-tone-apricot-ink', label: 'Underused',         text: 'text-tone-apricot-ink' },
  no_contract: { bar: 'bg-un1t-muted',       label: 'No contract',       text: 'text-un1t-subtle' },
}

function formatEur(amount) {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 0,
  }).format(amount || 0)
}

function monthName(iso) {
  const [y, m] = iso.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-IE', { month: 'long' })
}

function monthLabel(iso) {
  const [y, m] = iso.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-IE', { month: 'long', year: 'numeric' })
}

export default function RosterSummaryPanel({
  blocks, staff, weekStart, timeOff,
  contractVisible = false,
  // SCHEDULE-SPEND-AGG.1 — the month half (contractor spend vs
  // budget) is now sourced from a server-computed aggregate via the
  // `contractorSpend` prop. It's null while the parent is fetching.
  // monthStart + location were the inputs the old client-side
  // summarizeMonth needed; the parent still passes them but we don't
  // read them here.
  // eslint-disable-next-line no-unused-vars
  monthStart, location,
  contractorSpend,
  // ROSTERLOAD.1 — the spend read failed and nothing earlier is held for this
  // range. `contractorSpend` is null then too, and "Calculating…" would be a
  // promise nothing is going to keep.
  contractorSpendUnavailable = false,
  // ROSTERLOAD.1 (review S2) — the calendar's coach list / leave failed to
  // load. Without these the panel states false things: an empty staff slice
  // reads "No FTE coaches assigned to this week yet.", and utilisation
  // computed with no leave can never show a coach as on leave.
  staffUnavailable = false,
  leaveMissing = false,
  // The shifts themselves never arrived: hours are not known, not none.
  rosterMissing = false,
  // REPORTS.2 — set (YYYY-MM-01) when the visible week straddles two months:
  // the panel reports the month holding most of the week and names the other.
  spendOtherMonthStart = null,
}) {
  const week = summarizeWeek({
    blocks,
    staff,
    weekStart,
    timeOff,
  })
  const month = contractorSpend
  // Hours-only rows: heaviest week first, then name. Nothing measured against a contract.
  const hoursRows = contractVisible
    ? null
    : [...week.fte].sort((a, b) => (b.allocated_hours - a.allocated_hours)
      || String(a.full_name || '').localeCompare(String(b.full_name || '')))
  // CONTRACTORSPEND.1 — the server counts PUBLISHED shifts as spend and sends
  // the rest (drafts, shifts no roster owns yet) as its own total. `|| 0`: a
  // response from before this change has no such field.
  const unpublishedEur = Number(month?.unpublishedContractorCostEur) || 0
  const overOncePublishedEur = month?.projectedOverBudget && !month?.overBudget && month?.monthlyBudgetEur != null
    ? Number(month.projectedContractorCostEur) - Number(month.monthlyBudgetEur)
    : null

  return (
    <div className="mt-8 grid grid-cols-1 gap-x-10 gap-y-8 border-t border-un1t-border pt-6 lg:grid-cols-2">
      {/* FTE utilisation */}
      <section className="min-w-0">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-lg font-bold text-un1t-text">
            {contractVisible ? 'FTE utilisation this week' : 'FTE hours this week'}
          </h3>
          <span className="text-sm text-un1t-subtle">
            {staffUnavailable || rosterMissing
              ? null
              : <>{week.fte.length} {week.fte.length === 1 ? 'coach' : 'coaches'} rostered</>}
            {!staffUnavailable && !rosterMissing && leaveMissing && contractVisible && (
              <Tag tone="apricot" className="ml-1.5">Leave not included</Tag>
            )}
          </span>
        </div>

        {rosterMissing ? (
          <p className="py-2 text-sm font-medium text-tone-apricot-ink">Not known: the roster could not be loaded</p>
        ) : staffUnavailable ? (
          <p className="py-2 text-sm font-medium text-tone-apricot-ink">Coach list could not be loaded</p>
        ) : week.fte.length === 0 ? (
          <p className="py-2 text-sm text-un1t-subtle">
            No FTE coaches assigned to this week yet.
          </p>
        ) : !contractVisible ? (
          <div className="divide-y divide-un1t-border border-y border-un1t-border">
            {hoursRows.map(row => (
              <div key={row.profile_id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span className="font-medium text-un1t-text truncate">{row.full_name}</span>
                <span className="flex-shrink-0 text-un1t-subtle">{row.allocated_hours}h</span>
              </div>
            ))}
            <p className="py-2 text-xs text-un1t-subtle">Contracted hours are shown to owners and managers.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {week.fte.map(row => {
              const style = STATUS_STYLES[row.status] || STATUS_STYLES.underused
              const pct = row.utilisation_pct
              const onLeave = row.leave_hours > 0
              // Cap the visual bar at 100% so an over-hours coach
              // doesn't break the layout, but show the real number.
              // Phase 6: when leave reduces effective contract,
              // the bar's denominator is the EFFECTIVE figure
              // (so 21h on a 30h contract w/ 9h leave reads as
              // 100% — the coach is fully utilised against their
              // available hours).
              const barWidthPct = (() => {
                if (pct == null) return 0
                if (pct >= 999) return 100   // sentinel — rostered while on full leave
                return Math.min(pct, 100)
              })()
              const denomLabel = row.contracted_hours > 0 && row.effective_contracted_hours !== row.contracted_hours
                ? `${row.effective_contracted_hours}h (of ${row.contracted_hours}h)`
                : row.contracted_hours > 0
                  ? `${row.contracted_hours}h`
                  : null
              return (
                <div key={row.profile_id}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                    <span className="font-medium text-un1t-text truncate">{row.full_name}</span>
                    <span className="shrink-0 text-right tabular-nums text-un1t-text">
                      {row.allocated_hours}h
                      {denomLabel && ` / ${denomLabel}`}
                      {pct != null && pct < 999 && ` · ${pct}%`}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-un1t-border">
                    <div className={`h-full ${style.bar}`} style={{ width: `${barWidthPct}%` }} />
                  </div>
                  <div className={`mt-1 flex items-center justify-between gap-2 text-xs font-medium ${style.text}`}>
                    <span>{style.label}</span>
                    {onLeave && (
                      <span className="text-un1t-subtle">
                        {row.leave_hours}h on leave this week
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Contractor budget — server-computed via SCHEDULE-SPEND-AGG.1
          so head_coach sees the totals without being granted
          hourly_rate visibility. While the parent is fetching the
          aggregate, month is null and we show a calculating state. */}
      <section className="min-w-0">
        {month == null ? (
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-un1t-text">
              Contractor spend
            </h3>
            <span className="text-sm text-un1t-subtle">{contractorSpendUnavailable ? 'Could not be loaded' : 'Calculating…'}</span>
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="text-lg font-bold text-un1t-text">
                Contractor spend, {monthLabel(month.monthStartIso)}
              </h3>
              {month.utilisationPct != null && (
                <span className={`text-sm font-medium ${month.overBudget ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>
                  {month.utilisationPct}% of budget
                </span>
              )}
            </div>

            <div className="mb-3 grid grid-cols-2 gap-6">
              <Stat label="Published" value={formatEur(month.contractorCostEur)} danger={month.overBudget} />
              <Stat label="Budget" value={month.monthlyBudgetEur != null ? formatEur(month.monthlyBudgetEur) : 'Not set'} />
            </div>

            {month.monthlyBudgetEur != null && (
              <>
                <div className="h-1.5 overflow-hidden rounded-full bg-un1t-border">
                  <div
                    className={`h-full ${month.overBudget ? 'bg-tone-rose-ink' : month.utilisationPct >= 90 ? 'bg-tone-apricot-ink' : 'bg-tone-mint-ink'}`}
                    style={{ width: `${Math.min(month.utilisationPct ?? 0, 100)}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
                  <span className={month.overBudget ? 'font-semibold text-tone-rose-ink' : 'text-un1t-subtle'}>
                    {month.overBudget
                      ? `${formatEur(Math.abs(month.remainingEur))} over`
                      : `${formatEur(month.remainingEur)} remaining`}
                  </span>
                  {/* FTECOSTVIS.1 — sent to owner / manager / master at the studio only. */}
                  {Number.isFinite(month.fteImplicitCostEur) && (
                    <span className="text-un1t-subtle">FTE labour (sunk cost): {formatEur(month.fteImplicitCostEur)}</span>
                  )}
                </div>
              </>
            )}

            {/* formatEur shows whole euros: gate on what renders, never "€0 more". */}
            {Math.round(unpublishedEur) > 0 && (
              <p className="mt-2 text-sm text-un1t-subtle">
                {formatEur(unpublishedEur)} more in shifts not yet published
                {overOncePublishedEur != null && Math.round(overOncePublishedEur) > 0
                  ? <>: <span className="font-semibold text-tone-apricot-ink">{formatEur(overOncePublishedEur)} over budget once published</span>.</>
                  : '.'}
              </p>
            )}

            {spendOtherMonthStart && (
              <p className="mt-2 text-sm text-un1t-subtle">
                This week runs into {monthName(spendOtherMonthStart)}. Showing {monthName(month.monthStartIso)}, which has most of its days.
              </p>
            )}

            {month.monthlyBudgetEur == null && (
              <p className="mt-2 text-sm text-un1t-subtle">
                Set a monthly contractor budget in <span className="font-medium">Settings → Locations</span> to track spend against a ceiling.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  )
}
