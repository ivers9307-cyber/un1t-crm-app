// src/components/dashboard/LabourPanel.jsx
//
// LABOUR.1 — the owner's "Labour against revenue" block. Presentational and
// server-component-safe (no state, no client directive): it is rendered to HTML on
// the server by LabourBlock, so its props never travel to the browser as data.
// The view model (src/lib/labour-month-model.js) carries totals, ratios, hours
// and names only.

import { Notice, Section } from '@/components/dashboard/Report'

const REASONS = {
  no_salary: 'no salary or hourly rate',
  inactive_employee: 'deactivated employee',
  no_rate: 'no hourly rate',
  unknown_type: 'no employment type',
  unknown_person: 'profile not found',
}

// Review 3 — why a studio is left out of the total's ratio.
const EXCLUDED = {
  none: 'no revenue tracked there',
  unavailable: 'revenue could not be read',
}

function euros(cents) {
  if (cents == null) return 'not known'
  return `€${Math.round(cents / 100).toLocaleString('en-IE')}`
}

function pctLabel(p) {
  return p == null ? null : `${p.toFixed(1)}%`
}

function revenueLine(row) {
  if (row.revenue_status === 'tracked') {
    const only = row.ratio_base ? `, ${row.ratio_base.studios.join(' and ')} only` : ''
    return `${euros(row.mrr_cents)}/month recurring (MRR), ${row.recurring_members} members${only}`
  }
  if (row.revenue_status === 'unavailable') return 'Could not be read'
  return 'Not tracked here'
}

// Review 2 — "33.4% on UN1T Stillorgan: €3,340 of €10,000 MRR": a ratio over
// SOME of the studios is printed with its base, never beside the total's euros.
function baseLine(pct, studios, costCents, revenueCents, suffix) {
  return `${pctLabel(pct)} on ${studios.join(' and ')}: ${euros(costCents)} of ${euros(revenueCents)} ${suffix}`
}

function StudioLabour({ row, isTotal = false }) {
  const base = isTotal ? row.ratio_base : null
  const f = base ? null : pctLabel(row.forecast_pct)
  const a = base ? null : pctLabel(row.actual_pct)
  const facts = [
    ['Forecast, whole month', <><b>{euros(row.forecast.cost_cents)}</b>{f ? ` · ${f} of revenue` : ''} · {row.forecast.hours}h</>],
    ['So far', <><b>{euros(row.actual.cost_cents)}</b>{a ? ` · ${a} of revenue to date` : ''} · {row.actual.hours}h</>],
    base && row.forecast_pct != null && ['Forecast share', baseLine(row.forecast_pct, base.studios, base.forecast_cost_cents, row.mrr_cents, 'MRR')],
    base && row.actual_pct != null && ['So far share', baseLine(row.actual_pct, base.studios, base.actual_cost_cents, row.revenue_to_date_cents, 'to date')],
    ['Revenue', revenueLine(row)],
    ['Forecast split', <>employees {euros(row.forecast.employees_cents)} · contractors {euros(row.forecast.contractors_cents)}</>],
  ].filter(Boolean)
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-bold text-un1t-text green:text-base">{row.name}</h3>
      <dl className="mt-1 divide-y divide-un1t-border text-sm">
        {facts.map(([name, value]) => (
          <div key={name} className="flex flex-wrap justify-between gap-x-4 py-2">
            <dt className="text-un1t-subtle">{name}</dt>
            <dd className="tabular-nums text-un1t-text">{value}</dd>
          </div>
        ))}
      </dl>
      {row.unpublished_hours > 0 ? (
        <p className="mt-1 text-sm text-un1t-subtle">{row.unpublished_hours}h on unpublished shifts not counted</p>
      ) : null}
      {isTotal && row.ratio_excludes?.length > 0 ? (
        <p className="mt-1 text-sm text-un1t-subtle">
          {row.revenue_status === 'tracked' ? 'Ratios leave out' : 'No ratio:'}{' '}
          {row.ratio_excludes.map((x) => `${x.name} (${EXCLUDED[x.status] || EXCLUDED.none})`).join(', ')}.
        </p>
      ) : null}
    </div>
  )
}

export function LabourPanel({ vm }) {
  // Review nit — a salaried person with nowhere to charge the salary (no
  // published hours and no active studio in any organisation) has pay on file;
  // they get their own line.
  const noStudio = vm.uncosted.filter((u) => u.reason === 'no_studio')
  const noPay = vm.uncosted.filter((u) => u.reason !== 'no_studio')
  return (
    <Section
      id="labour-heading"
      title={`Labour against revenue · ${vm.month_label}`}
      hint={`Day ${vm.day_of_month} of ${vm.days_in_month}, owners only`}
    >
      <div className="grid gap-x-10 gap-y-7 pt-4 sm:grid-cols-2">
        {vm.studios.map((row) => <StudioLabour key={row.location_id} row={row} />)}
        {vm.total ? <StudioLabour row={vm.total} isTotal /> : null}
      </div>
      {noPay.length > 0 ? (
        <Notice className="mt-4">
          No pay on file, so not counted: {noPay.map((u) => `${u.name} (${u.hours}h, ${REASONS[u.reason] || 'not costed'})`).join(', ')}.
        </Notice>
      ) : null}
      {noStudio.length > 0 ? (
        <Notice className="mt-2">
          Salary not counted (no active studio): {noStudio.map((u) => u.name).join(', ')}.
        </Notice>
      ) : null}
      {vm.untimed_shifts > 0 ? (
        <Notice className="mt-2">
          {vm.untimed_shifts} published shift{vm.untimed_shifts === 1 ? ' has' : 's have'} no times and {vm.untimed_shifts === 1 ? 'is' : 'are'} not counted.
        </Notice>
      ) : null}
      <p className="mt-4 max-w-3xl text-xs text-un1t-subtle">
        Revenue is the recurring membership base billing now (the Studio scorecard&apos;s MRR), pro-rated to today for
        &quot;so far&quot;. Class packs, drop-ins and one-off charges are not in it. Forecast is the published roster for
        the whole month. Salaries count in full (a twelfth a month, pro-rated to today for &quot;so far&quot;), split
        between their studios in every organisation by rostered hours (equally when not rostered); this block
        counts only these studios&apos; share. Hourly employees and contractors count per rostered hour at their rate, admin shifts included.
      </p>
    </Section>
  )
}
