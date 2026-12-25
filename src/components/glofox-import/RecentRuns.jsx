'use client'
// The nightly runs, newest first. `runs` is null when they could not be read,
// which the list says instead of "No runs yet".
import { Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { HEADING } from './parts'

const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
const tone = (status) => (status === 'completed' ? 'mint' : status === 'failed' ? 'rose' : 'apricot')

export default function RecentRuns({ runs, zone }) {
  const viewerZone = useViewerZone()
  const columns = [
    { key: 'started', header: 'Started', lead: true, render: (r) => <span className="md:whitespace-nowrap">{formatRecordTime(r.started_at, zone, WHEN, 'en-IE', viewerZone)}</span> },
    { key: 'status', header: 'Status', render: (r) => <Tag tone={tone(r.status)}>{r.status}</Tag> },
    { key: 'duration', header: 'Duration', align: 'right', render: (r) => (r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : '—') },
    { key: 'members', header: 'Members', align: 'right', render: (r) => r.leads_processed ?? 0 },
    { key: 'pages', header: 'Pages', align: 'right', render: (r) => r.pages_fetched ?? 0 },
    {
      key: 'summary',
      header: 'Summary',
      render: (r) => (r.summary ? Object.entries(r.summary).filter(([, v]) => v > 0).map(([k, v]) => `${k}: ${v}`).join(', ') || '—' : '—'),
    },
    { key: 'error', header: 'First error', render: (r) => (r.first_error ? <span className="break-words text-un1t-danger">{r.first_error}</span> : null) },
  ]
  return (
    <section className="space-y-3">
      <div>
        <h2 className={HEADING}>Recent automated runs (daily cron)</h2>
        <p className="text-sm text-un1t-subtle">
          From the 03:00 UTC cron and any earlier manual runs that wrote to <code className="break-all">glofox_sync_runs</code>.
        </p>
      </div>
      {runs === null ? (
        <NoteStrip>The recent runs could not be read, so none are shown. Reload the page to try again.</NoteStrip>
      ) : runs.length === 0 ? (
        <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">No runs yet.</p>
      ) : (
        <RecordTable columns={columns} rows={runs} rowKey={(r) => r.id} />
      )}
    </section>
  )
}
