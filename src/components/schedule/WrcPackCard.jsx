'use client'

import { useState } from 'react'
import { Download, Scale } from 'lucide-react'
import { buttonClasses } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { formatDate } from '@/lib/roster'
import { defaultWrcPeriod, wrcPeriodError } from '@/lib/wrc-pack-period'
import { TOUCH } from './rota-styles'

// WRCPACK.1 — two CSV downloads for a Workplace Relations Commission
// inspection: the per-person summary and the per-shift timesheet, for every
// studio in the organisation over the period (default: the last 12 months).
// Plain links to GET /api/schedule/reports/wrc-pack?format=csv, which answers
// an attachment; the route decides who may have it.
export default function WrcPackCard({ organizationId }) {
  const defaults = defaultWrcPeriod(formatDate(new Date()))
  const [from, setFrom] = useState(defaults.from)
  const [to, setTo] = useState(defaults.to)
  const href = (file) => {
    const q = new URLSearchParams({ format: 'csv', file, from, to })
    if (organizationId) q.set('organization_id', organizationId)
    return `/api/schedule/reports/wrc-pack?${q.toString()}`
  }
  // WRCPERIOD.1 — the route's own period rule, judged here first: a period it
  // would refuse used to become a download of the JSON error ("wrc-pack.json"
  // in the browser's downloads, with no word on screen). The links are
  // withheld and the reason shown instead.
  const periodError = wrcPeriodError(from, to)
  const linkClass = buttonClasses({ variant: 'secondary', className: TOUCH })
  const disabledClass = `${linkClass} cursor-not-allowed !text-un1t-disabled-text`
  return (
    <section className="mt-10 space-y-3 border-t border-un1t-border pt-6">
      <div className="flex items-center gap-2">
        <Scale size={18} className="text-un1t-subtle" aria-hidden="true" />
        <h3 className="text-lg font-bold text-un1t-text">WRC inspection pack</h3>
      </div>
      <p className="max-w-[75ch] text-sm text-un1t-subtle">
        Every studio in the organisation, everyone employed in the period (former staff included):
        a per-person summary (hours, Sundays, overtime against contract, leave taken, allowance,
        lieu hours, contract and handbook status) and a per-shift timesheet with rostered and
        adjusted times, arrival stamps, public holidays, lieu hours and cancellations. Up to three
        years at a time. Owner access only.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-sm font-medium text-un1t-text" htmlFor="wrc-from">From</label>
          <input id="wrc-from" type="date" value={from} onChange={e => setFrom(e.target.value)}
            className={INPUT} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium text-un1t-text" htmlFor="wrc-to">To</label>
          <input id="wrc-to" type="date" value={to} onChange={e => setTo(e.target.value)}
            className={INPUT} />
        </div>
        {periodError ? (
          <>
            <span className={disabledClass} aria-disabled="true"><Download size={16} aria-hidden="true" /> Staff summary (CSV)</span>
            <span className={disabledClass} aria-disabled="true"><Download size={16} aria-hidden="true" /> Timesheets (CSV)</span>
          </>
        ) : (
          <>
            <a href={href('staff')} download className={linkClass}>
              <Download size={16} aria-hidden="true" /> Staff summary (CSV)
            </a>
            <a href={href('shifts')} download className={linkClass}>
              <Download size={16} aria-hidden="true" /> Timesheets (CSV)
            </a>
          </>
        )}
      </div>
      {periodError && <p className="text-sm font-medium text-tone-rose-ink" role="alert">{periodError}</p>}
    </section>
  )
}
