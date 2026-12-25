// RCOV.P2 — the Runs & health tab: heartbeat status for the two
// receipt-coverage crons, hunt-inbox health, recent run history, and
// the week's LLM spend at this studio. TENANTSCOPE.1: the $15 hunt budget
// is shared by every studio, so the route sends only whether it is
// reached (and the estate total to a master).
'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loading, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import RecordTable from '@/components/requests/RecordTable'
import ReadProblem from '@/components/money/ReadProblem'
import { readProblem } from '@/components/money/answers'

const HB_LABEL = {
  'receipt-coverage-weekly': 'Weekly check: pull, search, report',
  'process-receipt-hunts': 'Inbox search, every 5 minutes',
}

const TRIGGER_LABEL = { cron: 'Friday pull', manual: 'Manual pull', report: 'Weekly report' }

const dt = (iso) => (iso ? new Date(iso).toLocaleString('en-IE') : null)

function durationLabel(startIso, endIso) {
  if (!startIso || !endIso) return null
  const s = Math.round((new Date(endIso) - new Date(startIso)) / 1000)
  return s < 60 ? `${s}s` : `${Math.round(s / 60)}m`
}

export default function RunsHealthPanel() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch('/api/accounting/health')
      const json = await res.json()
      if (!json.success) setError(json.error || 'Could not load the runs. Try again.')
      else setData(json.data)
    } catch (e) {
      setError(readProblem(e, 'the runs'))
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (error) return <ReadProblem title="The runs could not be loaded" onRetry={load}>{error}</ReadProblem>
  if (!data) return <Loading />

  return (
    <div className="space-y-5">
      <FormSection title="Is it running?" hint="The weekly check only counts as healthy when it ran with no errors, no account skipped and the report emailed. If it is stale after Friday, something needs a look, starting with the runs below.">
        {data.heartbeats.length === 0 ? <p className="text-sm text-un1t-subtle">No record of either job was found.</p> : (
          <ul className="divide-y divide-un1t-border">
            {data.heartbeats.map((h) => (
              <Line key={h.name} title={HB_LABEL[h.name] || h.name} detail={`Last healthy: ${dt(h.last_ok_at) || 'not known'}`}>
                <Tag tone={h.stale ? 'rose' : 'mint'}>{h.stale ? 'Stale' : 'Healthy'}</Tag>
              </Line>
            ))}
          </ul>
        )}
      </FormSection>

      <FormSection title="Inboxes searched">
        {data.mailboxes.length === 0 ? <p className="text-sm text-un1t-subtle">No inboxes added yet. Add one under Receipt inboxes below.</p> : (
          <ul className="divide-y divide-un1t-border">
            {data.mailboxes.map((m) => (
              <Line key={m.id} title={m.label} detail={m.email} problem={m.last_error}>
                <Tag tone={m.last_error ? 'rose' : m.active ? 'mint' : 'neutral'}>{m.last_error ? 'Sign-in failed' : m.active ? 'Connected' : 'Inactive'}</Tag>
              </Line>
            ))}
          </ul>
        )}
      </FormSection>

      <section className="space-y-2">
        <h2 className="text-lg font-bold text-un1t-text">Recent runs</h2>
        <p className="text-sm tabular-nums text-un1t-subtle">
          AI spend here, last 7 days: ${data.spend7dUsd.toFixed(2)}
          {data.spend7dUsdAll != null ? ` (all studios: $${data.spend7dUsdAll.toFixed(2)})` : ''}
          {`. Weekly budget $${data.budget.weeklyUsd}, shared by all studios`}
          {data.budget.exhausted ? '. Reached: searching is paused until it frees up.' : '.'}
        </p>
        {data.runs.length === 0 ? (
          <p className="text-sm text-un1t-subtle">No runs yet. The first Friday check, or a manual refresh, will appear here.</p>
        ) : (
          <RecordTable
            rows={data.runs}
            rowKey={(r) => r.id}
            columns={[
              { key: 'run', header: 'Run', lead: true, render: (r) => `${TRIGGER_LABEL[r.trigger] || r.trigger}${r.forced ? ' (forced)' : ''}` },
              { key: 'status', header: 'Status', render: (r) => <Tag tone={r.status === 'ok' ? 'mint' : r.status === 'running' ? 'plum' : 'rose'}>{RUN_STATUS[r.status] || r.status}</Tag> },
              { key: 'started', header: 'Started', render: (r) => dt(r.started_at) },
              { key: 'took', header: 'Took', render: (r) => durationLabel(r.started_at, r.finished_at) },
              { key: 'detail', header: 'Detail', render: (r) => runDetail(r) && <span title={r.error || undefined}>{runDetail(r)}</span> },
            ]}
          />
        )}
      </section>
    </div>
  )
}

const RUN_STATUS = { ok: 'Fine', running: 'Running', error: 'Failed', failed: 'Failed' }

function runDetail(r) {
  const parts = []
  if (r.anomalies > 0) parts.push(`${r.anomalies} account${r.anomalies === 1 ? '' : 's'} skipped`)
  if (r.error) parts.push(`${r.error.slice(0, 80)}${r.error.length > 80 ? '…' : ''}`)
  else if (r.accounts != null) parts.push(`${r.accounts} account${r.accounts === 1 ? '' : 's'}`)
  return parts.join(' · ') || null
}

function Line({ title, detail, problem, children }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
      <div className="min-w-0 break-words">
        <div className="font-medium text-un1t-text">{title}</div>
        <div className="text-un1t-subtle">{detail}</div>
        {problem && <div className="text-un1t-danger">{problem}</div>}
      </div>
      {children}
    </li>
  )
}
