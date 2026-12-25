'use client'
// PIPEBUILD.6-4 — the report card on a board's settings page.
import { useEffect, useState } from 'react'
import { Loading, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'

// The report's own currency (EUR when it names none, or one Intl refuses).
function money(cents, currency) {
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency: currency || 'EUR' }).format(cents / 100)
  } catch {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(cents / 100)
  }
}
const BROKEN = "Couldn't load this part."

function Broken() {
  return <p className="text-sm text-un1t-subtle">{BROKEN}</p>
}

const num = (key, header) => ({ key, header, align: 'right', render: (r) => r[key] })
const FUNNEL = [
  { key: 'name', header: 'Stage', lead: true, render: (r) => r.name },
  num('now', 'Now'), num('movedIn7', 'Moved in 7 days'), num('movedIn30', 'Moved in 30 days'),
]
const FOLLOWUPS = [
  num('sent', 'Sent'), num('failed', 'Failed'), num('delivered', 'Delivered'), num('read', 'Read'),
  num('replied', 'Replied'), num('bookedAfter', 'Class booked within 14 days'),
]
const H3 = 'mb-2 text-sm font-semibold text-un1t-text'

export default function BoardReport({ boardId, stages: boardStages = [] }) {
  const [state, setState] = useState({ loading: true, error: null, report: null })

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      let res
      let json = null
      try {
        res = await fetch(`/api/pipelines/${boardId}/report`)
        try { json = await res.json() } catch { /* generic message below */ }
      } catch {
        if (!cancelled) setState({ loading: false, error: 'Could not reach the server. Try again.', report: null })
        return
      }
      if (cancelled) return
      if (!res.ok || !json?.success) setState({ loading: false, error: json?.error || 'Could not load the report.', report: null })
      else setState({ loading: false, error: null, report: json.data && typeof json.data === 'object' ? json.data : {} })
    })()
    return () => { cancelled = true }
  }, [boardId])

  const { loading, error, report } = state
  const stageName = (id) => (
    report?.funnel?.stages?.find((s) => s.id === id)?.name
    || boardStages.find((s) => s.id === id)?.name
    || 'Unknown stage'
  )

  let body
  if (loading) body = <Loading />
  else if (error) body = <NoteStrip>{error}</NoteStrip>
  else {
    const { funnel, conversion, revenue, followups, health } = report
    body = (
      <div className="space-y-6">
        {Array.isArray(health) && health.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {health.map((h, i) => (
              <Tag key={`${h.code}-${h.stageId || i}`} tone="apricot">{h.message}</Tag>
            ))}
          </div>
        )}

        <div>
          <h3 className={H3}>Funnel</h3>
          {!funnel ? <Broken /> : (
            <>
              <RecordTable columns={FUNNEL} rows={funnel.stages} rowKey={(r) => r.id} />
              {funnel.historyNote && <p className="mt-2 text-sm text-un1t-subtle">{funnel.historyNote}</p>}
            </>
          )}
        </div>

        <div>
          <h3 className={H3}>Conversion</h3>
          {!conversion ? <Broken /> : (
            <dl className="grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-un1t-subtle">Entered in 30 days</dt><dd className="text-lg font-bold tabular-nums text-un1t-text">{conversion.entered30 ?? '—'}</dd></div>
              <div><dt className="text-un1t-subtle">Converted</dt><dd className="text-lg font-bold tabular-nums text-un1t-text">{conversion.converted30 ?? '—'}</dd></div>
              <div><dt className="text-un1t-subtle">Conversion rate</dt><dd className="text-lg font-bold tabular-nums text-un1t-text">{conversion.rate == null ? '—' : `${Math.round(conversion.rate * 100)}%`}</dd></div>
            </dl>
          )}
        </div>

        {revenue && revenue.offerCents != null && (
          <p className="text-sm text-un1t-text">
            {`Offer revenue (all time) ${money(revenue.offerCents, revenue.currency)} from ${revenue.purchases} ${revenue.purchases === 1 ? 'purchase' : 'purchases'}`}
          </p>
        )}

        <div>
          <h3 className={H3}>Follow-ups</h3>
          {!followups ? <Broken /> : followups.length === 0 ? (
            <p className="text-sm text-un1t-subtle">No follow-ups yet.</p>
          ) : (
            <RecordTable
              columns={[{ key: 'stage', header: 'Stage', lead: true, render: (r) => stageName(r.stageId) }, ...FOLLOWUPS]}
              rows={followups}
              rowKey={(r) => `${r.stageId}-${r.packKey}`}
            />
          )}
        </div>
      </div>
    )
  }

  return <FormSection title="Report">{body}</FormSection>
}
